//! Real SDK registration and HTTP callbacks over temporary AF_UNIX sockets.
//! The manager fixture only implements registration, choices and operation scope;
//! it neither runs Git nor claims to exercise remote encryption or synchronization.

use crate::{config_sync, storage};
use ai_config_sync::{digest, ConfigAdapter, SyncHandle, SyncOptions};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tempfile::TempDir;

#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};
#[cfg(windows)]
use uds_windows::{UnixListener, UnixStream};

const TIMEOUT: Duration = Duration::from_secs(5);
const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const IMPORT_TIME: &str = "2099-01-01T00:00:00.123456789Z";
const CLEAR_TIME: &str = "2099-01-02T00:00:00.123456789Z";

#[derive(Clone, Copy)]
enum Projection {
    Preferences,
    Navigation,
}

struct ApplyGate {
    entered: mpsc::Sender<()>,
    resume: mpsc::Receiver<()>,
}

struct DirectoryAdapter {
    directory: PathBuf,
    mutate: Arc<Mutex<()>>,
    projection: Projection,
    apply_gate: Mutex<Option<ApplyGate>>,
}

impl DirectoryAdapter {
    fn pause_next_apply(&self) -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
        let (entered, ready) = mpsc::channel();
        let (resume, proceed) = mpsc::channel();
        assert!(self
            .apply_gate
            .lock()
            .unwrap()
            .replace(ApplyGate {
                entered,
                resume: proceed,
            })
            .is_none());
        (ready, resume)
    }
}

impl ConfigAdapter for DirectoryAdapter {
    fn read(&self) -> Result<Value, String> {
        let _lock = self.mutate.lock().map_err(|_| "SYNC_CONFIG")?;
        let data = storage::load(&self.directory)?.data.ok_or("SYNC_CONFIG")?;
        match self.projection {
            Projection::Preferences => config_sync::portable(&data),
            Projection::Navigation => config_sync::navigation(&data),
        }
    }

    fn apply(&self, value: Value, expected: &str) -> Result<(), String> {
        // Pause after the SDK snapshot but before production CAS to expose races
        // that a check of the SDK's cached/snapshotted digest alone cannot catch.
        let gate = self.apply_gate.lock().map_err(|_| "SYNC_CONFIG")?.take();
        if let Some(gate) = gate {
            gate.entered.send(()).map_err(|_| "SYNC_CONFIG")?;
            gate.resume
                .recv_timeout(TIMEOUT)
                .map_err(|_| "SYNC_CONFIG")?;
        }
        let _lock = self.mutate.lock().map_err(|_| "SYNC_CONFIG")?;
        match self.projection {
            Projection::Preferences => config_sync::apply(&self.directory, value, expected),
            Projection::Navigation => {
                config_sync::apply_navigation(&self.directory, value, expected)
            }
        }
        .map(|_| ())
    }
}

struct ManagerState {
    items: Vec<Value>,
    operations: Vec<Value>,
    errors: Vec<String>,
}

impl ManagerState {
    fn new() -> Self {
        let items = [("preferences", false, false), ("navigation", true, true)]
            .into_iter()
            .map(|(config_id, enabled, auto_sync)| {
                json!({
                    "id": format!("app:linknest:{config_id}"), "kind": "application",
                    "label": "旧名称", "enabled": enabled, "auto_sync": auto_sync,
                    "application": {
                        "app_id": "linknest", "app_name": "旧应用名", "config_id": config_id,
                        "sync_interface": {"socket_path": "obsolete", "path": "/old"}
                    }
                })
            })
            .collect();
        Self {
            items,
            operations: Vec::new(),
            errors: Vec::new(),
        }
    }

    fn dispatch(&mut self, request: Value) -> Result<Value, String> {
        if request["version"] != 1 || request["token"] != TOKEN {
            return Err("unexpected manager protocol version or fixture token".into());
        }
        let op = &request["op"];
        self.operations.push(op.clone());
        match op["op"].as_str() {
            Some("sync_read") => {}
            Some("sync_register_application") => {
                let registration = &op["request"];
                let item = self
                    .items
                    .iter_mut()
                    .find(|item| {
                        item["application"]["app_id"] == registration["app_id"]
                            && item["application"]["config_id"] == registration["config_id"]
                    })
                    .ok_or("unexpected application registration")?;
                item["label"] = registration["label"].clone();
                item["enabled"] = registration["enabled"].clone();
                item["application"]["app_name"] = registration["app_name"].clone();
                item["application"]["sync_interface"] = registration["sync_interface"].clone();
                // Re-registration retains the manager's existing auto_sync choice.
            }
            Some("sync_set_item_enabled") => {
                let item = self
                    .items
                    .iter_mut()
                    .find(|item| item["id"] == op["id"])
                    .ok_or("unexpected item id")?;
                item["enabled"] = op["enabled"].clone();
            }
            Some("sync_set_application_auto_sync") => {
                if op["app_id"] != "linknest" {
                    return Err("unexpected auto-sync application scope".into());
                }
                for item in &mut self.items {
                    item["auto_sync"] = op["enabled"].clone();
                }
            }
            Some("sync_run_application") => {
                if op["app_id"] != "linknest" {
                    return Err("unexpected manual sync application scope".into());
                }
                // Count the operation and return a view, with no success record:
                // this fixture deliberately does not simulate a Git sync run.
            }
            _ => return Err(format!("unexpected manager operation: {op}")),
        }
        Ok(json!({
            "items": self.items, "policy": {"auto_sync_enabled": true},
            "records": [], "running": false
        }))
    }
}

struct ManagerFixture {
    directory: PathBuf,
    state: Arc<Mutex<ManagerState>>,
    stopped: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    _temporary: TempDir,
}

impl ManagerFixture {
    fn new() -> Self {
        let temporary = tempfile::tempdir().unwrap();
        let directory = temporary_path(&temporary).join("m");
        #[cfg(windows)]
        ai_config_sync::prepare_private_endpoint_directory(&directory).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::create_dir(&directory).unwrap();
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let token = directory.join("agent.token");
        // Windows inherits the new endpoint directory's private, inheritable ACL.
        fs::write(&token, TOKEN).unwrap();
        #[cfg(windows)]
        ai_config_sync::check_private_endpoint(&token).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&token, fs::Permissions::from_mode(0o600)).unwrap();
        }
        let listener = UnixListener::bind(directory.join("agent.sock")).unwrap();
        listener.set_nonblocking(true).unwrap();
        let state = Arc::new(Mutex::new(ManagerState::new()));
        let stopped = Arc::new(AtomicBool::new(false));
        let server_state = state.clone();
        let server_stopped = stopped.clone();
        let worker = thread::spawn(move || {
            while !server_stopped.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        if let Err(error) = serve_manager_request(&mut stream, &server_state) {
                            if !server_stopped.load(Ordering::Acquire) {
                                server_state.lock().unwrap().errors.push(error.to_string());
                            }
                        }
                    }
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        thread::park_timeout(Duration::from_millis(2));
                    }
                    Err(error) => {
                        server_state.lock().unwrap().errors.push(error.to_string());
                        break;
                    }
                }
            }
        });
        Self {
            directory,
            state,
            stopped,
            worker: Some(worker),
            _temporary: temporary,
        }
    }

    fn callback(&self, config_id: &str) -> PathBuf {
        let state = self.state.lock().unwrap();
        let item = state
            .items
            .iter()
            .find(|item| item["application"]["config_id"] == config_id)
            .unwrap();
        assert_eq!(item["application"]["sync_interface"]["path"], "/config");
        PathBuf::from(
            item["application"]["sync_interface"]["socket_path"]
                .as_str()
                .unwrap(),
        )
    }

    fn assert_clean(&self) {
        assert!(!self.worker.as_ref().unwrap().is_finished());
        assert!(self.state.lock().unwrap().errors.is_empty());
    }
}

impl Drop for ManagerFixture {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            worker.thread().unpark();
            let _ = worker.join();
        }
    }
}

fn temporary_path(temporary: &TempDir) -> PathBuf {
    #[cfg(unix)]
    {
        // SDK path validation rejects symlinks, including macOS's /tmp alias.
        temporary.path().canonicalize().unwrap()
    }
    #[cfg(windows)]
    {
        temporary.path().to_owned()
    }
}

fn retry_io<T>(deadline: Instant, mut operation: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    loop {
        if Instant::now() >= deadline {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "fixture I/O deadline",
            ));
        }
        match operation() {
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) =>
            {
                thread::park_timeout(Duration::from_millis(2));
            }
            result => return result,
        }
    }
}

fn write_bytes(stream: &mut UnixStream, mut bytes: &[u8], deadline: Instant) -> io::Result<()> {
    while !bytes.is_empty() {
        let count = retry_io(deadline, || stream.write(bytes))?;
        if count == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        bytes = &bytes[count..];
    }
    Ok(())
}

fn serve_manager_request(stream: &mut UnixStream, state: &Mutex<ManagerState>) -> io::Result<()> {
    stream.set_nonblocking(true)?;
    let deadline = Instant::now() + TIMEOUT;
    let mut request = Vec::new();
    let mut chunk = [0; 4096];
    let end = loop {
        let count = retry_io(deadline, || stream.read(&mut chunk))?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        request.extend_from_slice(&chunk[..count]);
        if request.len() > 64 * 1024 {
            return Err(io::Error::other("manager fixture request too large"));
        }
        if let Some(end) = request.iter().position(|byte| *byte == b'\n') {
            break end;
        }
    };
    let request = serde_json::from_slice(&request[..end])?;
    let mut state = state.lock().unwrap();
    let response = match state.dispatch(request) {
        Ok(data) => json!({"ok": true, "data": data}),
        Err(error) => {
            state.errors.push(error);
            json!({"ok": false, "error": {"code": "AGENT_PROTOCOL"}})
        }
    };
    drop(state);
    let mut response = serde_json::to_vec(&response)?;
    response.push(b'\n');
    write_bytes(stream, &response, deadline)
}

fn http(path: &Path, method: &str, body: Option<Value>) -> (u16, Value) {
    let body = body
        .map(|body| serde_json::to_vec(&body).unwrap())
        .unwrap_or_default();
    let mut stream = UnixStream::connect(path).unwrap();
    stream.set_nonblocking(true).unwrap();
    let deadline = Instant::now() + TIMEOUT;
    let header = format!(
        "{method} /config HTTP/1.1\r\nHost: fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    write_bytes(&mut stream, header.as_bytes(), deadline).unwrap();
    write_bytes(&mut stream, &body, deadline).unwrap();
    let mut received = Vec::new();
    let mut chunk = [0; 4096];
    let end = loop {
        let count = retry_io(deadline, || stream.read(&mut chunk)).unwrap();
        assert_ne!(count, 0, "callback closed before HTTP headers");
        received.extend_from_slice(&chunk[..count]);
        if let Some(end) = received.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            break end + 4;
        }
        assert!(received.len() <= 16 * 1024, "callback headers too large");
    };
    let header = std::str::from_utf8(&received[..end - 4]).unwrap();
    let mut lines = header.split("\r\n");
    let status = lines
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    let length: usize = lines
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .expect("callback must delimit its body with Content-Length")
        .1
        .trim()
        .parse()
        .unwrap();
    assert!(length <= 2 * 1024 * 1024);
    while received.len() < end + length {
        let count = retry_io(deadline, || stream.read(&mut chunk)).unwrap();
        assert_ne!(count, 0, "callback closed before Content-Length bytes");
        received.extend_from_slice(&chunk[..count]);
    }
    assert_eq!(received.len(), end + length);
    let body = if length == 0 {
        Value::Null
    } else {
        serde_json::from_slice(&received[end..]).unwrap()
    };
    (status, body)
}

struct Snapshot {
    value: Value,
    updated_at: String,
}

fn get_config(callback: &Path) -> Snapshot {
    let (status, envelope) = http(callback, "GET", None);
    assert_eq!(status, 200, "{envelope}");
    let bytes = STANDARD
        .decode(envelope["content"].as_str().unwrap())
        .unwrap();
    let updated_at = envelope["updated_at"].as_str().unwrap().to_owned();
    chrono::DateTime::parse_from_rfc3339(&updated_at).unwrap();
    Snapshot {
        value: serde_json::from_slice(&bytes).unwrap(),
        updated_at,
    }
}

fn put_config(callback: &Path, value: &Value, timestamp: &str, expected: &str) -> (u16, Value) {
    http(
        callback,
        "PUT",
        Some(json!({
            "content": STANDARD.encode(serde_json::to_vec(value).unwrap()),
            "updated_at": timestamp, "expected_sha256": expected
        })),
    )
}

fn assert_imported(handle: &SyncHandle, callback: &Path, value: &Value, timestamp: &str) {
    let imported = get_config(callback);
    assert_eq!(imported.value, *value);
    assert_eq!(imported.updated_at, timestamp);
    handle.local_changed().unwrap();
    let observed = get_config(callback);
    assert_eq!(observed.value, *value);
    assert_eq!(
        observed.updated_at, timestamp,
        "import must not echo as a local edit"
    );
}

fn rich_document() -> Value {
    let mut data = crate::model::fixture();
    let mut category = data["categories"][0].clone();
    category["id"] = json!("cat-a");
    category["name"] = json!("资料");
    data["categories"].as_array_mut().unwrap().push(category);
    let mut group = data["groups"][0].clone();
    group["id"] = json!("group-a");
    group["categoryId"] = json!("cat-a");
    group["name"] = json!("文档");
    data["groups"].as_array_mut().unwrap().push(group);
    data["websites"][0]["tags"] = json!(["工作", "常用"]);
    data["websites"][0]["favorite"] = json!(true);
    data["websites"][0]["visitCount"] = json!(17);
    data["websites"][0]["lastVisitedAt"] = json!("2026-06-01T12:34:56.000Z");
    let mut website = data["websites"][0].clone();
    website["id"] = json!("site-a");
    website["groupId"] = json!("group-a");
    website["title"] = json!("本地文档");
    website["url"] = json!("https://docs.example.test/guide");
    website["tags"] = json!(["参考", "中文"]);
    website["favorite"] = json!(false);
    data["websites"].as_array_mut().unwrap().push(website);
    data["settings"]["autoStart"] = json!(true);
    data["settings"]["toggleShortcut"] = json!("Ctrl+Shift+L");
    data["settings"]["futureLocalPreference"] = json!({"device": "fixture", "enabled": true});
    data
}

struct Fixture {
    // Drop the SDK owners before stopping the manager or removing application data.
    preferences: SyncHandle,
    navigation: SyncHandle,
    navigation_adapter: Arc<DirectoryAdapter>,
    manager: ManagerFixture,
    directory: PathBuf,
    mutate: Arc<Mutex<()>>,
    _temporary: TempDir,
}

impl Fixture {
    fn new() -> Self {
        let manager = ManagerFixture::new();
        let temporary = tempfile::tempdir().unwrap();
        let directory = temporary_path(&temporary);
        let mutate = Arc::new(Mutex::new(()));
        {
            let _lock = mutate.lock().unwrap();
            storage::save(&directory, rich_document()).unwrap();
        }
        let adapter = |projection| {
            Arc::new(DirectoryAdapter {
                directory: directory.clone(),
                mutate: mutate.clone(),
                projection,
                apply_gate: Mutex::new(None),
            })
        };
        let options = |config_id: &str, label: &str| SyncOptions {
            app_id: "linknest".into(),
            app_name: "我的导航".into(),
            config_id: config_id.into(),
            label: label.into(),
            state_dir: directory.clone(),
        };
        let preferences = ai_config_sync::start_with_manager_directory(
            options("preferences", "偏好设置"),
            adapter(Projection::Preferences),
            &manager.directory,
        )
        .unwrap();
        let navigation_adapter = adapter(Projection::Navigation);
        let navigation = ai_config_sync::start_with_manager_directory(
            options("navigation", "导航数据"),
            navigation_adapter.clone(),
            &manager.directory,
        )
        .unwrap();
        assert_eq!(preferences.status().unwrap()["registered"], true);
        assert_eq!(navigation.status().unwrap()["registered"], true);
        Self {
            preferences,
            navigation,
            navigation_adapter,
            manager,
            directory,
            mutate,
            _temporary: temporary,
        }
    }

    fn document(&self) -> Value {
        let _lock = self.mutate.lock().unwrap();
        storage::load(&self.directory).unwrap().data.unwrap()
    }

    fn edit(&self, edit: impl FnOnce(&mut Value)) -> Value {
        let _lock = self.mutate.lock().unwrap();
        let mut data = storage::load(&self.directory).unwrap().data.unwrap();
        edit(&mut data);
        storage::save(&self.directory, data).unwrap();
        storage::load(&self.directory).unwrap().data.unwrap()
    }
}

fn keys(value: &Value) -> Vec<&str> {
    let mut keys: Vec<_> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    keys
}

#[test]
fn dual_registration_exports_and_application_operation_scope() {
    let fixture = Fixture::new();
    let preferences = fixture.preferences.status().unwrap();
    let navigation = fixture.navigation.status().unwrap();
    assert_eq!(
        (
            preferences["enabled"].clone(),
            preferences["auto_sync"].clone()
        ),
        (json!(false), json!(false))
    );
    assert_eq!(
        (
            navigation["enabled"].clone(),
            navigation["auto_sync"].clone()
        ),
        (json!(true), json!(true))
    );
    {
        let manager = fixture.manager.state.lock().unwrap();
        let registrations: Vec<_> = manager
            .operations
            .iter()
            .filter(|op| op["op"] == "sync_register_application")
            .map(|op| &op["request"])
            .collect();
        assert_eq!(registrations.len(), 2);
        for request in registrations {
            assert_eq!(request["app_id"], "linknest");
            assert_eq!(request["app_name"], "我的导航");
            assert_eq!(request["sync_interface"]["path"], "/config");
            assert!(request.get("auto_sync").is_none());
            match request["config_id"].as_str().unwrap() {
                "preferences" => {
                    assert_eq!(request["label"], "偏好设置");
                    assert_eq!(request["enabled"], false);
                }
                "navigation" => {
                    assert_eq!(request["label"], "导航数据");
                    assert_eq!(request["enabled"], true);
                }
                other => panic!("unexpected config id {other}"),
            }
        }
    }
    let preferences_callback = fixture.manager.callback("preferences");
    let navigation_callback = fixture.manager.callback("navigation");
    assert_ne!(preferences_callback, navigation_callback);
    let preferences = get_config(&preferences_callback);
    let navigation = get_config(&navigation_callback);
    assert_eq!(
        keys(&preferences.value),
        [
            "closeToTray",
            "confirmBeforeDelete",
            "density",
            "silentStart",
            "theme",
            "view"
        ]
    );
    assert_eq!(
        preferences.value,
        json!({
            "theme": "system", "view": "grid", "density": "comfortable",
            "confirmBeforeDelete": true, "silentStart": false, "closeToTray": false
        })
    );
    assert_eq!(
        keys(&navigation.value),
        ["categories", "groups", "schemaVersion", "websites"]
    );
    assert_eq!(navigation.value["schemaVersion"], 1);
    let document = fixture.document();
    for key in ["categories", "groups", "websites"] {
        // Deliberately non-lexical IDs make accidental array sorting observable.
        assert_eq!(
            navigation.value[key], document[key],
            "lost graph data/order: {key}"
        );
    }
    assert!(preferences.value.get("settings").is_none());
    assert!(navigation.value.get("settings").is_none());

    let status = fixture.navigation.sync_now().unwrap();
    assert!(status["last_synced_at"].is_null());
    fixture.navigation.set_auto_sync(false).unwrap();
    assert_eq!(fixture.preferences.status().unwrap()["auto_sync"], false);
    assert_eq!(fixture.navigation.status().unwrap()["auto_sync"], false);
    fixture.navigation.set_auto_sync(true).unwrap();
    assert_eq!(fixture.preferences.status().unwrap()["auto_sync"], true);
    assert_eq!(fixture.navigation.status().unwrap()["auto_sync"], true);
    fixture.navigation.set_enabled(false).unwrap();
    assert_eq!(fixture.navigation.status().unwrap()["enabled"], false);
    fixture.navigation.set_enabled(true).unwrap();
    assert_eq!(fixture.navigation.status().unwrap()["enabled"], true);
    assert_eq!(fixture.preferences.status().unwrap()["enabled"], false);
    {
        let manager = fixture.manager.state.lock().unwrap();
        let runs: Vec<_> = manager
            .operations
            .iter()
            .filter(|op| op["op"] == "sync_run_application")
            .collect();
        assert_eq!(
            runs,
            [&json!({"op": "sync_run_application", "app_id": "linknest"})]
        );
        for op in &manager.operations {
            if op["op"] == "sync_set_item_enabled" {
                assert_eq!(op["id"], "app:linknest:navigation");
            }
            assert_ne!(
                op["op"], "sync_run",
                "manual sync must have application scope"
            );
        }
    }
    fixture.manager.assert_clean();
}

#[test]
fn http_import_replaces_or_clears_navigation_and_retains_local_settings_and_timestamp() {
    let fixture = Fixture::new();
    let preferences_callback = fixture.manager.callback("preferences");
    let navigation_callback = fixture.manager.callback("navigation");
    let original = fixture.document();
    let preferences = get_config(&preferences_callback);
    let mut imported_preferences = preferences.value.clone();
    imported_preferences["theme"] = json!("dark");
    imported_preferences["view"] = json!("list");
    imported_preferences["silentStart"] = json!(true);
    let (status, response) = put_config(
        &preferences_callback,
        &imported_preferences,
        IMPORT_TIME,
        &digest(&preferences.value).unwrap(),
    );
    assert!(matches!(status, 200 | 204), "{status}: {response}");
    let settings = fixture.document()["settings"].clone();
    for key in ["autoStart", "toggleShortcut", "futureLocalPreference"] {
        assert_eq!(settings[key], original["settings"][key]);
    }
    assert_imported(
        &fixture.preferences,
        &preferences_callback,
        &imported_preferences,
        IMPORT_TIME,
    );

    let navigation = get_config(&navigation_callback);
    assert!(
        chrono::DateTime::parse_from_rfc3339(IMPORT_TIME).unwrap()
            > chrono::DateTime::parse_from_rfc3339(&navigation.updated_at).unwrap()
    );
    let mut remote = navigation.value.clone();
    remote["categories"].as_array_mut().unwrap().reverse();
    remote["groups"].as_array_mut().unwrap().reverse();
    remote["websites"].as_array_mut().unwrap().remove(0);
    remote["websites"][0]["title"] = json!("远端保留的网站");
    remote["websites"][0]["tags"] = json!(["远端", "收藏"]);
    remote["websites"][0]["favorite"] = json!(true);
    let (status, response) = put_config(
        &navigation_callback,
        &remote,
        IMPORT_TIME,
        &digest(&navigation.value).unwrap(),
    );
    assert!(matches!(status, 200 | 204), "{status}: {response}");
    let saved = fixture.document();
    assert_eq!(saved["settings"], settings);
    assert_eq!(saved["websites"].as_array().unwrap().len(), 1);
    for key in ["categories", "groups", "websites"] {
        assert_eq!(saved[key], remote[key]);
    }
    assert_imported(
        &fixture.navigation,
        &navigation_callback,
        &remote,
        IMPORT_TIME,
    );

    let empty = json!({"schemaVersion": 1, "categories": [], "groups": [], "websites": []});
    let (status, response) = put_config(
        &navigation_callback,
        &empty,
        CLEAR_TIME,
        &digest(&remote).unwrap(),
    );
    assert!(matches!(status, 200 | 204), "{status}: {response}");
    let saved = fixture.document();
    assert_eq!(saved["settings"], settings);
    for key in ["categories", "groups", "websites"] {
        assert_eq!(saved[key], json!([]), "remote deletion must delete {key}");
    }
    assert_imported(
        &fixture.navigation,
        &navigation_callback,
        &empty,
        CLEAR_TIME,
    );
    assert_imported(
        &fixture.preferences,
        &preferences_callback,
        &imported_preferences,
        IMPORT_TIME,
    );
    assert!(!fixture
        .manager
        .state
        .lock()
        .unwrap()
        .operations
        .iter()
        .any(|op| op["op"] == "sync_run_application"));
    fixture.manager.assert_clean();
}

#[test]
fn http_import_validates_the_model_and_rechecks_cas_after_the_sdk_snapshot() {
    let fixture = Fixture::new();
    let callback = fixture.manager.callback("navigation");
    let original = fixture.document();
    let before = get_config(&callback);
    let mut orphan = before.value.clone();
    orphan["groups"][0]["categoryId"] = json!("missing-category");
    let mut duplicate = before.value.clone();
    duplicate["websites"][1]["id"] = duplicate["websites"][0]["id"].clone();
    let mut unsafe_url = before.value.clone();
    unsafe_url["websites"][0]["url"] = json!("javascript:alert(1)");
    let mut unsupported_schema = before.value.clone();
    unsupported_schema["schemaVersion"] = json!(2);
    for invalid in [orphan, duplicate, unsafe_url, unsupported_schema] {
        let (status, response) = put_config(
            &callback,
            &invalid,
            IMPORT_TIME,
            &digest(&before.value).unwrap(),
        );
        assert!(
            matches!(status, 400 | 422 | 500),
            "invalid graph accepted or misclassified: {status}: {response}"
        );
        assert_eq!(fixture.document(), original);
        let unchanged = get_config(&callback);
        assert_eq!(unchanged.value, before.value);
        assert_eq!(unchanged.updated_at, before.updated_at);
    }

    // A local save without local_changed must already invalidate the old digest.
    let locally_edited = fixture.edit(|data| {
        data["websites"][0]["title"] = json!("本机尚未通知 SDK 的修改");
    });
    let (status, response) = put_config(
        &callback,
        &before.value,
        IMPORT_TIME,
        &digest(&before.value).unwrap(),
    );
    assert_eq!(status, 409, "{response}");
    assert_eq!(response["error_code"], "SYNC_LOCAL_CHANGED");
    assert_eq!(fixture.document(), locally_edited);

    // Now change disk only after the SDK has checked its own snapshot. A 409
    // here specifically requires apply_navigation's CAS under the mutation lock.
    let before_race = get_config(&callback);
    let (entered, resume) = fixture.navigation_adapter.pause_next_apply();
    let request_callback = callback.clone();
    let mut incoming = before_race.value.clone();
    incoming["websites"][0]["title"] = json!("不应覆盖并发修改的远端值");
    let expected = digest(&before_race.value).unwrap();
    let request =
        thread::spawn(move || put_config(&request_callback, &incoming, IMPORT_TIME, &expected));
    entered
        .recv_timeout(TIMEOUT)
        .expect("SDK never reached production adapter apply");
    let raced = fixture.edit(|data| {
        data["websites"][0]["title"] = json!("CAS 检查期间的本机修改");
        data["settings"]["futureLocalPreference"]["device"] = json!("concurrent-save");
    });
    resume.send(()).unwrap();
    let (status, response) = request.join().unwrap();
    assert_eq!(status, 409, "{response}");
    assert_eq!(response["error_code"], "SYNC_LOCAL_CHANGED");
    assert_eq!(fixture.document(), raced);
    fixture.navigation.local_changed().unwrap();
    let after = get_config(&callback);
    assert_eq!(after.value["websites"], raced["websites"]);
    assert_ne!(after.updated_at, IMPORT_TIME);
    fixture.manager.assert_clean();
}
