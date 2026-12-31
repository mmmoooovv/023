use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::paths::AppPaths;
use crate::util::now_ms;

pub const HUB_ID: &str = "dsh-unified-hub";

pub fn plugin_files() -> [(&'static str, &'static str); 5] {
    [
        ("package.json", include_str!("../plugins/dsh-unified-hub/package.json")),
        ("index.js", include_str!("../plugins/dsh-unified-hub/index.js")),
        ("client.js", include_str!("../plugins/dsh-unified-hub/client.js")),
        ("cordis.patch.yml", include_str!("../plugins/dsh-unified-hub/cordis.patch.yml")),
        ("icon.svg", include_str!("../plugins/dsh-unified-hub/icon.svg")),
    ]
}

fn write_plugin_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    for (name, content) in plugin_files() {
        fs::write(dir.join(name), content.as_bytes()).map_err(|e| format!("write {name}: {e}"))?;
    }
    Ok(())
}

fn assert_hub_owned_dir(dir: &Path) -> bool {
    let pkg = dir.join("package.json");
    if !pkg.is_file() {
        return false;
    }
    fs::read_to_string(pkg)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
        .as_deref()
        == Some(HUB_ID)
}

pub fn install_hub(paths: &AppPaths) -> Result<Value, String> {
    let target_dir = paths.dsh_home.join("plugins").join(HUB_ID);
    write_plugin_dir(&target_dir)?;

    let profile_nm_dir = paths.profile_dir.join("node_modules").join(HUB_ID);
    if profile_nm_dir.exists() && !assert_hub_owned_dir(&profile_nm_dir) {
        return Err(format!(
            "refusing to overwrite non-hub directory at {}",
            profile_nm_dir.display()
        ));
    }
    write_plugin_dir(&profile_nm_dir)?;

    let manifest_path = paths.profile_dir.join("package.json");
    let original = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("read {}: {e}", manifest_path.display()))?;

    // Back up manifest before modification; never touch any credential or key file.
    let backup_path = paths
        .profile_dir
        .join(format!("package.json.bak-unified-hub-{}", now_ms()));
    fs::write(&backup_path, original.as_bytes()).map_err(|e| format!("write backup: {e}"))?;

    let mut doc: Value = serde_json::from_str(&original).map_err(|e| format!("parse profile package.json: {e}"))?;
    let link_spec = format!("link:{}", target_dir.to_string_lossy().replace('\\', "/"));
    doc["dependencies"][HUB_ID] = Value::String(link_spec);

    let bundles = doc["dsh"]["profile"]["bundles"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let mut kept: Vec<Value> = bundles.into_iter().filter(|b| b.as_str() != Some(HUB_ID)).collect();
    let anchors = [
        "dsh-purge-sidebar",
        "dsh-purge",
        "dsh-forge-console",
        "dsh-hermes-hub",
        "@local/dsh-clashboard",
        "dshmarket",
        "dsh-plugin-archive-viewer",
    ];
    let pos = kept
        .iter()
        .position(|b| b.as_str().map(|s| anchors.contains(&s)).unwrap_or(false))
        .unwrap_or(kept.len());
    kept.insert(pos, Value::String(HUB_ID.to_string()));
    doc["dsh"]["profile"]["bundles"] = Value::Array(kept);

    let rendered = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n";
    fs::write(&manifest_path, rendered.as_bytes()).map_err(|e| format!("write profile package.json: {e}"))?;

    Ok(json!({
        "ok": true,
        "pluginDir": target_dir.to_string_lossy(),
        "profileNodeModules": profile_nm_dir.to_string_lossy(),
        "manifestBackup": backup_path.to_string_lossy(),
        "bundlePosition": pos,
        "note": "Original sidebar plugins remain installed so their backend APIs stay alive; unified hub merges their left-sidebar entries into one tabbed panel.",
    }))
}

pub fn uninstall_hub(paths: &AppPaths) -> Result<Value, String> {
    let manifest_path = paths.profile_dir.join("package.json");
    let original = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("read {}: {e}", manifest_path.display()))?;
    let mut doc: Value = serde_json::from_str(&original).map_err(|e| e.to_string())?;

    if let Some(deps) = doc.get_mut("dependencies").and_then(|d| d.as_object_mut()) {
        deps.remove(HUB_ID);
    }
    if let Some(bundles) = doc["dsh"]["profile"]["bundles"].as_array_mut() {
        bundles.retain(|b| b.as_str() != Some(HUB_ID));
    }
    fs::write(&manifest_path, serde_json::to_string_pretty(&doc).unwrap_or_default() + "\n")
        .map_err(|e| format!("write manifest: {e}"))?;

    let nm_dir = paths.profile_dir.join("node_modules").join(HUB_ID);
    let mut removed = Vec::new();
    if nm_dir.exists() {
        if assert_hub_owned_dir(&nm_dir) {
            fs::remove_dir_all(&nm_dir).map_err(|e| format!("remove {}: {e}", nm_dir.display()))?;
            removed.push(nm_dir.to_string_lossy().to_string());
        } else {
            return Err(format!("refusing to remove unverified dir: {}", nm_dir.display()));
        }
    }
    Ok(json!({
        "ok": true,
        "removedNodeModules": removed,
        "note": "Plugin source kept at ~/.dsh/plugins/dsh-unified-hub for inspection; removed bundle entry from desktop profile.",
    }))
}

pub fn read_only_manifest_status(paths: &AppPaths) -> Value {
    let p: PathBuf = paths.profile_dir.join("package.json");
    let enabled = fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["dsh"]["profile"]["bundles"].as_array().map(|a| a.iter().any(|x| x.as_str() == Some(HUB_ID))))
        .unwrap_or(false);
    json!({ "enabledInProfile": enabled })
}
