//! The benchmark seam: BenchSpec / BenchPrompts / ChannelSpec / RunView.

use crate::prompts::BenchPrompts;
use crate::tree::SurfaceSpec;

pub const CHANNELS: [&str; 2] = ["claude_cli", "opencode"];
pub const INSTALL_MODES: [&str; 4] = ["workspace_agents_md", "home_dir_jinja", "workspace_config", "codex_root"];

#[derive(Debug, Clone, PartialEq)]
pub struct ChannelSpec {
    pub kind: String,
    pub model: String,
    pub effort: String,
    pub steps: u32,
    pub timeout: u64,
}

impl ChannelSpec {
    pub fn new(kind: impl Into<String>, model: impl Into<String>) -> Self {
        ChannelSpec {
            kind: kind.into(),
            model: model.into(),
            effort: "high".into(),
            steps: 120,
            timeout: 3600,
        }
    }
    pub fn validate(&self) -> Result<(), String> {
        if !CHANNELS.contains(&self.kind.as_str()) {
            return Err(format!(
                "unknown channel {:?}; expected one of {:?}",
                self.kind, CHANNELS
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct BenchSpec {
    pub name: String,
    pub runs_root: String,
    pub install_mode: String,
    pub prompts: BenchPrompts,
    pub channels: std::collections::BTreeMap<String, ChannelSpec>,
    pub domain_word: String,
    pub leak_globs: Vec<String>,
    pub allow_subagents: bool,
    pub reserved_scripts: Vec<String>,
    pub proposer_deliverables: String,
    pub state_deliverable: bool,
    pub obs_trunc: usize,
}

impl BenchSpec {
    pub fn new(name: impl Into<String>, runs_root: impl Into<String>, install_mode: impl Into<String>, prompts: BenchPrompts) -> Self {
        BenchSpec {
            name: name.into(),
            runs_root: runs_root.into(),
            install_mode: install_mode.into(),
            prompts,
            channels: std::collections::BTreeMap::new(),
            domain_word: "domain".into(),
            leak_globs: Vec::new(),
            allow_subagents: false,
            reserved_scripts: Vec::new(),
            proposer_deliverables: "contents".into(),
            state_deliverable: false,
            obs_trunc: 50_000,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if !INSTALL_MODES.contains(&self.install_mode.as_str()) {
            return Err(format!("unknown install_mode {:?}", self.install_mode));
        }
        if self.proposer_deliverables != "contents" && self.proposer_deliverables != "names" {
            return Err(format!("proposer_deliverables must be 'contents' or 'names', got {:?}", self.proposer_deliverables));
        }
        for role in ["proposer", "selector"] {
            if !self.channels.contains_key(role) {
                return Err(format!("BenchSpec.channels must define {role:?}"));
            }
        }
        if self.obs_trunc < 10_000 {
            return Err(format!(
                "obs_trunc={} is in the range that fabricates defects; use >= 10_000",
                self.obs_trunc
            ));
        }
        let bad: Vec<&String> = self
            .reserved_scripts
            .iter()
            .filter(|s| s.contains('/') || !s.ends_with(".py"))
            .collect();
        if !bad.is_empty() {
            return Err(format!("reserved_scripts takes bare .py BASENAMES, not paths: {bad:?}"));
        }
        self.prompts.validate()
    }
}

/// What the method knows about one finished rollout. Never carries a score.
#[derive(Debug, Clone)]
pub struct RunView {
    pub label: String,
    pub run_id: String,
    pub run_dir: String,
    pub ok: bool,
    pub delivered: bool,
    pub cost_usd: f64,
    pub wall_s: f64,
    pub error: String,
}

impl RunView {
    pub fn dead(label: &str, run_id: &str, dead_dir: &str, error: &str) -> Self {
        RunView {
            label: label.into(),
            run_id: run_id.into(),
            run_dir: dead_dir.into(),
            ok: false,
            delivered: false,
            cost_usd: 0.0,
            wall_s: 0.0,
            error: error.into(),
        }
    }
}

/// What core needs of a substrate.
pub trait SubstrateLike {
    fn name(&self) -> &str;
    fn surface(&self) -> SurfaceSpec;
}

/// Implement these and the whole method works. Nothing here is method logic.
pub trait BenchmarkAdapter: Send + Sync {
    fn spec(&self) -> &BenchSpec;
    fn substrate(&self) -> &dyn SubstrateLike;

    fn tasks(&self, split: &str) -> Vec<String>;
    fn domain_of(&self, task_id: &str) -> String;
    fn task_prompt(&self, task_id: &str) -> String;
    fn task_files(&self, task_id: &str) -> Option<String> {
        let _ = task_id;
        None
    }
    fn execute(&self, task_id: &str, harness_dir: Option<&str>, run_id: &str, timeout: Option<u64>) -> Result<String, String>;
    fn delivered(&self, run_dir: &str) -> bool;
    fn trajectory(&self, run_dir: &str, obs_trunc: usize) -> Result<String, String>;
    fn deliverable_files(&self, run_dir: &str) -> Option<std::collections::BTreeMap<String, String>> {
        let _ = run_dir;
        None
    }
    fn deliverable_text(&self, run_dir: &str) -> String;
    fn base_harness(&self) -> String;
    fn validate_tree(&self, tree: &std::collections::BTreeMap<String, String>) -> Result<(), String>;
    /// Optional: per-task prompt profile override.
    fn prompts_for(&self, task_id: &str) -> Option<BenchPrompts> {
        let _ = task_id;
        None
    }
    /// Optional: reference domain order (descending task count, then name by default).
    fn reference_domain_order(&self) -> Option<Vec<String>> {
        None
    }
}

pub fn resolve_prompts(adapter: &dyn BenchmarkAdapter, task_id: &str) -> BenchPrompts {
    adapter.prompts_for(task_id).unwrap_or_else(|| adapter.spec().prompts.clone())
}
