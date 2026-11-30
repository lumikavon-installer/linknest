use ai_config_sync::{ConfigAdapter, SyncHandle, SyncOptions};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

pub struct Bridge {
    handles: Mutex<Handles>,
    status: Mutex<Value>,
}

#[derive(Clone)]
struct Handles {
    preferences: Result<SyncHandle, String>,
    navigation: Result<SyncHandle, String>,
}

#[derive(Clone, Copy)]
enum Content {
    Preferences,
    Navigation,
}

struct Adapter {
    app: AppHandle,
    content: Content,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preferences {
    theme: String,
    view: String,
    density: String,
    confirm_before_delete: bool,
    silent_start: bool,
    close_to_tray: bool,
}
pub fn portable(data: &Value) -> Result<Value, String> {
    let settings = &data["settings"];
    let value = json!({"theme":settings["theme"], "view":settings["view"], "density":settings["density"], "confirmBeforeDelete":settings["confirmBeforeDelete"], "silentStart":settings["silentStart"], "closeToTray":settings["closeToTray"]});
    validate(value)
}
fn validate(value: Value) -> Result<Value, String> {
    let p: Preferences = serde_json::from_value(value).map_err(|_| "SYNC_CONFIG")?;
    if !["light", "dark", "system"].contains(&p.theme.as_str())
        || !["grid", "list"].contains(&p.view.as_str())
        || !["comfortable", "compact"].contains(&p.density.as_str())
    {
        return Err("SYNC_CONFIG".into());
    }
    serde_json::to_value(p).map_err(|_| "SYNC_CONFIG".into())
}
pub fn apply(directory: &std::path::Path, value: Value, expected: &str) -> Result<Value, String> {
    let value = validate(value)?;
    let mut data = crate::storage::load(directory)
        .map_err(|_| "SYNC_CONFIG")?
        .data
        .unwrap_or_else(default_document);
    if ai_config_sync::digest(&portable(&data)?)? != expected {
        return Err("SYNC_LOCAL_CHANGED".into());
    }
    for (key, value) in value.as_object().unwrap() {
        data["settings"][key] = value.clone();
    }
    crate::storage::save(directory, data.clone()).map_err(|_| "SYNC_CONFIG")?;
    Ok(data)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Navigation {
    schema_version: u32,
    categories: Vec<Value>,
    groups: Vec<Value>,
    websites: Vec<Value>,
}

fn validate_navigation(value: Value) -> Result<Value, String> {
    let snapshot: Navigation = serde_json::from_value(value).map_err(|_| "SYNC_CONFIG")?;
    let mut document = serde_json::to_value(snapshot).map_err(|_| "SYNC_CONFIG")?;
    document["settings"] = default_document()["settings"].clone();
    let mut clean = crate::model::validate(document).map_err(|_| "SYNC_CONFIG")?;
    clean
        .as_object_mut()
        .ok_or("SYNC_CONFIG")?
        .remove("settings");
    Ok(clean)
}

pub(crate) fn navigation(data: &Value) -> Result<Value, String> {
    validate_navigation(json!({
        "schemaVersion":data["schemaVersion"], "categories":data["categories"],
        "groups":data["groups"], "websites":data["websites"],
    }))
}

pub(crate) fn apply_navigation(
    directory: &std::path::Path,
    value: Value,
    expected: &str,
) -> Result<Value, String> {
    let value = validate_navigation(value)?;
    let mut current = crate::storage::load(directory)
        .map_err(|_| "SYNC_CONFIG")?
        .data
        .unwrap_or_else(default_document);
    if ai_config_sync::digest(&navigation(&current)?)? != expected {
        return Err("SYNC_LOCAL_CHANGED".into());
    }
    for key in ["categories", "groups", "websites"] {
        current[key] = value[key].clone();
    }
    crate::storage::save(directory, current.clone()).map_err(|_| "SYNC_CONFIG")?;
    Ok(current)
}

impl ConfigAdapter for Adapter {
    fn read(&self) -> Result<Value, String> {
        let state = self.app.state::<crate::StorageState>();
        let _lock = state.inner.lock().map_err(|_| "SYNC_CONFIG")?;
        let data = crate::storage::load(&crate::directory(&self.app).map_err(|_| "SYNC_CONFIG")?)
            .map_err(|_| "SYNC_CONFIG")?
            .data
            .unwrap_or_else(default_document);
        match self.content {
            Content::Preferences => portable(&data),
            Content::Navigation => navigation(&data),
        }
    }
    fn apply(&self, value: Value, expected: &str) -> Result<(), String> {
        let state = self.app.state::<crate::StorageState>();
        let _lock = state.inner.lock().map_err(|_| "SYNC_CONFIG")?;
        let directory = crate::directory(&self.app).map_err(|_| "SYNC_CONFIG")?;
        let event = match self.content {
            Content::Preferences => {
                apply(&directory, value, expected)?;
                "linknest://settings-changed"
            }
            Content::Navigation => {
                apply_navigation(&directory, value, expected)?;
                "linknest://data-changed"
            }
        };
        drop(_lock);
        let _ = self.app.emit(event, ());
        Ok(())
    }

    fn initial_updated_at(&self) -> Option<String> {
        if !matches!(self.content, Content::Navigation) {
            return None;
        }
        let data = self.read().ok()?;
        if ["categories", "groups", "websites"]
            .iter()
            .all(|key| data[*key].as_array().is_some_and(Vec::is_empty))
        {
            return None;
        }
        let modified = std::fs::metadata(
            crate::directory(&self.app)
                .ok()?
                .join(crate::storage::DATA_FILENAME),
        )
        .ok()?
        .modified()
        .ok()?;
        Some(chrono::DateTime::<chrono::Utc>::from(modified).to_rfc3339())
    }
}
fn default_document() -> Value {
    json!({"schemaVersion":1,"categories":[],"groups":[],"websites":[],"settings":{"theme":"light","view":"grid","density":"comfortable","confirmBeforeDelete":true,"autoStart":false,"silentStart":false,"closeToTray":false,"toggleShortcut":"Alt+Shift+B"}})
}
fn connect(app: &AppHandle, content: Content) -> Result<SyncHandle, String> {
    crate::directory(app)
        .map_err(|_| "SYNC_CONFIG".to_string())
        .and_then(|directory| {
            let (config_id, label) = match content {
                Content::Preferences => ("preferences", "偏好设置"),
                Content::Navigation => ("navigation", "分类、分组与网站"),
            };
            let options = SyncOptions {
                app_id: "linknest".into(),
                app_name: "我的导航".into(),
                config_id: config_id.into(),
                label: label.into(),
                state_dir: directory,
            };
            let adapter = Arc::new(Adapter {
                app: app.clone(),
                content,
            });
            match std::env::var_os("LINKNEST_SYNC_MANAGER_DIR") {
                Some(directory) => ai_config_sync::start_with_manager_directory(
                    options,
                    adapter,
                    std::path::Path::new(&directory),
                ),
                None => ai_config_sync::start(options, adapter),
            }
        })
}

fn unavailable(code: &str) -> Value {
    json!({"registered":false, "enabled":false, "auto_sync":false,
        "manager_auto_sync":false, "running":false, "last_synced_at":null, "error_code":code})
}

pub fn start(app: &AppHandle) {
    app.manage(Bridge {
        handles: Mutex::new(Handles {
            preferences: connect(app, Content::Preferences),
            navigation: connect(app, Content::Navigation),
        }),
        status: Mutex::new(json!({
            "registered":false, "enabled":false, "auto_sync":false,
            "manager_auto_sync":false, "running":false, "last_synced_at":null,
            "error_code":"AGENT_UNAVAILABLE", "manager_running":false,
            "connection_error":null, "checked_at":null, "endpoint":null,
            "navigation":unavailable("AGENT_UNAVAILABLE"),
        })),
    });
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(status) = execute(&app, "status", None) {
            let _ = app.emit("linknest://sync-status", status);
        }
    });
}
pub fn local_changed(app: &AppHandle) {
    if let Some(state) = app.try_state::<Bridge>() {
        let handles = state.handles.lock().ok().map(|handles| handles.clone());
        if let Some(handles) = handles {
            for sync in [handles.preferences, handles.navigation]
                .into_iter()
                .flatten()
            {
                let _ = sync.local_changed();
            }
        }
    }
}
pub fn stop(app: &AppHandle) {
    if let Some(state) = app.try_state::<Bridge>() {
        if let Ok(mut handles) = state.handles.lock() {
            handles.preferences = Err("SYNC_CONFIG".into());
            handles.navigation = Err("SYNC_CONFIG".into());
        }
    }
}
#[tauri::command]
pub async fn config_sync(
    app: AppHandle,
    action: String,
    enabled: Option<bool>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || execute(&app, &action, enabled))
        .await
        .map_err(|_| "SYNC_CONFIG".to_string())?
}

pub(crate) fn execute(
    app: &AppHandle,
    action: &str,
    enabled: Option<bool>,
) -> Result<Value, String> {
    let connection = match std::env::var_os("LINKNEST_SYNC_MANAGER_DIR") {
        Some(directory) => {
            ai_config_sync::manager_status_with_directory(std::path::Path::new(&directory))
        }
        None => ai_config_sync::manager_status(),
    };
    let state = app.state::<Bridge>();
    let handles = {
        let mut handles = state.handles.lock().map_err(|_| "SYNC_CONFIG")?;
        if action == "reconnect" {
            if handles.preferences.is_err() {
                handles.preferences = connect(app, Content::Preferences);
            }
            if handles.navigation.is_err() {
                handles.navigation = connect(app, Content::Navigation);
            }
        }
        handles.clone()
    };
    fn status(sync: &Result<SyncHandle, String>) -> Value {
        match sync {
            Ok(sync) => sync.status().unwrap_or_else(|code| unavailable(&code)),
            Err(code) => unavailable(code),
        }
    }
    // Both items must be registered before any application-scoped operation.
    let mut preferences = status(&handles.preferences);
    let mut navigation_status = status(&handles.navigation);
    let application = || {
        handles
            .preferences
            .as_ref()
            .or(handles.navigation.as_ref())
            .cloned()
    };
    match action {
        "status" | "reconnect" => {}
        "enable" => {
            handles
                .preferences
                .as_ref()
                .map_err(Clone::clone)?
                .set_enabled(enabled.ok_or("SYNC_CONFIG")?)?;
        }
        "navigation-enable" => {
            handles
                .navigation
                .as_ref()
                .map_err(Clone::clone)?
                .set_enabled(enabled.ok_or("SYNC_CONFIG")?)?;
        }
        "run" => {
            application()?.sync_now()?;
        }
        "auto" => {
            application()?.set_auto_sync(enabled.ok_or("SYNC_CONFIG")?)?;
        }
        _ => return Err("SYNC_CONFIG".into()),
    }
    if !matches!(action, "status" | "reconnect") {
        preferences = status(&handles.preferences);
        navigation_status = status(&handles.navigation);
    }
    if let Ok(data) = (Adapter {
        app: app.clone(),
        content: Content::Navigation,
    })
    .read()
    {
        if ai_config_sync::digest(&data).is_err_and(|code| code == "SYNC_FILE_TOO_LARGE") {
            navigation_status["error_code"] = json!("SYNC_FILE_TOO_LARGE");
        }
    }
    let mut status = preferences;
    status["navigation"] = navigation_status;
    status
        .as_object_mut()
        .ok_or("SYNC_CONFIG")?
        .extend(connection.as_object().ok_or("SYNC_CONFIG")?.clone());
    *state.status.lock().map_err(|_| "SYNC_CONFIG")? = status.clone();
    Ok(status)
}

pub(crate) fn cached_status(app: &AppHandle) -> Result<Value, String> {
    app.state::<Bridge>()
        .status
        .lock()
        .map(|status| status.clone())
        .map_err(|_| "SYNC_CONFIG".into())
}

#[cfg(test)]
#[path = "sync_integration_tests.rs"]
mod integration_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cas_validation_and_local_fields() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = crate::model::fixture();
        data["settings"]["autoStart"] = json!(true);
        data["settings"]["futureLocalPreference"] = json!("preserved");
        crate::storage::save(dir.path(), data.clone()).unwrap();
        let current = crate::storage::load(dir.path()).unwrap().data.unwrap();
        let mut value = portable(&current).unwrap();
        let digest = ai_config_sync::digest(&value).unwrap();
        value["theme"] = json!("dark");
        let saved = apply(dir.path(), value.clone(), &digest).unwrap();
        assert_eq!(saved["websites"], data["websites"]);
        assert_eq!(saved["settings"]["autoStart"], true);
        assert_eq!(saved["settings"]["futureLocalPreference"], "preserved");
        let revision = ai_config_sync::digest(&current).unwrap();
        assert_eq!(
            crate::storage::save_revision(dir.path(), current, &revision).unwrap_err(),
            "SYNC_LOCAL_CHANGED"
        );
        assert_eq!(
            apply(dir.path(), value.clone(), &digest).unwrap_err(),
            "SYNC_LOCAL_CHANGED"
        );
        value["autoStart"] = json!(false);
        assert_eq!(
            apply(
                dir.path(),
                value,
                &ai_config_sync::digest(&portable(&saved).unwrap()).unwrap()
            )
            .unwrap_err(),
            "SYNC_CONFIG"
        );
        assert_eq!(
            crate::storage::load(dir.path()).unwrap().data.unwrap(),
            saved
        );
    }

    #[test]
    fn navigation_applies_the_complete_tree_without_changing_local_settings() {
        let directory = tempfile::tempdir().unwrap();
        let mut data = crate::model::fixture();
        data["settings"]["autoStart"] = json!(true);
        data["settings"]["toggleShortcut"] = json!("Alt+Shift+N");
        data["settings"]["futureLocalPreference"] = json!("keep");
        crate::storage::save(directory.path(), data.clone()).unwrap();
        let snapshot = navigation(&data).unwrap();
        assert!(snapshot.get("settings").is_none());
        let expected = ai_config_sync::digest(&snapshot).unwrap();
        let empty = navigation(&default_document()).unwrap();
        let saved = apply_navigation(directory.path(), empty, &expected).unwrap();
        assert_eq!(saved["categories"], json!([]));
        assert_eq!(saved["groups"], json!([]));
        assert_eq!(saved["websites"], json!([]));
        assert_eq!(saved["settings"], data["settings"]);
        assert_eq!(
            crate::storage::load(directory.path())
                .unwrap()
                .data
                .unwrap(),
            saved
        );
    }

    #[test]
    fn navigation_rejects_invalid_graphs_and_stale_edits_but_keeps_new_preferences() {
        let directory = tempfile::tempdir().unwrap();
        let data = crate::model::fixture();
        crate::storage::save(directory.path(), data.clone()).unwrap();
        let snapshot = navigation(&data).unwrap();
        let expected = ai_config_sync::digest(&snapshot).unwrap();
        let mut invalid = snapshot.clone();
        invalid["groups"] = json!([]);
        assert_eq!(
            apply_navigation(directory.path(), invalid, &expected).unwrap_err(),
            "SYNC_CONFIG"
        );
        let mut invalid = snapshot.clone();
        invalid["settings"] = json!({"autoStart":true});
        assert_eq!(
            apply_navigation(directory.path(), invalid, &expected).unwrap_err(),
            "SYNC_CONFIG"
        );
        let mut edited = data.clone();
        edited["websites"][0]["title"] = json!("本机编辑");
        crate::storage::save(directory.path(), edited.clone()).unwrap();
        assert_eq!(
            apply_navigation(directory.path(), snapshot.clone(), &expected).unwrap_err(),
            "SYNC_LOCAL_CHANGED"
        );
        assert_eq!(
            crate::storage::load(directory.path())
                .unwrap()
                .data
                .unwrap(),
            edited
        );

        let mut preferences_only = data.clone();
        preferences_only["settings"]["theme"] = json!("dark");
        crate::storage::save(directory.path(), preferences_only.clone()).unwrap();
        let mut incoming = snapshot;
        incoming["websites"][0]["description"] = json!("来自同步");
        let saved = apply_navigation(directory.path(), incoming, &expected).unwrap();
        assert_eq!(saved["settings"], preferences_only["settings"]);
        assert_eq!(saved["websites"][0]["description"], "来自同步");
    }

    #[test]
    fn navigation_sync_does_not_truncate_large_local_collections() {
        let mut document = crate::model::fixture();
        let website = document["websites"][0].clone();
        document["websites"] = Value::Array(
            (0..1_200)
                .map(|index| {
                    let mut item = website.clone();
                    item["id"] = json!(format!("large-{index}"));
                    item["description"] = json!("x".repeat(1_000));
                    item
                })
                .collect(),
        );
        let snapshot = navigation(&document).unwrap();
        assert_eq!(snapshot["websites"].as_array().unwrap().len(), 1_200);
        assert_eq!(
            ai_config_sync::digest(&snapshot).unwrap_err(),
            "SYNC_FILE_TOO_LARGE"
        );
    }
}
