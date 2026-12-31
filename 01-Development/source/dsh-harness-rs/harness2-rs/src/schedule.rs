//! Namespacing, the seeded stream order, and the drivers: one task, one domain, a sweep.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;

use crate::json::Json;
use crate::library::{self as library_store, Library};
use crate::proposer::Proposer;
use crate::recursion::{self, RecursionCtx};
use crate::runmark;
use crate::selection::{self, Selection};
use crate::spec::{BenchmarkAdapter, RunView};
use crate::tree as harness_tree;
use crate::util::{now_iso, write_file, Rng, Tree};

pub const MODES: [&str; 2] = ["agg", "seq"];

pub fn mode_token(name: &str) -> Result<String, String> {
    match name.trim().to_lowercase().as_str() {
        "agg" | "parallel" => Ok("agg".into()),
        "seq" | "sequential" => Ok("seq".into()),
        other => Err(format!("unknown mode {other:?}; expected parallel | sequential (or the on-disk tokens agg | seq)")),
    }
}

fn validate_tag(tag: &str) -> Result<(), String> {
    if tag.is_empty() {
        return Ok(());
    }
    let ok = {
        let mut ch = tag.chars();
        match ch.next() {
            Some(c) if c.is_ascii_alphanumeric() || c == '_' || c == '.' => c.is_ascii_alphanumeric() || c == '_' || c == '.',
            _ => false,
        }
    } && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-');
    // first-char rule: [A-Za-z0-9_.][A-Za-z0-9_.\-]*
    let first = tag.chars().next().unwrap_or(' ');
    let valid = (first.is_ascii_alphanumeric() || first == '_' || first == '.')
        && ok;
    if !valid || tag.starts_with('-') {
        return Err(format!("tag {tag:?} must be [A-Za-z0-9_.-] with no leading '-' and no '/': it becomes a path segment and a run-id segment"));
    }
    // no seed-segment shape: s\d+(-|$)
    let mut chars = tag.chars();
    if chars.next() == Some('s') {
        let rest: String = chars.collect();
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            let after = &rest[digits.len()..];
            if after.is_empty() || after.starts_with('-') {
                return Err(format!("tag {tag:?} spells a seed segment; pass --seed instead so seeded and tagged namespaces can never collide"));
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct Namespace {
    pub benchmark: String,
    pub substrate: String,
    pub mode: String,
    pub k: usize,
    pub seed: Option<u64>,
    pub tag: String,
}

impl Namespace {
    pub fn new(benchmark: &str, substrate: &str, mode: &str, k: usize, seed: Option<u64>, tag: &str) -> Result<Self, String> {
        ns(benchmark, substrate, mode, k, seed, tag).map(|_| Namespace {
            benchmark: benchmark.into(),
            substrate: substrate.into(),
            mode: mode.into(),
            k,
            seed,
            tag: tag.into(),
        })
    }
    pub fn name(&self) -> String {
        ns(&self.benchmark, &self.substrate, &self.mode, self.k, self.seed, &self.tag).unwrap_or_default()
    }
    pub fn run_id(&self, task_id: &str, label: &str) -> String {
        format!("{}/{}/{}", self.name(), task_id, label)
    }
    pub fn task_dir(&self, root: &str, task_id: &str) -> String {
        Path::new(root).join(self.name()).join(task_id.replace('/', "__")).to_string_lossy().into_owned()
    }
    pub fn glob(benchmark: &str, substrate: &str, k: usize, mode: &str) -> (String, String) {
        let base = format!("{benchmark}-{substrate}-{mode}{k}");
        let all = format!("{base}-*");
        (base, all)
    }
}

pub fn ns(benchmark: &str, substrate: &str, mode: &str, k: usize, seed: Option<u64>, tag: &str) -> Result<String, String> {
    if !MODES.contains(&mode) {
        return Err(format!("unknown mode {mode:?}; the method has exactly two: {MODES:?}"));
    }
    if substrate.is_empty() {
        return Err("namespace needs a substrate name ('oc' | 'cx'); an empty one would let the two substrates' caches collide on every label".into());
    }
    validate_tag(tag)?;
    let mut out = format!("{benchmark}-{substrate}-{mode}{k}");
    if let Some(s) = seed {
        out.push_str(&format!("-s{s}"));
    }
    if !tag.is_empty() {
        out.push_str(&format!("-{tag}"));
    }
    Ok(out)
}

/// The full (domain, task_id) stream: seeded order is deterministic from (seed, domain, task set).
pub fn stream_order(by_domain: &BTreeMap<String, Vec<String>>, seed: Option<u64>, reference_domain_order: &[String]) -> Result<Vec<(String, String)>, String> {
    let mut domains: Vec<String> = by_domain.keys().cloned().collect();
    domains.sort();
    let ordered_domains: Vec<String> = match seed {
        None => {
            let missing: Vec<&String> = domains.iter().filter(|d| !reference_domain_order.contains(d)).collect();
            if !missing.is_empty() {
                return Err(format!("reference_domain_order does not cover domain(s) {missing:?}; the frozen order list is stale"));
            }
            reference_domain_order.iter().filter(|d| by_domain.contains_key(*d)).cloned().collect()
        }
        Some(s) => {
            let mut rng = Rng::from_str_seed(&format!("{s}:__domains__"));
            rng.shuffle(&mut domains);
            domains
        }
    };
    let mut out = Vec::new();
    for d in ordered_domains {
        let mut tasks = by_domain.get(&d).cloned().unwrap_or_default();
        tasks.sort();
        if let Some(s) = seed {
            let mut rng = Rng::from_str_seed(&format!("{s}:{d}"));
            rng.shuffle(&mut tasks);
        }
        for t in tasks {
            out.push((d.clone(), t));
        }
    }
    Ok(out)
}

pub fn default_reference_domain_order(by_domain: &BTreeMap<String, Vec<String>>) -> Vec<String> {
    let mut d: Vec<String> = by_domain.keys().cloned().collect();
    d.sort_by(|a, b| {
        let la = by_domain.get(a).map(|v| v.len()).unwrap_or(0);
        let lb = by_domain.get(b).map(|v| v.len()).unwrap_or(0);
        lb.cmp(&la).then_with(|| a.cmp(b))
    });
    d
}

#[derive(Debug, Clone, Default)]
pub struct TaskResult {
    pub task_id: String,
    pub domain: String,
    pub k: usize,
    pub seed: Option<u64>,
    pub status: String,
    pub inputs: Option<String>,
    pub modes: BTreeMap<String, Json>,
    pub selections: BTreeMap<String, Json>,
    pub base: Vec<Json>,
    pub errors: Vec<String>,
}

impl TaskResult {
    pub fn to_json(&self) -> Json {
        let mut o = Json::obj();
        o.set("task_id", Json::str(self.task_id.clone()));
        o.set("domain", Json::str(self.domain.clone()));
        o.set("k", Json::int(self.k as i64));
        o.set("seed", self.seed.map(|s| Json::int(s as i64)).unwrap_or(Json::Null));
        o.set("status", Json::str(self.status.clone()));
        o.set("inputs", self.inputs.clone().map(Json::Str).unwrap_or(Json::Null));
        o.set("base", Json::Arr(self.base.clone()));
        let mut m = Json::obj();
        for (k, v) in &self.modes {
            m.set(k, v.clone());
        }
        o.set("modes", m);
        let mut s = Json::obj();
        for (k, v) in &self.selections {
            s.set(k, v.clone());
        }
        o.set("selections", s);
        o.set("errors", Json::Arr(self.errors.iter().cloned().map(Json::Str).collect()));
        o
    }
}

fn task_inputs(adapter: &dyn BenchmarkAdapter, task_id: &str) -> Option<String> {
    let prompt = adapter.task_prompt(task_id);
    let files_dir = adapter.task_files(task_id);
    Some(runmark::inputs_fingerprint(&prompt, files_dir.as_deref()))
}

fn merged_status(merged: &Json) -> &'static str {
    let modes = merged.get("modes").and_then(|m| m.as_obj());
    let Some(modes) = modes else { return "partial" };
    let selections = merged.get("selections").and_then(|m| m.as_obj());
    let errors_empty = merged.get("errors").and_then(|e| e.as_arr()).map(|a| a.is_empty()).unwrap_or(true);
    let ok = !modes.is_empty()
        && errors_empty
        && modes.iter().all(|(mode, value)| {
            value.get("ok").and_then(|v| v.as_bool()).unwrap_or(false)
                && selections
                    .and_then(|s| s.get(mode))
                    .and_then(|s| s.get("ok"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
                && selections
                    .and_then(|s| s.get(mode))
                    .and_then(|s| s.get("chosen_label"))
                    .and_then(|v| v.as_str())
                    .map(|s| !s.is_empty())
                    .unwrap_or(false)
        });
    if ok { "ok" } else { "partial" }
}

fn load_old(path: &Path) -> Json {
    crate::util::read_to_string_opt(path).and_then(|s| Json::parse(&s).ok()).unwrap_or_else(Json::obj)
}

fn modes_of(record: &Json) -> BTreeMap<String, Json> {
    if let Some(m) = record.get("modes").and_then(|v| v.as_obj()) {
        return m.clone();
    }
    record.get("arms").and_then(|v| v.as_obj()).cloned().unwrap_or_default()
}

fn write_summary(summary_path: &Path, res: &TaskResult) {
    let mut merged = res.to_json();
    if summary_path.is_file() {
        let old = load_old(summary_path);
        let inputs_changed = res.inputs.is_some()
            && old.get("inputs").and_then(|v| v.as_str()).is_some()
            && old.get("inputs").and_then(|v| v.as_str()) != res.inputs.as_deref();
        if !inputs_changed {
            for key in ["modes", "selections"] {
                let prev = if key == "modes" { modes_of(&old) } else { old.get(key).and_then(|v| v.as_obj()).cloned().unwrap_or_default() };
                let mut merged_map = merged.get(key).and_then(|v| v.as_obj()).cloned().unwrap_or_default();
                for (k, v) in prev {
                    merged_map.entry(k).or_insert(v);
                }
                let mut obj = Json::obj();
                for (k, v) in merged_map {
                    obj.set(&k, v);
                }
                merged.set(key, obj);
            }
            let mut errors: Vec<Json> = merged.get("errors").and_then(|e| e.as_arr()).cloned().unwrap_or_default();
            let seen: Vec<String> = errors.iter().map(|e| e.to_string_compact()).collect();
            for e in old.get("errors").and_then(|e| e.as_arr()).cloned().unwrap_or_default() {
                let es = e.as_str().map(|s| s.to_string()).unwrap_or_default();
                if es == "no base rollout produced anything" && (res.status == "ok" || res.status == "partial") {
                    continue;
                }
                let mode = es.split(':').next().unwrap_or("").to_string();
                let mode_ok = merged
                    .get("modes")
                    .and_then(|m| m.get(&mode))
                    .and_then(|m| m.get("ok"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let sel_ok = merged
                    .get("selections")
                    .and_then(|m| m.get(&mode))
                    .and_then(|m| m.get("ok"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let has_label = merged
                    .get("selections")
                    .and_then(|m| m.get(&mode))
                    .and_then(|m| m.get("chosen_label"))
                    .and_then(|v| v.as_str())
                    .map(|s| !s.is_empty())
                    .unwrap_or(false);
                if mode_ok && sel_ok && has_label {
                    continue;
                }
                if !seen.contains(&e.to_string_compact()) {
                    errors.push(e);
                }
            }
            merged.set("errors", Json::Arr(errors));
            if matches!(merged.get("status").and_then(|v| v.as_str()), Some("ok") | Some("partial")) {
                let st = merged_status(&merged);
                merged.set("status", Json::str(st));
            }
        }
    }
    let tmp = summary_path.with_extension("json.tmp");
    let _ = write_file(&tmp, &merged.to_string_pretty());
    let _ = std::fs::rename(&tmp, summary_path);
}

fn has_exp(sel: &Json) -> bool {
    library_store::has_experience(sel.get("experience"))
}

fn resume(
    summary_path: &Path,
    task_id: &str,
    k: usize,
    adapter: &dyn BenchmarkAdapter,
    runs_root: &str,
    modes: &[String],
    seed: Option<u64>,
    tag: &str,
    mode_libs: &mut BTreeMap<String, Library>,
    res: &mut TaskResult,
) -> bool {
    let got = match crate::util::read_to_string_opt(summary_path).and_then(|s| Json::parse(&s).ok()) {
        Some(g) => g,
        None => {
            println!("  [{task_id}] unreadable summary.json; re-running");
            return false;
        }
    };
    if !matches!(got.get("status").and_then(|v| v.as_str()), Some("ok") | Some("partial")) {
        return false;
    }
    let recorded_inputs = got.get("inputs").and_then(|v| v.as_str());
    if recorded_inputs.is_some() && res.inputs.is_some() && recorded_inputs != res.inputs.as_deref() {
        println!("  [{task_id}] task inputs changed since this summary was written; re-running");
        return false;
    }
    let cached_modes = modes_of(&got);
    let cached_sels = got.get("selections").and_then(|v| v.as_obj()).cloned().unwrap_or_default();
    let missing: Vec<String> = modes
        .iter()
        .filter(|m| {
            !(cached_modes.get(*m).and_then(|v| v.get("ok")).and_then(|v| v.as_bool()).unwrap_or(false)
                && cached_sels.get(*m).and_then(|v| v.get("ok")).and_then(|v| v.as_bool()).unwrap_or(false)
                && cached_sels.get(*m).and_then(|v| v.get("chosen_label")).and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false))
        })
        .cloned()
        .collect();
    if !missing.is_empty() {
        println!("  [{task_id}] cached summary covers {:?}, re-running for {missing:?}", cached_modes.keys().collect::<Vec<_>>());
        return false;
    }
    let surface = adapter.substrate().surface();
    for mode in modes {
        let Some(sel) = cached_sels.get(mode) else { return false };
        let Some(label) = sel.get("chosen_label").and_then(|v| v.as_str()) else { return false };
        let _ = mode;
        let ns = match Namespace::new(&adapter.spec().name, adapter.substrate().name(), "agg", k, seed, tag) {
            Ok(n) => n,
            Err(_) => return false,
        };
        let harness_dir = Path::new(&ns.task_dir(runs_root, task_id)).join("harnesses").join(label);
        let run_dir = sel.get("chosen_run_dir").and_then(|v| v.as_str()).unwrap_or("");
        let mut bad = String::new();
        if run_dir.is_empty() || !Path::new(run_dir).is_dir() {
            bad = "adopted run directory is missing".into();
        }
        if bad.is_empty() {
            let artifact = if sel.get("evidence").and_then(|v| v.as_str()) == Some("trajectory") && adapter.spec().state_deliverable {
                adapter.trajectory(run_dir, adapter.spec().obs_trunc).unwrap_or_default()
            } else if adapter.delivered(run_dir) {
                adapter.deliverable_text(run_dir)
            } else {
                String::new()
            };
            if artifact.trim().is_empty() || artifact.starts_with("(no trajectory") {
                bad = "adopted output is missing".into();
            }
        }
        if bad.is_empty() && !harness_tree::is_tree(&surface, &harness_dir.to_string_lossy()) {
            // Repair path: the adopted harness lives in the library for this domain/mode.
            let domain = adapter.domain_of(task_id);
            let lib_root = mode_libs.get(mode).map(|l| l.dir()).unwrap_or_default();
            let stored = lib_root.join("harnesses").join(library_store::slug(task_id)).join("harness");
            if harness_tree::is_tree(&surface, &stored.to_string_lossy()) {
                let _ = harness_tree::write_tree(&surface, &harness_tree::read_tree(&surface, &stored.to_string_lossy()), &harness_dir.to_string_lossy(), true);
                println!("  [{task_id}] repaired adopted harness from library for {mode}");
            } else {
                bad = "adopted harness is missing".into();
            }
        }
        if bad.is_empty() {
            if let Some(fp) = sel.get("harness_fingerprint").and_then(|v| v.as_str()) {
                if runmark::fingerprint(Some(&harness_dir.to_string_lossy())) != fp {
                    bad = "adopted harness has changed".into();
                }
            }
        }
        if !bad.is_empty() {
            // Repair path: re-materialise the adopted harness from the library entry.
            let lib_root = mode_libs.get(mode).map(|l| l.dir()).unwrap_or_default();
            let stored = lib_root.join("harnesses").join(library_store::slug(task_id)).join("harness");
            if bad == "adopted harness is missing" || bad == "adopted harness has changed" {
                if harness_tree::is_tree(&surface, &stored.to_string_lossy()) {
                    let _ = harness_tree::write_tree(&surface, &harness_tree::read_tree(&surface, &stored.to_string_lossy()), &harness_dir.to_string_lossy(), true);
                    bad.clear();
                }
            }
        }
        if !bad.is_empty() {
            println!("  [{task_id}] cannot resume {mode}: {bad}; re-running");
            return false;
        }
    }
    res.status = "skipped".into();
    res.base = got.get("base").and_then(|v| v.as_arr()).cloned().unwrap_or_default();
    res.modes = cached_modes.clone();
    res.selections = cached_sels.clone();
    res.errors = got.get("errors").and_then(|v| v.as_arr()).map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    // Restore libraries from the saved chosen harness.
    for mode in modes {
        let Some(lib) = mode_libs.get_mut(mode) else { continue };
        let Some(sel) = cached_sels.get(mode) else { continue };
        let label = sel.get("chosen_label").and_then(|v| v.as_str()).unwrap_or("");
        let ok = sel.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
        if label.is_empty() || !ok || !has_exp(sel) {
            continue;
        }
        let _ = mode;
        let ns = match Namespace::new(&adapter.spec().name, adapter.substrate().name(), "agg", k, seed, tag) {
            Ok(n) => n,
            Err(_) => continue,
        };
        let tree = harness_tree::read_tree(&surface, &Path::new(&ns.task_dir(runs_root, task_id)).join("harnesses").join(label).to_string_lossy());
        if tree.is_empty() {
            continue;
        }
        let why = sel.get("why").and_then(|v| v.as_str()).unwrap_or("");
        let run_id = sel.get("chosen_run_id").and_then(|v| v.as_str()).unwrap_or("");
        let _ = lib.add(task_id, &tree, why, label, run_id, sel.get("experience"));
    }
    true
}

fn dead(label: &str, rid: &str, dead_dir: &str, error: &str) -> RunView {
    RunView::dead(label, rid, dead_dir, error)
}

struct RunTaskArgs<'a> {
    adapter: &'a dyn BenchmarkAdapter,
    prop: &'a dyn Proposer,
    runs_root: &'a str,
    modes: Vec<String>,
    seed: Option<u64>,
    tag: &'a str,
    libraries: BTreeMap<String, Library>,
    pool_policy: &'a str,
}

fn run_one_mode(
    mode: &str,
    task_id: &str,
    k: usize,
    base: &[RunView],
    a: &RunTaskArgs<'_>,
    n: &Namespace,
    mode_lib: Option<&mut Library>,
    base_tree: &Tree,
    surface: &harness_tree::SurfaceSpec,
    res: &mut TaskResult,
    work_dir: &str,  // canonical agg{k} task dir (shared by all modes, like upstream)
    agg_ns: &Namespace,
) -> Result<(), String> {
    let _ = n;
    let run_id_of = |lbl: &str| agg_ns.run_id(task_id, lbl);
    let lib_dir = mode_lib.as_ref().and_then(|l| l.context_dir());
    let ctx = RecursionCtx {
        adapter: a.adapter,
        prop: a.prop,
        task_id,
        k,
        work_dir,
        base_tree,
        library_dir: lib_dir.as_deref(),
        run_id_of: &run_id_of,
    };
    let r = recursion::run_mode(mode, &ctx, base);
    res.modes.insert(mode.to_string(), r.to_json());
    for stage in r.stages.iter().filter(|s| s.execution_failed) {
        res.errors.push(format!("{mode}: {}: proposer execution failed: {}", stage.label, stage.error));
    }
    let candidates = selection::selection_pool(mode, k, &r.rollouts);
    let mut sel = if a.pool_policy == "finals" && k == 1 {
        selection::trivial_selection(task_id, k, mode, &candidates, a.adapter, work_dir)
    } else {
        selection::run_selection(task_id, k, mode, &candidates, a.adapter, a.prop, work_dir, "finals")
    };
    res.selections.insert(mode.to_string(), sel.to_json());
    if let Some(lib) = mode_lib {
        if sel.ok {
            let decisions: BTreeMap<String, String> = r
                .stages
                .iter()
                .map(|s| (s.label.clone(), if s.notes.is_empty() { s.error.clone() } else { s.notes.clone() }))
                .collect();
            let experience = selection::reflect_adoption(task_id, &mut sel, &candidates, a.adapter, a.prop, work_dir, &decisions);
            if library_store::has_experience(Some(&experience)) {
                let chosen_tree = r.trees.get(&sel.chosen_label).cloned().unwrap_or_else(|| base_tree.clone());
                let _ = lib.add(task_id, &chosen_tree, &sel.why, &sel.chosen_label, &sel.chosen_run_id, Some(&experience));
            }
        }
    }
    let mut d = sel.to_json();
    d.set("selected_at", Json::str(now_iso()));
    let chosen_dir = candidates.get(&sel.chosen_label).map(|c| c.run_dir.clone()).unwrap_or_default();
    d.set("chosen_run_dir", Json::str(chosen_dir));
    let chosen_tree = r.trees.get(&sel.chosen_label).cloned().unwrap_or_else(|| base_tree.clone());
    d.set("chosen_tree_is_base", Json::Bool(harness_tree::tree_is_base(surface, base_tree, &chosen_tree)));
    if !sel.chosen_label.is_empty() {
        let hd = Path::new(work_dir).join("harnesses").join(&sel.chosen_label);
        d.set("harness_fingerprint", Json::str(runmark::fingerprint(Some(&hd.to_string_lossy()))));
    }
    res.selections.insert(mode.to_string(), d);
    if !sel.ok {
        res.errors.push(format!("{mode}: selection failed: {}", sel.error));
    }
    if let Some(chosen) = candidates.get(&sel.chosen_label) {
        if sel.ok && !chosen.delivered {
            res.errors.push(format!("{mode}: selected run {} produced no deliverable", chosen.run_id));
        }
    }
    Ok(())
}

pub fn run_task(task_id: &str, k: usize, a: RunTaskArgs<'_>) -> Result<TaskResult, String> {
    if k < 1 {
        return Err(format!("k must be positive, got {k}"));
    }
    if a.modes.is_empty() {
        return Err("modes must contain at least one distinct recursion mode".into());
    }
    if a.pool_policy != "finals" {
        return Err(format!("unknown pool_policy {:?}; this release builds exactly one selection pool, 'finals'", a.pool_policy));
    }
    let adapter = a.adapter;
    let bench = adapter.spec().name.clone();
    let sub = adapter.substrate().name().to_string();

    let domain = adapter.domain_of(task_id);
    let mut res = TaskResult { task_id: task_id.into(), domain, k, seed: a.seed, status: "running".into(), ..Default::default() };
    let base_ns = Namespace::new(&bench, &sub, "agg", k, a.seed, a.tag)?;
    let work = base_ns.task_dir(a.runs_root, task_id);
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let summary_path = Path::new(&work).join("summary.json");
    res.inputs = task_inputs(adapter, task_id);
    let mut libraries = a.libraries.clone();
    if summary_path.is_file() && resume(&summary_path, task_id, k, adapter, a.runs_root, &a.modes, a.seed, a.tag, &mut libraries, &mut res) {
        return Ok(res);
    }

    let surface = adapter.substrate().surface();
    let base_tree = harness_tree::read_tree(&surface, &adapter.base_harness());
    let labels: Vec<String> = (1..=k).map(|i| format!("base{i}")).collect();
    let run_ids: Vec<String> = labels.iter().map(|l| base_ns.run_id(task_id, l)).collect();
    let dead_dir = Path::new(&work).join("missing").to_string_lossy().into_owned();

    let mut base: Vec<RunView> = Vec::new();
    for (label, rid) in labels.iter().zip(run_ids.iter()) {
        let rv = match adapter.execute(task_id, None, rid, None) {
            Ok(rd) => {
                let rd_path = rd.clone();
                let exists = Path::new(&rd_path).exists();
                RunView {
                    label: label.clone(),
                    run_id: rid.clone(),
                    run_dir: rd_path.clone(),
                    ok: exists,
                    delivered: exists && adapter.delivered(&rd_path),
                    cost_usd: 0.0,
                    wall_s: 0.0,
                    error: if exists { String::new() } else { "adapter returned a missing run directory".into() },
                }
            }
            Err(e) => dead(label, rid, &dead_dir, &e),
        };
        base.push(rv);
    }
    res.base = base
        .iter()
        .map(|b| {
            let mut o = Json::obj();
            o.set("label", Json::str(b.label.clone()));
            o.set("run_id", Json::str(b.run_id.clone()));
            o.set("run_dir", Json::str(b.run_dir.clone()));
            o
        })
        .collect();
    if !base.iter().any(|b| b.ok) {
        let err = "no base rollout produced anything".to_string();
        res.status = "base-failed".into();
        res.errors.push(err.clone());
        for mode in &a.modes {
            let mut m = Json::obj();
            m.set("ok", Json::Bool(false));
            m.set("error", Json::str(err.clone()));
            res.modes.insert(mode.clone(), m);
            let mut sel = Selection::new(task_id, mode, k);
            sel.error = err.clone();
            res.selections.insert(mode.clone(), sel.to_json());
        }
        write_summary(&summary_path, &res);
        return Ok(res);
    }

    let all_modes = a.modes.clone();
    for mode in all_modes {
        let n = Namespace::new(&bench, &sub, &mode, k, a.seed, a.tag)?;
        let mode_lib = libraries.remove(&mode);
        let mut mode_lib_wrapped = mode_lib;
        let r = run_one_mode(
            &mode,
            task_id,
            k,
            &base,
            &a,
            &n,
            mode_lib_wrapped.as_mut(),
            &base_tree,
            &surface,
            &mut res,
            &work,
            &base_ns,
        );
        if let Some(lib) = mode_lib_wrapped {
            libraries.insert(mode.clone(), lib);
        }
        if let Err(e) = r {
            res.modes.insert(mode.clone(), {
                let mut m = Json::obj();
                m.set("ok", Json::Bool(false));
                m.set("error", Json::str(e.clone()));
                m
            });
            res.selections.insert(mode.clone(), {
                let mut sel = Selection::new(task_id, &mode, k);
                sel.error = e.clone();
                sel.to_json()
            });
            res.errors.push(format!("{mode}: {e}"));
        }
        res.status = "partial".into();
        write_summary(&summary_path, &res);
    }
    let merged = res.to_json();
    res.status = merged_status(&merged).into();
    write_summary(&summary_path, &res);
    Ok(res)
}

pub fn task_stream(
    adapter: &dyn BenchmarkAdapter,
    split: &str,
    seed: Option<u64>,
    only_domains: &[String],
    only_tasks: &[String],
    max_tasks: Option<usize>,
) -> Result<BTreeMap<String, Vec<String>>, String> {
    let mut by_domain: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for t in adapter.tasks(split) {
        by_domain.entry(adapter.domain_of(&t)).or_default().push(t);
    }
    if !only_domains.is_empty() {
        let keep: Vec<String> = only_domains.to_vec();
        let missing: Vec<String> = keep.iter().filter(|d| !by_domain.contains_key(*d)).cloned().collect();
        if !missing.is_empty() {
            return Err(format!("only_domains names unknown domain(s) {missing:?}; split {split:?} has {:?}", by_domain.keys().collect::<Vec<_>>()));
        }
        by_domain.retain(|d, _| keep.contains(d));
    }
    if !only_tasks.is_empty() {
        let all: Vec<String> = by_domain.values().flatten().cloned().collect();
        let missing: Vec<String> = only_tasks.iter().filter(|t| !all.contains(t)).cloned().collect();
        if !missing.is_empty() {
            return Err(format!("only_tasks names unknown task id(s) {missing:?} for split {split:?}"));
        }
    }
    if let Some(m) = max_tasks {
        if m < 1 {
            return Err(format!("max_tasks must be positive, got {m}"));
        }
    }
    let reference = adapter.reference_domain_order().unwrap_or_else(|| default_reference_domain_order(&by_domain));
    let stream = stream_order(&by_domain, seed, &reference)?;
    let mut ordered: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (d, t) in stream {
        if !only_tasks.is_empty() && !only_tasks.contains(&t) {
            continue;
        }
        let entry = ordered.entry(d).or_default();
        if let Some(m) = max_tasks {
            if entry.len() >= m {
                continue;
            }
        }
        entry.push(t);
    }
    Ok(ordered)
}

pub fn run_domain(
    domain: &str,
    task_ids: &[String],
    k: usize,
    adapter: &dyn BenchmarkAdapter,
    prop: &dyn Proposer,
    runs_root: &str,
    library_root: &str,
    modes: &[String],
    seed: Option<u64>,
    tag: &str,
    pool_policy: &str,
) -> Json {
    let surface = adapter.substrate().surface();
    let mut libs: BTreeMap<String, Library> = BTreeMap::new();
    for mode in modes {
        libs.insert(mode.clone(), Library::new(&Path::new(library_root).join(mode).to_string_lossy(), domain, surface.clone()));
    }
    let mut out = Json::obj();
    out.set("domain", Json::str(domain));
    out.set("n_tasks", Json::int(task_ids.len() as i64));
    out.set("seed", seed.map(|s| Json::int(s as i64)).unwrap_or(Json::Null));
    let mut done = 0i64;
    let mut failed = 0i64;
    let mut tasks: Vec<Json> = Vec::new();
    for (i, tid) in task_ids.iter().enumerate() {
        for lib in libs.values_mut() {
            lib.retain(&task_ids[..i]);
        }
        let before: BTreeMap<String, usize> = libs.iter().map(|(m, l)| (m.clone(), l.entries().len())).collect();
        let _lock_guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let res = run_task(
            tid,
            k,
            RunTaskArgs {
                adapter,
                prop,
                runs_root,
                modes: modes.to_vec(),
                seed,
                tag,
                libraries: libs.clone(),
                pool_policy,
            },
        );
        let mut row = Json::obj();
        row.set("task", Json::str(tid.clone()));
        row.set("library_entries_before", {
            let mut o = Json::obj();
            for (m, n) in &before {
                o.set(m, Json::int(*n as i64));
            }
            o
        });
        match res {
            Ok(r) if r.status == "ok" || r.status == "skipped" => {
                done += 1;
                row.set("status", Json::str(r.status.clone()));
            }
            Ok(r) => {
                failed += 1;
                row.set("status", Json::str(r.status.clone()));
                row.set("error", Json::str(if r.errors.is_empty() { r.status.clone() } else { r.errors.join("; ") }));
            }
            Err(e) => {
                failed += 1;
                row.set("status", Json::str("exception"));
                row.set("error", Json::str(e));
            }
        }
        println!("  [{domain}] {}/{} {} {}", i + 1, task_ids.len(), row.get("status").and_then(|v| v.as_str()).unwrap_or(""), tid);
        tasks.push(row);
    }
    out.set("done", Json::int(done));
    out.set("failed", Json::int(failed));
    out.set("tasks", Json::Arr(tasks));
    out
}

static LOCK: Mutex<()> = Mutex::new(());
