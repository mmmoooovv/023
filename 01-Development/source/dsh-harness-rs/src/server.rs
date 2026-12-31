use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tokio::net::{TcpListener, TcpStream};

use crate::host::{HostHandle, HostPhase};
use crate::paths::{is_path_inside, AppPaths};
use crate::proxy::{proxy_to_host, read_request_head, send_response};
use crate::util::host_port_of;

pub struct ServerState {
    pub host: HostHandle,
    pub paths: Arc<AppPaths>,
    pub version: &'static str,
}

pub async fn start_server(
    state: Arc<ServerState>,
    port: u16,
) -> std::io::Result<(u16, tokio::task::JoinHandle<()>)> {
    let listener = TcpListener::bind(("127.0.0.1", port)).await?;
    let local_port = listener.local_addr()?.port();
    let handle = tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let st = Arc::clone(&state);
                    tokio::spawn(async move {
                        let _ = handle_client(stream, st, local_port).await;
                    });
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
            }
        }
    });
    Ok((local_port, handle))
}

fn mime_for(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" | "webmanifest" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn bootstrap_injection(listen_port: u16) -> String {
    format!(
        "<script>globalThis.__DSH_BOOT_READY__=Promise.withResolvers();globalThis.dshDesktopBoot={{ready:()=>fetch('/__desktop/boot',{{cache:'no-store'}}).then(r=>{{if(!r.ok)throw new Error('boot HTTP '+r.status);return r.json();}}),failed:m=>fetch('/__desktop/log-failure',{{method:'POST',body:String(m)}}).catch(()=>{{}})}};globalThis.dshDesktop={{protocolVersion:1,keyboard:{{subscribe:function(){{return function(){{}};}},closeWindow:function(){{return Promise.resolve();}}}},shortcuts:{{subscribe:function(){{return function(){{}};}},get:function(){{return Promise.resolve({{status:'unreadable',snapshot:{{sequence:0,revision:0,bindings:[]}}}});}},edit:function(){{return Promise.resolve({{status:'unreadable',snapshot:{{sequence:0,revision:0,bindings:[]}}}});}},recording:function(){{return Promise.resolve();}}}}}};document.documentElement.dataset.platform='win32';window.addEventListener('error',function(e){{try{{fetch('/__desktop/log-failure',{{method:'POST',body:'js-error: '+(e.message||'')+' @ '+(e.filename||'')+':'+(e.lineno||'')}});}}catch(_){{}}}},true);window.addEventListener('unhandledrejection',function(e){{try{{var r=e.reason;fetch('/__desktop/log-failure',{{method:'POST',body:'unhandled-rejection: '+String((r&&r.stack)||r).slice(0,600)}});}}catch(_){{}}}},true);</script><!-- rust-desktop-port:{listen_port} -->"
    )
}

async fn wait_ready(host: &HostHandle, max_secs: u64) -> bool {
    let mut rx = host.subscribe();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(max_secs);
    loop {
        if rx.borrow().phase == HostPhase::Ready {
            return true;
        }
        if timeout_at(deadline, &mut rx).await.is_err() {
            return false;
        }
    }
}

async fn timeout_at(deadline: tokio::time::Instant, rx: &mut tokio::sync::watch::Receiver<crate::host::HostSnapshot>) -> Result<(), ()> {
    match tokio::time::timeout_at(deadline, rx.changed()).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(()),
    }
}

async fn handle_client(mut stream: TcpStream, state: Arc<ServerState>, listen_port: u16) -> std::io::Result<()> {
    stream.set_nodelay(true).ok();
    let req = match read_request_head(&mut stream).await? {
        Some(r) => r,
        None => return Ok(()),
    };
    let raw_path = req.target.split('?').next().unwrap_or("/");
    let route = percent_decode(raw_path);
    let method = req.method.as_str();

    if method == "GET" && (route == "/" || route == "/index.html") {
        // Instant shell-first UX: while the Host runtime + plugins are still booting in
        // the background, serve a lightweight splash page that auto-enters the real app
        // once `phase == "ready"`. No blocking, no blank tab during the 1–3 min cold boot.
        let snap0 = state.host.snapshot();
        if !snap0.attached && snap0.phase != HostPhase::Ready {
            return send_response(&mut stream, 200, "text/html; charset=utf-8", "", SPLASH_HTML.as_bytes()).await;
        }
        if state.host.snapshot().attached || state.host.snapshot().web_cli {
            // Attach mode / official web-CLI backend: serve the host's own document via proxy
            // with its session cookie instead of the local desktop index.html.
            let snap = state.host.snapshot();
            if let (Some(url), Some(port)) = (snap.url.as_deref(), snap.url.as_deref().and_then(host_port_of)) {
                let origin = crate::util::origin_of(url).unwrap_or_default();
                let mut upstream = match TcpStream::connect(("127.0.0.1", port)).await {
                    Ok(u) => u,
                    Err(e) => return send_response(&mut stream, 503, "text/plain; charset=utf-8", "", format!("upstream connect: {e}").as_bytes()).await,
                };
                use tokio::io::AsyncWriteExt;
                let cookie_line = snap.cookie.as_deref().map(|c| format!("Cookie: {c}\r\n")).unwrap_or_default();
                let get = format!("GET / HTTP/1.1\r\nHost: {}\r\n{cookie_line}Origin: {origin}\r\nConnection: close\r\n\r\n", origin.trim_start_matches("http://"));
                upstream.write_all(get.as_bytes()).await?;
                return crate::proxy::relay_upstream_response(&mut upstream, &mut stream).await.map(|_| ());
            }
        }
        let idx_path = state.paths.web_frontend_dist.join("index.html");
        match tokio::fs::read(&idx_path).await {
            Ok(raw) => {
                let html = String::from_utf8_lossy(&raw);
                let inject = bootstrap_injection(listen_port);
                let body = if html.contains("<head>") {
                    html.replacen("<head>", &format!("<head>{inject}"), 1)
                } else {
                    format!("<!doctype html><html><head>{inject}</head><body>{html}</body></html>")
                };
                return send_response(&mut stream, 200, "text/html; charset=utf-8", "", body.as_bytes()).await;
            }
            Err(e) => {
                let msg = format!("web frontend dist not found at {}: {e}", state.paths.web_frontend_dist.display());
                return send_response(&mut stream, 503, "text/plain; charset=utf-8", "", msg.as_bytes()).await;
            }
        }
    }

    if method == "GET" && route == "/__desktop/boot" {
        if !wait_ready(&state.host, 180).await {
            let msg = serde_json::to_vec(&json!({ "error": "host runtime not ready within 180s", "status": state.host.status_json(state.version) })).unwrap();
            return send_response(&mut stream, 503, "application/json; charset=utf-8", "", &msg).await;
        }
        let snap = state.host.snapshot();
        let stream_base = if snap.attached {
            snap.origin.clone().unwrap_or_else(|| format!("http://127.0.0.1:{listen_port}"))
        } else {
            format!("http://127.0.0.1:{listen_port}")
        };
        let body = json!({
            "injections": snap.injections,
            "streamBaseUrl": stream_base,
        });
        let bytes = serde_json::to_vec(&body).unwrap_or_default();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", &bytes).await;
    }

    if method == "GET" && route == "/__desktop/status" {
        let mut v = state.host.status_json(state.version);
        let hub_dir = state.paths.dsh_home.join("plugins").join("dsh-unified-hub");
        v["unifiedHubInstalled"] = json!(hub_dir.join("package.json").is_file());
        v["unifiedHubProfile"] = crate::install::read_only_manifest_status(&state.paths);
        v["profile"] = json!(state.paths.profile_name);
        v["dshHome"] = json!(state.paths.dsh_home.to_string_lossy());
        let bytes = serde_json::to_vec(&v).unwrap_or_default();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", &bytes).await;
    }

    if method == "POST" && route == "/__desktop/restart" {
        if state.host.snapshot().attached {
            let b = br#"{"ok":false,"error":"attached mode does not own the host process"}"#;
            return send_response(&mut stream, 400, "application/json; charset=utf-8", "", b).await;
        }
        state.host.request_restart();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", br#"{"ok":true}"#).await;
    }

    if method == "GET" && route == "/__desktop/logs" {
        let bytes = serde_json::to_vec(&json!({ "lines": state.host.recent_logs(300) })).unwrap_or_default();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", &bytes).await;
    }

    if method == "GET" && route == "/__desktop/selfevolve" {
        let mut v = crate::selfevolve::status();
        v["kernelPrompt"] = crate::kernel_prompt::status(&state.paths.profile_dir);
        let bytes = serde_json::to_vec(&v).unwrap_or_default();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", &bytes).await;
    }

    if method == "GET" && route == "/__desktop/kernel-prompt" {
        let bytes = serde_json::to_vec(&crate::kernel_prompt::status(&state.paths.profile_dir)).unwrap_or_default();
        return send_response(&mut stream, 200, "application/json; charset=utf-8", "", &bytes).await;
    }

    if method == "POST" && route == "/__desktop/log-failure" {
        // Read the renderer-supplied failure message so it shows up in /__desktop/logs.
        let mut msg = String::new();
        if let Some(cl) = crate::proxy::header_value(&req.headers, "content-length") {
            if let Ok(n) = cl.parse::<usize>() {
                let want = n.min(8192);
                msg = String::from_utf8_lossy(&req.leftover[..want.min(req.leftover.len())]).to_string();
                if msg.len() < want {
                    use tokio::io::AsyncReadExt;
                    let mut buf = vec![0u8; want - msg.len()];
                    if let Ok(Ok(k)) = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf)).await {
                        msg.push_str(&String::from_utf8_lossy(&buf[..k]));
                    }
                }
            }
        }
        let clean: String = msg.chars().filter(|c| !c.is_control()).take(4000).collect();
        state.host.push_log(&format!("renderer reported dshDesktopBoot.failed: {clean}"));
        return send_response(&mut stream, 204, "application/json; charset=utf-8", "", b"").await;
    }

    if method == "GET" && (route == "/__desktop/shell" || route == "/__desktop/shell/") {
        let html = SHELL_HTML;
        return send_response(&mut stream, 200, "text/html; charset=utf-8", "", html.as_bytes()).await;
    }

    // Static files belonging to the packaged web frontend dist
    if method == "GET" || method == "HEAD" {
        let rel = route.trim_start_matches('/');
        if !rel.is_empty() && !rel.starts_with("__desktop") {
            let candidate = state.paths.web_frontend_dist.join(rel);
            if candidate.is_file() && is_path_inside(&candidate, &state.paths.web_frontend_dist) {
                if let Ok(bytes) = tokio::fs::read(&candidate).await {
                    let mime = mime_for(&route);
                    return send_response(&mut stream, 200, mime, "", &bytes).await;
                }
            }
        }
    }

    // Fallback proxy to owned Host (API calls, WS upgrade, plugin bundles, RPC endpoints)
    let snap = state.host.snapshot();
    if let (Some(url), Some(origin)) = (snap.url.as_deref(), snap.origin.as_deref()) {
        if let Some(port) = host_port_of(url) {
            return proxy_to_host(&mut stream, &req, port, origin, snap.cookie.as_deref()).await.map(|_| ());
        }
    }
    let msg = serde_json::to_vec(&json!({
        "error": "DSH host runtime is not ready yet",
        "phase": snap.phase.as_str(),
        "statusEndpoint": "/__desktop/status",
        "shell": format!("http://127.0.0.1:{listen_port}/__desktop/shell"),
    }))
    .unwrap_or_default();
    send_response(&mut stream, 503, "application/json; charset=utf-8", "", &msg).await
}

const SHELL_HTML: &str = r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DeepSeek Harness · Rust 桌面壳控制台</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; background: #0e1117; color: #e6edf3; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 32px 28px; }
  h1 { font-size: 22px; margin: 0 0 6px; font-weight: 600; }
  .sub { color: #8b949e; font-size: 13px; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 16px; }
  .k { color: #8b949e; font-size: 12px; margin-bottom: 8px; }
  .v { font-size: 20px; font-weight: 600; }
  .ok { color: #3fb950; } .warn { color: #d29922; } .bad { color: #f85149; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 22px; }
  button, a.btn { background: #238636; color: #fff; border: 1px solid rgba(255,255,255,.12); padding: 10px 16px; border-radius: 8px; font-size: 14px; cursor: pointer; text-decoration: none; }
  button.secondary, a.secondary { background: #21262d; color: #e6edf3; }
  pre { background: #010409; border: 1px solid #30363d; border-radius: 10px; padding: 14px; max-height: 360px; overflow: auto; font-size: 12px; line-height: 1.5; white-space: pre-wrap; }
</style>
</head>
<body>
<div class="wrap">
  <h1>DeepSeek Harness · Rust 桌面壳</h1>
  <div class="sub">替代 Electron 主进程 · 原生托管 Host 子进程 · HTTP / WebSocket 会话桥接 · 统一中枢融合插件</div>
  <div class="grid">
    <div class="card"><div class="k">Host 状态</div><div class="v" id="phase">—</div></div>
    <div class="card"><div class="k">子进程 PID</div><div class="v" id="pid">—</div></div>
    <div class="card"><div class="k">重试次数</div><div class="v" id="restarts">—</div></div>
    <div class="card"><div class="k">统一中枢插件</div><div class="v" id="hub">—</div></div>
  </div>
  <div class="actions">
    <a class="btn" href="/">进入 DeepSeek Harness 主界面</a>
    <a class="btn secondary" href="http://127.0.0.1:1" onclick="event.preventDefault();openApp()">以应用窗口打开</a>
    <button class="secondary" onclick="restartHost()">重启 Host 运行时</button>
    <button class="secondary" onclick="loadLogs()">刷新日志</button>
  </div>
  <div class="k">运行时日志（已自动脱敏 Cookie / Key）</div>
  <pre id="logs">加载中…</pre>
</div>
<script>
async function tick(){
  try {
    const r = await fetch('/__desktop/status', {cache:'no-store'});
    const s = await r.json();
    const p = document.getElementById('phase');
    p.textContent = s.phase;
    p.className = 'v ' + (s.phase === 'ready' ? 'ok' : (s.phase === 'failed' ? 'bad' : 'warn'));
    document.getElementById('pid').textContent = s.pid || '—';
    document.getElementById('restarts').textContent = s.restarts;
    document.getElementById('hub').textContent = s.unifiedHubInstalled ? '已安装' : '未安装';
  } catch(e) {}
}
async function loadLogs(){
  const r = await fetch('/__desktop/logs', {cache:'no-store'});
  const j = await r.json();
  const pre = document.getElementById('logs');
  pre.textContent = (j.lines || []).join('\n') || '(暂无日志)';
  pre.scrollTop = pre.scrollHeight;
}
async function restartHost(){
  if(!confirm('确定要重启 Host 运行时吗？')) return;
  await fetch('/__desktop/restart', {method:'POST'});
  setTimeout(()=>{location.href='/';}, 1200);
}
function openApp(){ window.open('/', '_blank', 'width=1440,height=940'); }
tick(); loadLogs();
setInterval(tick, 2000);
</script>
</body>
</html>
"#;

/// Instant shell page shown while the Host runtime (and its plugins) boots in the
/// background. It polls `/__desktop/status` and, once `phase == "ready"`, switches the
/// same window to the real application.
const SPLASH_HTML: &str = r##"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DeepSeek Harness · 启动中</title>
<style>
  :root { color-scheme: dark; }
  html,body { height:100%; }
  body { margin:0; font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif; background:#0e1117; color:#e6edf3; display:flex; align-items:center; justify-content:center; }
  .box { width: min(520px, 86vw); text-align:center; }
  .logo { width:64px; height:64px; margin:0 auto 18px; border-radius:18px; background:linear-gradient(135deg,#2563eb,#7c3aed); display:flex; align-items:center; justify-content:center; font-size:30px; }
  h1 { font-size:19px; font-weight:600; margin:0 0 6px; }
  .sub { color:#8b949e; font-size:13px; margin-bottom:26px; }
  .bar { height:6px; border-radius:999px; background:#21262d; overflow:hidden; }
  .bar > i { display:block; height:100%; width:35%; border-radius:999px; background:linear-gradient(90deg,#2563eb,#7c3aed); animation:slide 1.1s ease-in-out infinite; }
  @keyframes slide { 0%{transform:translateX(-100%)} 100%{transform:translateX(320%)} }
  .phase { margin-top:14px; font-size:13px; color:#c9d1d9; }
  .phase b { color:#58a6ff; }
  .hint { margin-top:8px; font-size:12px; color:#6e7681; line-height:1.6; }
  .log { margin-top:16px; text-align:left; background:#010409; border:1px solid #30363d; border-radius:8px; padding:10px 12px; max-height:150px; overflow:auto; font-size:11px; color:#8b949e; white-space:pre-wrap; display:none; }
  .link { color:#58a6ff; text-decoration:none; font-size:12px; }
  .link:hover { text-decoration:underline; }
</style>
</head>
<body>
<div class="box">
  <div class="logo">◈</div>
  <h1>DeepSeek Harness · Rust 桌面壳</h1>
  <div class="sub">外壳已就绪，正在后台加载运行时与插件（首次冷启动约 1–3 分钟）…</div>
  <div class="bar"><i></i></div>
  <div class="phase">阶段：<b id="phase">starting</b><span id="detail"></span></div>
  <div class="hint">
    插件与运行时在后台陆续加载，完成后会<b>自动进入主界面</b>，无需刷新。<br>
    <a class="link" href="/__desktop/shell" target="_blank">打开 Rust 原生控制台 ↗</a> · <a class="link" href="#" onclick="toggleLog();return false">查看启动日志</a>
  </div>
  <div class="log" id="log"></div>
</div>
<script>
(function(){
  var last = '', started = Date.now();
  function tick(){
    fetch('/__desktop/status', {cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
      var p = s.phase || 'starting';
      var el = document.getElementById('phase');
      if (p !== last) {
        last = p;
        el.textContent = p;
        el.style.color = p === 'ready' ? '#3fb950' : (p === 'failed' ? '#f85149' : '#d29922');
      }
      var el2 = document.getElementById('detail');
      var secs = Math.round((Date.now() - started) / 1000);
      if (p === 'failed') {
        el2.textContent = ' · 启动失败：' + (s.lastError || 'Host 未能启动') + ' · 已等待 ' + secs + 's';
        var logEl = document.getElementById('log');
        if (logEl.style.display !== 'block') {
          logEl.style.display = 'block';
          fetch('/__desktop/logs', {cache:'no-store'}).then(function(r){return r.json();}).then(function(j){
            logEl.textContent = (j.lines || []).slice(-60).join('\n') || '(暂无日志)';
            logEl.scrollTop = logEl.scrollHeight;
          }).catch(function(){ logEl.textContent = '(日志不可用)'; });
        }
      } else {
        el2.textContent = ' · 已等待 ' + secs + 's' + (s.pid ? ' · host pid ' + s.pid : '');
      }
      if (p === 'ready') {
        el.textContent = 'ready — 正在进入主界面…';
        setTimeout(function(){ location.replace('/?booted=' + Date.now()); }, 650);
        return;
      }
      setTimeout(tick, 900);
    }).catch(function(){
      document.getElementById('phase').textContent = 'waiting';
      setTimeout(tick, 1500);
    });
  }
  tick();
  window.toggleLog = function(){
    var el = document.getElementById('log');
    if (el.style.display === 'block') { el.style.display = 'none'; return; }
    el.style.display = 'block';
    fetch('/__desktop/logs', {cache:'no-store'}).then(function(r){return r.json();}).then(function(j){
      var lines = (j.lines || []);
      el.textContent = lines.slice(-60).join('\n') || '(暂无日志)';
      el.scrollTop = el.scrollHeight;
    }).catch(function(){ el.textContent = '(日志不可用)'; });
  };
})();
</script>
</body>
</html>
"##;
