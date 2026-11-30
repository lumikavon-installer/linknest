//! Local AF_UNIX control socket. Storage writes share the application's mutex.
#[path = "ipc_client.rs"]
mod wire;

use crate::{model, storage, StorageState};
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    fs, io,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex, MutexGuard, TryLockError,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use wire::{ApiError, ApiResult, Request, UnixListener};

const LOCK_TIMEOUT: Duration = Duration::from_secs(2);
const ACTION_TIMEOUT: Duration = Duration::from_secs(18);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
struct SyncRequests {
    pending: Mutex<Option<String>>,
    last_run: Mutex<Option<Value>>,
}

pub struct Server {
    endpoint: Arc<SocketFile>,
    stopped: Arc<AtomicBool>,
}

impl Server {
    pub fn path(&self) -> &Path {
        &self.endpoint.path
    }
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
        self.endpoint.cleanup();
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}

pub fn start(app: &AppHandle) -> Result<Server, String> {
    let path = wire::endpoint(None)?;
    let (listener, endpoint) = bind(&path)?;
    let endpoint = Arc::new(endpoint);
    let stopped = Arc::new(AtomicBool::new(false));
    let app = app.clone();
    let file = endpoint.clone();
    let stop = stopped.clone();
    thread::Builder::new().name("linknest-ipc".into()).spawn(move || {
        let sync_busy = Arc::new(SyncRequests::default());
        while !stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let result = wire::read_frame(&mut stream, wire::IO_TIMEOUT)
                        .map_err(|error| ApiError::new("invalid_request", error.to_string()))
                        .and_then(|bytes| serde_json::from_slice::<Request>(&bytes)
                            .map_err(|error| ApiError::new("invalid_request", error.to_string())))
                        .and_then(|request| {
                            if stop.load(Ordering::Acquire) {
                                return Err(ApiError::new("stopping", "LinkNest is shutting down"));
                            }
                            dispatch(&app, &file.path, request, &sync_busy)
                        });
                    let reply = wire::response(result);
                    if let Err(error) = wire::write_frame(&mut stream, &reply, wire::IO_TIMEOUT) {
                        if error.kind() == io::ErrorKind::InvalidData {
                            let _ = wire::write_frame(&mut stream, &wire::response(Err(ApiError::new(
                                "response_too_large", "Response exceeds the socket size limit; use a narrower query"
                            ))), wire::IO_TIMEOUT);
                        }
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(20)),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => { eprintln!("LinkNest socket accept failed: {error}"); break; }
            }
        }
        drop(listener);
        file.cleanup();
    }).map_err(|error| format!("Cannot start LinkNest socket worker: {error}"))?;
    Ok(Server { endpoint, stopped })
}

pub fn stop(app: &AppHandle) {
    if let Some(server) = app.try_state::<Server>() {
        server.stop();
    }
}

#[derive(PartialEq, Eq)]
struct FileIdentity(u64, u64);

struct SocketFile {
    path: PathBuf,
    identity: FileIdentity,
    cleaned: AtomicBool,
    // Keep the Windows file ID allocated until cleanup finishes.
    #[cfg(windows)]
    _handle: fs::File,
}

impl SocketFile {
    fn new(path: &Path) -> Result<Self, String> {
        let (identity, handle) = socket_identity(path)?;
        #[cfg(unix)]
        let _ = handle;
        Ok(Self {
            path: path.into(),
            identity,
            cleaned: AtomicBool::new(false),
            #[cfg(windows)]
            _handle: handle,
        })
    }
    fn cleanup(&self) {
        if self.cleaned.swap(true, Ordering::AcqRel) {
            return;
        }
        if socket_identity(&self.path).is_ok_and(|(identity, _)| identity == self.identity) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

impl Drop for SocketFile {
    fn drop(&mut self) {
        self.cleanup();
    }
}

#[cfg(unix)]
fn socket_identity(path: &Path) -> Result<(FileIdentity, ()), String> {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_socket() || metadata.uid() != wire::user_id() {
        return Err(format!(
            "Refusing to replace {}: not a socket owned by this user",
            path.display()
        ));
    }
    Ok((FileIdentity(metadata.dev(), metadata.ino()), ()))
}

#[cfg(windows)]
fn socket_identity(path: &Path) -> Result<(FileIdentity, fs::File), String> {
    use std::{
        ffi::c_void,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    };
    #[repr(C)]
    #[derive(Default)]
    struct FileInfo {
        attributes: u32,
        creation: [u32; 2],
        access: [u32; 2],
        write: [u32; 2],
        volume: u32,
        size_high: u32,
        size_low: u32,
        links: u32,
        index_high: u32,
        index_low: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn DeviceIoControl(
            handle: *mut c_void,
            code: u32,
            input: *const c_void,
            input_len: u32,
            output: *mut c_void,
            output_len: u32,
            returned: *mut u32,
            overlapped: *mut c_void,
        ) -> i32;
        fn GetFileInformationByHandle(handle: *mut c_void, info: *mut FileInfo) -> i32;
    }
    // OPEN_REPARSE_POINT | BACKUP_SEMANTICS: inspect the AF_UNIX reparse point,
    // never follow a symlink. Share delete so our own cleanup can unlink it.
    let file = fs::OpenOptions::new()
        .read(true)
        .share_mode(7)
        .custom_flags(0x0220_0000)
        .open(path)
        .map_err(|error| format!("Cannot inspect {}: {error}", path.display()))?;
    let mut reparse = [0u8; 16 * 1024];
    let mut returned = 0;
    let mut info = FileInfo::default();
    let handle = file.as_raw_handle();
    let valid = unsafe {
        DeviceIoControl(
            handle,
            0x0009_00a8,
            std::ptr::null(),
            0,
            reparse.as_mut_ptr().cast(),
            reparse.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        ) != 0
            && GetFileInformationByHandle(handle, &mut info) != 0
    };
    if !valid || returned < 8 || u32::from_le_bytes(reparse[..4].try_into().unwrap()) != 0x8000_0023
    {
        return Err(format!(
            "Refusing to replace {}: not an AF_UNIX socket file",
            path.display()
        ));
    }
    ai_config_sync::check_private_endpoint(path)
        .map_err(|_| "Socket file is not private to the current user".to_string())?;
    Ok((
        FileIdentity(
            info.volume as u64,
            ((info.index_high as u64) << 32) | info.index_low as u64,
        ),
        file,
    ))
}

fn prepare_directory(path: &Path) -> Result<(), String> {
    let directory = path.parent().ok_or("Socket path has no parent directory")?;
    #[cfg(windows)]
    ai_config_sync::prepare_private_endpoint_directory(directory)
        .map_err(|_| "Socket directory must be private to the current user; use a dedicated private directory".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(directory)
            .map_err(|error| format!("Cannot create socket directory: {error}"))?;
    }
    let metadata = fs::symlink_metadata(directory).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_dir() {
        return Err("The socket parent must be a real directory, not a symlink".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        if metadata.uid() != wire::user_id() {
            return Err("Socket directory is not owned by this user".into());
        }
        if metadata.permissions().mode() & 0o777 != 0o700 {
            return Err("Socket directory must have mode 0700; use a private directory".into());
        }
    }
    Ok(())
}

fn bind(path: &Path) -> Result<(UnixListener, SocketFile), String> {
    prepare_directory(path)?;
    match fs::symlink_metadata(path) {
        Ok(_) => {
            let (identity, _handle) = socket_identity(path)?;
            match wire::connect(path, wire::IO_TIMEOUT) {
                Ok(_) => {
                    return Err(format!(
                        "A live socket already exists at {}",
                        path.display()
                    ))
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::ConnectionRefused | io::ErrorKind::NotFound
                    ) => {}
                Err(error) => {
                    return Err(format!(
                        "Cannot prove socket is stale; refusing to replace it: {error}"
                    ))
                }
            }
            if let Ok((current, _)) = socket_identity(path) {
                if current != identity {
                    return Err("Socket changed during startup; retry".into());
                }
                fs::remove_file(path)
                    .map_err(|error| format!("Cannot remove stale socket: {error}"))?;
            } else if path.try_exists().map_err(|error| error.to_string())? {
                return Err("Socket was replaced during startup; refusing to remove it".into());
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let listener = UnixListener::bind(path)
        .map_err(|error| format!("Cannot bind {}: {error}", path.display()))?;
    let file = SocketFile::new(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|error| error.to_string())?;
    }
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    Ok((listener, file))
}

fn invalid(message: impl Into<String>) -> ApiError {
    ApiError::new("invalid_request", message)
}
fn missing(id: &str) -> ApiError {
    ApiError::new("not_found", format!("No item with ID {id}"))
}

fn lock(state: &StorageState) -> Result<MutexGuard<'_, Option<String>>, ApiError> {
    let deadline = Instant::now() + LOCK_TIMEOUT;
    loop {
        match state.inner.try_lock() {
            Ok(lock) => return Ok(lock),
            Err(TryLockError::Poisoned(_)) => {
                return Err(ApiError::new(
                    "storage_error",
                    "Storage lock is poisoned; restart LinkNest",
                ))
            }
            Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(5))
            }
            Err(_) => return Err(ApiError::new("busy", "Storage is busy; retry the request")),
        }
    }
}

fn default_data() -> Value {
    json!({"schemaVersion":1,"categories":[],"groups":[],"websites":[],"settings":{
        "theme":"light","view":"grid","density":"comfortable","confirmBeforeDelete":true,
        "autoStart":false,"silentStart":false,"closeToTray":false,"toggleShortcut":"Alt+Shift+B"
    }})
}

// Queries must not invoke storage::load's on-disk backup recovery or initialize
// demo data. A valid backup can be read and reported without changing any file.
fn read_file(path: &Path) -> Result<Option<Value>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.file_type().is_file() || metadata.len() > model::MAX_BYTES as u64 {
        return Err("Data path must be a regular file of at most 10 MiB".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|error| error.to_string())?
        .take(model::MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > model::MAX_BYTES {
        return Err("Data exceeds 10 MiB".into());
    }
    let data = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    model::validate(data).map(Some)
}

fn read_only(directory: &Path) -> Result<(Option<Value>, Option<String>), String> {
    match read_file(&directory.join(storage::DATA_FILENAME)) {
        Ok(Some(data)) => Ok((Some(data), None)),
        primary => match read_file(&directory.join("navigation.backup.json")) {
            Ok(Some(data)) => Ok((Some(data), Some("Reading the valid backup; the primary file is missing or invalid. No files were changed.".into()))),
            Ok(None) if matches!(primary, Ok(None)) => Ok((None, None)),
            _ => Err("Local data is unreadable and no valid backup is available; no files were changed".into()),
        },
    }
}

fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str, ApiError> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| invalid(format!("{key} must be a nonempty string")))
}
fn optional_text<'a>(value: &'a Value, key: &str) -> Result<Option<&'a str>, ApiError> {
    value.get(key).map(|_| field(value, key)).transpose()
}
fn boolean(value: &Value, key: &str, default: bool) -> Result<bool, ApiError> {
    match value.get(key) {
        None => Ok(default),
        Some(value) => value
            .as_bool()
            .ok_or_else(|| invalid(format!("{key} must be boolean"))),
    }
}
fn keys(value: &Value, allowed: &[&str]) -> Result<(), ApiError> {
    let object = value
        .as_object()
        .ok_or_else(|| invalid("Expected a JSON object"))?;
    if let Some(key) = object.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid(format!("Unknown field: {key}")));
    }
    Ok(())
}
fn expect_revision(params: &Value, revision: &str, required: bool) -> Result<(), ApiError> {
    let expected = optional_text(params, "expectedRevision")?;
    if required && expected.is_none() {
        return Err(ApiError::new(
            "revision_required",
            "Read data first and pass --expected-revision (expectedRevision)",
        ));
    }
    if expected.is_some_and(|expected| expected != revision) {
        return Err(ApiError {
            code: "revision_conflict".into(),
            message: "Data changed; read the current data and retry deliberately".into(),
            current_revision: Some(revision.into()),
        });
    }
    Ok(())
}

fn dispatch(
    app: &AppHandle,
    socket: &Path,
    request: Request,
    sync_busy: &Arc<SyncRequests>,
) -> ApiResult {
    let method = request.method.as_str();
    let params = &request.params;
    if method.starts_with("window.") {
        keys(params, &[])?;
        return window_action(app, method);
    }
    if let Some(action) = method.strip_prefix("sync.") {
        keys(params, &["enabled"])?;
        return sync_action(app, action, params, sync_busy);
    }
    let write = method == "data.import"
        || method == "settings.update"
        || ["categories", "groups", "websites"].iter().any(|kind| {
            ["add", "update", "delete"]
                .iter()
                .any(|action| method == format!("{kind}.{action}"))
        })
        || method == "websites.open";
    let query = matches!(
        method,
        "status" | "data.get" | "data.export" | "settings.get" | "websites.search"
    ) || ["categories", "groups", "websites"].iter().any(|kind| {
        ["list", "get"]
            .iter()
            .any(|action| method == format!("{kind}.{action}"))
    });
    if !write && !query {
        return Err(ApiError::new(
            "unknown_method",
            format!("Unknown method: {method}"),
        ));
    }
    if write {
        if matches!(method, "settings.update" | "data.import") {
            return main_write(app, request);
        }
        return write_data(app, method, params, false);
    }
    let directory = crate::directory(app)?;
    let state = app.state::<StorageState>();
    let warning = lock(&state)?;
    let (stored, recovery_warning) = read_only(&directory)?;
    let revision = ai_config_sync::digest(stored.as_ref().unwrap_or(&Value::Null))?;
    let exists = stored.is_some();
    let data = stored.unwrap_or_else(default_data);
    let mut result = if method == "status" {
        keys(params, &[])?;
        json!({"version":app.package_info().version.to_string(),"protocolVersion":wire::PROTOCOL_VERSION,
                "pid":std::process::id(),"socket":socket,"dataPath":directory.join(storage::DATA_FILENAME),
                "exists":exists,"revision":revision,"counts":counts(&data)})
    } else {
        read_query(&data, method, params, &revision, exists)?
    };
    if let Some(message) = recovery_warning.or_else(|| warning.clone()) {
        result["warning"] = json!(message);
    }
    Ok(result)
}

// Shortcut registration synchronously dispatches to the GUI thread. Acquire
// storage on that thread with try_lock, so a GUI save can never wait for an IPC
// worker which is itself waiting for the GUI thread.
fn main_write(app: &AppHandle, request: Request) -> ApiResult {
    let app_handle = app.clone();
    let deadline = Instant::now() + ACTION_TIMEOUT;
    let (tx, rx) = mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let result = if Instant::now() >= deadline {
            Err(ApiError::new(
                "timeout",
                "Settings/import request expired before execution",
            ))
        } else {
            write_data(&app_handle, &request.method, &request.params, true)
        };
        let _ = tx.send(result);
    })
    .map_err(|error| error.to_string())?;
    rx.recv_timeout(ACTION_TIMEOUT).map_err(|_| {
        ApiError::new(
            "timeout",
            "Settings/import request timed out; read current data before retrying",
        )
    })?
}

fn write_data(app: &AppHandle, method: &str, params: &Value, on_main: bool) -> ApiResult {
    let directory = crate::directory(app)?;
    let state = app.state::<StorageState>();
    let mut warning = if on_main {
        state
            .inner
            .try_lock()
            .map_err(|_| ApiError::new("busy", "Storage is busy; retry the request"))?
    } else {
        lock(&state)?
    };
    // Reject missing CAS before storage::load can perform its normal recovery.
    let required = method == "data.import" || method.ends_with(".delete");
    if required && optional_text(params, "expectedRevision")?.is_none() {
        return Err(ApiError::new(
            "revision_required",
            "Import and delete require --expected-revision (expectedRevision)",
        ));
    }
    let loaded = storage::load(&directory)?;
    if loaded.warning.is_some() {
        *warning = loaded.warning;
    }
    let revision = ai_config_sync::digest(loaded.data.as_ref().unwrap_or(&Value::Null))?;
    expect_revision(params, &revision, required)?;
    let before = loaded.data.unwrap_or_else(default_data);
    let mut data = before.clone();
    let mut result = mutate(&mut data, method, params)?;
    let data = model::validate(data).map_err(|error| ApiError::new("validation_failed", error))?;
    reconcile_settings(app, &before["settings"], &data["settings"])?;
    if method == "websites.open" {
        let url = field(&result["item"], "url")?;
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|error| ApiError::new("open_failed", error.to_string()))?;
    }
    let (new_revision, recovered) =
        match storage::save_revision(&directory, data.clone(), &revision) {
            Ok(saved) => saved,
            Err(error) => {
                let rollback = reconcile_settings(app, &data["settings"], &before["settings"]);
                return Err(ApiError::new(
                    "storage_error",
                    match rollback {
                        Ok(()) => error,
                        Err(rollback) => format!(
                            "{error}; system settings rollback failed: {}",
                            rollback.message
                        ),
                    },
                ));
            }
        };
    if recovered.is_some() {
        *warning = recovered;
    }
    result["revision"] = json!(new_revision);
    if let Some(message) = warning.as_ref() {
        result["warning"] = json!(message);
    }
    drop(warning);
    crate::config_sync::local_changed(app);
    let _ = app.emit(
        "linknest://data-changed",
        json!({"revision":new_revision,"source":"cli"}),
    );
    if before["settings"] != data["settings"] {
        let _ = app.emit("linknest://settings-changed", ());
    }
    Ok(result)
}

fn reconcile_settings(app: &AppHandle, before: &Value, after: &Value) -> Result<(), ApiError> {
    let shortcut = if before["toggleShortcut"] != after["toggleShortcut"] {
        Some(field(after, "toggleShortcut")?)
    } else {
        None
    };
    let auto_changed = before["autoStart"] != after["autoStart"];
    if auto_changed {
        crate::set_autostart(app.clone(), after["autoStart"].as_bool().unwrap_or(false))?;
    }
    if let Some(shortcut) = shortcut {
        if let Err(error) = crate::set_toggle_shortcut(
            app.clone(),
            shortcut.into(),
            before["toggleShortcut"].as_str().map(str::to_owned),
        ) {
            if auto_changed {
                if let Err(rollback) = crate::set_autostart(
                    app.clone(),
                    before["autoStart"].as_bool().unwrap_or(false),
                ) {
                    return Err(ApiError::new(
                        "system_settings_error",
                        format!("{error}; autostart rollback failed: {rollback}"),
                    ));
                }
            }
            return Err(ApiError::new("system_settings_error", error));
        }
    }
    Ok(())
}

fn window_action(app: &AppHandle, method: &str) -> ApiResult {
    if !matches!(method, "window.show" | "window.hide" | "window.toggle") {
        return Err(ApiError::new(
            "unknown_method",
            format!("Unknown method: {method}"),
        ));
    }
    let action = method.to_owned();
    let handle = app.clone();
    let (tx, rx) = mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let result = match handle.get_webview_window("main") {
            None => Err("Main window is unavailable".to_string()),
            Some(window) => {
                match action.as_str() {
                    "window.show" => crate::show_main_window(&handle),
                    "window.toggle" => crate::toggle_main_window(&handle),
                    _ => {
                        if let Err(error) = crate::window_state::hide(&handle) {
                            let _ = tx.send(Err(error.to_string()));
                            return;
                        }
                    }
                }
                window.is_visible().map_err(|error| error.to_string())
            }
        };
        let _ = tx.send(result);
    })
    .map_err(|error| error.to_string())?;
    let visible = rx
        .recv_timeout(LOCK_TIMEOUT)
        .map_err(|_| ApiError::new("timeout", "Window action timed out"))??;
    Ok(json!({"visible":visible}))
}

fn sync_snapshot(app: &AppHandle, requests: &SyncRequests) -> ApiResult {
    let mut status = crate::config_sync::cached_status(app)?;
    let pending = requests
        .pending
        .lock()
        .map_err(|_| invalid("Sync state lock failed"))?
        .clone();
    status["request_running"] = json!(pending.is_some());
    if pending.as_deref() == Some("run") {
        status["running"] = json!(true);
    }
    status["request_action"] = json!(pending);
    status["last_run"] = json!(requests
        .last_run
        .lock()
        .map_err(|_| invalid("Sync state lock failed"))?
        .clone());
    Ok(status)
}

fn sync_action(
    app: &AppHandle,
    action: &str,
    params: &Value,
    requests: &Arc<SyncRequests>,
) -> ApiResult {
    if !matches!(
        action,
        "status" | "run" | "enable" | "navigation-enable" | "auto" | "reconnect"
    ) {
        return Err(ApiError::new(
            "unknown_method",
            format!("Unknown sync action: {action}"),
        ));
    }
    let enabled = if matches!(action, "enable" | "navigation-enable" | "auto") {
        Some(
            params
                .get("enabled")
                .and_then(Value::as_bool)
                .ok_or_else(|| invalid("enabled must be boolean"))?,
        )
    } else {
        None
    };
    {
        let mut pending = requests
            .pending
            .lock()
            .map_err(|_| invalid("Sync state lock failed"))?;
        if pending.is_some() {
            drop(pending);
            return if action == "status" {
                sync_snapshot(app, requests)
            } else {
                Err(ApiError::new(
                    "busy",
                    "A previous sync request is still running",
                ))
            };
        }
        *pending = Some(action.to_owned());
    }
    let application = app.clone();
    let action = action.to_owned();
    let asynchronous = action == "run";
    let state = requests.clone();
    let (tx, rx) = mpsc::sync_channel(1);
    tauri::async_runtime::spawn(async move {
        let result = crate::config_sync::config_sync(application, action, enabled).await;
        if asynchronous {
            if let Ok(mut last) = state.last_run.lock() {
                *last = Some(wire::response(
                    result
                        .clone()
                        .map_err(|error| ApiError::new("sync_error", error)),
                ));
            }
        }
        if let Ok(mut pending) = state.pending.lock() {
            *pending = None;
        }
        let _ = tx.send(result);
    });
    if asynchronous {
        let mut status = sync_snapshot(app, requests)?;
        status["accepted"] = json!(true);
        return Ok(status);
    }
    rx.recv_timeout(ACTION_TIMEOUT)
        .map_err(|_| {
            ApiError::new(
                "timeout",
                "Sync request timed out; check sync status before retrying",
            )
        })?
        .map_err(|error| ApiError::new("sync_error", error))?;
    sync_snapshot(app, requests)
}

fn rows<'a>(data: &'a Value, kind: &str) -> &'a [Value] {
    data[kind].as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn counts(data: &Value) -> Value {
    json!({"categories":rows(data,"categories").len(),"groups":rows(data,"groups").len(),"websites":rows(data,"websites").len()})
}
fn find<'a>(data: &'a Value, kind: &str, id: &str) -> Result<&'a Value, ApiError> {
    rows(data, kind)
        .iter()
        .find(|item| item["id"] == id)
        .ok_or_else(|| missing(id))
}

fn read_query(
    data: &Value,
    method: &str,
    params: &Value,
    revision: &str,
    exists: bool,
) -> ApiResult {
    match method {
        "data.get" | "data.export" => {
            keys(params, &[])?;
            return Ok(json!({"revision":revision,"exists":exists,"data":data}));
        }
        "settings.get" => {
            keys(params, &[])?;
            return Ok(json!({"revision":revision,"settings":data["settings"]}));
        }
        _ => {}
    }
    let (kind, action) = method
        .split_once('.')
        .ok_or_else(|| invalid("Method must include an action"))?;
    if action == "get" {
        keys(params, &["id"])?;
        return Ok(json!({"revision":revision,"item":find(data,kind,field(params,"id")?)?}));
    }
    keys(
        params,
        &[
            "categoryId",
            "groupId",
            "query",
            "favorite",
            "limit",
            "offset",
        ],
    )?;
    let category = optional_text(params, "categoryId")?;
    let group = optional_text(params, "groupId")?;
    let search = optional_text(params, "query")?.unwrap_or("");
    let terms: Vec<String> = search.split_whitespace().map(str::to_lowercase).collect();
    let favorite = params
        .get("favorite")
        .map(|_| boolean(params, "favorite", false))
        .transpose()?;
    let number = |key: &str, default: u64| -> Result<usize, ApiError> {
        let number = match params.get(key) {
            None => default,
            Some(value) => value
                .as_u64()
                .ok_or_else(|| invalid(format!("{key} must be a nonnegative integer")))?,
        };
        usize::try_from(number).map_err(|_| invalid(format!("{key} is too large")))
    };
    let offset = number("offset", 0)?;
    let limit = number("limit", 20_000)?;
    let group_index: HashMap<&str, &Value> = rows(data, "groups")
        .iter()
        .filter_map(|item| item["id"].as_str().map(|id| (id, item)))
        .collect();
    let category_index: HashMap<&str, &Value> = rows(data, "categories")
        .iter()
        .filter_map(|item| item["id"].as_str().map(|id| (id, item)))
        .collect();
    let matches: Vec<&Value> = rows(data, kind)
        .iter()
        .filter(|item| {
            let parent_group = if kind == "websites" {
                item["groupId"]
                    .as_str()
                    .and_then(|id| group_index.get(id).copied())
            } else {
                None
            };
            let category_id = if kind == "categories" {
                &item["id"]
            } else if kind == "groups" {
                &item["categoryId"]
            } else {
                parent_group
                    .map(|group| &group["categoryId"])
                    .unwrap_or(&Value::Null)
            };
            if category.is_some_and(|id| category_id != id)
                || group.is_some_and(|id| {
                    if kind == "groups" {
                        item["id"] != id
                    } else {
                        item["groupId"] != id
                    }
                })
                || favorite.is_some_and(|favorite| item["favorite"].as_bool() != Some(favorite))
            {
                return false;
            }
            if terms.is_empty() {
                return true;
            }
            let category_name = category_id
                .as_str()
                .and_then(|id| category_index.get(id))
                .and_then(|category| category["name"].as_str())
                .unwrap_or("");
            let mut haystack = String::new();
            for key in ["name", "title", "url", "description"] {
                if let Some(text) = item[key].as_str() {
                    haystack.push_str(text);
                    haystack.push(' ');
                }
            }
            if let Some(tags) = item["tags"].as_array() {
                for tag in tags.iter().filter_map(Value::as_str) {
                    haystack.push_str(tag);
                    haystack.push(' ');
                }
            }
            if let Some(name) = parent_group.and_then(|group| group["name"].as_str()) {
                haystack.push_str(name);
                haystack.push(' ');
            }
            haystack.push_str(category_name);
            let haystack = haystack.to_lowercase();
            terms.iter().all(|term| haystack.contains(term))
        })
        .collect();
    let total = matches.len();
    let items: Vec<&Value> = matches.into_iter().skip(offset).take(limit).collect();
    Ok(json!({"revision":revision,"items":items,"total":total,"offset":offset}))
}

fn timestamp() -> String {
    chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now())
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn new_id(kind: &str) -> String {
    format!(
        "{}-{:x}-{:x}-{:x}",
        kind,
        std::process::id(),
        chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now()).timestamp_micros(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    )
}

fn normalize_url(raw: &str) -> Result<String, ApiError> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw
            .chars()
            .any(|ch| ch <= ' ' || ch == '\u{7f}' || ch == '\\')
    {
        return Err(invalid(
            "URL must not contain whitespace, controls or backslashes",
        ));
    }
    let candidate = if raw.starts_with("//") {
        format!("https:{raw}")
    } else if raw.to_ascii_lowercase().starts_with("http://")
        || raw.to_ascii_lowercase().starts_with("https://")
    {
        raw.into()
    } else {
        if let Some((scheme, rest)) = raw.split_once(':').filter(|_| !raw.starts_with('[')) {
            let port = rest.split(['/', '?', '#']).next().unwrap_or("");
            if !scheme.contains(['/', '?', '#'])
                && (port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()))
            {
                return Err(invalid("Only HTTP and HTTPS URLs are supported"));
            }
        }
        format!("https://{raw}")
    };
    let parsed =
        url::Url::parse(&candidate).map_err(|error| invalid(format!("Invalid URL: {error}")))?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || !parsed[url::Position::BeforeUsername..url::Position::BeforeHost].is_empty()
        || parsed.as_str().encode_utf16().count() > 2048
    {
        return Err(invalid(
            "URL must be HTTP/HTTPS, at most 2048 characters and have no credentials",
        ));
    }
    Ok(parsed.into())
}

fn duplicate(data: &Value, candidate: &Value, ignore_id: Option<&str>) -> Result<(), ApiError> {
    let normalized = normalize_url(field(candidate, "url")?)?;
    if rows(data, "websites").iter().any(|item| {
        item["id"].as_str() != ignore_id
            && item["groupId"] == candidate["groupId"]
            && item["url"]
                .as_str()
                .and_then(|url| normalize_url(url).ok())
                .as_deref()
                == Some(normalized.as_str())
    }) {
        return Err(ApiError::new(
            "duplicate_url",
            "This URL already exists in the destination group",
        ));
    }
    Ok(())
}

fn merge_item(item: &mut Value, changes: &Value, allowed: &[&str]) -> Result<(), ApiError> {
    keys(changes, allowed)?;
    for (key, value) in changes.as_object().unwrap() {
        item[key] = value.clone();
    }
    Ok(())
}

fn mutate(data: &mut Value, method: &str, params: &Value) -> ApiResult {
    if method == "data.import" {
        keys(params, &["data", "expectedRevision"])?;
        let mut imported = model::validate(
            params
                .get("data")
                .cloned()
                .ok_or_else(|| invalid("data is required"))?,
        )
        .map_err(|error| ApiError::new("validation_failed", error))?;
        let mut seen = HashSet::new();
        for item in imported["websites"].as_array_mut().unwrap() {
            item["url"] = json!(normalize_url(field(item, "url")?)?);
            if !seen.insert((
                field(item, "groupId")?.to_owned(),
                field(item, "url")?.to_owned(),
            )) {
                return Err(ApiError::new(
                    "duplicate_url",
                    "Import contains duplicate URLs within a group",
                ));
            }
        }
        *data = imported;
        return Ok(json!({"counts":counts(data)}));
    }
    if method == "settings.update" {
        keys(params, &["changes", "expectedRevision"])?;
        let changes = params
            .get("changes")
            .and_then(Value::as_object)
            .ok_or_else(|| invalid("changes must be an object"))?;
        for (key, value) in changes {
            data["settings"][key] = value.clone();
        }
        return Ok(json!({"settings":data["settings"]}));
    }
    let (kind, action) = method
        .split_once('.')
        .ok_or_else(|| invalid("Method must include an action"))?;
    let editable: &[&str] = match kind {
        "categories" => &["name", "icon", "color"],
        "groups" => &["categoryId", "name"],
        "websites" => &[
            "groupId",
            "title",
            "url",
            "description",
            "tags",
            "icon",
            "color",
            "favorite",
        ],
        _ => return Err(invalid("Unknown collection")),
    };
    match action {
        "add" => {
            keys(params, &["item", "expectedRevision"])?;
            let input = params
                .get("item")
                .ok_or_else(|| invalid("item is required"))?;
            let mut allowed = editable.to_vec();
            allowed.push("id");
            keys(input, &allowed)?;
            let now = timestamp();
            let id = optional_text(input, "id")?
                .map(str::to_owned)
                .unwrap_or_else(|| new_id(kind));
            let mut item = match kind {
                "categories" => {
                    json!({"id":id,"name":"","icon":"folder","color":"#16836B","createdAt":now})
                }
                "groups" => json!({"id":id,"categoryId":"","name":"","createdAt":now}),
                _ => {
                    json!({"id":id,"groupId":"","title":"","url":"","description":"","tags":[],"icon":"globe",
                    "color":"#16836B","favorite":false,"visitCount":0,"lastVisitedAt":null,"createdAt":now,"updatedAt":now})
                }
            };
            merge_item(&mut item, input, &allowed)?;
            if kind == "websites" {
                item["url"] = json!(normalize_url(field(&item, "url")?)?);
                duplicate(data, &item, None)?;
            }
            data[kind].as_array_mut().unwrap().push(item.clone());
            Ok(json!({"item":item}))
        }
        "update" | "open" => {
            keys(
                params,
                if action == "open" {
                    &["id", "expectedRevision"]
                } else {
                    &["id", "changes", "expectedRevision"]
                },
            )?;
            let id = field(params, "id")?;
            let mut item = find(data, kind, id)?.clone();
            if action == "open" {
                item["visitCount"] = json!(item["visitCount"]
                    .as_u64()
                    .unwrap_or(0)
                    .checked_add(1)
                    .ok_or_else(|| invalid("Visit counter overflow"))?);
                item["lastVisitedAt"] = json!(timestamp());
            } else {
                merge_item(
                    &mut item,
                    params
                        .get("changes")
                        .ok_or_else(|| invalid("changes is required"))?,
                    editable,
                )?;
                if kind == "websites" {
                    item["url"] = json!(normalize_url(field(&item, "url")?)?);
                    item["updatedAt"] = json!(timestamp());
                    duplicate(data, &item, Some(id))?;
                }
            }
            let current = data[kind]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|item| item["id"] == id)
                .unwrap();
            *current = item.clone();
            Ok(json!({"item":item}))
        }
        "delete" => {
            keys(params, &["id", "cascade", "expectedRevision"])?;
            let id = field(params, "id")?;
            find(data, kind, id)?;
            let cascade = boolean(params, "cascade", false)?;
            let groups: HashSet<String> = if kind == "categories" {
                rows(data, "groups")
                    .iter()
                    .filter(|item| item["categoryId"] == id)
                    .filter_map(|item| item["id"].as_str().map(str::to_owned))
                    .collect()
            } else if kind == "groups" {
                HashSet::from([id.to_owned()])
            } else {
                HashSet::new()
            };
            let children = rows(data, "websites")
                .iter()
                .filter(|item| {
                    item["groupId"]
                        .as_str()
                        .is_some_and(|id| groups.contains(id))
                })
                .count();
            if !cascade && ((kind == "categories" && !groups.is_empty()) || children > 0) {
                return Err(ApiError::new(
                    "cascade_required",
                    "Parent contains children; pass --cascade to delete them explicitly",
                ));
            }
            let before = counts(data);
            if kind == "categories" {
                data["groups"]
                    .as_array_mut()
                    .unwrap()
                    .retain(|item| item["categoryId"] != id);
            }
            if kind != "websites" {
                data["websites"].as_array_mut().unwrap().retain(|item| {
                    !item["groupId"]
                        .as_str()
                        .is_some_and(|id| groups.contains(id))
                });
            }
            data[kind]
                .as_array_mut()
                .unwrap()
                .retain(|item| item["id"] != id);
            let after = counts(data);
            let mut deleted = Map::new();
            for key in ["categories", "groups", "websites"] {
                deleted.insert(
                    key.into(),
                    json!(before[key].as_u64().unwrap() - after[key].as_u64().unwrap()),
                );
            }
            Ok(json!({"id":id,"deleted":deleted}))
        }
        _ => Err(invalid("Unknown mutation")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crud_defaults_normalization_duplicate_and_cascade() {
        let mut data = default_data();
        mutate(
            &mut data,
            "categories.add",
            &json!({"item":{"id":"c","name":"Category"}}),
        )
        .unwrap();
        mutate(
            &mut data,
            "groups.add",
            &json!({"item":{"id":"g","categoryId":"c","name":"Group"}}),
        )
        .unwrap();
        mutate(
            &mut data,
            "websites.add",
            &json!({"item":{"id":"w","groupId":"g","title":"Site","url":"example.com"}}),
        )
        .unwrap();
        assert_eq!(data["websites"][0]["url"], "https://example.com/");
        model::validate(data.clone()).unwrap();
        assert_eq!(
            mutate(
                &mut data,
                "websites.add",
                &json!({"item":{"groupId":"g","title":"Same","url":"https://EXAMPLE.com"}})
            )
            .unwrap_err()
            .code,
            "duplicate_url"
        );
        assert_eq!(
            mutate(&mut data, "categories.delete", &json!({"id":"c"}))
                .unwrap_err()
                .code,
            "cascade_required"
        );
        let deleted = mutate(
            &mut data,
            "categories.delete",
            &json!({"id":"c","cascade":true}),
        )
        .unwrap();
        assert_eq!(
            deleted["deleted"],
            json!({"categories":1,"groups":1,"websites":1})
        );
        model::validate(data).unwrap();
    }

    #[test]
    fn stale_revision_and_unsafe_mutations_are_rejected() {
        assert_eq!(normalize_url("[::1]:8080").unwrap(), "https://[::1]:8080/");
        assert_eq!(
            expect_revision(&json!({}), "current", true)
                .unwrap_err()
                .code,
            "revision_required"
        );
        let conflict =
            expect_revision(&json!({"expectedRevision":"old"}), "current", true).unwrap_err();
        assert_eq!(conflict.current_revision.as_deref(), Some("current"));
        let mut data = crate::model::fixture();
        assert!(mutate(
            &mut data,
            "websites.update",
            &json!({"id":"site-example","changes":{"id":"renamed"}})
        )
        .is_err());
        assert!(mutate(
            &mut data,
            "websites.update",
            &json!({"id":"site-example","changes":{"url":"javascript:alert(1)"}})
        )
        .is_err());
        mutate(&mut data, "websites.open", &json!({"id":"site-example"})).unwrap();
        assert_eq!(data["websites"][0]["visitCount"], 1);
        assert!(data["websites"][0]["lastVisitedAt"].is_string());
    }

    #[test]
    fn read_only_absence_and_backup_do_not_write() {
        let temporary = tempfile::tempdir().unwrap();
        let directory = temporary.path().join("absent");
        assert!(read_only(&directory).unwrap().0.is_none());
        assert!(!directory.exists());
        fs::write(
            temporary.path().join("navigation.backup.json"),
            serde_json::to_vec(&crate::model::fixture()).unwrap(),
        )
        .unwrap();
        assert!(read_only(temporary.path()).unwrap().0.is_some());
        assert!(!temporary.path().join(storage::DATA_FILENAME).exists());
    }

    fn private_socket_path(directory: &Path) -> PathBuf {
        let path = directory.join("private/s.sock");
        prepare_directory(&path).unwrap();
        path
    }

    #[test]
    fn socket_roundtrip_refuses_live_and_ordinary_files_and_keeps_replacements() {
        let directory = tempfile::tempdir().unwrap();
        let path = private_socket_path(directory.path());
        let (listener, owned) = bind(&path).unwrap();
        assert!(bind(&path).is_err());
        let worker_path = path.clone();
        let client = thread::spawn(move || {
            wire::call(
                &worker_path,
                &Request {
                    method: "status".into(),
                    params: json!({}),
                },
            )
            .unwrap()
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    // The live-socket probe opens and closes one empty connection.
                    if let Ok(bytes) = wire::read_frame(&mut stream, Duration::from_secs(1)) {
                        let request: Request = serde_json::from_slice(&bytes).unwrap();
                        assert_eq!(request.method, "status");
                        wire::write_frame(
                            &mut stream,
                            &wire::response(Ok(json!({"test":true}))),
                            wire::IO_TIMEOUT,
                        )
                        .unwrap();
                        break;
                    }
                }
                Err(error)
                    if error.kind() == io::ErrorKind::WouldBlock && Instant::now() < deadline =>
                {
                    thread::sleep(Duration::from_millis(5))
                }
                Err(error) => panic!("{error}"),
            }
        }
        assert_eq!(client.join().unwrap()["result"]["test"], true);
        drop(listener);
        fs::remove_file(&path).unwrap();
        fs::write(&path, b"keep me").unwrap();
        drop(owned);
        assert_eq!(fs::read(&path).unwrap(), b"keep me");
        assert!(bind(&path).is_err());
    }

    #[test]
    fn stale_socket_and_frame_deadline() {
        let directory = tempfile::tempdir().unwrap();
        let path = private_socket_path(directory.path());
        let listener = UnixListener::bind(&path).unwrap();
        drop(listener);
        let (listener, owned) = bind(&path).unwrap();
        let mut stream = wire::connect(&path, wire::IO_TIMEOUT).unwrap();
        let start = Instant::now();
        assert_eq!(
            wire::read_frame(&mut stream, Duration::from_millis(40))
                .unwrap_err()
                .kind(),
            io::ErrorKind::TimedOut
        );
        assert!(start.elapsed() < Duration::from_secs(1));
        drop(listener);
        drop(owned);
        assert!(!path.exists());
    }

    #[test]
    fn cleanup_preserves_a_replacement_socket() {
        let directory = tempfile::tempdir().unwrap();
        let path = private_socket_path(directory.path());
        let (old_listener, old_file) = bind(&path).unwrap();
        fs::remove_file(&path).unwrap();
        let (new_listener, new_file) = bind(&path).unwrap();
        drop(old_file);
        assert!(path.exists());
        assert!(wire::connect(&path, wire::IO_TIMEOUT).is_ok());
        drop(old_listener);
        drop(new_listener);
        drop(new_file);
        assert!(!path.exists());
    }
}
