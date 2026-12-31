//! Choose an existing anonymized final output, then reflect on its refinement evidence.

use std::collections::BTreeMap;
use std::path::Path;

use crate::context;
use crate::json::Json;
use crate::prompts;
use crate::proposer::Proposer;
use crate::spec::{resolve_prompts, BenchmarkAdapter, RunView};
use crate::util::{copy_dir_all, remove_dir_all_opt, sha1_prefix_int, write_file, Rng, Tree};

#[derive(Debug, Clone, Default)]
pub struct Selection {
    pub task_id: String,
    pub mode: String,
    pub k: usize,
    pub chosen_id: String,
    pub chosen_label: String,
    pub chosen_run_id: String,
    pub chosen_is_base: bool,
    pub why: String,
    pub id_map: BTreeMap<String, String>,
    pub dropped: Vec<String>,
    pub n_candidates: usize,
    pub ok: bool,
    pub fallback: bool,
    pub error: String,
    pub usd: f64,
    pub experience: Json,
    pub trivial: bool,
    pub evidence: String,
}

impl Default for Json {
    fn default() -> Self {
        Json::Null
    }
}

impl Selection {
    pub fn new(task_id: &str, mode: &str, k: usize) -> Self {
        Selection {
            task_id: task_id.into(),
            mode: mode.into(),
            k,
            id_map: BTreeMap::new(),
            dropped: Vec::new(),
            experience: Json::obj(),
            evidence: "deliverable".into(),
            ..Default::default()
        }
    }
    pub fn to_json(&self) -> Json {
        let mut o = Json::obj();
        o.set("task_id", Json::str(self.task_id.clone()));
        o.set("mode", Json::str(self.mode.clone()));
        o.set("k", Json::int(self.k as i64));
        o.set("chosen_id", Json::str(self.chosen_id.clone()));
        o.set("chosen_label", Json::str(self.chosen_label.clone()));
        o.set("chosen_run_id", Json::str(self.chosen_run_id.clone()));
        o.set("chosen_is_base", Json::Bool(self.chosen_is_base));
        o.set("why", Json::str(self.why.clone()));
        let mut map = Json::obj();
        for (k, v) in &self.id_map {
            map.set(k, Json::str(v.clone()));
        }
        o.set("id_map", map);
        o.set("dropped", Json::Arr(self.dropped.iter().cloned().map(Json::Str).collect()));
        o.set("n_candidates", Json::int(self.n_candidates as i64));
        o.set("ok", Json::Bool(self.ok));
        o.set("fallback", Json::Bool(self.fallback));
        o.set("error", Json::str(self.error.clone()));
        o.set("usd", Json::float(self.usd));
        o.set("experience", self.experience.clone());
        o.set("trivial", Json::Bool(self.trivial));
        o.set("evidence", Json::str(self.evidence.clone()));
        o
    }
}

fn anon_id(index: usize) -> String {
    let mut out = String::new();
    let mut n = index + 1;
    while n > 0 {
        let rem = (n - 1) % 26;
        out.insert(0, (b'A' + rem as u8) as char);
        n = (n - 1) / 26;
    }
    out
}

fn is_base(label: &str) -> bool {
    label.starts_with("base")
}

/// anon id -> label, by canonical sort then a seeded shuffle: stable across reruns.
pub fn assign_ids(labels: &[String], task_id: &str, k: usize, mode: &str) -> BTreeMap<String, String> {
    let seed = sha1_prefix_int(&format!("{task_id}|{k}|{mode}"), 12);
    let mut ordered: Vec<String> = labels.to_vec();
    ordered.sort();
    let mut rng = Rng::from_seed(seed);
    rng.shuffle(&mut ordered);
    ordered.into_iter().enumerate().map(|(i, lbl)| (anon_id(i), lbl)).collect()
}

/// Exactly the k finals of `mode`: agg1..aggk for parallel, c1..ck for sequential.
pub fn selection_pool(mode: &str, k: usize, rollouts: &BTreeMap<String, RunView>) -> BTreeMap<String, RunView> {
    let labels: Vec<String> = if mode == "agg" {
        (1..=k).map(|i| format!("agg{i}")).collect()
    } else {
        (1..=k).map(|t| format!("c{t}")).collect()
    };
    let mut out = BTreeMap::new();
    for lbl in labels {
        if let Some(rv) = rollouts.get(&lbl) {
            out.insert(lbl, rv.clone());
        }
    }
    out
}

fn render_pool(
    candidates: &BTreeMap<String, RunView>,
    adapter: &dyn BenchmarkAdapter,
    sel: &mut Selection,
) -> (BTreeMap<String, RunView>, BTreeMap<String, String>) {
    let mut pool = BTreeMap::new();
    let mut artifacts = BTreeMap::new();
    for (lbl, rv) in candidates {
        if !(rv.ok && rv.delivered) {
            sel.dropped.push(lbl.clone());
            continue;
        }
        let rendered = adapter.deliverable_text(&rv.run_dir);
        if rendered.trim().is_empty() {
            sel.dropped.push(lbl.clone());
            continue;
        }
        pool.insert(lbl.clone(), rv.clone());
        artifacts.insert(lbl.clone(), rendered);
    }
    if pool.is_empty() && !candidates.is_empty() && adapter.spec().state_deliverable {
        for (lbl, rv) in candidates {
            if !rv.ok {
                continue;
            }
            let Ok(body) = adapter.trajectory(&rv.run_dir, adapter.spec().obs_trunc) else { continue };
            if body.trim().is_empty() || body.starts_with("(no trajectory") {
                continue;
            }
            pool.insert(lbl.clone(), rv.clone());
            artifacts.insert(
                lbl.clone(),
                format!("(this task produced no file deliverable; the candidate is shown as its own session transcript)\n\n{body}"),
            );
        }
        if !pool.is_empty() {
            sel.evidence = "trajectory".into();
            sel.dropped.retain(|d| !pool.contains_key(d));
        }
    }
    (pool, artifacts)
}

fn write_candidates(sel: &Selection, artifacts: &BTreeMap<String, String>, cand_dir: &Path) {
    for (anon, lbl) in &sel.id_map {
        let Some(text) = artifacts.get(lbl) else { continue };
        let header = format!(
            "<!-- candidate {anon}: {} chars, {} lines. COMPLETE -- nothing trimmed. Navigate with grep/offsets; evaluating a candidate means opening the part that determines whether it works.\n-->\n",
            text.chars().count(),
            text.lines().count().max(1)
        );
        let _ = write_file(&cand_dir.join(format!("{anon}.md")), &format!("{header}{text}"));
    }
}

fn persist(sel: &mut Selection, root: &Path, run_dir: &str) {
    let mut rec = sel.to_json();
    rec.set("chosen_run_dir", Json::str(run_dir));
    if write_file(&root.join("selection.json"), &rec.to_string_pretty()).is_err() {
        sel.ok = false;
        sel.error = format!("{} | could not persist selection", sel.error).chars().take(400).collect();
    }
}

fn fallback(sel: &mut Selection, pool: &BTreeMap<String, RunView>, pool_kind: &str, exc: &str) -> bool {
    let base: Vec<&String> = pool.keys().filter(|l| is_base(l)).collect();
    let chosen = if !base.is_empty() {
        base[0].clone()
    } else if pool_kind == "finals" {
        pool.keys().next().cloned().unwrap_or_default()
    } else {
        sel.error = format!("{}; no delivered base artifact was available for a neutral fallback", &exc[..exc.len().min(350)]);
        return false;
    };
    sel.chosen_id = sel.id_map.iter().find(|(_, v)| **v == chosen).map(|(k, _)| k.clone()).unwrap_or_default();
    sel.chosen_label = chosen;
    sel.fallback = true;
    sel.error = exc[..exc.len().min(400)].to_string();
    true
}

fn search_block(text: &str, open: &str, close: &str) -> Option<String> {
    let i = text.find(open)?;
    let rest = &text[i + open.len()..];
    let j = rest.find(close)?;
    Some(rest[..j].to_string())
}

fn choice_regex(text: &str) -> Option<String> {
    let i = text.find("```choice")?;
    let rest = &text[i + "```choice".len()..];
    let j = rest.find("```")?;
    let inner = rest[..j].trim();
    let id = inner.trim();
    if id.is_empty() {
        return None;
    }
    Some(id.to_string())
}

pub fn run_selection(
    task_id: &str,
    k: usize,
    mode: &str,
    candidates: &BTreeMap<String, RunView>,
    adapter: &dyn BenchmarkAdapter,
    prop: &dyn Proposer,
    work_dir: &str,
    pool_kind: &str,
) -> Selection {
    let mut sel = Selection::new(task_id, mode, k);
    let bp = resolve_prompts(adapter, task_id);

    let (pool, artifacts) = render_pool(candidates, adapter, &mut sel);
    sel.n_candidates = pool.len();
    if pool.is_empty() {
        sel.error = "no candidate produced an artifact".into();
        return sel;
    }
    sel.id_map = assign_ids(&pool.keys().cloned().collect::<Vec<_>>(), task_id, k, mode);

    let root = Path::new(work_dir).join("selection").join(format!("{mode}{k}"));
    remove_dir_all_opt(&root);
    let _ = std::fs::create_dir_all(&root);
    let _ = write_file(&root.join("task.md"), &adapter.task_prompt(task_id));
    context::copy_source(adapter, task_id, &root);

    let cand_dir = root.join("candidates");
    let _ = std::fs::create_dir_all(&cand_dir);
    write_candidates(&sel, &artifacts, &cand_dir);

    let ids: Vec<String> = sel.id_map.keys().cloned().collect();
    let ids_joined = ids.join(", ");
    let mission = format!(
        "{}\n\n# YOUR EVIDENCE\n\nIt is on disk. Read it -- do not answer from this message alone.\n\ncontext/task.md                 the instructions\ncontext/source/                 task source materials, when supplied\ncontext/candidates/<id>.md      one file per candidate: {ids_joined}\n\nOpen every candidate before choosing. Choose exactly one of: {ids_joined}.",
        prompts::select(&bp, pool.len(), pool_kind, "")
    );

    if let Err(e) = context::assert_no_grader_verdicts(&root.to_string_lossy()) {
        sel.error = format!("{e}").chars().take(400).collect();
        return sel;
    }

    let mut fatal = String::new();
    match prop.call(&mission, Some(&root.to_string_lossy()), &format!("select.{mode}{k}"), "", None, None, None) {
        Ok(reply) => {
            sel.usd += reply.cost_usd;
            if let Some(anon) = choice_regex(&reply.text) {
                if sel.id_map.contains_key(&anon) {
                    sel.why = search_block(&reply.text, "<why>", "</why>").map(|s| s.trim().chars().take(2000).collect()).unwrap_or_default();
                    sel.chosen_id = anon.clone();
                    sel.chosen_label = sel.id_map.get(&anon).cloned().unwrap_or_default();
                    sel.ok = true;
                } else {
                    fatal = format!("chose {anon:?}, which is not one of {ids_joined}");
                }
            } else {
                fatal = "no ```choice block in the reply".into();
            }
        }
        Err(e) => {
            sel.usd += e.cost_usd;
            fatal = e.message.clone();
        }
    }
    if !fatal.is_empty() && !fallback(&mut sel, &pool, pool_kind, &fatal) {
        return sel;
    }
    if let Some(rv) = pool.get(&sel.chosen_label) {
        sel.chosen_run_id = rv.run_id.clone();
        sel.chosen_is_base = is_base(&sel.chosen_label);
    }
    let run_dir = pool.get(&sel.chosen_label).map(|r| r.run_dir.clone()).unwrap_or_default();
    persist(&mut sel, &root, &run_dir);
    sel
}

pub fn trivial_selection(
    task_id: &str,
    k: usize,
    mode: &str,
    candidates: &BTreeMap<String, RunView>,
    adapter: &dyn BenchmarkAdapter,
    work_dir: &str,
) -> Selection {
    let mut sel = Selection::new(task_id, mode, k);
    sel.trivial = true;
    if candidates.len() > 1 {
        sel.error = format!("trivial_selection expects at most one candidate (the k=1 final), got {:?}", candidates.keys().collect::<Vec<_>>());
        return sel;
    }
    let (pool, _) = render_pool(candidates, adapter, &mut sel);
    sel.n_candidates = pool.len();
    if pool.is_empty() {
        sel.error = "no candidate produced an artifact (finals-only pool has no base fallback)".into();
        return sel;
    }
    let label = pool.keys().next().cloned().unwrap_or_default();
    sel.ok = true;
    sel.chosen_id = "A".into();
    sel.chosen_label = label.clone();
    sel.id_map.insert("A".into(), label.clone());
    sel.chosen_run_id = pool.get(&label).map(|r| r.run_id.clone()).unwrap_or_default();
    sel.chosen_is_base = is_base(&label);
    sel.why = "trivial pool: single final at k=1; delivered without a selector session".into();

    let root = Path::new(work_dir).join("selection").join(format!("{mode}{k}"));
    remove_dir_all_opt(&root);
    let _ = std::fs::create_dir_all(&root);
    let run_dir = pool.get(&label).map(|r| r.run_dir.clone()).unwrap_or_default();
    persist(&mut sel, &root, &run_dir);
    sel
}

pub fn reflect_adoption(
    task_id: &str,
    sel: &mut Selection,
    candidates: &BTreeMap<String, RunView>,
    adapter: &dyn BenchmarkAdapter,
    prop: &dyn Proposer,
    work_dir: &str,
    decisions: &BTreeMap<String, String>,
) -> Json {
    let Some(chosen) = candidates.get(&sel.chosen_label) else { return Json::obj() };
    if !sel.ok {
        return Json::obj();
    }
    let root = Path::new(work_dir).join("reflection").join(format!("{}{}", sel.mode, sel.k));
    let harnesses = Path::new(work_dir).join("harnesses");
    let pool: Vec<(String, String, Option<RunView>)> = candidates
        .iter()
        .filter(|(label, _)| !label.starts_with("base"))
        .map(|(label, rv)| (label.clone(), harnesses.join(label).to_string_lossy().into_owned(), Some(rv.clone())))
        .collect();
    let rollouts_all: Vec<RunView> = candidates.values().cloned().collect();
    let harness_dir = harnesses.join(&sel.chosen_label).to_string_lossy().into_owned();
    let evidence = match context::build(context::BuildArgs {
        dest: root.clone(),
        adapter,
        task_id,
        rollouts: &rollouts_all,
        harness_dir: Some(&harness_dir),
        library_dir: None,
        pool: &pool,
        decisions,
        obs_trunc: None,
    }) {
        Ok(e) => e,
        Err(_) => return Json::obj(),
    };
    let _ = copy_dir_all(Path::new(&adapter.base_harness()), &root.join("base_harness"), &|_| false);
    let mut adoption = Json::obj();
    adoption.set("chosen_label", Json::str(sel.chosen_label.clone()));
    let mut idm = Json::obj();
    for (k, v) in &sel.id_map {
        idm.set(k, Json::str(v.clone()));
    }
    adoption.set("candidate_ids", idm);
    adoption.set("reason", Json::str(sel.why.clone()));
    let _ = write_file(&root.join("adoption.json"), &(adoption.to_string_pretty() + "\n"));
    if context::assert_no_leak_paths(&root.to_string_lossy(), &adapter.spec().leak_globs).is_err() {
        return Json::obj();
    }
    if context::assert_no_grader_verdicts(&root.to_string_lossy()).is_err() {
        return Json::obj();
    }
    let experience = distil(task_id, sel, candidates, adapter, prop, &root, &evidence.layout());
    sel.experience = experience.clone();
    let sel_root = Path::new(work_dir).join("selection").join(format!("{}{}", sel.mode, sel.k));
    persist(sel, &sel_root, &chosen.run_dir);
    experience
}

fn distil(
    task_id: &str,
    sel: &mut Selection,
    _pool: &BTreeMap<String, RunView>,
    adapter: &dyn BenchmarkAdapter,
    prop: &dyn Proposer,
    root: &Path,
    layout: &str,
) -> Json {
    let mission = format!(
        "{}\n\n# WHAT HAPPENED\n\nHarness {} was adopted. The selection reasoning was:\n\n{}\n\ncontext/adoption.json maps any anonymous IDs in that reasoning to rollout labels. Compare context/harness/ with context/base_harness/ and the candidates in context/pool/. Read the decisions and execution contrasts before writing.\n\n{}",
        prompts::experience(&resolve_prompts(adapter, task_id)),
        sel.chosen_label,
        sel.why,
        layout
    );
    let exp_root = root.with_file_name(format!("{}.experience", root.file_name().unwrap_or_default().to_string_lossy()));
    remove_dir_all_opt(&exp_root);
    let _ = copy_dir_all(root, &exp_root, &|rel| rel.ends_with("selection.json"));
    if context::assert_no_grader_verdicts(&exp_root.to_string_lossy()).is_err() {
        return Json::obj();
    }
    let reply = match prop.call(&mission, Some(&exp_root.to_string_lossy()), &format!("experience.{}{}", sel.mode, sel.k), "", None, None, None) {
        Ok(r) => r,
        Err(e) => {
            sel.usd += e.cost_usd;
            return Json::obj();
        }
    };
    sel.usd += reply.cost_usd;
    let edits = search_block(&reply.text, "<edits>", "</edits>");
    if let Some(e) = &edits {
        let _ = write_file(&root.join("edits.md"), &(e.trim().to_string() + "\n"));
    }
    let Some(exp_block) = search_block(&reply.text, "<experience>", "</experience>") else { return Json::obj() };
    let mut out = Json::obj();
    for line in exp_block.trim().lines() {
        if let Some((key, val)) = line.split_once(':') {
            let key = key.trim().to_lowercase();
            if ["cue", "lesson", "evidence", "confidence"].contains(&key.as_str()) {
                out.set(&key, Json::str(val.trim().to_string()));
            }
        }
    }
    for key in ["cue", "lesson", "evidence"] {
        if out.get(key).and_then(|v| v.as_str()).map(|s| s.trim().is_empty()).unwrap_or(true) {
            return Json::obj();
        }
    }
    if let Some(e) = edits {
        out.set("edits", Json::str(e.trim().to_string()));
    }
    let mut check = BTreeMap::new();
    check.insert("EXPERIENCE.md".to_string(), out.to_string_compact());
    if context::assert_tree_has_no_grader_verdicts(&check).is_err() {
        return Json::obj();
    }
    out
}
