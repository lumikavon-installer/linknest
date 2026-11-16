use ai_config_sync::{ConfigAdapter, SyncHandle, SyncOptions};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

pub struct Bridge {
    handle: Mutex<Result<SyncHandle, String>>,
    status: Mutex<Value>,
}
struct Adapter(AppHandle);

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
impl ConfigAdapter for Adapter {
    fn read(&self) -> Result<Value, String> {
        let state = self.0.state::<crate::StorageState>();
        let _lock = state.inner.lock().map_err(|_| "SYNC_CONFIG")?;
        let data = crate::storage::load(&crate::directory(&self.0).map_err(|_| "SYNC_CONFIG")?)
            .map_err(|_| "SYNC_CONFIG")?
            .data
            .unwrap_or_else(default_document);
        portable(&data)
    }
    fn apply(&self, value: Value, expected: &str) -> Result<(), String> {
        let state = self.0.state::<crate::StorageState>();
        let _lock = state.inner.lock().map_err(|_| "SYNC_CONFIG")?;
        apply(
            &crate::directory(&self.0).map_err(|_| "SYNC_CONFIG")?,
            value,
            expected,
        )?;
        let _ = self.0.emit("linknest://settings-changed", ());
        Ok(())
    }
}
fn default_document() -> Value {
    json!({"schemaVersion":1,"categories":[],"groups":[],"websites":[],"settings":{"theme":"light","view":"grid","density":"comfortable","confirmBeforeDelete":true,"autoStart":false,"silentStart":false,"closeToTray":false,"toggleShortcut":"Alt+Shift+B"}})
}
fn connect(app: &AppHandle) -> Result<SyncHandle, String> {
    crate::directory(app)
        .map_err(|_| "SYNC_CONFIG".to_string())
        .and_then(|directory| {
            ai_config_sync::start(
                SyncOptions {
                    app_id: "linknest".into(),
                    app_name: "LinkNest".into(),
                    config_id: "preferences".into(),
                    label: "偏好设置".into(),
                    state_dir: directory,
                },
                Arc::new(Adapter(app.clone())),
            )
        })
}
pub fn start(app: &AppHandle) {
    app.manage(Bridge {
        handle: Mutex::new(connect(app)),
        status: Mutex::new(json!({
            "registered":false, "enabled":false, "auto_sync":false,
            "manager_auto_sync":false, "running":false, "last_synced_at":null,
            "error_code":"AGENT_UNAVAILABLE", "manager_running":false,
            "connection_error":null, "checked_at":null, "endpoint":null,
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
        let sync = state
            .handle
            .lock()
            .ok()
            .and_then(|s| s.as_ref().ok().cloned());
        if let Some(sync) = sync {
            let _ = sync.local_changed();
        }
    }
}
pub fn stop(app: &AppHandle) {
    if let Some(state) = app.try_state::<Bridge>() {
        if let Ok(mut sync) = state.handle.lock() {
            *sync = Err("SYNC_CONFIG".into());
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
    let connection = ai_config_sync::manager_status();
    let state = app.state::<Bridge>();
    let sync = {
        let mut bridge = state.handle.lock().map_err(|_| "SYNC_CONFIG")?;
        if action == "reconnect" && bridge.is_err() {
            *bridge = connect(app);
        }
        bridge.clone()
    };
    let mut status = match sync {
        Ok(sync) => match action {
            "status" | "reconnect" => sync.status()?,
            "run" => sync.sync_now()?,
            "enable" => sync.set_enabled(enabled.ok_or("SYNC_CONFIG")?)?,
            "auto" => sync.set_auto_sync(enabled.ok_or("SYNC_CONFIG")?)?,
            _ => return Err("SYNC_CONFIG".into()),
        },
        Err(code) if matches!(action, "status" | "reconnect") => json!({
            "registered":false, "enabled":false, "auto_sync":false,
            "manager_auto_sync":false, "running":false,
            "last_synced_at":null, "error_code":code,
        }),
        Err(code) => return Err(code),
    };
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
}
