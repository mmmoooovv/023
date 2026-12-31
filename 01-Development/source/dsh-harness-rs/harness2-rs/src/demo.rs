//! Deterministic local adapter + scripted proposer: exercises the real adaptation workflow
//! with no model credentials (Rust port of harness2/demo.py + harness2/cli/demo.py).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::json::Json;
use crate::prompts::BenchPrompts;
use crate::proposer::{Proposer, ProposerError, Reply};
use crate::spec::{BenchSpec, BenchmarkAdapter, ChannelSpec, RunView, SubstrateLike};
use crate::tree::{self, SurfaceSpec};
use crate::util::{read_to_string_opt, write_file, Tree};

const BASE_SCRIPT: &str = r#"import csv
import sys
from decimal import Decimal

with open(sys.argv[1]) as source:
    amounts = [Decimal(row['amount']) for row in csv.DictReader(source)]
total = sum((amount for amount in amounts if amount > 0), Decimal(0))
print(f'Total: {total:.2f}')
"#;

pub struct DemoSubstrate {
    pub surface: SurfaceSpec,
}

impl SubstrateLike for DemoSubstrate {
    fn name(&self) -> &str {
        "oc"
    }
    fn surface(&self) -> SurfaceSpec {
        self.surface.clone()
    }
}

pub struct DemoAdapter {
    pub root: PathBuf,
    pub spec: BenchSpec,
    pub substrate: DemoSubstrate,
    pub executions: Mutex<usize>,
}

fn tasks_amounts() -> Vec<(&'static str, &'static str)> {
    vec![("ledger-1", "100.25\n-20.10\n5.00\n"), ("ledger-2", "35.50\n-10.25\n-5.00\n")]
}

impl DemoAdapter {
    pub fn new(root: &Path) -> Self {
        let channel = ChannelSpec::new("opencode", "local/deterministic");
        let mut spec = BenchSpec::new("demo", root.join("runs").to_string_lossy(), "workspace_config", BenchPrompts::new("reconcile signed amounts in a transaction ledger"));
        spec.channels.insert("proposer".into(), channel.clone());
        spec.channels.insert("selector".into(), channel);
        spec.leak_globs = vec!["reference_answer.txt".into()];
        let substrate = DemoSubstrate { surface: SurfaceSpec::opencode() };
        let adapter = DemoAdapter { root: root.to_path_buf(), spec, substrate, executions: Mutex::new(0) };

        // Seed the base harness with the unmodified c1..c8 tree.
        let mut base: Tree = BTreeMap::new();
        for a in &adapter.substrate.surface.always_on {
            base.insert(a.clone(), String::new());
        }
        base.insert("systemprompt.md".into(), "Reconcile the ledger using python scripts/summarize.py.\n".into());
        base.insert("scripts/summarize.py".into(), BASE_SCRIPT.into());
        let _ = tree::write_tree(&adapter.substrate.surface, &base, &adapter.base_harness(), false);

        for (task_id, amounts) in tasks_amounts() {
            let dir = adapter.task_files(task_id).unwrap();
            let _ = std::fs::create_dir_all(&dir);
            let _ = write_file(&Path::new(&dir).join("ledger.csv"), &format!("amount\n{amounts}"));
        }
        adapter
    }

    pub fn task_files_dir(&self, task_id: &str) -> PathBuf {
        self.root.join("sources").join(task_id)
    }

    pub fn base_harness_dir(&self) -> PathBuf {
        self.root.join("base")
    }
}

impl BenchmarkAdapter for DemoAdapter {
    fn spec(&self) -> &BenchSpec {
        &self.spec
    }
    fn substrate(&self) -> &dyn SubstrateLike {
        &self.substrate
    }
    fn tasks(&self, _split: &str) -> Vec<String> {
        vec!["ledger-1".into(), "ledger-2".into()]
    }
    fn domain_of(&self, _task_id: &str) -> String {
        "accounting".into()
    }
    fn task_prompt(&self, _task_id: &str) -> String {
        "Sum every signed amount in ledger.csv. Return Total: with two decimal places.".into()
    }
    fn task_files(&self, task_id: &str) -> Option<String> {
        Some(self.task_files_dir(task_id).to_string_lossy().into_owned())
    }
    fn base_harness(&self) -> String {
        self.base_harness_dir().to_string_lossy().into_owned()
    }
    fn validate_tree(&self, tree: &Tree) -> Result<(), String> {
        if !tree.contains_key("scripts/summarize.py") {
            return Err("The local executor requires scripts/summarize.py".into());
        }
        Ok(())
    }
    fn execute(&self, task_id: &str, harness_dir: Option<&str>, run_id: &str, _timeout: Option<u64>) -> Result<String, String> {
        *self.executions.lock().unwrap() += 1;
        let run_dir = self.root.join("executions").join(run_id.replace(['/', '\\'], "__"));
        std::fs::create_dir_all(&run_dir).map_err(|e| e.to_string())?;
        let harness_root = harness_dir.map(|s| s.to_string()).unwrap_or_else(|| self.base_harness_dir().to_string_lossy().into_owned());
        let script = Path::new(&harness_root).join("scripts").join("summarize.py");
        let csv = self.task_files_dir(task_id).join("ledger.csv");
        let src = read_to_string_opt(&script).ok_or_else(|| format!("missing script: {}", script.display()))?;

        // Simulate the agent executing the harness script. "if amount > 0" is the scripted
        // variant the demo proposer removes; either way the total is computed from the CSV.
        let filter_positive = src.contains("if amount > 0");
        let csv_text = read_to_string_opt(&csv).unwrap_or_default();
        let mut total = 0.0f64;
        for line in csv_text.lines().skip(1) {
            if let Ok(v) = line.trim().parse::<f64>() {
                if !filter_positive || v > 0.0 {
                    total += v;
                }
            }
        }
        let out = format!("Total: {total:.2}\n");
        write_file(&run_dir.join("answer.txt"), &out)?;
        write_file(
            &run_dir.join("trajectory.md"),
            &format!("[ACTION] Run scripts/summarize.py on ledger.csv\n[OBSERVATION]\n{out}"),
        )?;
        Ok(run_dir.to_string_lossy().into_owned())
    }
    fn delivered(&self, run_dir: &str) -> bool {
        Path::new(run_dir).join("answer.txt").is_file()
    }
    fn trajectory(&self, run_dir: &str, _obs_trunc: usize) -> Result<String, String> {
        read_to_string_opt(&Path::new(run_dir).join("trajectory.md")).ok_or_else(|| "no trajectory.md".into())
    }
    fn deliverable_files(&self, run_dir: &str) -> Option<BTreeMap<String, String>> {
        let mut m = BTreeMap::new();
        m.insert("answer.txt".to_string(), self.deliverable_text(run_dir));
        Some(m)
    }
    fn deliverable_text(&self, run_dir: &str) -> String {
        read_to_string_opt(&Path::new(run_dir).join("answer.txt")).unwrap_or_default()
    }
}

/// Scripted edits and selection; no model service or benchmark judge is used.
pub struct DemoProposer {
    spec: ChannelSpec,
    calls: Mutex<Vec<Reply>>,
}

impl DemoProposer {
    pub fn new(spec: ChannelSpec) -> Self {
        DemoProposer { spec, calls: Mutex::new(Vec::new()) }
    }
    pub fn call_count(&self) -> usize {
        self.calls.lock().unwrap().len()
    }
}

fn sum_csv(path: &Path) -> f64 {
    let text = read_to_string_opt(path).unwrap_or_default();
    let mut total = 0.0f64;
    for line in text.lines().skip(1) {
        if let Ok(v) = line.trim().parse::<f64>() {
            total += v;
        }
    }
    total
}

impl Proposer for DemoProposer {
    fn spec(&self) -> &ChannelSpec {
        &self.spec
    }
    fn call(
        &self,
        _mission: &str,
        context_dir: Option<&str>,
        label: &str,
        _system: &str,
        _timeout: Option<u64>,
        _max_attempts: Option<usize>,
        _harvest: Option<&str>,
    ) -> Result<Reply, ProposerError> {
        let context = context_dir.map(PathBuf::from).unwrap_or_default();
        let mut workspace: Option<String> = None;
        let text: String;

        if label.starts_with("select.") {
            let expected = sum_csv(&context.join("source/ledger.csv"));
            let mut candidates: Vec<PathBuf> = std::fs::read_dir(context.join("candidates"))
                .map(|rd| {
                    rd.flatten()
                        .map(|e| e.path())
                        .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("md"))
                        .collect()
                })
                .unwrap_or_default();
            candidates.sort();
            let want = format!("Total: {expected:.2}");
            let chosen = candidates
                .iter()
                .find(|p| read_to_string_opt(p).map(|t| t.contains(&want)).unwrap_or(false))
                .cloned()
                .unwrap_or_else(|| candidates.first().cloned().unwrap_or_default());
            let stem = chosen.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            text = format!("<why>The signed total matches the source ledger.</why>\n```choice\n{stem}\n```");
        } else if label.starts_with("experience.") {
            let changed = read_to_string_opt(&context.join("harness/scripts/summarize.py"))
                != read_to_string_opt(&context.join("base_harness/scripts/summarize.py"));
            let edits = "<edits>\ncomponent: scripts/summarize.py\ncandidates: inv1\nchange: dropped the positive-only filter from the amount sum\nobserved: the probe total included the credits the base run omitted\nverdict: helped\n</edits>\n\n";
            let exp = if changed {
                "<experience>\ncue: When a ledger includes credits and debits\nlesson: Include both signs when summing in scripts/summarize.py.\nevidence: The scripts/summarize.py row -- removing the positive-only filter changed the probe total to include the credits omitted by the base trajectory.\nconfidence: high for this observed arithmetic contrast\n</experience>"
            } else {
                "NO_ENTRY"
            };
            text = format!("{edits}{exp}");
        } else {
            let ws = context.join("harness");
            if let Some(script_text) = read_to_string_opt(&ws.join("scripts/summarize.py")) {
                let new_text = script_text.replace(" if amount > 0", "");
                let dest = ws.join("scripts/summarize.py");
                let _ = write_file(&dest, &new_text);
                workspace = Some(ws.to_string_lossy().into_owned());
            }
            text = "<notes>Keep signed amounts: the base total omitted credits in the source ledger.</notes>".into();
        }

        let reply = Reply::ok(label, text).with_workspace(workspace);
        self.calls.lock().unwrap().push(reply.clone());
        Ok(reply)
    }
}

/// Run the local deterministic demo (`--demo` / `--output` / `--k` / `--mode`).
pub fn run_demo(output: &str, k: usize, mode: &str) -> Result<Json, String> {
    if k < 1 {
        return Err("--k must be positive".into());
    }
    let root = Path::new(output);
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let root_abs = root.canonicalize().map_err(|e| e.to_string())?;
    let adapter = DemoAdapter::new(&root_abs);
    let proposer = DemoProposer::new(adapter.spec.channels.get("proposer").cloned().unwrap());
    let modes: Vec<String> = if mode == "both" {
        vec!["agg".into(), "seq".into()]
    } else {
        vec![crate::schedule::mode_token(mode)?]
    };
    let tasks = adapter.tasks("all");
    let lib_root = root_abs.join("library").join(format!("k{k}"));
    let result = crate::schedule::run_domain(
        "accounting",
        &tasks,
        k,
        &adapter,
        &proposer,
        &adapter.spec.runs_root.clone(),
        &lib_root.to_string_lossy(),
        &modes,
        None,
        "",
        "finals",
    );
    let mut result = result;
    result.set("execution_count", Json::int(*adapter.executions.lock().unwrap() as i64));
    result.set("editor_calls", Json::int(proposer.call_count() as i64));
    let report = root_abs.join("demo.json");
    let _ = write_file(&report, &(result.to_string_pretty() + "\n"));
    let done = result.get("done").and_then(|v| v.as_i64()).unwrap_or(0);
    let failed = result.get("failed").and_then(|v| v.as_i64()).unwrap_or(0);
    println!("Local demo: {done} tasks completed; {failed} failed. {}", report.display());
    Ok(result)
}

pub fn _unused(_: &RunView) {}
