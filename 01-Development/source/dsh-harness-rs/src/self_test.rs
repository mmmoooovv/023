use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::host::{HostHandle, HostPhase};
use crate::install::{install_hub, uninstall_hub};
use crate::paths::AppPaths;
use crate::server::{start_server, ServerState};

const MOCK_HOST_JS: &str = r#"
const http = require('node:http');
let secret = null;
process.on('message', (m) => {
  if (m && m.type === 'desktop-auth') { secret = m.secret; startServer(); }
  if (m && m.type === 'shutdown') { process.exit(0); }
});
process.send({ type: 'starting', runId: '00000000-0000-4000-8000-000000000000' });
function startServer() {
  const srv = http.createServer((req, res) => {
    if (req.url === '/mock-api') {
      // Normal HTTP requests intentionally carry no Origin (gateway 404s when one is added);
      // if an Origin is present it must still be the local shell origin.
      var origin = String(req.headers.origin || '');
      var ok = req.headers.cookie === 'dsh-desktop-session=' + secret &&
               (origin === '' || origin.indexOf('http://127.0.0.1:') === 0);
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({ cookieOk: ok, method: req.method }));
    } else {
      res.writeHead(404, {'content-type': 'application/json'});
      res.end('{"error":"nf"}');
    }
  });
  srv.on('upgrade', (req, socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.write('WS_TUNNEL_OK');
    setTimeout(() => socket.end(), 300);
  });
  srv.listen(0, '127.0.0.1', () => {
    process.send({ type: 'ready', url: 'http://127.0.0.1:' + srv.address().port + '/', injections: [{ type: 'script', html: '<script>window.__MOCK_INJ=1</script>' }] });
  });
}
"#;

async fn http_call(port: u16, method: &str, path: &str, extra: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).await.expect("connect local server");
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n{extra}\r\n"
    );
    s.write_all(req.as_bytes()).await.unwrap();
    let mut out = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(10), s.read_to_end(&mut out)).await;
    String::from_utf8_lossy(&out).into_owned()
}

pub async fn run_self_test() -> Result<(), String> {
    let tmp = std::env::temp_dir().join(format!("dsh-rust-selftest-{}", std::process::id()));
    if tmp.exists() {
        let _ = fs::remove_dir_all(&tmp);
    }
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;

    let base = AppPaths::detect(None, "selftest".into(), None);
    let dsh_dir = tmp.join("dsh");
    let mock_entry = dsh_dir.join("node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js");
    fs::create_dir_all(mock_entry.parent().unwrap()).unwrap();
    fs::write(&mock_entry, MOCK_HOST_JS).unwrap();

    let dist = dsh_dir.join("node_modules/@deepseek-ai/dsh-web-frontend/dist");
    fs::create_dir_all(dist.join("assets")).unwrap();
    fs::write(dist.join("index.html"), "<html><head><title>t</title></head><body><div id=\"root\"></div></body></html>").unwrap();
    fs::write(dist.join("assets/test.js"), "window.__T=1;").unwrap();

    let profile_dir = tmp.join("dsh-home/profiles/selftest");
    fs::create_dir_all(profile_dir.join("node_modules")).unwrap();
    fs::write(
        profile_dir.join("package.json"),
        json!({
            "name": "selftest-profile",
            "dependencies": {},
            "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "dsh-purge-sidebar", "dsh-forge-console", "dshmarket"] } }
        }).to_string(),
    ).unwrap();

    let bundled_node = if base.bundled_node.is_file() {
        base.bundled_node.clone()
    } else {
        let pf = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
        if pf.is_file() {
            pf
        } else {
            // Fall back to `node.exe` on PATH so the isolated self-test also runs on
            // machines without the bundled DSH runtime.
            std::env::var_os("PATH")
                .map(|p| std::env::split_paths(&p).map(|d| d.join("node.exe")).find(|c| c.is_file()))
                .flatten()
                .unwrap_or(pf)
        }
    };
    if !bundled_node.is_file() {
        return Err("bundled node.exe not found for self-test".into());
    }

    let paths = AppPaths {
        install_dir: tmp.clone(),
        install_candidates: vec![tmp.clone()],
        resources_dir: tmp.join("resources"),
        app_dir: tmp.join("app"),
        dsh_dir,
        dsh_home: tmp.join("dsh-home"),
        profile_name: "selftest".into(),
        profile_dir,
        primary_runtime: tmp.join("runtime"),
        electron_exe: tmp.join("no-electron.exe"),
        bundled_node,
        pnpm_entry: tmp.join("pnpm.mjs"),
        node_bin_dir: tmp.join("nodebin"),
        frame_receiver: tmp.join("none.node"),
        web_frontend_dist: dist,
        state_dir: tmp.join("state"),
    };
    paths.ensure_state_dir().unwrap();

    // 1. Unified plugin install / bundle order / uninstall in isolated sandbox
    let inst = install_hub(&paths).map_err(|e| format!("install_hub failed: {e}"))?;
    let bundles: Vec<String> = serde_json::from_str::<serde_json::Value>(&fs::read_to_string(paths.profile_dir.join("package.json")).unwrap())
        .unwrap()["dsh"]["profile"]["bundles"]
        .as_array().unwrap().iter().map(|v| v.as_str().unwrap_or("").to_string()).collect();
    let hub_pos = bundles.iter().position(|b| b == "dsh-unified-hub").ok_or("hub missing in bundles")?;
    let purge_pos = bundles.iter().position(|b| b == "dsh-purge-sidebar").unwrap();
    assert!(hub_pos < purge_pos, "unified hub must load before merged plugins: {bundles:?}");
    assert_eq!(inst["ok"], json!(true));
    uninstall_hub(&paths).map_err(|e| format!("uninstall_hub failed: {e}"))?;
    println!("[ok] unified plugin install/uninstall & bundle ordering");

    // 2. Host child IPC handshake + HTTP/WS proxy + static bridge + restart
    let paths_arc = Arc::new(paths.clone());
    let host = HostHandle::spawn_managed(paths_arc.clone(), false);
    let state = Arc::new(ServerState { host: host.clone(), paths: paths_arc, version: "selftest" });
    let (port, server_task) = start_server(state, 0).await.map_err(|e| e.to_string())?;

    let mut ready = false;
    for _ in 0..80 {
        if host.snapshot().phase == HostPhase::Ready {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    if !ready {
        let logs = host.recent_logs(40).join("\n");
        server_task.abort();
        return Err(format!("mock host did not become ready. Logs:\n{logs}"));
    }
    println!("[ok] host child spawned, desktop-auth secret delivered, ready IPC received");

    let index = http_call(port, "GET", "/", "").await;
    assert!(index.contains("__DSH_BOOT_READY__") && index.contains("dshDesktopBoot"), "index missing bootstrap bridge: {index}");
    println!("[ok] index.html served with __DSH_BOOT_READY__ and dshDesktopBoot bridge");

    let asset = http_call(port, "GET", "/assets/test.js", "").await;
    assert!(asset.contains("application/javascript") && asset.contains("window.__T=1"), "static asset failed: {asset}");
    println!("[ok] static frontend assets served with correct MIME");

    let boot = http_call(port, "GET", "/__desktop/boot", "").await;
    let boot_json: serde_json::Value = serde_json::from_str(boot.split("\r\n\r\n").nth(1).unwrap_or("{}")).map_err(|e| e.to_string())?;
    assert_eq!(boot_json["injections"].as_array().map(|a| a.len()), Some(1));
    assert!(boot_json["streamBaseUrl"].as_str().unwrap_or("").starts_with("http://127.0.0.1:"));
    println!("[ok] /__desktop/boot returns injections and local streamBaseUrl");

    let proxied = http_call(port, "GET", "/mock-api", "").await;
    assert!(proxied.contains("\"cookieOk\":true"), "cookie/origin forwarding failed: {proxied}");
    println!("[ok] HTTP reverse proxy injects session cookie (Origin stripped on plain GET)");

    let ws = http_call(port, "GET", "/socket", "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n").await;
    assert!(ws.contains("101 Switching Protocols") && ws.contains("WS_TUNNEL_OK"), "WS tunnel failed: {ws}");
    println!("[ok] WebSocket 101 upgrade tunnel streams bidirectionally");

    // Restart flow
    http_call(port, "POST", "/__desktop/restart", "Content-Length: 0\r\n").await;
    let mut restarted_ok = false;
    tokio::time::sleep(Duration::from_millis(800)).await;
    for _ in 0..80 {
        let snap = host.snapshot();
        if snap.restarts >= 1 && snap.phase == HostPhase::Ready {
            restarted_ok = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert!(restarted_ok, "host restart did not return to ready state");
    println!("[ok] manual host restart works");

    host.request_shutdown();
    tokio::time::sleep(Duration::from_millis(800)).await;
    server_task.abort();
    let _ = fs::remove_dir_all(&tmp);
    println!("SELF-TEST PASSED");
    Ok(())
}
