use super::*;
use std::{
    io::{BufRead, BufReader},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
};

struct Preferences;
impl ConfigAdapter for Preferences {
    fn read(&self) -> Result<Value> {
        Ok(json!({"theme":"light"}))
    }
    fn apply(&self, _: Value, _: &str) -> Result<()> {
        Ok(())
    }
}

struct Versioned {
    value: Mutex<Value>,
    initial: Option<String>,
}
impl ConfigAdapter for Versioned {
    fn read(&self) -> Result<Value> {
        Ok(self.value.lock().unwrap().clone())
    }
    fn apply(&self, value: Value, expected: &str) -> Result<()> {
        let mut current = self.value.lock().unwrap();
        if digest(&current)? != expected {
            return Err("SYNC_LOCAL_CHANGED".into());
        }
        *current = value;
        Ok(())
    }
    fn initial_updated_at(&self) -> Option<String> {
        self.initial.clone()
    }
}

#[test]
fn existing_records_have_an_initial_version_while_defaults_keep_epoch() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().canonicalize().unwrap();
    platform::private_dir(&path).unwrap();
    let adapter = Versioned {
        value: Mutex::new(json!({"records":["existing"]})),
        initial: Some("2025-11-01T10:00:00Z".into()),
    };
    let mut state = state::State::load(&path.join("records.json"), &adapter).unwrap();
    assert_eq!(state.snapshot(&adapter).unwrap().1, "2025-11-01T10:00:00Z");
    let expected = digest(&adapter.read().unwrap()).unwrap();
    state
        .apply(
            &adapter,
            json!({"records":[]}),
            &expected,
            "2030-01-01T00:00:00Z",
        )
        .unwrap();
    assert_eq!(state.snapshot(&adapter).unwrap().1, "2030-01-01T00:00:00Z");
    drop(state);
    let mut restored = state::State::load(&path.join("records.json"), &adapter).unwrap();
    assert_eq!(
        restored.snapshot(&adapter).unwrap().1,
        "2030-01-01T00:00:00Z"
    );
    let defaults = Versioned {
        value: Mutex::new(json!({"records":[]})),
        initial: None,
    };
    let mut state = state::State::load(&path.join("defaults.json"), &defaults).unwrap();
    assert_eq!(state.snapshot(&defaults).unwrap().1, state::EPOCH);
}

#[test]
fn startup_retries_and_updates_registration_without_resetting_choices() {
    let manager_dir = tempfile::tempdir().unwrap();
    let manager_path = manager_dir.path().to_owned();
    #[cfg(unix)]
    let manager_path = manager_path.canonicalize().unwrap();
    platform::private_dir(&manager_path).unwrap();
    let (listener, guard) = transport::bind(&manager_path).unwrap();
    let token = manager_path.join("agent.token");
    platform::open_private(&token)
        .unwrap()
        .write_all("a".repeat(64).as_bytes())
        .unwrap();
    let paths = transport::ManagerPaths {
        socket: guard.path.clone(),
        token,
    };
    let online = Arc::new(AtomicBool::new(false));
    let stopped = Arc::new(AtomicBool::new(false));
    let (registrations, registered) = mpsc::channel();
    let server_online = online.clone();
    let server_stopped = stopped.clone();
    let server = thread::spawn(move || {
        let _guard = guard;
        let mut item = json!({
            "id":"app:linknest:preferences", "kind":"application",
            "label":"old label", "enabled":false, "auto_sync":false,
            "application":{"app_id":"linknest", "app_name":"LinkNest", "config_id":"preferences", "sync_interface":{}}
        });
        while !server_stopped.load(Ordering::Acquire) {
            let (mut stream, _) = match listener.accept() {
                Ok(connection) => connection,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(5));
                    continue;
                }
                Err(error) => panic!("{error}"),
            };
            if !server_online.load(Ordering::Acquire) {
                continue;
            }
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut line = String::new();
            BufReader::new(&mut stream).read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["token"], "a".repeat(64));
            let operation = &request["op"];
            if operation["op"] == "sync_register_application" {
                let registration = &operation["request"];
                item["label"] = registration["label"].clone();
                item["application"]["sync_interface"] = registration["sync_interface"].clone();
                registrations.send(registration.clone()).unwrap();
            }
            let data = if operation["op"] == "ping" {
                json!({"running":true})
            } else {
                json!({"items":[item], "policy":{"auto_sync_enabled":false}, "records":[], "running":false})
            };
            let mut response = serde_json::to_vec(&json!({"ok":true,"data":data})).unwrap();
            response.push(b'\n');
            if let Err(error) = stream.write_all(&response) {
                assert!(server_stopped.load(Ordering::Acquire), "{error}");
            }
        }
    });
    let application_dir = tempfile::tempdir().unwrap();
    let application_path = application_dir.path().to_owned();
    #[cfg(unix)]
    let application_path = application_path.canonicalize().unwrap();
    let handle = start_at(
        SyncOptions {
            app_id: "linknest".into(),
            app_name: "LinkNest".into(),
            config_id: "preferences".into(),
            label: "偏好设置".into(),
            state_dir: application_path,
        },
        Arc::new(Preferences),
        Some(paths.clone()),
        Duration::from_millis(20),
    )
    .unwrap();
    assert_eq!(
        manager_status_at(Ok(paths.clone()))["manager_running"],
        false
    );
    assert_eq!(handle.status().unwrap()["registered"], false);
    online.store(true, Ordering::Release);
    let registration = registered.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(registration["enabled"], false);
    assert!(registration.get("auto_sync").is_none());
    assert_eq!(registration["label"], "偏好设置");
    assert_eq!(registration["sync_interface"]["path"], "/config");
    let status = handle.status().unwrap();
    assert_eq!(status["registered"], true);
    assert_eq!(status["enabled"], false);
    assert_eq!(status["auto_sync"], false);
    assert_eq!(status["running"], false);
    assert_eq!(manager_status_at(Ok(paths))["manager_running"], true);
    stopped.store(true, Ordering::Release);
    drop(handle);
    server.join().unwrap();
}

#[cfg(unix)]
#[test]
fn callback_uses_a_short_path_for_deep_application_directories() {
    let temporary = tempfile::tempdir().unwrap();
    let directory = temporary
        .path()
        .canonicalize()
        .unwrap()
        .join("x".repeat(100));
    platform::private_dir(&directory).unwrap();
    let (listener, socket) = transport::bind(&directory).unwrap();
    assert!(socket.path.as_os_str().as_encoded_bytes().len() <= 100);
    drop(listener);
    drop(socket);
}
