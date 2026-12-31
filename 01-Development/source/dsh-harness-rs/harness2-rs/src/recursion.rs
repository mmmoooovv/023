//! Parallel and sequential task-level recursion.
//! Each mode schedules 4k rollouts and 3k improvement stages, including shared base executions.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use crate::context::{self, ContextTree};
use crate::json::Json;
use crate::ledger::Ledger;
use crate::prompts;
use crate::proposer::{Proposer, ProposerError};
use crate::spec::{resolve_prompts, BenchmarkAdapter, RunView};
use crate::tree as harness_tree;
use crate::tree::SurfaceSpec;
use crate::util::{read_to_string_opt, Tree};

pub const STAGE_ATTEMPTS: usize = 2;
pub const TRANSPORT_ATTEMPTS: usize = 4;
pub const PHASE_WIDTH: usize = 8;

#[derive(Debug, Clone)]
pub struct Stage {
    pub label: String,
    pub dim: String,
    pub tree: Tree,
    pub kept_base: bool,
    pub fell_back: bool,
    pub error: String,
    pub usd: f64,
    pub attempts: usize,
    pub cached: bool,
    pub notes: String,
    pub execution_failed: bool,
}

impl Stage {
    fn fallback(label: &str, dim: &str, tree: &Tree, err: String) -> Stage {
        Stage {
            label: label.into(),
            dim: dim.into(),
            tree: tree.clone(),
            kept_base: false,
            fell_back: true,
            error: err.chars().take(400).collect(),
            usd: 0.0,
            attempts: 0,
            cached: false,
            notes: String::new(),
            execution_failed: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ModeResult {
    pub mode: String,
    pub task_id: String,
    pub k: usize,
    pub stages: Vec<Stage>,
    pub trees: BTreeMap<String, Tree>,
    pub rollouts: BTreeMap<String, RunView>,
    pub finals: Vec<String>,
    pub ledger: Ledger,
    pub similarity: Option<Json>,
    pub errors: Vec<String>,
}

impl ModeResult {
    pub fn ok(&self) -> bool {
        !self.finals.is_empty()
            && self.errors.is_empty()
            && !self.stages.iter().any(|s| s.execution_failed)
    }
    pub fn fell_back(&self) -> Vec<String> {
        self.stages.iter().filter(|s| s.fell_back).map(|s| s.label.clone()).collect()
    }
    pub fn kept_base(&self) -> Vec<String> {
        self.stages.iter().filter(|s| s.kept_base).map(|s| s.label.clone()).collect()
    }
    pub fn to_json(&self) -> Json {
        let mut o = Json::obj();
        o.set("mode", Json::str(self.mode.clone()));
        o.set("task_id", Json::str(self.task_id.clone()));
        o.set("k", Json::int(self.k as i64));
        o.set("finals", Json::Arr(self.finals.iter().cloned().map(Json::Str).collect()));
        o.set("ok", Json::Bool(self.ok()));
        o.set("fell_back", Json::Arr(self.fell_back().into_iter().map(Json::Str).collect()));
        o.set("kept_base", Json::Arr(self.kept_base().into_iter().map(Json::Str).collect()));
        let mut stages = Vec::new();
        for s in &self.stages {
            let mut st = Json::obj();
            st.set("label", Json::str(s.label.clone()));
            st.set("dim", Json::str(s.dim.clone()));
            st.set("fell_back", Json::Bool(s.fell_back));
            st.set("kept_base", Json::Bool(s.kept_base));
            st.set("execution_failed", Json::Bool(s.execution_failed));
            st.set("attempts", Json::int(s.attempts as i64));
            st.set("usd", Json::float(s.usd));
            st.set("cached", Json::Bool(s.cached));
            st.set("notes", Json::str(s.notes.clone()));
            st.set("error", Json::str(s.error.chars().take(400).collect::<String>()));
            stages.push(st);
        }
        o.set("stages", Json::Arr(stages));
        o.set("similarity", self.similarity.clone().unwrap_or(Json::Null));
        o.set("ledger", self.ledger.to_json());
        o.set("errors", Json::Arr(self.errors.iter().cloned().map(Json::Str).collect()));
        o
    }
}

fn accept_tree(
    surface: &SurfaceSpec,
    adapter: &dyn BenchmarkAdapter,
    new: &Tree,
    fallback: &Tree,
) -> (bool, String) {
    let changed = harness_tree::diff_summary(surface, fallback, new);
    let kept = ["added", "removed", "modified"]
        .iter()
        .all(|k| changed.get(k).and_then(|v| v.as_arr()).map(|a| a.is_empty()).unwrap_or(true));
    let mut reserved: Vec<String> = harness_tree::RESERVED_SCRIPTS.iter().map(|s| s.to_string()).collect();
    reserved.extend(adapter.spec().reserved_scripts.iter().cloned());
    if let Err(e) = harness_tree::validate(surface, new, adapter.spec().allow_subagents, None, &reserved) {
        return (kept, e);
    }
    if let Err(e) = adapter.validate_tree(new) {
        return (kept, e);
    }
    if let Err(e) = context::assert_tree_has_no_grader_verdicts(new) {
        return (kept, e);
    }
    (kept, String::new())
}

pub struct StageArgs<'a> {
    pub label: &'a str,
    pub dim: &'a str,
    pub job: String,
    pub fallback: &'a Tree,
    pub adapter: &'a dyn BenchmarkAdapter,
    pub prop: &'a dyn Proposer,
    pub ctx_dir: &'a str,
    pub task_id: &'a str,
    pub rollouts: &'a [RunView],
    pub harness_dir: Option<&'a str>,
    pub library_dir: Option<&'a str>,
    pub pool: &'a [(String, String, Option<RunView>)],
    pub decisions: &'a BTreeMap<String, String>,
    pub base_harness: Option<&'a str>,
}

pub fn run_stage(a: StageArgs<'_>) -> Stage {
    let surface = a.adapter.substrate().surface();
    let ctx_path = Path::new(a.ctx_dir).join(a.label);
    let ctx_dir_str = ctx_path.to_string_lossy().into_owned();

    let evidence = context::build(context::BuildArgs {
        dest: ctx_path.clone(),
        adapter: a.adapter,
        task_id: a.task_id,
        rollouts: a.rollouts,
        harness_dir: a.harness_dir,
        library_dir: a.library_dir,
        pool: a.pool,
        decisions: a.decisions,
        obs_trunc: None,
    });
    let tree: ContextTree = match evidence {
        Ok(t) => t,
        Err(e) => {
            return Stage::fallback(a.label, a.dim, a.fallback, format!("could not build evidence: {e}"));
        }
    };
    let mission = context::mission(&tree, &a.job);

    let mut err = String::new();
    let mut spent_usd = 0.0f64;
    let mut spent_calls = 0usize;
    let mut all_cached = true;
    let mut execution_failed = false;

    for attempt in 1..=STAGE_ATTEMPTS {
        let mission_now = if err.is_empty() {
            mission.clone()
        } else {
            format!("{mission}\n\n# YOUR PREVIOUS ATTEMPT WAS REJECTED\n\n{err}\n\nFix it in `context/harness/` and reply again.")
        };
        let reply = match a.prop.call(
            &mission_now,
            Some(&ctx_dir_str),
            &format!("{}.a{attempt}", a.label),
            "",
            None,
            Some(TRANSPORT_ATTEMPTS),
            Some("context/harness"),
        ) {
            Ok(r) => r,
            Err(e) => {
                let e: &ProposerError = &e;
                err = e.message.clone();
                execution_failed = true;
                spent_calls += if e.attempts == 0 { TRANSPORT_ATTEMPTS } else { e.attempts };
                spent_usd += e.cost_usd;
                all_cached = false;
                break;
            }
        };
        spent_usd += reply.cost_usd;
        spent_calls += if reply.cached { 0 } else { reply.attempts.max(1) };
        all_cached = all_cached && reply.cached;

        let Some(ws) = &reply.workspace else {
            err = "the harness directory did not come back from the session; edit the files in `context/harness/` in place".into();
            continue;
        };
        let mut rejected: Vec<String> = Vec::new();
        let new = harness_tree::read_tree_with_rejected(&surface, ws, Some(&mut rejected));
        if new.is_empty() {
            err = "`context/harness/` came back empty -- edit the files, do not delete them all".into();
            continue;
        }
        if !rejected.is_empty() {
            let mut shown = rejected.clone();
            shown.sort();
            err = format!(
                "these files are off the editable surface and were not applied: {}. Component names must be lowercase letters, digits, `_` or `-` (e.g. `{}/doc_review/SKILL.md`, `scripts/check_totals.py`).",
                shown.iter().take(6).cloned().collect::<Vec<_>>().join(", "),
                surface.skill_dir
            );
            let _ = harness_tree::write_tree(&surface, &new, &ctx_path.join("harness").to_string_lossy(), true);
            continue;
        }
        let (kept, e) = accept_tree(&surface, a.adapter, &new, a.fallback);
        if !e.is_empty() {
            err = e;
            let _ = harness_tree::write_tree(&surface, &new, &ctx_path.join("harness").to_string_lossy(), true);
            continue;
        }
        let notes = search_block(&reply.text, "<notes>", "</notes>")
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|| reply.text.trim().to_string());
        return Stage {
            label: a.label.into(),
            dim: a.dim.into(),
            tree: new,
            kept_base: kept,
            fell_back: false,
            error: String::new(),
            usd: spent_usd,
            attempts: spent_calls,
            cached: all_cached,
            notes,
            execution_failed: false,
        };
    }
    Stage {
        label: a.label.into(),
        dim: a.dim.into(),
        tree: a.fallback.clone(),
        kept_base: false,
        fell_back: true,
        error: err.chars().take(400).collect(),
        usd: spent_usd,
        attempts: spent_calls,
        cached: all_cached,
        notes: String::new(),
        execution_failed,
    }
}

fn search_block(text: &str, open: &str, close: &str) -> Option<String> {
    let i = text.find(open)?;
    let rest = &text[i + open.len()..];
    let j = rest.find(close)?;
    Some(rest[..j].to_string())
}

fn record_sessions(ledger: &mut Ledger, stages: &[Stage]) {
    for s in stages {
        ledger.session(&s.label, s.usd, s.cached, s.attempts);
    }
}

struct RollArgs<'a> {
    adapter: &'a dyn BenchmarkAdapter,
    ledger: &'a mut Ledger,
    task_id: &'a str,
    run_id_of: &'a dyn Fn(&str) -> String,
    work_dir: &'a str,
    record: bool,
}

fn roll(
    a: &mut RollArgs<'_>,
    label: &str,
    tree: Option<&Tree>,
) -> RunView {
    let surface = a.adapter.substrate().surface();
    let hdir = tree.map(|t| {
        let dest = Path::new(a.work_dir).join("harnesses").join(label);
        let _ = harness_tree::write_tree(&surface, t, &dest.to_string_lossy(), true);
        dest.to_string_lossy().into_owned()
    });
    let run_id = (a.run_id_of)(label);
    let rv = match a.adapter.execute(a.task_id, hdir.as_deref(), &run_id, None) {
        Ok(rd) => {
            let exists = Path::new(&rd).exists();
            RunView {
                label: label.into(),
                run_id: run_id.clone(),
                run_dir: rd.clone(),
                ok: exists,
                delivered: exists && a.adapter.delivered(&rd),
                cost_usd: 0.0,
                wall_s: 0.0,
                error: if exists { String::new() } else { "adapter returned a missing run directory".into() },
            }
        }
        Err(e) => RunView {
            label: label.into(),
            run_id: run_id.clone(),
            run_dir: Path::new(a.work_dir).join("missing").to_string_lossy().into_owned(),
            ok: false,
            delivered: false,
            cost_usd: 0.0,
            wall_s: 0.0,
            error: e,
        },
    };
    if a.record {
        a.ledger.rollout(label, 0.0, false);
    }
    rv
}

fn roll_many(
    adapter: &dyn BenchmarkAdapter,
    ledger: &mut Ledger,
    task_id: &str,
    items: &[(String, Tree)],
    run_id_of: &dyn Fn(&str) -> String,
    work_dir: &str,
) -> BTreeMap<String, RunView> {
    let mut out = BTreeMap::new();
    for (label, tree) in items {
        let mut ra = RollArgs { adapter, ledger, task_id, run_id_of, work_dir, record: true };
        out.insert(label.clone(), roll(&mut ra, label, Some(tree)));
    }
    out
}

pub struct RecursionCtx<'a> {
    pub adapter: &'a dyn BenchmarkAdapter,
    pub prop: &'a dyn Proposer,
    pub task_id: &'a str,
    pub k: usize,
    pub work_dir: &'a str,
    pub base_tree: &'a Tree,
    pub library_dir: Option<&'a str>,
    pub run_id_of: &'a dyn Fn(&str) -> String,
}

pub fn run_parallel(ctx: &RecursionCtx<'_>, base: &[RunView]) -> ModeResult {
    let surface = ctx.adapter.substrate().surface();
    let mut ledger = Ledger::new("agg", ctx.task_id, ctx.k);
    for r in base {
        ledger.rollout(&r.label, 0.0, false);
    }
    let mut result = ModeResult {
        mode: "agg".into(),
        task_id: ctx.task_id.into(),
        k: ctx.k,
        stages: Vec::new(),
        trees: BTreeMap::new(),
        rollouts: base.iter().map(|r| (r.label.clone(), r.clone())).collect(),
        finals: Vec::new(),
        ledger: Ledger::default(),
        similarity: None,
        errors: Vec::new(),
    };
    let ctx_dir = Path::new(ctx.work_dir).join("context");
    let bp = resolve_prompts(ctx.adapter, ctx.task_id);
    let _ = harness_tree::write_tree(&surface, ctx.base_tree, &Path::new(ctx.work_dir).join("harnesses/base").to_string_lossy(), true);
    let base_dir = Path::new(ctx.work_dir).join("harnesses/base").to_string_lossy().into_owned();

    // Stage 1: 2k independent candidates (INV/DOM for each index).
    let mut specs: Vec<(String, String, usize)> = Vec::new();
    for i in 1..=ctx.k {
        specs.push((format!("inv{i}"), "INV".into(), i));
        specs.push((format!("dom{i}"), "DOM".into(), i));
    }
    let stages: Vec<Stage> = specs
        .iter()
        .map(|(label, dim, idx)| {
            run_stage(StageArgs {
                label,
                dim,
                job: prompts::propose(&bp, dim, &surface, ctx.k, *idx, None),
                fallback: ctx.base_tree,
                adapter: ctx.adapter,
                prop: ctx.prop,
                ctx_dir: &ctx_dir.to_string_lossy(),
                task_id: ctx.task_id,
                rollouts: base,
                harness_dir: Some(&base_dir),
                library_dir: ctx.library_dir,
                pool: &[],
                decisions: &BTreeMap::new(),
                base_harness: None,
            })
        })
        .collect();
    record_sessions(&mut ledger, &stages);
    for s in &stages {
        result.trees.insert(s.label.clone(), s.tree.clone());
    }
    result.stages.extend(stages.clone());
    let stage_items: Vec<(String, Tree)> = stages.iter().map(|s| (s.label.clone(), s.tree.clone())).collect();
    result.rollouts.extend(roll_many(ctx.adapter, &mut ledger, ctx.task_id, &stage_items, ctx.run_id_of, ctx.work_dir));

    // Stage 2: k independent compositions from all evidence + pool.
    let pool_ev: Vec<(String, String, Option<RunView>)> = stages
        .iter()
        .map(|s| {
            (
                s.label.clone(),
                Path::new(ctx.work_dir).join("harnesses").join(&s.label).to_string_lossy().into_owned(),
                result.rollouts.get(&s.label).cloned(),
            )
        })
        .collect();
    let agg_specs: Vec<String> = (1..=ctx.k).map(|i| format!("agg{i}")).collect();
    let decisions: BTreeMap<String, String> = stages
        .iter()
        .map(|s| (s.label.clone(), if s.notes.is_empty() { s.error.clone() } else { s.notes.clone() }))
        .collect();
    let aggs: Vec<Stage> = agg_specs
        .iter()
        .map(|label| {
            let idx: usize = label.trim_start_matches("agg").parse().unwrap_or(1);
            run_stage(StageArgs {
                label,
                dim: "AGG",
                job: prompts::aggregate(&bp, &surface, ctx.k, idx),
                fallback: ctx.base_tree,
                adapter: ctx.adapter,
                prop: ctx.prop,
                ctx_dir: &ctx_dir.to_string_lossy(),
                task_id: ctx.task_id,
                rollouts: base,
                harness_dir: Some(&base_dir),
                library_dir: ctx.library_dir,
                pool: &pool_ev,
                decisions: &decisions,
                base_harness: None,
            })
        })
        .collect();
    record_sessions(&mut ledger, &aggs);
    for s in &aggs {
        result.trees.insert(s.label.clone(), s.tree.clone());
        result.finals.push(s.label.clone());
    }
    result.stages.extend(aggs.clone());
    let agg_items: Vec<(String, Tree)> = aggs.iter().map(|s| (s.label.clone(), s.tree.clone())).collect();
    result.rollouts.extend(roll_many(ctx.adapter, &mut ledger, ctx.task_id, &agg_items, ctx.run_id_of, ctx.work_dir));

    let mut tree_map = BTreeMap::new();
    for s in &aggs {
        tree_map.insert(s.label.clone(), s.tree.clone());
    }
    result.similarity = Some(harness_tree::diversity(&tree_map));
    if let Err(e) = ledger.assert_identity() {
        result.errors.push(e);
    }
    result.ledger = ledger;
    result
}

pub fn run_sequential(ctx: &RecursionCtx<'_>, base: &[RunView]) -> ModeResult {
    let surface = ctx.adapter.substrate().surface();
    let mut ledger = Ledger::new("seq", ctx.task_id, ctx.k);
    for r in base {
        ledger.rollout(&r.label, 0.0, false);
    }
    let mut result = ModeResult {
        mode: "seq".into(),
        task_id: ctx.task_id.into(),
        k: ctx.k,
        stages: Vec::new(),
        trees: BTreeMap::new(),
        rollouts: base.iter().map(|r| (r.label.clone(), r.clone())).collect(),
        finals: Vec::new(),
        ledger: Ledger::default(),
        similarity: None,
        errors: Vec::new(),
    };
    let ctx_dir = Path::new(ctx.work_dir).join("context");
    let bp = resolve_prompts(ctx.adapter, ctx.task_id);

    let mut current_harness = ctx.base_tree.clone();
    let mut history: Vec<(String, String, Option<RunView>)> = Vec::new();

    for t in 1..=ctx.k {
        let current_label = if t > 1 { format!("c{}", t - 1) } else { "base".to_string() };
        let current_dir = Path::new(ctx.work_dir).join("harnesses").join(&current_label);
        let _ = harness_tree::write_tree(&surface, &current_harness, &current_dir.to_string_lossy(), true);
        let current_dir_s = current_dir.to_string_lossy().into_owned();

        let specs = vec![(format!("inv{t}"), "INV"), (format!("dom{t}"), "DOM")];
        let decisions_now: BTreeMap<String, String> = result
            .stages
            .iter()
            .map(|s| (s.label.clone(), if s.notes.is_empty() { s.error.clone() } else { s.notes.clone() }))
            .collect();
        let stages: Vec<Stage> = specs
            .iter()
            .map(|(label, dim)| {
                run_stage(StageArgs {
                    label,
                    dim,
                    job: prompts::propose(&bp, dim, &surface, ctx.k, t, if ctx.k > 1 { Some(t) } else { None }),
                    fallback: &current_harness,
                    adapter: ctx.adapter,
                    prop: ctx.prop,
                    ctx_dir: &ctx_dir.to_string_lossy(),
                    task_id: ctx.task_id,
                    rollouts: base,
                    harness_dir: Some(&current_dir_s),
                    library_dir: ctx.library_dir,
                    pool: &history,
                    decisions: &decisions_now,
                    base_harness: None,
                })
            })
            .collect();
        record_sessions(&mut ledger, &stages);
        for s in &stages {
            result.trees.insert(s.label.clone(), s.tree.clone());
        }
        result.stages.extend(stages.clone());
        let items: Vec<(String, Tree)> = stages.iter().map(|s| (s.label.clone(), s.tree.clone())).collect();
        result.rollouts.extend(roll_many(ctx.adapter, &mut ledger, ctx.task_id, &items, ctx.run_id_of, ctx.work_dir));

        let mut round_pool = history.clone();
        for s in &stages {
            round_pool.push((
                s.label.clone(),
                Path::new(ctx.work_dir).join("harnesses").join(&s.label).to_string_lossy().into_owned(),
                result.rollouts.get(&s.label).cloned(),
            ));
        }
        let ck = format!("c{t}");
        let comp_job = if ctx.k == 1 {
            prompts::aggregate(&bp, &surface, 1, 1)
        } else {
            prompts::compose_round(&bp, &surface, t, ctx.k)
        };
        let decisions_all: BTreeMap<String, String> = result
            .stages
            .iter()
            .map(|s| (s.label.clone(), if s.notes.is_empty() { s.error.clone() } else { s.notes.clone() }))
            .collect();
        let comp = run_stage(StageArgs {
            label: &ck,
            dim: "COMPOSE",
            job: comp_job,
            fallback: &current_harness,
            adapter: ctx.adapter,
            prop: ctx.prop,
            ctx_dir: &ctx_dir.to_string_lossy(),
            task_id: ctx.task_id,
            rollouts: base,
            harness_dir: Some(&current_dir_s),
            library_dir: ctx.library_dir,
            pool: &round_pool,
            decisions: &decisions_all,
            base_harness: None,
        });
        record_sessions(&mut ledger, std::slice::from_ref(&comp));
        result.trees.insert(ck.clone(), comp.tree.clone());
        let mut ra = RollArgs { adapter: ctx.adapter, ledger: &mut ledger, task_id: ctx.task_id, run_id_of: ctx.run_id_of, work_dir: ctx.work_dir, record: true };
        let rv = roll(&mut ra, &ck, Some(&comp.tree));
        result.rollouts.insert(ck.clone(), rv.clone());
        result.stages.push(comp.clone());

        history = round_pool;
        history.push((ck.clone(), Path::new(ctx.work_dir).join("harnesses").join(&ck).to_string_lossy().into_owned(), Some(rv)));
        current_harness = comp.tree.clone();
    }
    result.finals = (1..=ctx.k).map(|i| format!("c{i}")).collect();
    if let Err(e) = ledger.assert_identity() {
        result.errors.push(e);
    }
    result.ledger = ledger;
    result
}

pub fn run_mode(mode: &str, ctx: &RecursionCtx<'_>, base: &[RunView]) -> ModeResult {
    match mode {
        "agg" => run_parallel(ctx, base),
        "seq" => run_sequential(ctx, base),
        other => {
            let mut r = ModeResult {
                mode: other.into(),
                task_id: ctx.task_id.into(),
                k: ctx.k,
                stages: Vec::new(),
                trees: BTreeMap::new(),
                rollouts: BTreeMap::new(),
                finals: Vec::new(),
                ledger: Ledger::default(),
                similarity: None,
                errors: vec![format!("unknown mode {other:?}; the method has exactly two: 'agg' (parallel) and 'seq' (sequential)")],
            };
            r.ledger = Ledger::new(other, ctx.task_id, ctx.k);
            r
        }
    }
}

/// Shared evidence for the whole run (unused placeholder for parity with Python's imports).
#[allow(dead_code)]
pub fn _unused(_: &Arc<()>) {}
