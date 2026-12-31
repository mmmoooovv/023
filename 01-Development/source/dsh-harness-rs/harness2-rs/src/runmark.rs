//! Trial identity: was this rollout finished, and by this configuration?

use std::path::Path;

use crate::json::Json;
use crate::util::{rel_posix, sha1_hex, walk_files};

pub const MARK: &str = ".adapt_complete";
pub const VERSION: u32 = 1;

fn ignored(name: &str) -> bool {
    name == "__pycache__" || name.ends_with(".pyc") || name == ".DS_Store"
}

pub fn fingerprint(harness_dir: Option<&str>) -> String {
    let Some(dir) = harness_dir else { return "base".into() };
    let root = Path::new(dir);
    if !root.is_dir() {
        return "absent".into();
    }
    let mut buf: Vec<u8> = Vec::new();
    for p in walk_files(root) {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if name == MARK || ignored(&name) {
            continue;
        }
        let rel = rel_posix(root, &p);
        buf.extend_from_slice(rel.as_bytes());
        buf.push(0);
        match std::fs::read(&p) {
            Ok(b) => buf.extend_from_slice(&b),
            Err(_) => buf.extend_from_slice(b"<unreadable>"),
        }
        buf.push(0);
    }
    sha1_hex(&buf)[..16].to_string()
}

pub fn inputs_fingerprint(task_prompt: &str, files_dir: Option<&str>) -> String {
    let mut buf: Vec<u8> = Vec::new();
    buf.extend_from_slice(b"prompt\0");
    buf.extend_from_slice(task_prompt.as_bytes());
    buf.push(0);
    if let Some(dir) = files_dir {
        let root = Path::new(dir);
        if root.is_dir() {
            for p in walk_files(root) {
                let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                if ignored(&name) {
                    continue;
                }
                let rel = rel_posix(root, &p);
                buf.extend_from_slice(rel.as_bytes());
                buf.push(0);
                match std::fs::read(&p) {
                    Ok(b) => buf.extend_from_slice(&b),
                    Err(_) => buf.extend_from_slice(b"<unreadable>"),
                }
                buf.push(0);
            }
        }
    }
    sha1_hex(&buf)[..16].to_string()
}

pub fn mark_complete(where_: &str, run_id: &str, harness_dir: Option<&str>, inputs: Option<&str>, extra: &Json) -> std::io::Result<()> {
    let d = Path::new(where_);
    std::fs::create_dir_all(d)?;
    let mut payload = Json::obj();
    payload.set("version", Json::int(VERSION as i64));
    payload.set("run_id", Json::str(run_id));
    payload.set("at", Json::float(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|x| x.as_secs_f64()).unwrap_or(0.0)));
    payload.set("harness", Json::str(fingerprint(harness_dir)));
    if let Some(m) = extra.as_obj() {
        for (k, v) in m {
            payload.set(k, v.clone());
        }
    }
    if let Some(i) = inputs {
        payload.set("inputs", Json::str(i));
    }
    let tmp = d.join(format!("{MARK}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, payload.to_string_pretty())?;
    std::fs::rename(&tmp, d.join(MARK))?;
    Ok(())
}

pub fn read_mark(where_: &str) -> Option<Json> {
    let text = std::fs::read_to_string(Path::new(where_).join(MARK)).ok()?;
    Json::parse(&text).ok()
}

pub fn is_complete(where_: &str, harness_dir: Option<&str>, match_harness: bool, inputs: Option<&str>) -> bool {
    let Some(m) = read_mark(where_) else { return false };
    if m.get("version").and_then(|v| v.as_i64()) != Some(VERSION as i64) {
        return false;
    }
    if let Some(i) = inputs {
        let recorded = m.get("inputs").and_then(|v| v.as_str());
        if recorded.is_some() && recorded != Some(i) {
            return false;
        }
    }
    if !match_harness {
        return true;
    }
    m.get("harness").and_then(|v| v.as_str()) == Some(fingerprint(harness_dir).as_str())
}
