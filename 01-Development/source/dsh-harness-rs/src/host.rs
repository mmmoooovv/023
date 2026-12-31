use std::collections::VecDeque;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, watch};

use crate::paths::AppPaths;
use crate::util::{make_auth_secret, now_ms, origin_of, redact_secrets};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostPhase {
    Starting,
    Ready,
    Failed,
    Stopped,
    Restarting,
}

impl HostPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Ready => "ready",
            Self::Failed => "failed",
            Self::Stopped => "stopped",
            Self::Restarting => "restarting",
        }
    }
}

#[derive(Clone, Debug)]
pub struct HostSnapshot {
    pub phase: HostPhase,
    pub url: Option<String>,
    pub origin: Option<String>,
    /// Private session cookie. Never serialize into HTTP responses or logs.
    pub cookie: Option<String>,
    pub injections: Vec<Value>,
    pub launcher_pid: Option<u32>,
    pub child_pid: Option<u32>,
    pub restarts: u32,
    pub last_error: Option<String>,
    pub started_at_ms: u64,
    pub attached: bool,
    /// True when the backend is the official `@deepseek-ai/dsh` npm CLI (`dsh web`) instead of
    /// the private Electron `dsh-desktop-host` package.
    pub web_cli: bool,
}

impl Default for HostSnapshot {
    fn default() -> Self {
        Self {
            phase: HostPhase::Starting,
            url: None,
            origin: None,
            cookie: None,
            injections: Vec::new(),
            launcher_pid: None,
            child_pid: None,
            restarts: 0,
            last_error: None,
            started_at_ms: now_ms(),
            attached: false,
            web_cli: false,
        }
    }
}

#[derive(Debug)]
pub enum HostCmd {
    Restart,
    Shutdown,
}

#[derive(Clone)]
pub struct HostHandle {
    pub rx: watch::Receiver<HostSnapshot>,
    cmd_tx: mpsc::UnboundedSender<HostCmd>,
    pub logs: Arc<Mutex<VecDeque<String>>>,
}

impl HostHandle {
    pub fn snapshot(&self) -> HostSnapshot {
        self.rx.borrow().clone()
    }

    pub fn subscribe(&self) -> watch::Receiver<HostSnapshot> {
        self.rx.clone()
    }

    pub fn request_restart(&self) {
        let _ = self.cmd_tx.send(HostCmd::Restart);
    }

    pub fn request_shutdown(&self) {
        let _ = self.cmd_tx.send(HostCmd::Shutdown);
    }

    pub fn push_log(&self, line: &str) {
        let clean = redact_secrets(line);
        let mut guard = self.logs.lock().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= 600 {
            guard.pop_front();
        }
        guard.push_back(clean.trim_end().to_string());
    }

    pub fn recent_logs(&self, n: usize) -> Vec<String> {
        let guard = self.logs.lock().unwrap_or_else(|e| e.into_inner());
        let skip = guard.len().saturating_sub(n);
        guard.iter().skip(skip).cloned().collect()
    }

    pub fn status_json(&self, rust_version: &str) -> Value {
        let s = self.snapshot();
        json!({
            "phase": s.phase.as_str(),
            "url": s.url,
            "pid": s.child_pid,
            "launcherPid": s.launcher_pid,
            "restarts": s.restarts,
            "lastError": s.last_error,
            "startedAtMs": s.started_at_ms,
            "attached": s.attached,
            "webCli": s.web_cli,
            "shell": "rust",
            "shellVersion": rust_version,
        })
    }

    pub fn attached(host_url: &str, cookie: Option<String>) -> Self {
        let (tx, rx) = watch::channel(HostSnapshot {
            phase: HostPhase::Ready,
            url: Some(host_url.to_string()),
            origin: origin_of(host_url),
            cookie,
            injections: Vec::new(),
            started_at_ms: now_ms(),
            attached: true,
            ..Default::default()
        });
        let (cmd_tx, _cmd_rx) = mpsc::unbounded_channel();
        // Keep tx alive via a detached task holding it in channel sender closure
        std::mem::forget(tx);
        Self {
            rx,
            cmd_tx,
            logs: Arc::new(Mutex::new(VecDeque::new())),
        }
    }

    pub fn spawn_managed(paths: Arc<AppPaths>, auto_restart: bool) -> Self {
        let (tx, rx) = watch::channel(HostSnapshot::default());
        let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
        let logs = Arc::new(Mutex::new(VecDeque::new()));
        let handle = Self { rx, cmd_tx, logs };
        let h2 = handle.clone();
        tokio::spawn(async move {
            supervisor_loop(paths, h2, tx, cmd_rx, auto_restart).await;
        });
        handle
    }
}

enum LoopExit {
    Restart,
    Shutdown,
    ChildExited(String),
}

async fn kill_tree(pid: Option<u32>) {
    if let Some(pid) = pid {
        let mut c = Command::new("taskkill");
        c.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        let _ = c.status().await;
    }
}

async fn supervisor_loop(
    paths: Arc<AppPaths>,
    h: HostHandle,
    tx: watch::Sender<HostSnapshot>,
    mut cmd_rx: mpsc::UnboundedReceiver<HostCmd>,
    auto_restart: bool,
) {
    let mut restart_count: u32 = 0;
    let desktop_entry = paths
        .dsh_dir
        .join("node_modules")
        .join("@deepseek-ai")
        .join("dsh-desktop-host")
        .join("lib")
        .join("index.js");
    loop {
        h.push_log(&format!("starting host runtime (profile={})...", paths.profile_name));
        let outcome = if desktop_entry.is_file() {
            run_child_once(&paths, &h, &tx, &mut cmd_rx, restart_count).await
        } else if let Some(cli) = paths.find_web_cli() {
            let (node, is_electron) = paths.node_program();
            h.push_log(&format!("desktop-host not installed; using @deepseek-ai/dsh web CLI: {}", cli.display()));
            run_web_cli_once(&paths, &h, &tx, &mut cmd_rx, restart_count, &node, is_electron, &cli).await
        } else {
            run_child_once(&paths, &h, &tx, &mut cmd_rx, restart_count).await
        };
        match outcome {
            LoopExit::Shutdown => {
                tx.send_modify(|s| s.phase = HostPhase::Stopped);
                h.push_log("host runtime stopped cleanly");
                break;
            }
            LoopExit::Restart => {
                restart_count += 1;
                tx.send_modify(|s| {
                    s.phase = HostPhase::Restarting;
                    s.restarts = restart_count;
                });
                tokio::time::sleep(Duration::from_millis(600)).await;
                continue;
            }
            LoopExit::ChildExited(msg) => {
                h.push_log(&format!("host child exited: {msg}"));
                tx.send_modify(|s| {
                    s.phase = HostPhase::Failed;
                    s.last_error = Some(redact_secrets(&msg));
                });
                if auto_restart && restart_count < 3 {
                    restart_count += 1;
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    continue;
                }
                break;
            }
        }
    }
}

async fn send_to_launcher(stdin: &mut tokio::process::ChildStdin, val: &Value) -> bool {
    let mut s = val.to_string();
    s.push('\n');
    stdin.write_all(s.as_bytes()).await.is_ok() && stdin.flush().await.is_ok()
}

async fn stop_child_gracefully(child: &mut Child, stdin: &mut tokio::process::ChildStdin) {
    let _ = send_to_launcher(stdin, &json!({ "cmd": "shutdown" })).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let _ = send_to_launcher(stdin, &json!({ "cmd": "kill" })).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let _ = child.start_kill();
}

async fn run_child_once(
    paths: &AppPaths,
    h: &HostHandle,
    tx: &watch::Sender<HostSnapshot>,
    cmd_rx: &mut mpsc::UnboundedReceiver<HostCmd>,
    restart_count: u32,
) -> LoopExit {
    let launcher = match paths.launcher_path() {
        Ok(p) => p,
        Err(e) => return LoopExit::ChildExited(format!("cannot write launcher script: {e}")),
    };
    let entry = paths
        .dsh_dir
        .join("node_modules")
        .join("@deepseek-ai")
        .join("dsh-desktop-host")
        .join("lib")
        .join("index.js");

    let mut cfg = json!({
        "entry": entry.to_string_lossy().replace('\\', "/"),
        "runtimeDir": paths.dsh_dir.to_string_lossy().replace('\\', "/"),
        "projectDir": paths.profile_dir.to_string_lossy().replace('\\', "/"),
        "primaryRuntime": paths.primary_runtime.to_string_lossy().replace('\\', "/"),
        "pnpm": paths.pnpm_entry.to_string_lossy().replace('\\', "/"),
        "nodeBin": paths.node_bin_dir.to_string_lossy().replace('\\', "/"),
        "env": {
            "DSH_PROFILE": paths.profile_name,
            "DSH_HOME": paths.dsh_home.to_string_lossy().replace('\\', "/"),
            "DSH_CLIENT_VERSION": "0.4.0-rust",
        }
    });
    if paths.frame_receiver.is_file() {
        cfg["frameReceiverPath"] = Value::String(paths.frame_receiver.to_string_lossy().replace('\\', "/"));
    }

    let (program, is_electron) = paths.node_program();
    let mut command = Command::new(&program);
    command
        .arg(&launcher)
        .arg(cfg.to_string())
        .current_dir(&paths.profile_dir)
        .env("DSH_PROFILE", &paths.profile_name)
        .env("DSH_HOME", &paths.dsh_home)
        .env("DSH_CLIENT_VERSION", "0.4.0-rust")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if is_electron {
        command.env("ELECTRON_RUN_AS_NODE", "1");
    } else {
        command.env_remove("ELECTRON_RUN_AS_NODE");
    }

    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => return LoopExit::ChildExited(format!("failed to spawn launcher {}: {e}", program.display())),
    };
    let launcher_pid = child.id();

    tx.send_modify(|s| {
        s.phase = HostPhase::Starting;
        s.url = None;
        s.origin = None;
        s.cookie = None;
        s.injections = Vec::new();
        s.launcher_pid = launcher_pid;
        s.child_pid = None;
        s.last_error = None;
        s.started_at_ms = now_ms();
        s.restarts = restart_count;
    });

    let stderr = child.stderr.take();
    if let Some(err) = stderr {
        let h_err = h.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                h_err.push_log(&format!("[launcher-stderr] {line}"));
            }
        });
    }

    let mut stdout = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    let mut stdin = child.stdin.take().expect("piped stdin");
    let mut secret: Option<String> = None;

    let exit_reason: LoopExit = loop {
        tokio::select! {
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(HostCmd::Shutdown) | None => {
                        stop_child_gracefully(&mut child, &mut stdin).await;
                        break LoopExit::Shutdown;
                    }
                    Some(HostCmd::Restart) => {
                        h.push_log("manual restart requested");
                        stop_child_gracefully(&mut child, &mut stdin).await;
                        break LoopExit::Restart;
                    }
                }
            }
            line_res = stdout.next_line() => {
                match line_res {
                    Ok(Some(line)) => {
                        let v: Value = match serde_json::from_str(&line) {
                            Ok(v) => v,
                            Err(_) => {
                                h.push_log(&line);
                                continue;
                            }
                        };
                        match v.get("ev").and_then(|x| x.as_str()) {
                            Some("spawned") => {
                                if let Some(pid) = v.get("pid").and_then(|x| x.as_u64()) {
                                    tx.send_modify(|s| s.child_pid = Some(pid as u32));
                                }
                            }
                            Some("ipc") => {
                                let data = v.get("data").cloned().unwrap_or(Value::Null);
                                let ty = data.get("type").and_then(|x| x.as_str()).unwrap_or("");
                                match ty {
                                    "starting" => {
                                        if secret.is_none() {
                                            let s = make_auth_secret();
                                            let cookie = format!("dsh-desktop-session={s}");
                                            let ok = send_to_launcher(&mut stdin, &json!({
                                                "cmd": "send",
                                                "message": { "type": "desktop-auth", "secret": s }
                                            })).await;
                                            if ok {
                                                secret = Some(s);
                                                tx.send_modify(|s| s.cookie = Some(cookie));
                                                h.push_log("desktop-auth secret delivered over IPC");
                                            } else {
                                                break LoopExit::ChildExited("failed to deliver desktop-auth over IPC".into());
                                            }
                                        }
                                    }
                                    "ready" => {
                                        if let Some(url) = data.get("url").and_then(|x| x.as_str()) {
                                            let origin = origin_of(url);
                                            let injections = data.get("injections")
                                                .and_then(|x| x.as_array())
                                                .cloned()
                                                .unwrap_or_default();
                                            let cookie = secret.as_ref().map(|s| format!("dsh-desktop-session={s}"));
                                            // Publish module id -> rev map for the proxy's stale-combo fallback.
                                            crate::proxy::update_module_revs(&injections);
                                            tx.send_modify(|st| {
                                                st.phase = HostPhase::Ready;
                                                st.url = Some(url.to_string());
                                                st.origin = origin;
                                                st.cookie = cookie;
                                                st.injections = injections;
                                                st.last_error = None;
                                            });
                                            h.push_log(&format!("host runtime ready at {url} (rust shell)"));
                                        }
                                    }
                                    "fatal" => {
                                        let msg = data.get("message").and_then(|x| x.as_str()).unwrap_or("unknown host fatal");
                                        let diag = data.get("diagnostic").and_then(|x| x.as_str()).unwrap_or("");
                                        let combined = format!("{msg}\n{diag}");
                                        h.push_log(&format!("host fatal: {combined}"));
                                        break LoopExit::ChildExited(combined);
                                    }
                                    "platform-session" => {
                                        h.push_log("platform-session event received");
                                    }
                                    _ => {}
                                }
                            }
                            Some("log") => {
                                let text = v.get("text").and_then(|x| x.as_str()).unwrap_or("");
                                let stream = v.get("stream").and_then(|x| x.as_str()).unwrap_or("stdout");
                                for l in text.lines() {
                                    if !l.trim().is_empty() {
                                        h.push_log(&format!("[{stream}] {l}"));
                                    }
                                }
                            }
                            Some("exit") => {
                                let code = v.get("code").and_then(|x| x.as_i64());
                                break LoopExit::ChildExited(format!("host exited with code {code:?}"));
                            }
                            Some("child-error") => {
                                let m = v.get("message").and_then(|x| x.as_str()).unwrap_or("child error");
                                h.push_log(m);
                            }
                            _ => {}
                        }
                    }
                    Ok(None) => {
                        break LoopExit::ChildExited("launcher stdout closed".into());
                    }
                    Err(e) => break LoopExit::ChildExited(format!("stdout read error: {e}")),
                }
            }
            _ = child.wait() => {
                break LoopExit::ChildExited("launcher process exited".into());
            }
        }
    };

    let _ = child.start_kill();
    kill_tree(launcher_pid).await;
    exit_reason
}

fn extract_token_url(line: &str) -> Option<String> {
    let idx = line.find("http://").or_else(|| line.find("https://"))?;
    let rest = &line[idx..];
    let end = rest.find(|c: char| c.is_whitespace()).unwrap_or(rest.len());
    let url = rest[..end].trim_end_matches(|c| matches!(c, ')' | '.' | ',' | '"' | '\''));
    if url.contains("token=") {
        Some(url.to_string())
    } else {
        None
    }
}

/// Exchange the one-time `?token=` login URL printed by `dsh web` for its session cookie.
async fn login_cookie(token_url: &str) -> Result<String, String> {
    let port = crate::util::host_port_of(token_url).ok_or_else(|| format!("bad host url: {token_url}"))?;
    let origin = crate::util::origin_of(token_url).unwrap_or_default();
    let host_header = origin.trim_start_matches("http://").trim_start_matches("https://").to_string();
    let rest = token_url.split_once("://").map(|(_, r)| r).unwrap_or(token_url);
    let path = rest.find('/').map(|i| &rest[i..]).unwrap_or("/");
    let mut stream = tokio::time::timeout(Duration::from_secs(10), tokio::net::TcpStream::connect(("127.0.0.1", port)))
        .await
        .map_err(|_| "login connect timeout".to_string())?
        .map_err(|e| format!("login connect: {e}"))?;
    let req = format!("GET {path} HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).await.map_err(|e| format!("login write: {e}"))?;
    let mut buf = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(15), stream.read_to_end(&mut buf)).await;
    let text = String::from_utf8_lossy(&buf);
    let head = text.split("\r\n\r\n").next().unwrap_or("");
    let mut cookies = Vec::new();
    for line in head.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("set-cookie") {
                if let Some(pair) = v.trim().split(';').next() {
                    if !pair.is_empty() {
                        cookies.push(pair.to_string());
                    }
                }
            }
        }
    }
    if cookies.is_empty() {
        return Err(format!(
            "login response had no Set-Cookie (head: {})",
            head.chars().take(200).collect::<String>()
        ));
    }
    Ok(cookies.join("; "))
}

/// Fallback managed backend: run the public `@deepseek-ai/dsh` CLI (`dsh web --no-open`),
/// capture its tokenized local URL, log in to obtain the session cookie, and expose it to the
/// Rust proxy with the same Ready/Origin/Cookie snapshot contract as `dsh-desktop-host`.
async fn run_web_cli_once(
    paths: &AppPaths,
    h: &HostHandle,
    tx: &watch::Sender<HostSnapshot>,
    cmd_rx: &mut mpsc::UnboundedReceiver<HostCmd>,
    restart_count: u32,
    node: &Path,
    is_electron: bool,
    cli: &Path,
) -> LoopExit {
    let _ = std::fs::create_dir_all(&paths.dsh_home);
    let mut command = Command::new(node);
    command
        .arg(cli)
        .args(["--profile", &paths.profile_name, "--no-open", "--port", "0"])
        .env("DSH_HOME", &paths.dsh_home)
        .env_remove("DSH_PROFILE")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if is_electron {
        command.env("ELECTRON_RUN_AS_NODE", "1");
    } else {
        command.env_remove("ELECTRON_RUN_AS_NODE");
    }
    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => return LoopExit::ChildExited(format!("failed to spawn dsh web CLI {}: {e}", node.display())),
    };
    let child_pid = child.id();

    tx.send_modify(|s| {
        s.phase = HostPhase::Starting;
        s.url = None;
        s.origin = None;
        s.cookie = None;
        s.injections = Vec::new();
        s.launcher_pid = child_pid;
        s.child_pid = None;
        s.last_error = None;
        s.started_at_ms = now_ms();
        s.restarts = restart_count;
        s.web_cli = true;
    });

    if let Some(err) = child.stderr.take() {
        let h_err = h.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                h_err.push_log(&format!("[web-cli-stderr] {line}"));
            }
        });
    }

    let mut stdout = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
    let mut ready = false;
    let exit_reason: LoopExit = loop {
        tokio::select! {
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(HostCmd::Shutdown) | None => {
                        let _ = child.start_kill();
                        break LoopExit::Shutdown;
                    }
                    Some(HostCmd::Restart) => {
                        h.push_log("manual restart requested");
                        let _ = child.start_kill();
                        break LoopExit::Restart;
                    }
                }
            }
            line_res = stdout.next_line() => {
                match line_res {
                    Ok(Some(line)) => {
                        if !ready {
                            if let Some(url) = extract_token_url(&line) {
                                match login_cookie(&url).await {
                                    Ok(cookie) => {
                                        let origin = origin_of(&url).unwrap_or_default();
                                        let base = format!("{}/", origin);
                                        tx.send_modify(|st| {
                                            st.phase = HostPhase::Ready;
                                            st.url = Some(base.clone());
                                            st.origin = Some(origin.clone());
                                            st.cookie = Some(cookie);
                                            st.injections = Vec::new();
                                            st.last_error = None;
                                            st.web_cli = true;
                                        });
                                        h.push_log(&format!("host runtime ready at {base} (web-cli backend)"));
                                        ready = true;
                                    }
                                    Err(e) => {
                                        h.push_log(&format!("web-cli login failed: {e}"));
                                        break LoopExit::ChildExited(format!("web-cli login failed: {e}"));
                                    }
                                }
                            } else if !line.trim().is_empty() {
                                h.push_log(&format!("[web-cli] {line}"));
                            }
                        }
                    }
                    Ok(None) => {
                        break LoopExit::ChildExited("dsh web stdout closed".into());
                    }
                    Err(e) => break LoopExit::ChildExited(format!("dsh web stdout error: {e}")),
                }
            }
            _ = child.wait() => {
                break LoopExit::ChildExited("dsh web process exited".into());
            }
        }
    };

    let _ = child.start_kill();
    kill_tree(child_pid).await;
    exit_reason
}
