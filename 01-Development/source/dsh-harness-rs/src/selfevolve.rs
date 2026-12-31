//! Self-evolution driver: wires the harness2-rs recursive engine (Propose-Probe-Compose,
//! experience library, selection/reflection) to a live DSH Host.
//!
//! The engine is `harness2_rs` (a library, compiled into this binary). This module
//! implements the two harness2 seams on top of the running DSH Host:
//!   - `BenchmarkAdapter`  — executes a task inside a real DSH session (session/create,
//!     session/prompt, session/wait, session/events) and reads back the answer.
//!   - `Proposer`          — runs one model session for propose/aggregate/select/experience
//!     labels, again through the DSH session RPC.
//!
//! Both seams are synchronous (`harness2_rs` is sync), so the RPC bridge runs a small
//! blocking HTTP client against the Host loopback origin (cookie-injected like the proxy).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use harness2_rs::proposer::{Proposer, ProposerError, Reply};
use harness2_rs::prompts::BenchPrompts;
use harness2_rs::spec::{BenchSpec, BenchmarkAdapter, ChannelSpec, SubstrateLike};
use harness2_rs::tree::SurfaceSpec;
use harness2_rs::util::Tree;

static RPC_SEQ: AtomicU64 = AtomicU64::new(1);

/// One DSH Host connection (loopback origin + session cookie).
#[derive(Debug, Clone)]
pub struct HostEndpoint {
    pub origin: String,
    pub cookie: String,
}

#[derive(Debug, Clone)]
pub struct SelfEvolveConfig {
    pub host: Option<HostEndpoint>,
    pub output_dir: PathBuf,
    pub task_prompt: String,
    pub domain: String,
    pub k: usize,
    pub mode: String,
    pub cwd: Option<String>,
    pub kernel_prompt_prefix: bool,
}

static LAST_CONFIG: OnceLock<Mutex<Option<SelfEvolveConfig>>> = OnceLock::new();
static LAST_STATUS: OnceLock<Mutex<Option<serde_json::Value>>> = OnceLock::new();

/// Configure the self-evolve driver (called from the shell when the Host is ready, or from
/// CLI). Background runs read this config.
pub fn configure(cfg: SelfEvolveConfig) -> Result<(), String> {
    if cfg.host.is_none() {
        return Err("self-evolve requires a ready DSH Host (no host endpoint available)".into());
    }
    let lock = LAST_CONFIG.get_or_init(|| Mutex::new(None));
    *lock.lock().map_err(|_| "config lock poisoned".to_string())? = Some(cfg);
    Ok(())
}

pub fn set_status(v: serde_json::Value) {
    let lock = LAST_STATUS.get_or_init(|| Mutex::new(None));
    if let Ok(mut g) = lock.lock() {
        *g = Some(v);
    }
}

pub fn status() -> serde_json::Value {
    let lock = LAST_STATUS.get_or_init(|| Mutex::new(None));
    lock.lock().ok().and_then(|g| g.clone()).unwrap_or_else(|| serde_json::json!({ "running": false, "configured": false }))
}

fn rpc_seq() -> u64 {
    RPC_SEQ.fetch_add(1, Ordering::SeqCst)
}

/// Blocking HTTP POST to the DSH Host RPC endpoint (`/api/<method>`).
fn rpc_call(ep: &HostEndpoint, method: &str, args: serde_json::Value, timeout_secs: u64) -> Result<serde_json::Value, String> {
    use std::io::{Read, Write};
    use std::net::TcpStream;

    let origin = ep.origin.trim_end_matches('/');
    let after = origin.split("://").nth(1).ok_or("bad origin")?;
    let (hostport, _) = after.split_once('/').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((after.to_string(), String::new()));
    let hostport = if hostport.contains(':') { hostport.clone() } else { format!("{hostport}:80") };
    let (host, port) = hostport.split_once(':').ok_or("bad hostport")?;
    let port: u16 = port.parse().map_err(|_| "bad port")?;

    let body = serde_json::json!({
        "type": "client-request",
        "rpcId": format!("selfevolve-{}", rpc_seq()),
        "method": method,
        "payload": { "args": args }
    })
    .to_string();

    let mut stream = TcpStream::connect((host, port)).map_err(|e| format!("connect {origin}: {e}"))?;
    stream.set_read_timeout(Some(Duration::from_secs(timeout_secs))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(30))).ok();
    let req = format!(
        "POST /api/{method} HTTP/1.1\r\nHost: {hostport}\r\nCookie: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        ep.cookie,
        body.len()
    );
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|e| e.to_string())?;

    let text = String::from_utf8_lossy(&raw);
    let Some(pos) = text.find("\r\n\r\n") else {
        return Err(format!("malformed rpc response: {}", text.chars().take(160).collect::<String>()));
    };
    let head = &text[..pos];
    let body_part = &text[pos + 4..];
    let body_text = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        dechunk(body_part)
    } else {
        body_part.to_string()
    };
    let parsed: serde_json::Value = serde_json::from_str(&body_text).map_err(|e| format!("bad rpc json: {e}: {}", body_text.chars().take(200).collect::<String>()))?;
    let result = parsed.get("result").cloned().unwrap_or(parsed);
    if result.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Ok(result.get("value").cloned().unwrap_or(serde_json::Value::Null))
    } else {
        Err(format!(
            "rpc {method} failed: {}",
            result
                .get("error")
                .map(|e| e.to_string())
                .unwrap_or_else(|| result.to_string())
        ))
    }
}

fn dechunk(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    loop {
        let Some(nl) = rest.find("\r\n") else { break };
        let size = usize::from_str_radix(rest[..nl].trim(), 16).unwrap_or(0);
        if size == 0 {
            break;
        }
        let start = nl + 2;
        if start + size > rest.len() {
            out.push_str(&rest[start..]);
            break;
        }
        out.push_str(&rest[start..start + size]);
        rest = &rest[start + size..];
        if rest.starts_with("\r\n") {
            rest = &rest[2..];
        }
    }
    out
}

/// Create one DSH session in `cwd`; returns the sessionId.
fn create_session(ep: &HostEndpoint, cwd: &str) -> Result<String, String> {
    let v = rpc_call(ep, "session/create", serde_json::json!({ "request": { "cwd": cwd } }), 60)?;
    v.get("sessionId")
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| format!("session/create returned no sessionId: {v}"))
}

/// Send a prompt to the session and wait for the agent to become idle.
fn prompt_and_wait(ep: &HostEndpoint, sid: &str, text: &str, timeout_secs: u64) -> Result<(), String> {
    let req_id = format!("selfevolve-{}", rpc_seq());
    rpc_call(
        ep,
        "session/prompt",
        serde_json::json!({
            "request": {
                "requestId": req_id,
                "sessionId": sid,
                "mode": "queue",
                "content": [{ "type": "text", "text": text }]
            }
        }),
        60,
    )?;
    let deadline = std::time::Instant::now() + Duration::from_secs(timeout_secs);
    let mut after_seq = -1i64;
    loop {
        if std::time::Instant::now() >= deadline {
            return Err("session wait timeout".into());
        }
        let v = rpc_call(
            ep,
            "session/wait",
            serde_json::json!({
                "request": { "sessionId": sid, "timeoutMs": 15000, "afterSeq": after_seq, "maxMessages": 50 }
            }),
            40,
        )?;
        if let Some(c) = v.get("state").and_then(|s| s.get("cursor")).and_then(|c| c.as_i64()) {
            after_seq = c;
        }
        let running = v.get("state").and_then(|s| s.get("running")).and_then(|r| r.as_bool()).unwrap_or(false);
        let reason = v.get("reason").and_then(|r| r.as_str()).unwrap_or("");
        if !running && (reason == "idle" || reason == "timeout") {
            // idle: turn done
            if reason == "idle" {
                return Ok(());
            }
        }
    }
}

/// Read the session event history (last `max_messages` events) as text.
fn session_events_text(ep: &HostEndpoint, sid: &str, max_messages: usize) -> Result<String, String> {
    let v = rpc_call(
        ep,
        "session/events",
        serde_json::json!({
            "request": { "address": { "kind": "session", "sessionId": sid }, "maxMessages": max_messages }
        }),
        60,
    )?;
    Ok(v.to_string())
}

/// Extract assistant text from a session/events payload.
fn extract_assistant_text(events_json: &str) -> String {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(events_json) else { return String::new() };
    let mut out = String::new();
    if let Some(recs) = v.get("records").and_then(|r| r.as_array()) {
        for r in recs {
            let ev = r.get("event").unwrap_or(r);
            let ty = ev.get("type").and_then(|t| t.as_str()).unwrap_or("");
            if ty == "turn/end" {
                // capture error if any
                if let Some(err) = ev.pointer("/data/reason/error/message").and_then(|m| m.as_str()) {
                    if out.is_empty() {
                        out = format!("[turn/end error] {err}");
                    }
                }
            }
            if ty == "assistant/message" {
                if let Some(text) = ev.pointer("/data/message/content").and_then(|c| c.as_array()) {
                    for part in text {
                        if let Some(t) = part.get("text").and_then(|x| x.as_str()) {
                            out.push_str(t);
                        }
                    }
                }
            }
        }
    }
    out
}

/// Run one DSH session task (rollout): returns the assistant text.
fn run_task_session(ep: &HostEndpoint, cwd: &str, prompt: &str, timeout_secs: u64) -> Result<String, String> {
    let sid = create_session(ep, cwd)?;
    prompt_and_wait(ep, &sid, prompt, timeout_secs)?;
    let ev = session_events_text(ep, &sid, 60)?;
    Ok(extract_assistant_text(&ev))
}

// ---------------------------------------------------------------------------
// harness2-rs seams
// ---------------------------------------------------------------------------

pub struct DshSubstrate {
    surface: SurfaceSpec,
}

impl SubstrateLike for DshSubstrate {
    fn name(&self) -> &str {
        "dsh"
    }
    fn surface(&self) -> SurfaceSpec {
        self.surface.clone()
    }
}

pub struct DshAdapter {
    pub root: PathBuf,
    pub spec_: BenchSpec,
    pub substrate_: DshSubstrate,
    pub host: Option<HostEndpoint>,
    pub executions: AtomicU64,
}

impl DshAdapter {
    pub fn new(root: &Path, host: Option<HostEndpoint>, task_prompt: &str) -> Self {
        let channel = ChannelSpec::new("opencode", "dsh-host");
        let mut spec = BenchSpec::new(
            "dsh-selfevolve",
            root.join("runs").to_string_lossy(),
            "workspace_config",
            BenchPrompts::new(task_prompt),
        );
        spec.channels.insert("proposer".into(), channel.clone());
        spec.channels.insert("selector".into(), channel);
        let substrate = DshSubstrate { surface: SurfaceSpec::opencode() };
        let adapter = DshAdapter {
            root: root.to_path_buf(),
            spec_: spec,
            substrate_: substrate,
            host,
            executions: AtomicU64::new(0),
        };
        let _ = std::fs::create_dir_all(&adapter.root);
        adapter
    }
}

impl BenchmarkAdapter for DshAdapter {
    fn spec(&self) -> &BenchSpec {
        &self.spec_
    }
    fn substrate(&self) -> &dyn SubstrateLike {
        &self.substrate_
    }
    fn tasks(&self, _split: &str) -> Vec<String> {
        vec!["selfevolve-task-1".into()]
    }
    fn domain_of(&self, _task_id: &str) -> String {
        "selfevolve".into()
    }
    fn task_prompt(&self, _task_id: &str) -> String {
        self.spec_.prompts.work.clone()
    }
    fn task_files(&self, _task_id: &str) -> Option<String> {
        Some(self.root.join("sources").join("selfevolve-task-1").to_string_lossy().into_owned())
    }
    fn base_harness(&self) -> String {
        self.root.join("base").to_string_lossy().into_owned()
    }
    fn validate_tree(&self, _tree: &Tree) -> Result<(), String> {
        Ok(())
    }
    fn execute(&self, task_id: &str, harness_dir: Option<&str>, run_id: &str, timeout: Option<u64>) -> Result<String, String> {
        self.executions.fetch_add(1, Ordering::SeqCst);
        let run_dir = self.root.join("executions").join(run_id.replace(['/', '\\'], "__"));
        std::fs::create_dir_all(&run_dir).map_err(|e| e.to_string())?;
        let Some(ep) = self.host.as_ref() else {
            return Err("self-evolve: DSH Host endpoint unavailable".into());
        };
        let mut prompt = self.task_prompt(task_id);
        if let Some(hd) = harness_dir {
            if let Some(extra) = std::fs::read_to_string(Path::new(hd).join("systemprompt.md")).ok() {
                prompt = format!("{}\n\n[harness]\n{}", prompt, extra);
            }
        }
        let timeout_secs = timeout.unwrap_or(120);
        let text = run_task_session(ep, &self.root.to_string_lossy(), &prompt, timeout_secs)?;
        std::fs::write(run_dir.join("answer.txt"), &text).map_err(|e| e.to_string())?;
        std::fs::write(run_dir.join("trajectory.md"), format!("[TASK]\n{prompt}\n\n[OBSERVATION]\n{text}")).map_err(|e| e.to_string())?;
        Ok(run_dir.to_string_lossy().into_owned())
    }
    fn delivered(&self, run_dir: &str) -> bool {
        Path::new(run_dir).join("answer.txt").is_file()
    }
    fn trajectory(&self, run_dir: &str, _obs_trunc: usize) -> Result<String, String> {
        std::fs::read_to_string(Path::new(run_dir).join("trajectory.md")).map_err(|e| e.to_string())
    }
    fn deliverable_files(&self, run_dir: &str) -> Option<BTreeMap<String, String>> {
        let mut m = BTreeMap::new();
        if let Ok(t) = std::fs::read_to_string(Path::new(run_dir).join("answer.txt")) {
            m.insert("answer.txt".into(), t);
        }
        Some(m)
    }
    fn deliverable_text(&self, run_dir: &str) -> String {
        std::fs::read_to_string(Path::new(run_dir).join("answer.txt")).unwrap_or_default()
    }
}

// ---------------------------------------------------------------------------
// Proposer seam: runs one DSH session for a harness2 label (propose / select / experience)
// ---------------------------------------------------------------------------

pub struct DshProposer {
    spec: ChannelSpec,
    host: Option<HostEndpoint>,
    kernel_prefix: bool,
}

impl DshProposer {
    pub fn new(spec: ChannelSpec, host: Option<HostEndpoint>, kernel_prefix: bool) -> Self {
        DshProposer { spec, host, kernel_prefix }
    }
}

impl Proposer for DshProposer {
    fn spec(&self) -> &ChannelSpec {
        &self.spec
    }
    fn call(
        &self,
        mission: &str,
        context_dir: Option<&str>,
        label: &str,
        system: &str,
        timeout: Option<u64>,
        _max_attempts: Option<usize>,
        _harvest: Option<&str>,
    ) -> Result<Reply, ProposerError> {
        let Some(ep) = self.host.as_ref() else {
            return Err(ProposerError::new("self-evolve proposer: no DSH host endpoint", 0, 0.0));
        };
        let cwd = context_dir.unwrap_or("/");
        let mut prompt = String::new();
        if self.kernel_prefix {
            prompt.push_str(crate::kernel_prompt::CORE_PROMPT);
            prompt.push_str("\n\n");
        }
        if !system.is_empty() {
            prompt.push_str(system);
            prompt.push_str("\n\n");
        }
        prompt.push_str(mission);
        let timeout_secs = timeout.unwrap_or(120);
        match run_task_session(ep, cwd, &prompt, timeout_secs) {
            Ok(text) => Ok(Reply::ok(label, text)),
            Err(e) => Err(ProposerError::new(format!("dsh proposer {label}: {e}"), 0, 0.0)),
        }
    }
}

// ---------------------------------------------------------------------------
// Run entry: one self-evolution round through harness2-rs schedule::run_domain
// ---------------------------------------------------------------------------

pub fn run_selftest(config: &SelfEvolveConfig) -> Result<serde_json::Value, String> {
    let Some(ep) = config.host.as_ref() else {
        return Err("self-evolve needs a ready DSH Host".into());
    };
    let root = &config.output_dir;
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;

    let adapter = DshAdapter::new(root, Some(ep.clone()), &config.task_prompt);
    let channel = adapter.spec_.channels.get("proposer").cloned().unwrap_or_else(|| ChannelSpec::new("opencode", "dsh-host"));
    let proposer = DshProposer::new(channel, Some(ep.clone()), config.kernel_prompt_prefix);

    // Seed a base harness (c1..c8 tree) so harness2 can read/diff.
    let mut base: Tree = BTreeMap::new();
    for a in &adapter.substrate_.surface.always_on {
        base.insert(a.clone(), String::new());
    }
    base.insert("systemprompt.md".into(), "Reconcile the task using scripts/summarize.py.\n".into());
    base.insert("scripts/summarize.py".into(), "print('placeholder')\n".into());
    let _ = harness2_rs::tree::write_tree(&adapter.substrate_.surface, &base, &adapter.base_harness(), false);

    let tasks = adapter.tasks("all");
    let lib_root = root.join("library").join(format!("k{}", config.k));
    let modes: Vec<String> = if config.mode == "both" { vec!["agg".into(), "seq".into()] } else { vec![config.mode.clone()] };

    let result = harness2_rs::schedule::run_domain(
        &config.domain,
        &tasks,
        config.k.max(1),
        &adapter,
        &proposer,
        &adapter.spec_.runs_root,
        &lib_root.to_string_lossy(),
        &modes,
        None,
        "selfevolve",
        "finals",
    );
    let result_json: serde_json::Value = serde_json::from_str(&result.to_string_compact()).unwrap_or(serde_json::Value::Null);
    let out = serde_json::json!({
        "ok": true,
        "domain": config.domain,
        "task": tasks,
        "k": config.k,
        "executions": adapter.executions.load(Ordering::SeqCst),
        "result": result_json,
    });
    Ok(out)
}

/// Convenience: start a self-evolve round in a background thread and record status.
pub fn spawn_round(cfg: SelfEvolveConfig) {
    set_status(serde_json::json!({ "running": true, "phase": "starting", "domain": cfg.domain, "k": cfg.k }));
    std::thread::spawn(move || {
        match run_selftest(&cfg) {
            Ok(v) => set_status(serde_json::json!({ "running": false, "ok": true, "result": v })),
            Err(e) => set_status(serde_json::json!({ "running": false, "ok": false, "error": e })),
        }
    });
}
