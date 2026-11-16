//! Shared wire protocol and endpoint selection. This module has no Tauri dependency.
#![allow(dead_code)] // Server and standalone client use different halves of this module.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, io,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

#[cfg(unix)]
#[allow(unused_imports)]
pub use std::os::unix::net::{UnixListener, UnixStream};
#[cfg(windows)]
#[allow(unused_imports)]
pub use uds_windows::{UnixListener, UnixStream};

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_FRAME_BYTES: usize = 10 * 1024 * 1024 + 64 * 1024;
pub const IO_TIMEOUT: Duration = Duration::from_secs(3);
pub const RESPONSE_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub method: String,
    #[serde(default = "empty_params")]
    pub params: Value,
}

fn empty_params() -> Value {
    serde_json::json!({})
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_revision: Option<String>,
}

impl ApiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            current_revision: None,
        }
    }
}

impl From<String> for ApiError {
    fn from(message: String) -> Self {
        Self::new("operation_failed", message)
    }
}

pub type ApiResult = Result<Value, ApiError>;

pub fn response(result: ApiResult) -> Value {
    match result {
        Ok(value) => serde_json::json!({"ok": true, "result": value}),
        Err(error) => serde_json::json!({"ok": false, "error": error}),
    }
}

/// No directories or user data are created while resolving a client endpoint.
pub fn endpoint(explicit: Option<&Path>) -> Result<PathBuf, String> {
    let path = if let Some(path) = explicit {
        path.to_path_buf()
    } else if let Some(path) = env::var_os("LINKNEST_SOCKET") {
        if path.is_empty() {
            return Err("LINKNEST_SOCKET must not be empty".into());
        }
        PathBuf::from(path)
    } else {
        default_endpoint()?
    };
    if !path.is_absolute() {
        return Err("The socket path must be absolute".into());
    }
    // 107 bytes on Windows/Linux; leave room for sockaddr_un on macOS too.
    let maximum = if cfg!(target_os = "macos") { 103 } else { 107 };
    if path.as_os_str().as_encoded_bytes().len() > maximum {
        return Err(format!(
            "Socket path exceeds {maximum} bytes; set LINKNEST_SOCKET to a shorter absolute path"
        ));
    }
    if path.as_os_str().as_encoded_bytes().contains(&0) {
        return Err("Socket path contains a NUL byte".into());
    }
    Ok(path)
}

#[cfg(windows)]
fn default_endpoint() -> Result<PathBuf, String> {
    env::var_os("LOCALAPPDATA")
        .map(|path| {
            PathBuf::from(path)
                .join("LinkNest")
                .join("ipc")
                .join("linknest.sock")
        })
        .ok_or_else(|| "LOCALAPPDATA is unavailable; set LINKNEST_SOCKET".into())
}

#[cfg(unix)]
pub fn user_id() -> u32 {
    unsafe extern "C" {
        fn geteuid() -> u32;
    }
    unsafe { geteuid() }
}

#[cfg(unix)]
fn default_endpoint() -> Result<PathBuf, String> {
    if let Some(runtime) = env::var_os("XDG_RUNTIME_DIR") {
        let runtime = PathBuf::from(runtime);
        let path = runtime.join("linknest/linknest.sock");
        if runtime.is_absolute() && path.as_os_str().as_encoded_bytes().len() <= 103 {
            return Ok(path);
        }
    }
    // Numeric uid avoids collisions, long home directories and untrusted USER values.
    let directory = format!("ln-{}", user_id());
    let path = env::temp_dir().join(&directory).join("linknest.sock");
    if path.is_absolute() && path.as_os_str().as_encoded_bytes().len() <= 103 {
        Ok(path)
    } else {
        Ok(PathBuf::from("/tmp").join(directory).join("linknest.sock"))
    }
}

/// AF_UNIX connect can block on a full accept queue. One bounded connector is
/// used by each CLI process (and once during server startup).
pub fn connect(path: &Path, timeout: Duration) -> io::Result<UnixStream> {
    let path = path.to_owned();
    let (tx, rx) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("linknest-connect".into())
        .spawn(move || {
            let _ = tx.send(UnixStream::connect(path));
        })?;
    rx.recv_timeout(timeout)
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "Socket connection timed out"))?
}

fn deadline_error() -> io::Error {
    io::Error::new(io::ErrorKind::TimedOut, "Socket operation timed out")
}

/// Absolute deadline, including time spent making partial progress: a slow
/// sender cannot keep the worker busy indefinitely by dripping bytes.
pub fn read_frame(stream: &mut UnixStream, timeout: Duration) -> io::Result<Vec<u8>> {
    stream.set_nonblocking(true)?;
    let deadline = Instant::now() + timeout;
    let mut result = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        if Instant::now() >= deadline {
            return Err(deadline_error());
        }
        match stream.read(&mut buffer) {
            Ok(0) => {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "Expected one JSON line ending in LF",
                ))
            }
            Ok(count) => {
                let end = buffer[..count].iter().position(|&byte| byte == b'\n');
                let count = end.unwrap_or(count);
                if result.len() + count > MAX_FRAME_BYTES {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "JSON line exceeds the socket size limit",
                    ));
                }
                result.extend_from_slice(&buffer[..count]);
                if end.is_some() {
                    return Ok(result);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(5))
            }
            Err(error) => return Err(error),
        }
    }
}

pub fn write_frame(stream: &mut UnixStream, value: &Value, timeout: Duration) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(value).map_err(io::Error::other)?;
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "JSON line exceeds the socket size limit",
        ));
    }
    bytes.push(b'\n');
    stream.set_nonblocking(true)?;
    let deadline = Instant::now() + timeout;
    let mut offset = 0;
    while offset < bytes.len() {
        if Instant::now() >= deadline {
            return Err(deadline_error());
        }
        match stream.write(&bytes[offset..]) {
            Ok(0) => {
                return Err(io::Error::new(
                    io::ErrorKind::WriteZero,
                    "Socket closed while writing",
                ))
            }
            Ok(count) => offset += count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(5))
            }
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

pub fn call(path: &Path, request: &Request) -> Result<Value, String> {
    let mut stream = connect(path, IO_TIMEOUT).map_err(|error| {
        format!(
            "Cannot connect to {}: {error}. Start LinkNest first.",
            path.display()
        )
    })?;
    let request = serde_json::to_value(request).map_err(|error| error.to_string())?;
    write_frame(&mut stream, &request, IO_TIMEOUT).map_err(|error| error.to_string())?;
    let bytes = read_frame(&mut stream, RESPONSE_TIMEOUT).map_err(|error| error.to_string())?;
    let reply: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid server response: {error}"))?;
    if !reply.get("ok").is_some_and(Value::is_boolean) {
        return Err("Invalid server response: missing boolean ok".into());
    }
    Ok(reply)
}
