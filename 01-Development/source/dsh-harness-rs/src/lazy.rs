//! Delayed plugin attach: boot the Host lean, then bring heavy plugin bundles back one by
//! one in the background ("先启动壳，再慢慢连接插件").
//!
//! The profile manifest keeps two extra lists under `dsh.profile`:
//!   - `lazyBundles`: bundles that are installed and selected but intentionally left out of
//!     the initial `bundles` list so the Host cold boot is fast. After the Host reports
//!     `ready`, the Rust shell re-enables them one at a time (via the `pluginManager`
//!     service's `setBundleEnabled`, which recomposes the profile live without restart).
//!   - `lazyPending`: bundles being attached right now / not yet attached.
//!
//! Both lists are plain strings and survive ordinary DSH tooling; `bundles` remains a
//! complete, valid list at every moment.

use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use crate::host::{HostHandle, HostPhase};
use crate::paths::AppPaths;

/// Bundles that are safe to defer (slow plugin hosts / non-boot-critical UI panels).
/// Core bundles (`@deepseek-ai/*` base, web-app, desktop-host, output) are never deferred.
pub const DEFAULT_DEFERRABLE: &[&str] = &[
    "dsh-purge",
    "dsh-forge",
    "dsh-hermes-hub",
    "@local/dsh-clashboard",
    "@local/dsh-threekit",
    "dsh-plugin-prompt-enhance",
    "hermes-mod-chat",
    "hermes-mod-cron",
    "hermes-mod-diag",
    "hermes-mod-gateway",
    "hermes-mod-kanban",
    "hermes-mod-sessions",
    "hermes-mod-skills",
    "hermes-mod-system",
    "local-skills-bridge",
    "dsh-session-cleaner",
    "@xiaoso/dsh-workflow-lite",
    "@minglink/dsh-jailbreak-workflow",
    "@ebony-vinyl/dsh-our-free-model",
];

fn profile_manifest(paths: &AppPaths) -> std::path::PathBuf {
    paths.profile_dir.join("package.json")
}

/// Reorder `bundles` so `deferrable` items listed in `lazyBundles` sit at the end, and the
/// remaining (boot-critical) ones stay at the front, preserving original relative order.
pub fn apply_lazy_plan(paths: &AppPaths, deferrable: &[&str]) -> Result<Value, String> {
    let path = profile_manifest(paths);
    let original = std::fs::read_to_string(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let mut doc: Value = serde_json::from_str(&original).map_err(|e| e.to_string())?;

    let bundles: Vec<String> = doc["dsh"]["profile"]["bundles"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();

    // Everything that is not boot-critical and not already lazy goes into lazy only if the
    // user opts in via HARNESS2_LAZY_PLUGINS or the default list. Core app bundles always boot.
    // Bundles already recorded as `lazyFailed` (attach failed in a previous run) stay in boot
    // so they are not retried forever.
    let failed: Vec<String> = doc["dsh"]["profile"]["lazyFailed"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    let mut boot: Vec<String> = Vec::new();
    let mut lazy: Vec<String> = Vec::new();
    for b in &bundles {
        let is_core = b.starts_with("@deepseek-ai/") || (b.starts_with("hermes-mod-") && b.contains("core"));
        if is_core || !deferrable.iter().any(|d| d == b) || failed.iter().any(|f| f == b) {
            boot.push(b.clone());
        } else {
            lazy.push(b.clone());
        }
    }

    // Already-attached pending bundles (from an earlier interrupted run) are put back in boot.
    if let Some(pending) = doc["dsh"]["profile"]["lazyPending"].as_array().cloned() {
        for p in pending.iter().filter_map(|v| v.as_str()) {
            if !boot.iter().any(|b| b == p) {
                boot.push(p.to_string());
            }
            lazy.retain(|l| l != p);
        }
    }

    doc["dsh"]["profile"]["bundles"] = Value::Array(boot.iter().map(|s| Value::String(s.clone())).collect());
    doc["dsh"]["profile"]["lazyBundles"] = Value::Array(lazy.iter().map(|s| Value::String(s.clone())).collect());

    let rendered = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n";
    std::fs::write(&path, rendered.as_bytes()).map_err(|e| format!("write {}: {e}", path.display()))?;
    Ok(json!({ "ok": true, "boot": boot.len(), "lazy": lazy.len(), "lazyBundles": lazy }))
}

/// Undo the lazy plan: move all `lazyBundles` back into `bundles` (original order: boot first,
/// then lazy). Clears the helper lists. Safe when no plan exists.
pub fn restore_all(paths: &AppPaths) -> Result<Value, String> {
    let path = profile_manifest(paths);
    let original = std::fs::read_to_string(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let mut doc: Value = serde_json::from_str(&original).map_err(|e| e.to_string())?;

    let mut bundles: Vec<String> = doc["dsh"]["profile"]["bundles"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();
    for key in ["lazyBundles", "lazyPending", "lazyFailed"] {
        if let Some(arr) = doc["dsh"]["profile"][key].as_array().cloned() {
            for x in arr.iter().filter_map(|v| v.as_str()) {
                if !bundles.iter().any(|b| b == x) {
                    bundles.push(x.to_string());
                }
            }
        }
        if let Some(obj) = doc["dsh"]["profile"].as_object_mut() {
            obj.remove(key);
        }
    }
    doc["dsh"]["profile"]["bundles"] = Value::Array(bundles.iter().map(|s| Value::String(s.clone())).collect());
    let rendered = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n";
    std::fs::write(&path, rendered.as_bytes()).map_err(|e| format!("write {}: {e}", path.display()))?;
    Ok(json!({ "ok": true, "bundles": bundles.len() }))
}

/// One step of the background attach: take the first pending lazy bundle and re-enable it
/// live via the Host's `pluginManager`. Returns `{done, bundle}`; `done=true` when nothing
/// is left.
pub async fn attach_next(paths: &Arc<AppPaths>, host: &HostHandle) -> Value {
    let snap = host.snapshot();
    if snap.phase != HostPhase::Ready {
        return json!({ "done": false, "phase": snap.phase.as_str(), "bundle": Value::Null });
    }
    let Some((origin, cookie)) = snap.origin.clone().zip(snap.cookie.clone()) else {
        return json!({ "done": false, "bundle": Value::Null });
    };

    // Pick next bundle and move it from lazyBundles to lazyPending in the manifest.
    let path = profile_manifest(paths);
    let Ok(original) = std::fs::read_to_string(&path) else {
        return json!({ "done": true, "bundle": Value::Null });
    };
    let Ok(mut doc) = serde_json::from_str::<Value>(&original) else {
        return json!({ "done": true, "bundle": Value::Null });
    };
    let next = doc["dsh"]["profile"]["lazyBundles"]
        .as_array()
        .and_then(|a| a.first())
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let Some(name) = next else {
        return json!({ "done": true, "bundle": Value::Null });
    };

    // Call the Host's plugin manager through the same loopback HTTP surface the web UI uses.
    // The Host exposes /api-ext/plugin.bundle.set (the Remote API wrapper for setBundleEnabled);
    // we go directly through the pluginManager hook we installed on the hub prefix route as a
    // fallback: POST /dsh-unified-hub/api/lazy-attach { bundle }.
    let url = format!("{origin}/dsh-unified-hub/api/lazy-attach");
    let body = json!({ "bundle": name }).to_string();
    let res = tokio::time::timeout(
        Duration::from_secs(120),
        crate::httpclient::post_json(&url, &body, &cookie),
    )
    .await;
    let (ok, detail) = match res {
        Ok(Ok(text)) => {
            let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let ok = parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            (ok, text.chars().take(300).collect::<String>())
        }
        Ok(Err(e)) => (false, e),
        Err(_) => (false, "timeout".to_string()),
    };

    // Move the bundle from lazyBundles to lazyPending regardless: the Host has recomposed
    // the profile manifest itself when the attach succeeded.
    let mut changed = false;
    if let Some(arr) = doc["dsh"]["profile"]["lazyBundles"].as_array_mut() {
        if let Some(pos) = arr.iter().position(|v| v.as_str() == Some(name.as_str())) {
            arr.remove(pos);
            changed = true;
        }
    }
    let profile = doc["dsh"]["profile"].as_object_mut();
    if let Some(p) = profile {
        let pending = p.entry("lazyPending").or_insert_with(|| Value::Array(Vec::new()));
        if let Some(pa) = pending.as_array_mut() {
            if !pa.iter().any(|v| v.as_str() == Some(name.as_str())) {
                pa.push(Value::String(name.clone()));
            }
        }
        // Bundles list: make sure the bundle is in `bundles` after successful attach.
        if ok {
            let bundles = p.entry("bundles").or_insert_with(|| Value::Array(Vec::new()));
            if let Some(ba) = bundles.as_array_mut() {
                if !ba.iter().any(|v| v.as_str() == Some(name.as_str())) {
                    ba.push(Value::String(name.clone()));
                }
            }
        } else {
            // A bundle that cannot be enabled live (incompatible version / unresolved / failed
            // composition) goes onto lazyFailed so the next boot keeps it in the main list and
            // it is not retried forever in the background.
            let failed = p.entry("lazyFailed").or_insert_with(|| Value::Array(Vec::new()));
            if let Some(fa) = failed.as_array_mut() {
                if !fa.iter().any(|v| v.as_str() == Some(name.as_str())) {
                    fa.push(Value::String(name.clone()));
                }
            }
        }
    }
    if changed {
        if let Ok(rendered) = serde_json::to_string_pretty(&doc) {
            let _ = std::fs::write(&path, rendered + "\n");
        }
    }
    json!({ "done": false, "bundle": name, "ok": ok, "detail": detail })
}

/// Background driver: poll until the Host is ready, then attach one lazy bundle per tick.
pub async fn background_attach(paths: Arc<AppPaths>, host: HostHandle) {
    // Wait for ready (max 10 min).
    let mut rx = host.subscribe();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
    loop {
        if rx.borrow().phase == HostPhase::Ready {
            break;
        }
        if tokio::time::timeout_at(deadline, rx.changed()).await.is_err() {
            return;
        }
    }
    host.push_log("[lazy] host ready — starting background plugin attach");
    let mut failed: Vec<String> = Vec::new();
    let mut quiet_cycles = 0u32;
    loop {
        if host.snapshot().phase != HostPhase::Ready {
            // Host restarted/crashed; wait for ready again.
            tokio::time::sleep(Duration::from_secs(3)).await;
            continue;
        }
        let res = attach_next(&paths, &host).await;
        let done = res.get("done").and_then(|v| v.as_bool()).unwrap_or(true);
        if done {
            quiet_cycles += 1;
            if quiet_cycles >= 3 {
                host.push_log("[lazy] all deferred plugins attached");
                break;
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        }
        quiet_cycles = 0;
        let bundle = res.get("bundle").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let ok = res.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
        if !ok {
            failed.push(bundle.clone());
        }
        host.push_log(&format!("[lazy] attach {bundle}: {}", if ok { "ok" } else { "failed" }));
        // Give each plugin a moment to mount before the next one; a slower ramp for the
        // first few (they were deferred because they are heavy), faster for the rest.
        let delay = if quiet_cycles == 0 && failed.is_empty() { 4 } else { 3 };
        tokio::time::sleep(Duration::from_secs(delay)).await;
        if failed.len() > 8 {
            // Many failures in this run: leave the rest for the next boot (they will be in
            // the boot list via lazyFailed).
            host.push_log("[lazy] too many attach failures — leaving the rest for next boot");
            break;
        }
    }
}
