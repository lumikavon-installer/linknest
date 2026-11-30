use crate::{model, storage};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::Path,
};
use tempfile::NamedTempFile;

const MARKER: &str = ".defaults-cleaned-v1";
const BACKUP: &str = "navigation.before-default-cleanup.json";
const TEMPLATE: &str = include_str!("../../resources/legacy-starter.json");

pub struct Migration {
    pub changed: bool,
    pub warning: Option<String>,
}

fn matches(item: &Value, original: &Value, website: bool) -> bool {
    let fields = item
        .as_object()
        .unwrap()
        .iter()
        .filter(|(key, _)| *key != "createdAt" && !(website && *key == "updatedAt"));
    fields.clone().count() == original.as_object().unwrap().len()
        && fields
            .into_iter()
            .all(|(key, value)| original.get(key) == Some(value))
}

/// The source has already passed model::validate; match its unnormalized fields.
fn cleanup(data: &mut Value) -> bool {
    let template: Value = serde_json::from_str(TEMPLATE).expect("valid bundled starter template");
    let mut changed = false;
    for (key, parent_key, child_key, website) in [
        ("websites", "", "", true),
        ("groups", "groupId", "websites", false),
        ("categories", "categoryId", "groups", false),
    ] {
        let originals: HashMap<&str, &Value> = template[key]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| (item["id"].as_str().unwrap(), item))
            .collect();
        let parents: HashSet<String> = data[child_key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| item[parent_key].as_str().map(str::to_owned))
            .collect();
        let items = data[key].as_array_mut().unwrap();
        let before = items.len();
        items.retain(|item| {
            let id = item["id"].as_str().unwrap();
            !originals.get(id).is_some_and(|original| {
                !parents.contains(id)
                    && (!website || item["updatedAt"] == item["createdAt"])
                    && matches(item, original, website)
            })
        });
        changed |= before != items.len();
    }
    changed
}

fn backup_original(directory: &Path, bytes: &[u8]) -> Result<(), String> {
    let destination = directory.join(BACKUP);
    match fs::symlink_metadata(&destination) {
        Ok(metadata) => {
            if !metadata.file_type().is_file()
                || fs::read(&destination).map_err(|error| format!("无法读取清理前备份：{error}"))?
                    != bytes
            {
                return Err("清理前备份已存在且与当前导航不同，已停止清理并保留原数据".into());
            }
            return Ok(());
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("无法检查清理前备份：{error}")),
    }
    // Publish a complete backup without clobbering any existing file. A failed
    // write leaves only a disposable temporary file, never a partial backup.
    let mut temporary =
        NamedTempFile::new_in(directory).map_err(|error| format!("无法创建清理前备份：{error}"))?;
    temporary
        .write_all(bytes)
        .map_err(|error| format!("清理前备份写入失败：{error}"))?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|error| format!("清理前备份写入磁盘失败：{error}"))?;
    temporary
        .persist_noclobber(destination)
        .map_err(|error| format!("无法保留清理前备份，原数据未清理：{error}"))?;
    #[cfg(unix)]
    fs::File::open(directory)
        .and_then(|file| file.sync_all())
        .map_err(|error| format!("确认清理前备份失败：{error}"))?;
    Ok(())
}

fn mark_complete(directory: &Path) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| format!("无法创建本机数据目录：{error}"))?;
    let mut file = NamedTempFile::new_in(directory)
        .map_err(|error| format!("无法记录默认内容清理状态，请重试：{error}"))?;
    file.write_all(b"1\n")
        .and_then(|_| file.as_file().sync_all())
        .map_err(|error| format!("无法保存默认内容清理状态：{error}"))?;
    file.persist_noclobber(directory.join(MARKER))
        .map_err(|error| format!("无法提交默认内容清理状态：{error}"))?;
    #[cfg(unix)]
    fs::File::open(directory)
        .and_then(|file| file.sync_all())
        .map_err(|error| format!("确认清理状态失败：{error}"))?;
    Ok(())
}

/// Run once during setup, before starting sync or IPC. The local marker is never
/// part of navigation data. None means this profile already completed cleanup.
/// Forward warning to StorageState so shared recovery notices remain visible.
pub fn migrate(directory: &Path) -> Result<Option<Migration>, String> {
    match fs::symlink_metadata(directory.join(MARKER)) {
        Ok(metadata) if metadata.file_type().is_file() => return Ok(None),
        Ok(_) => return Err("默认内容清理标记不是普通文件，原数据未清理".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("无法读取默认内容清理状态：{error}")),
    }
    let storage::LoadResult { data, mut warning } = storage::load(directory)?;
    let Some(current) = data else {
        mark_complete(directory)?;
        return Ok(Some(Migration {
            changed: false,
            warning,
        }));
    };
    // load may have restored a valid backup and preserved damaged bytes. Capture
    // that complete valid source verbatim before any cleanup or normalization.
    let bytes = fs::read(directory.join(storage::DATA_FILENAME))
        .map_err(|error| format!("无法读取清理前完整导航：{error}"))?;
    let mut source: Value = serde_json::from_slice(&bytes)
        .map_err(|error| format!("无法读取清理前导航 JSON：{error}"))?;
    if model::validate(source.clone())? != current {
        return Err("导航刚刚在其他位置更新，已停止默认内容清理，请重试".into());
    }
    let changed = cleanup(&mut source);
    if changed {
        let cleaned = model::validate(source)?;
        backup_original(directory, &bytes)?;
        let revision = ai_config_sync::digest(&current)?;
        let (_, saved_warning) = storage::save_revision(directory, cleaned, &revision)?;
        warning = warning.or(saved_warning);
    }
    mark_complete(directory)?;
    Ok(Some(Migration { changed, warning }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn example() -> Value {
        let mut data: Value = serde_json::from_str(TEMPLATE).unwrap();
        data["schemaVersion"] = json!(1);
        data["settings"] = model::fixture()["settings"].clone();
        for key in ["categories", "groups", "websites"] {
            for item in data[key].as_array_mut().unwrap() {
                item["createdAt"] = json!("2026-01-01T00:00:00.000Z");
                if key == "websites" {
                    item["updatedAt"] = item["createdAt"].clone();
                }
            }
        }
        model::validate(data).unwrap()
    }

    #[test]
    fn removes_exact_examples_and_keeps_settings_and_original_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = example();
        data["settings"]["localFutureSetting"] = json!({"keep": true});
        storage::save(dir.path(), data.clone()).unwrap();
        let original = fs::read(dir.path().join(storage::DATA_FILENAME)).unwrap();
        assert!(migrate(dir.path()).unwrap().unwrap().changed);
        let cleaned = storage::load(dir.path()).unwrap().data.unwrap();
        for key in ["categories", "groups", "websites"] {
            assert_eq!(cleaned[key], json!([]));
        }
        assert_eq!(cleaned["settings"], data["settings"]);
        assert_eq!(fs::read(dir.path().join(BACKUP)).unwrap(), original);
        assert!(dir.path().join(MARKER).is_file());
        assert!(migrate(dir.path()).unwrap().is_none());
        storage::save(dir.path(), data.clone()).unwrap();
        assert!(migrate(dir.path()).unwrap().is_none());
        assert_eq!(storage::load(dir.path()).unwrap().data.unwrap(), data);
        assert_eq!(fs::read(dir.path().join(BACKUP)).unwrap(), original);
    }

    #[test]
    fn preserves_each_modified_website_field_and_ancestors() {
        for (key, value) in [
            ("title", json!("My GitHub")),
            ("url", json!("https://github.com")),
            ("description", json!("Mine")),
            ("tags", json!(["Mine"])),
            ("icon", json!("custom")),
            ("color", json!("#123456")),
            ("groupId", json!("group-ai-chat")),
            ("favorite", json!(false)),
            ("visitCount", json!(1)),
            ("lastVisitedAt", json!("2026-01-02T00:00:00Z")),
            ("updatedAt", json!("2026-01-02T00:00:00Z")),
        ] {
            let mut data = example();
            data["websites"][0][key] = value;
            let original = data["websites"][0].clone();
            assert!(cleanup(&mut data), "{key}");
            assert_eq!(data["websites"], json!([original]), "{key}");
            assert_eq!(data["groups"].as_array().unwrap().len(), 1, "{key}");
            assert_eq!(data["categories"].as_array().unwrap().len(), 1, "{key}");
            model::validate(data).unwrap();
        }
    }

    #[test]
    fn preserves_custom_ids_modified_containers_and_their_ancestors() {
        let mut data = example();
        let mut custom = data["websites"][0].clone();
        custom["id"] = json!("website-user-added");
        data["websites"]
            .as_array_mut()
            .unwrap()
            .push(custom.clone());
        data["groups"][4]["name"] = json!("My AI group");
        data["categories"][2]["color"] = json!("#123456");
        cleanup(&mut data);
        assert_eq!(data["websites"], json!([custom]));
        assert_eq!(data["groups"].as_array().unwrap().len(), 2);
        assert_eq!(data["categories"].as_array().unwrap().len(), 3);
        model::validate(data).unwrap();
    }

    #[test]
    fn marks_an_empty_directory_so_later_imports_are_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new");
        assert!(!migrate(&path).unwrap().unwrap().changed);
        assert!(path.join(MARKER).is_file());
        assert!(!path.join(storage::DATA_FILENAME).exists());
        assert!(!path.join(BACKUP).exists());
        let data = example();
        storage::save(&path, data.clone()).unwrap();
        assert!(migrate(&path).unwrap().is_none());
        assert_eq!(storage::load(&path).unwrap().data.unwrap(), data);
    }

    #[test]
    fn backup_conflicts_and_save_failures_leave_no_marker_or_data_loss() {
        let dir = tempfile::tempdir().unwrap();
        storage::save(dir.path(), example()).unwrap();
        let original = fs::read(dir.path().join(storage::DATA_FILENAME)).unwrap();
        fs::write(dir.path().join(BACKUP), b"existing backup").unwrap();
        assert!(migrate(dir.path()).is_err());
        assert_eq!(
            fs::read(dir.path().join(BACKUP)).unwrap(),
            b"existing backup"
        );
        assert_eq!(
            fs::read(dir.path().join(storage::DATA_FILENAME)).unwrap(),
            original
        );
        assert!(!dir.path().join(MARKER).exists());

        let dir = tempfile::tempdir().unwrap();
        // A valid primary loads without reading the directory at the normal
        // backup path; saving must then fail before replacing the primary.
        fs::write(dir.path().join(storage::DATA_FILENAME), &original).unwrap();
        fs::create_dir(dir.path().join("navigation.backup.json")).unwrap();
        assert!(migrate(dir.path()).is_err());
        assert_eq!(
            fs::read(dir.path().join(storage::DATA_FILENAME)).unwrap(),
            original
        );
        assert_eq!(fs::read(dir.path().join(BACKUP)).unwrap(), original);
        assert!(!dir.path().join(MARKER).exists());
        fs::remove_dir(dir.path().join("navigation.backup.json")).unwrap();
        assert!(migrate(dir.path()).unwrap().unwrap().changed);
    }

    #[test]
    fn corrupted_primary_is_preserved_by_shared_recovery_before_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        storage::save(dir.path(), example()).unwrap();
        fs::write(dir.path().join(storage::DATA_FILENAME), b"broken primary").unwrap();
        let result = migrate(dir.path()).unwrap().unwrap();
        assert!(result.changed);
        assert!(result.warning.unwrap().contains("恢复"));
        let corrupt = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .find(|item| {
                item.file_name()
                    .to_string_lossy()
                    .starts_with("navigation.corrupt-")
            })
            .unwrap();
        assert_eq!(fs::read(corrupt.path()).unwrap(), b"broken primary");
        model::validate(
            serde_json::from_slice(&fs::read(dir.path().join(BACKUP)).unwrap()).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn unrecoverable_corruption_keeps_all_bytes_without_completing_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(storage::DATA_FILENAME), b"bad primary").unwrap();
        fs::write(dir.path().join("navigation.backup.json"), b"bad backup").unwrap();
        assert!(migrate(dir.path()).is_err());
        assert_eq!(
            fs::read(dir.path().join(storage::DATA_FILENAME)).unwrap(),
            b"bad primary"
        );
        assert_eq!(
            fs::read(dir.path().join("navigation.backup.json")).unwrap(),
            b"bad backup"
        );
        assert!(!dir.path().join(MARKER).exists());
        assert!(!dir.path().join(BACKUP).exists());
    }
}
