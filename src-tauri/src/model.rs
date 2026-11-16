use chrono::DateTime;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::HashSet;

pub const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct NavigationData {
    schema_version: u32,
    categories: Vec<Category>,
    groups: Vec<Group>,
    websites: Vec<Website>,
    settings: Settings,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Category {
    id: String,
    name: String,
    icon: String,
    color: String,
    created_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Group {
    id: String,
    category_id: String,
    name: String,
    created_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Website {
    id: String,
    group_id: String,
    title: String,
    url: String,
    description: String,
    tags: Vec<String>,
    icon: String,
    color: String,
    favorite: bool,
    visit_count: u64,
    // deserialize_with makes the field required while allowing JSON null.
    #[serde(deserialize_with = "nullable_string")]
    last_visited_at: Option<String>,
    created_at: String,
    updated_at: String,
}

fn nullable_string<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    Option::<String>::deserialize(deserializer)
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(flatten)]
    extra: std::collections::BTreeMap<String, Value>,
    theme: Theme,
    view: View,
    density: Density,
    confirm_before_delete: bool,
    #[serde(default)]
    auto_start: bool,
    #[serde(default)]
    silent_start: bool,
    #[serde(default)]
    close_to_tray: bool,
    #[serde(default = "default_toggle_shortcut", alias = "devtoolsShortcut")]
    toggle_shortcut: String,
}

fn default_toggle_shortcut() -> String {
    "Alt+Shift+B".to_string()
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Theme {
    Light,
    Dark,
    System,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum View {
    Grid,
    List,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Density {
    Comfortable,
    Compact,
}

fn text(value: &str, label: &str, limit: usize, required: bool) -> Result<(), String> {
    if value.encode_utf16().count() > limit || (required && value.trim().is_empty()) {
        return Err(format!("{label}不能为空且需在 {limit} 个字符以内"));
    }
    if value
        .chars()
        .any(|ch| matches!(ch as u32, 0..=8 | 11..=12 | 14..=31 | 127))
    {
        return Err(format!("{label}含有不支持的控制字符"));
    }
    Ok(())
}

fn identifier<'a>(value: &'a str, seen: &mut HashSet<&'a str>) -> Result<(), String> {
    let mut chars = value.bytes();
    let first = chars.next().ok_or_else(|| "条目 ID 不能为空".to_string())?;
    if value.len() > 128
        || !first.is_ascii_alphanumeric()
        || !chars.all(|ch| ch.is_ascii_alphanumeric() || b"_.:-".contains(&ch))
    {
        return Err("条目 ID 格式无效".to_string());
    }
    if !seen.insert(value) {
        return Err(format!("条目 ID 重复：{value}"));
    }
    Ok(())
}

fn color(value: &str) -> Result<(), String> {
    if value.len() != 7
        || !value.starts_with('#')
        || !value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    {
        return Err("颜色必须是 #RRGGBB 格式".to_string());
    }
    Ok(())
}

fn date(value: &str) -> Result<(), String> {
    // Match the frontend's ISO profile: four-digit year, uppercase T/Z,
    // 0-9 fractional digits, explicit timezone, and no leap-second spelling.
    let bytes = value.as_bytes();
    let syntax_ok = (20..=40).contains(&bytes.len())
        && value.is_ascii()
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[10] == b'T'
        && bytes[13] == b':'
        && bytes[16] == b':'
        && [0..4, 5..7, 8..10, 11..13, 14..16, 17..19]
            .iter()
            .all(|range| bytes[range.clone()].iter().all(u8::is_ascii_digit));
    if !syntax_ok {
        return Err("日期必须使用带时区的 ISO 8601 格式".to_string());
    }
    let zone_start = if bytes.last() == Some(&b'Z') {
        bytes.len() - 1
    } else {
        bytes.len() - 6
    };
    let zone_ok = bytes.last() == Some(&b'Z')
        || (matches!(bytes[zone_start], b'+' | b'-')
            && bytes[zone_start + 3] == b':'
            && bytes[zone_start + 1..zone_start + 3]
                .iter()
                .all(u8::is_ascii_digit)
            && bytes[zone_start + 4..].iter().all(u8::is_ascii_digit));
    let fraction_ok = zone_start == 19
        || (zone_start > 20
            && zone_start <= 29
            && bytes[19] == b'.'
            && bytes[20..zone_start].iter().all(u8::is_ascii_digit));
    if !zone_ok
        || !fraction_ok
        || &value[17..19] == "60"
        || DateTime::parse_from_rfc3339(value).is_err()
    {
        return Err("日期必须使用带时区的 ISO 8601 格式".to_string());
    }
    Ok(())
}

pub fn validate(value: Value) -> Result<Value, String> {
    let original_bytes =
        serde_json::to_vec(&value).map_err(|error| format!("数据编码失败：{error}"))?;
    if original_bytes.len() > MAX_BYTES {
        return Err("数据文件不能超过 10 MiB".to_string());
    }
    // Deserializing into known structs strips unknown fields; arrays keep their order.
    let data: NavigationData =
        serde_json::from_value(value).map_err(|error| format!("数据结构无效：{error}"))?;
    if data.schema_version != 1 {
        return Err(format!(
            "不支持的数据版本 {}，请使用兼容版本的应用",
            data.schema_version
        ));
    }
    if data.categories.len() > 200 || data.groups.len() > 2_000 || data.websites.len() > 20_000 {
        return Err("数据超过限制：200 个分类、2,000 个分组或 20,000 个网站".to_string());
    }
    // The chord is stored verbatim so the UI owns its canonical formatting; only
    // bound its length here to keep the file bounded.
    if data.settings.toggle_shortcut.len() > 40 {
        return Err("显示/隐藏快捷键不能超过 40 个字符".to_string());
    }
    let mut seen = HashSet::new();
    let category_ids: HashSet<&str> = data
        .categories
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    let group_ids: HashSet<&str> = data.groups.iter().map(|item| item.id.as_str()).collect();

    for category in &data.categories {
        identifier(&category.id, &mut seen)?;
        text(&category.name, "分类名称", 60, true)?;
        text(&category.icon, "分类图标", 48, true)?;
        color(&category.color)?;
        date(&category.created_at)?;
    }
    for group in &data.groups {
        identifier(&group.id, &mut seen)?;
        if !category_ids.contains(group.category_id.as_str()) {
            return Err(format!("分组“{}”引用了不存在的分类", group.name));
        }
        text(&group.name, "分组名称", 60, true)?;
        date(&group.created_at)?;
    }
    for website in &data.websites {
        identifier(&website.id, &mut seen)?;
        if !group_ids.contains(website.group_id.as_str()) {
            return Err(format!("网站“{}”引用了不存在的分组", website.title));
        }
        text(&website.title, "网站名称", 120, true)?;
        text(&website.description, "网站描述", 1_000, false)?;
        text(&website.icon, "网站图标", 48, true)?;
        text(&website.url, "网站地址", 2_048, true)?;
        let lower_url = website.url.to_ascii_lowercase();
        if !(lower_url.starts_with("http://") || lower_url.starts_with("https://")) {
            return Err("网站地址必须以 http:// 或 https:// 开头".to_string());
        }
        if website
            .url
            .chars()
            .any(|ch| ch <= ' ' || ch == '\u{7f}' || ch == '\\')
        {
            return Err("网站地址不能包含空格、控制字符或反斜杠".to_string());
        }
        let url = url::Url::parse(&website.url)
            .map_err(|_| format!("网站“{}”地址格式无效", website.title))?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.as_str().encode_utf16().count() > 2_048
        {
            return Err("网站地址仅支持不含用户名或密码的 HTTP/HTTPS 链接".to_string());
        }
        color(&website.color)?;
        if website.tags.len() > 12 {
            return Err("单个网站最多支持 12 个标签".to_string());
        }
        for tag in &website.tags {
            text(tag, "网站标签", 30, true)?;
        }
        if website.visit_count > 9_007_199_254_740_991 {
            return Err("访问次数超过安全数值范围".to_string());
        }
        date(&website.created_at)?;
        date(&website.updated_at)?;
        if let Some(last_visited) = &website.last_visited_at {
            date(last_visited)?;
        }
    }
    serde_json::to_value(data).map_err(|error| format!("无法整理数据：{error}"))
}

#[cfg(test)]
pub(crate) fn fixture() -> Value {
    serde_json::json!({
        "schemaVersion": 1,
        "categories": [{"id": "cat-work", "name": "工作台", "icon": "briefcase", "color": "#198264", "createdAt": "2026-01-01T00:00:00.000Z"}],
        "groups": [{"id": "group-work", "categoryId": "cat-work", "name": "常用", "createdAt": "2026-01-01T00:00:00.000Z"}],
        "websites": [{"id": "site-example", "groupId": "group-work", "title": "示例", "url": "https://example.com/", "description": "测试", "tags": ["测试"], "icon": "E", "color": "#198264", "favorite": false, "visitCount": 0, "lastVisitedAt": null, "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-01-01T00:00:00.000Z"}],
        "settings": {"theme": "system", "view": "grid", "density": "comfortable", "confirmBeforeDelete": true, "autoStart": false, "silentStart": false, "closeToTray": false, "toggleShortcut": "Alt+Shift+B"}
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_complete_data_and_strips_unknown_fields() {
        let mut data = fixture();
        data["unexpected"] = Value::Bool(true);
        assert!(validate(data).unwrap().get("unexpected").is_none());
    }

    #[test]
    fn defaults_native_startup_flags_for_older_data() {
        let mut data = fixture();
        let settings = data["settings"].as_object_mut().unwrap();
        settings.remove("autoStart");
        settings.remove("silentStart");
        settings.remove("closeToTray");
        let validated = validate(data).unwrap();
        assert_eq!(validated["settings"]["autoStart"], Value::Bool(false));
        assert_eq!(validated["settings"]["silentStart"], Value::Bool(false));
        assert_eq!(validated["settings"]["closeToTray"], Value::Bool(false));
    }

    #[test]
    fn defaults_toggle_shortcut_for_older_data() {
        let mut data = fixture();
        data["settings"]
            .as_object_mut()
            .unwrap()
            .remove("toggleShortcut");
        let validated = validate(data).unwrap();
        assert_eq!(
            validated["settings"]["toggleShortcut"],
            Value::String("Alt+Shift+B".into())
        );
    }

    #[test]
    fn migrates_legacy_devtools_shortcut_to_toggle_shortcut() {
        let mut data = fixture();
        let settings = data["settings"].as_object_mut().unwrap();
        settings.remove("toggleShortcut");
        settings.insert(
            "devtoolsShortcut".into(),
            Value::String("Ctrl+Shift+D".into()),
        );
        let validated = validate(data).unwrap();
        assert_eq!(
            validated["settings"]["toggleShortcut"],
            Value::String("Ctrl+Shift+D".into())
        );
        assert!(validated["settings"].get("devtoolsShortcut").is_none());
    }

    #[test]
    fn rejects_orphans_and_global_id_collisions() {
        let mut data = fixture();
        data["websites"][0]["groupId"] = Value::String("missing".into());
        assert!(validate(data).is_err());
        let mut data = fixture();
        data["websites"][0]["id"] = Value::String("cat-work".into());
        assert!(validate(data).is_err());
    }

    #[test]
    fn rejects_dangerous_or_credential_urls() {
        for url in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://user:pass@example.com/",
        ] {
            let mut data = fixture();
            data["websites"][0]["url"] = Value::String(url.into());
            assert!(validate(data).is_err());
        }
    }

    #[test]
    fn rejects_unknown_schema_and_invalid_settings() {
        let mut data = fixture();
        data["schemaVersion"] = Value::from(2);
        assert!(validate(data).is_err());
        let mut data = fixture();
        data["settings"]["theme"] = Value::String("purple".into());
        assert!(validate(data).is_err());
    }

    #[test]
    fn rejects_missing_nullable_field_and_invalid_dates() {
        let mut data = fixture();
        data["websites"][0]
            .as_object_mut()
            .unwrap()
            .remove("lastVisitedAt");
        assert!(validate(data).is_err());
        let mut data = fixture();
        data["websites"][0]["createdAt"] = Value::String("invalid".into());
        assert!(validate(data).is_err());
    }

    #[test]
    fn rejects_noncanonical_times_and_control_characters() {
        for invalid_date in [
            "2026-01-01t00:00:00z",
            "2026-01-01T00:00:60Z",
            "2026-02-30T00:00:00Z",
        ] {
            let mut data = fixture();
            data["websites"][0]["createdAt"] = Value::String(invalid_date.into());
            assert!(validate(data).is_err());
        }
        let mut data = fixture();
        data["websites"][0]["title"] = Value::String("bad\u{0000}title".into());
        assert!(validate(data).is_err());
    }

    #[test]
    fn accepts_empty_navigation() {
        let mut data = fixture();
        data["categories"] = serde_json::json!([]);
        data["groups"] = serde_json::json!([]);
        data["websites"] = serde_json::json!([]);
        assert!(validate(data).is_ok());
    }
}
