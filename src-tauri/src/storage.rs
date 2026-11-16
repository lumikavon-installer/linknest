use crate::model::{validate, MAX_BYTES};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

pub const DATA_FILENAME: &str = "navigation.json";
const BACKUP_FILENAME: &str = "navigation.backup.json";

pub struct LoadResult {
    pub data: Option<Value>,
    pub warning: Option<String>,
}

fn read_valid(path: &Path) -> Result<Option<(Value, Vec<u8>)>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("无法检查 {}：{error}", path.display())),
    };
    if !metadata.file_type().is_file() {
        return Err(format!("{} 不是普通数据文件", path.display()));
    }
    if metadata.len() > MAX_BYTES as u64 {
        return Err(format!("{} 超过 10 MiB", path.display()));
    }
    // Also bound the read, in case a file grows between metadata and read.
    let file = File::open(path).map_err(|error| format!("无法打开 {}：{error}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("无法读取 {}：{error}", path.display()))?;
    if bytes.len() > MAX_BYTES {
        return Err("数据文件不能超过 10 MiB".into());
    }
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("{} 的 JSON 内容损坏：{error}", path.display()))?;
    Ok(Some((validate(value)?, bytes)))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let directory = path.parent().ok_or_else(|| "数据目录无效".to_string())?;
    let mut temporary = NamedTempFile::new_in(directory)
        .map_err(|error| format!("无法创建临时保存文件：{error}"))?;
    temporary
        .write_all(bytes)
        .map_err(|error| format!("写入数据失败：{error}"))?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| format!("数据写入磁盘失败：{error}"))?;
    // tempfile::persist atomically replaces existing destinations on Windows
    // and Unix; unlike remove + rename it leaves no missing-file window.
    let persisted = temporary
        .persist(path)
        .map_err(|error| format!("提交保存失败：{error}"))?;
    persisted
        .sync_all()
        .map_err(|error| format!("确认数据写入失败：{error}"))?;
    #[cfg(unix)]
    File::open(directory)
        .and_then(|dir| dir.sync_all())
        .map_err(|error| format!("确认目录写入失败：{error}"))?;
    Ok(())
}

fn preserve_corrupt(path: &Path) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "系统时间异常，无法保留损坏数据".to_string())?
        .as_nanos();
    let destination = path.with_file_name(format!(
        "navigation.corrupt-{stamp}-{}.json",
        std::process::id()
    ));
    if destination.exists() {
        return Err("损坏数据保留路径已存在，请稍后重试".into());
    }
    fs::rename(path, &destination)
        .map_err(|error| format!("无法保留原始损坏文件，已停止恢复：{error}"))?;
    Ok(destination)
}

pub fn load(directory: &Path) -> Result<LoadResult, String> {
    let primary_path = directory.join(DATA_FILENAME);
    let backup_path = directory.join(BACKUP_FILENAME);
    match read_valid(&primary_path) {
        Ok(Some((data, _))) => Ok(LoadResult { data: Some(data), warning: None }),
        Ok(None) => match read_valid(&backup_path) {
            Ok(None) => Ok(LoadResult { data: None, warning: None }),
            Ok(Some((data, bytes))) => {
                fs::create_dir_all(directory).map_err(|error| format!("无法创建数据目录：{error}"))?;
                atomic_write(&primary_path, &bytes)?;
                Ok(LoadResult { data: Some(data), warning: Some("主数据文件缺失，已从上一份本地备份恢复。请检查近期修改。".into()) })
            }
            Err(error) => Err(format!("主数据缺失且备份无法读取。原文件未改动。{error}")),
        },
        Err(primary_error) => match read_valid(&backup_path) {
            Ok(Some((data, bytes))) => {
                let preserved = preserve_corrupt(&primary_path)?;
                atomic_write(&primary_path, &bytes)?;
                Ok(LoadResult {
                    data: Some(data),
                    warning: Some(format!("数据文件异常，已恢复上一份有效备份。原文件保留为 {}，请检查近期修改。", preserved.file_name().unwrap_or_default().to_string_lossy())),
                })
            }
            _ => Err(format!("本地数据无法读取，也没有可用备份。为保护原始数据，已停止保存。请先复制数据文件，再检查或恢复备份。{primary_error}")),
        },
    }
}

pub fn save(directory: &Path, value: Value) -> Result<Option<String>, String> {
    let validated = validate(value)?;
    let bytes = encode(&validated)?;
    fs::create_dir_all(directory).map_err(|error| format!("无法创建本机数据目录：{error}"))?;
    // Validate/recover disk state before replacing anything. A bad file with no
    // good backup is an error, never a cue to reset to demo/default data.
    let previous = load(directory)?;
    let primary_path = directory.join(DATA_FILENAME);
    if let Some(old) = previous.data {
        let old_bytes = encode(&old)?;
        atomic_write(&directory.join(BACKUP_FILENAME), &old_bytes)?;
    } else {
        // First successful save also has a recoverable backup.
        atomic_write(&directory.join(BACKUP_FILENAME), &bytes)?;
    }
    atomic_write(&primary_path, &bytes)?;
    Ok(previous.warning)
}

/// Must run under StorageState.inner, shared with the sync adapter and ordinary loads.
pub fn save_revision(
    directory: &Path,
    value: Value,
    expected: &str,
) -> Result<(String, Option<String>), String> {
    let current = load(directory)?.data.unwrap_or(Value::Null);
    if ai_config_sync::digest(&current)? != expected {
        return Err("SYNC_LOCAL_CHANGED".into());
    }
    let value = validate(value)?;
    let revision = ai_config_sync::digest(&value)?;
    let warning = save(directory, value)?;
    Ok((revision, warning))
}

fn encode(value: &Value) -> Result<Vec<u8>, String> {
    let pretty =
        serde_json::to_vec_pretty(value).map_err(|error| format!("数据编码失败：{error}"))?;
    if pretty.len() <= MAX_BYTES {
        return Ok(pretty);
    }
    // A valid compact 10 MiB import can exceed 10 MiB after indentation.
    // Keep it compact rather than accepting in the UI and failing to persist.
    let compact = serde_json::to_vec(value).map_err(|error| format!("数据编码失败：{error}"))?;
    if compact.len() > MAX_BYTES {
        return Err("数据不能超过 10 MiB".into());
    }
    Ok(compact)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::fixture;

    #[test]
    fn new_directory_has_no_data() {
        let dir = tempfile::tempdir().unwrap();
        assert!(load(&dir.path().join("new")).unwrap().data.is_none());
    }

    #[test]
    fn saves_and_reopens_and_keeps_previous_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let original = fixture();
        save(dir.path(), original.clone()).unwrap();
        let mut changed = fixture();
        changed["websites"][0]["title"] = Value::String("修改后".into());
        save(dir.path(), changed.clone()).unwrap();
        assert_eq!(load(dir.path()).unwrap().data.unwrap(), changed);
        assert_eq!(
            read_valid(&dir.path().join(BACKUP_FILENAME))
                .unwrap()
                .unwrap()
                .0,
            original
        );
    }

    #[test]
    fn corrupt_primary_recovers_and_preserves_bad_bytes() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), fixture()).unwrap();
        fs::write(dir.path().join(DATA_FILENAME), b"broken JSON").unwrap();
        let result = load(dir.path()).unwrap();
        assert_eq!(result.data.unwrap(), fixture());
        assert!(result.warning.is_some());
        let preserved = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .find(|item| {
                item.file_name()
                    .to_string_lossy()
                    .starts_with("navigation.corrupt-")
            })
            .unwrap();
        assert_eq!(fs::read(preserved.path()).unwrap(), b"broken JSON");
    }

    #[test]
    fn corrupt_files_are_never_overwritten_with_defaults() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(DATA_FILENAME), b"bad primary").unwrap();
        fs::write(dir.path().join(BACKUP_FILENAME), b"bad backup").unwrap();
        assert!(load(dir.path()).is_err());
        assert!(save(dir.path(), fixture()).is_err());
        assert_eq!(
            fs::read(dir.path().join(DATA_FILENAME)).unwrap(),
            b"bad primary"
        );
        assert_eq!(
            fs::read(dir.path().join(BACKUP_FILENAME)).unwrap(),
            b"bad backup"
        );
    }

    #[test]
    fn missing_primary_recovers_backup() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), fixture()).unwrap();
        fs::remove_file(dir.path().join(DATA_FILENAME)).unwrap();
        let recovered = load(dir.path()).unwrap();
        assert_eq!(recovered.data.unwrap(), fixture());
        assert!(recovered.warning.is_some());
    }

    #[test]
    fn invalid_save_leaves_valid_files_untouched() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), fixture()).unwrap();
        let before = fs::read(dir.path().join(DATA_FILENAME)).unwrap();
        assert!(save(dir.path(), serde_json::json!({"bad": true})).is_err());
        assert_eq!(fs::read(dir.path().join(DATA_FILENAME)).unwrap(), before);
    }
}
