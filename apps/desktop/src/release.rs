//! One exact package per channel. GitHub /latest may point to a release for another OS.
use serde_json::{Value, json};

pub const API: &str = "https://api.github.com/repos/Clawz1N1N/Mygent/releases?per_page=50";
pub const MAX_METADATA: u64 = 4 * 1024 * 1024;
pub const MAX: u64 = 512 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

pub fn version(s: &str) -> Result<[u32; 3]> {
    let mut parts = s.split('.');
    let mut numbers = [0u32; 3];
    let error = "Unsupported release version.";
    for n in &mut numbers {
        let p = parts.next().ok_or(error)?;
        *n = p.parse().map_err(|_| error)?;
        if n.to_string() != p || p.len() > 8 {
            return Err(error);
        }
    }
    if parts.next().is_some() {
        return Err(error);
    }
    Ok(numbers)
}

pub fn latest(data: &Value, current: &str, name: &str) -> Result<Value> {
    let installed = version(current)?;
    let mut best = installed;
    let mut selected = json!({"current":current,"asset":name,"available":false});
    for release in data.as_array().ok_or("Invalid GitHub releases list.")? {
        if release["draft"] != false || release["prerelease"] != false {
            continue;
        }
        let Some(tag) = release["tag_name"]
            .as_str()
            .and_then(|s| s.strip_prefix('v'))
        else {
            continue;
        };
        let Ok(number) = version(tag) else { continue };
        if number <= best {
            continue;
        }
        let Some(assets) = release["assets"].as_array() else {
            continue;
        };
        let mut matching = assets
            .iter()
            .filter(|a| a["name"] == name && a["state"] == "uploaded");
        let Some(entry) = matching.next() else {
            continue;
        };
        if matching.next().is_some() {
            continue;
        }
        let Some(size) = entry["size"].as_u64().filter(|s| (1..=MAX).contains(s)) else {
            continue;
        };
        let Some(hash) = entry["digest"]
            .as_str()
            .and_then(|s| s.strip_prefix("sha256:"))
            .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
        else {
            continue;
        };
        let notes: String = release["body"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(8000)
            .collect();
        best = number;
        selected = json!({"current":current,"version":tag,"asset":name,"size":size,
            "digest":hash.to_ascii_lowercase(),"notes":notes,"available":true});
    }
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn latest_only_for_requested_channel() {
        let mut item = json!({"draft":false,"prerelease":false,"tag_name":"v1.10.0","body":"hello","assets":[
            {"name":"app.msi","state":"uploaded","size":999,"digest":format!("sha256:{}","a".repeat(64))}
        ]});
        let mut list = json!([item]);
        for (key, value) in [
            ("prerelease", json!(true)),
            ("draft", json!(true)),
            ("tag_name", json!("v99.01.0")),
        ] {
            let mut other = item.clone();
            other["tag_name"] = json!("v99.0.0");
            other[key] = value;
            list.as_array_mut().unwrap().push(other)
        }
        item["tag_name"] = json!("v20.0.0");
        for (key, value) in [
            ("name", json!("app.exe")),
            ("digest", Value::Null),
            ("size", json!(0)),
            ("state", json!("new")),
        ] {
            let mut other = item.clone();
            other["assets"][0][key] = value;
            list.as_array_mut().unwrap().push(other)
        }
        let info = latest(&list, "1.9.0", "app.msi").unwrap();
        assert_eq!(info["version"], "1.10.0");
        assert_eq!(info["notes"], "hello");
        assert_eq!(info["digest"], "a".repeat(64));
        assert_eq!(
            latest(&list, "1.10.0", "app.msi").unwrap()["available"],
            false
        );
        assert_eq!(
            latest(&list, "1.9.0", "app.exe").unwrap()["version"],
            "20.0.0"
        );
        assert!(latest(&json!({}), "1.9.0", "app.exe").is_err());
    }
}
