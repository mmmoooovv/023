//! Proposer: runs one improvement session on a channel. The deterministic demo
//! subclass (DemoProposer) is scripted; the ProposerError discipline is mirrored.

use std::path::{Path, PathBuf};

use crate::spec::ChannelSpec;
use crate::util::{read_to_string_opt, write_file};

#[derive(Debug, Clone)]
pub struct Reply {
    pub label: String,
    pub text: String,
    pub ok: bool,
    pub cost_usd: f64,
    pub wall_s: f64,
    pub attempts: usize,
    pub cached: bool,
    pub channel: String,
    pub error: String,
    pub audit: Option<String>,
    pub workspace: Option<String>,
}

impl Reply {
    pub fn ok(label: &str, text: impl Into<String>) -> Self {
        Reply {
            label: label.into(),
            text: text.into(),
            ok: true,
            cost_usd: 0.0,
            wall_s: 0.0,
            attempts: 1,
            cached: false,
            channel: String::new(),
            error: String::new(),
            audit: None,
            workspace: None,
        }
    }
    pub fn with_workspace(mut self, ws: Option<String>) -> Self {
        self.workspace = ws;
        self
    }
}

#[derive(Debug)]
pub struct ProposerError {
    pub message: String,
    pub attempts: usize,
    pub cost_usd: f64,
}

impl ProposerError {
    pub fn new(message: impl Into<String>, attempts: usize, cost_usd: f64) -> Self {
        ProposerError { message: message.into(), attempts, cost_usd }
    }
}

impl std::fmt::Display for ProposerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

/// A proposer channel. Implementations decide how the session runs.
pub trait Proposer: Send + Sync {
    fn spec(&self) -> &ChannelSpec;

    /// Run one session. `context_dir` is the evidence root the session reads.
    fn call(
        &self,
        mission: &str,
        context_dir: Option<&str>,
        label: &str,
        system: &str,
        timeout: Option<u64>,
        max_attempts: Option<usize>,
        harvest: Option<&str>,
    ) -> Result<Reply, ProposerError>;

    fn audit_dir(&self) -> Option<String> {
        None
    }
    fn attempts(&self) -> usize {
        2
    }
}

/// A generic CLI-backed proposer skeleton: spawns a command with the mission on stdin.
/// The deterministic demo never needs this; it exists so the channel abstraction is real.
pub struct CliProposer {
    pub spec: ChannelSpec,
    pub audit_dir: Option<String>,
    pub attempts: usize,
}

impl CliProposer {
    pub fn new(spec: ChannelSpec) -> Self {
        CliProposer { spec, audit_dir: None, attempts: 2 }
    }
}

impl Proposer for CliProposer {
    fn spec(&self) -> &ChannelSpec {
        &self.spec
    }
    fn audit_dir(&self) -> Option<String> {
        self.audit_dir.clone()
    }
    fn attempts(&self) -> usize {
        self.attempts
    }
    fn call(
        &self,
        mission: &str,
        context_dir: Option<&str>,
        label: &str,
        _system: &str,
        timeout: Option<u64>,
        _max_attempts: Option<usize>,
        harvest: Option<&str>,
    ) -> Result<Reply, ProposerError> {
        if self.spec.model.trim().is_empty() {
            return Err(ProposerError::new("Set HARNESS2_IMPROVER_MODEL before starting model sessions", 0, 0.0));
        }
        let _ = (mission, context_dir, harvest, timeout);
        Err(ProposerError::new(format!("no model backend wired for channel {:?} (label {label})", self.spec.kind), 0, 0.0))
    }
}

/// Copy the workspace subpath out of the session working dir (harvest="context/harness").
pub fn harvest_dir(workspace: &Path, subpath: Option<&str>) -> Option<String> {
    let rel = subpath?;
    let src = workspace.join(rel);
    if !src.is_dir() {
        return None;
    }
    let dst: PathBuf = src.clone();
    Some(dst.to_string_lossy().into_owned())
}

pub fn read_workspace_file(dir: &str, rel: &str) -> Option<String> {
    read_to_string_opt(&Path::new(dir).join(rel))
}

pub fn write_workspace_file(dir: &str, rel: &str, content: &str) -> Result<(), String> {
    write_file(&Path::new(dir).join(rel), content)
}
