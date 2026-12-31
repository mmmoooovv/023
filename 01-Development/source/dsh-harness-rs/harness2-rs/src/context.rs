//! The evidence tree an agentic proposer reads: build, layout, mission, leak guards.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::json::Json;
use crate::spec::{BenchmarkAdapter, RunView};
use crate::tree as harness_tree;
use crate::util::{copy_dir_all, fnmatch, rel_posix, remove_dir_all_opt, walk_files, write_file};

pub const GRADER_VERDICT_MARKERS: [&str; 7] = [
    "deterministic_eval_summary",
    "deterministic_eval_result",
    "judge_scope_and_deterministic_status",
    "Judge findings on the rendered result",
    "\"passed_count\"",
    "\"pass_rate\"",
    "\"test_pass_rate\"",
];

const MARKER_SCAN_SUFFIXES: [&str; 16] = [
    ".md", ".txt", ".json", ".csv", ".tsv", ".yaml", ".yml", ".html", ".htm", ".log", ".py", ".js", ".sh", ".xml", ".ini", ".toml",
];

#[derive(Debug, Clone)]
pub struct ContextTree {
    pub root: String,
    pub task_id: String,
    pub rollouts: Vec<String>,
    pub deliverables: Vec<String>,
    pub harness_files: usize,
    pub library: bool,
    pub pool: Vec<String>,
    pub failed: Vec<String>,
    pub deliverables_mode: String,
    pub source_files: usize,
    pub decisions: usize,
}

impl ContextTree {
    pub fn layout(&self) -> String {
        let mut lines = vec!["context/task.md                  the task as the agent received it".to_string()];
        if self.source_files > 0 {
            lines.push("context/source/                 task source materials".into());
        }
        if self.decisions > 0 {
            lines.push("context/decisions/              earlier edits and composition decisions".into());
        }
        if !self.rollouts.is_empty() {
            let names: Vec<String> = self.rollouts.iter().take(6).map(|r| format!("{r}.md")).collect();
            let more = if self.rollouts.len() > 6 { format!(" (+{} more)", self.rollouts.len() - 6) } else { String::new() };
            lines.push(format!("context/rollouts/               FULL trajectories: {}{}", names.join(", "), more));
        }
        if !self.deliverables.is_empty() {
            if self.deliverables_mode == "names" {
                lines.push("context/deliverables/<label>/    INDEX.md lists WHICH files each rollout produced -- names only.".into());
                lines.push("                                 File contents are deliberately not provided on this benchmark; work from the trajectories and the file set itself.".into());
            } else {
                lines.push("context/deliverables/<label>/    the files each rollout produced, one per artifact (browse INDEX.md for the set)".into());
            }
        }
        if self.harness_files > 0 {
            lines.push(format!("context/harness/                the harness you are editing ({} files)", self.harness_files));
        }
        if !self.pool.is_empty() {
            lines.push(format!("context/pool/                   {} candidates, each with its harness and its rollout", self.pool.len()));
        }
        if self.library {
            lines.push("context/library/                earlier tasks in this area -- browse INDEX.md first, then open what looks relevant".into());
        }
        lines.join("\n")
    }
}

fn leak_match(rel: &str, globs: &[String]) -> bool {
    for g in globs {
        let pat = g.replace('\\', "/");
        let pat = pat.trim_start_matches("./").to_string();
        if fnmatch(rel, &pat) || fnmatch(rel, &format!("*/{pat}")) {
            return true;
        }
    }
    false
}

pub fn assert_no_leak_paths(root: &str, globs: &[String]) -> Result<(), String> {
    if globs.is_empty() || !Path::new(root).is_dir() {
        return Ok(());
    }
    let base = Path::new(root);
    let mut hits = Vec::new();
    for p in walk_files(base) {
        let rel = rel_posix(base, &p);
        if leak_match(&rel, globs) {
            hits.push(rel);
        }
    }
    if hits.is_empty() {
        Ok(())
    } else {
        hits.sort();
        hits.dedup();
        Err(format!("answer-key path(s) would enter model context: {}", hits.iter().take(8).cloned().collect::<Vec<_>>().join(", ")))
    }
}

pub fn assert_no_grader_verdicts(root: &str) -> Result<(), String> {
    assert_no_grader_verdicts_with(root, &GRADER_VERDICT_MARKERS)
}

pub fn assert_no_grader_verdicts_with(root: &str, markers: &[&str]) -> Result<(), String> {
    if !Path::new(root).is_dir() {
        return Ok(());
    }
    let base = Path::new(root);
    for p in walk_files(base) {
        let rel = rel_posix(base, &p);
        for m in markers {
            if rel.contains(m) {
                return Err(format!("grader verdict would enter model context: {rel:?} matched marker {m:?} in its NAME. The tripwire in core.context fired -- this is a leak, not a false positive to widen around. Find the read path that produced it."));
            }
        }
        let ext = Path::new(&p).extension().and_then(|e| e.to_str()).map(|e| format!(".{}", e.to_lowercase())).unwrap_or_default();
        if !MARKER_SCAN_SUFFIXES.contains(&ext.as_str()) && !ext.is_empty() {
            continue;
        }
        let Ok(body) = std::fs::read_to_string(&p) else { continue };
        for m in markers {
            if let Some(where_) = body.find(m) {
                let a = where_.saturating_sub(60);
                let b = (where_ + 120).min(body.len());
                return Err(format!("grader verdict would enter model context: {rel:?} contains marker {m:?} at offset {where_} ({:?}). The tripwire in core.context fired -- this is a leak, not a false positive to widen around. Find the read path that produced it.", &body[a..b]));
            }
        }
    }
    Ok(())
}

pub fn assert_tree_has_no_grader_verdicts(tree: &BTreeMap<String, String>) -> Result<(), String> {
    for rel in tree.keys() {
        for m in GRADER_VERDICT_MARKERS {
            if rel.contains(m) {
                return Err(format!("harness file {rel:?} has grader-verdict marker {m:?} in its NAME; rename it -- files carrying these strings cannot be served as evidence to later tasks"));
            }
        }
        let ext = Path::new(rel).extension().and_then(|e| e.to_str()).map(|e| format!(".{}", e.to_lowercase())).unwrap_or_default();
        if !MARKER_SCAN_SUFFIXES.contains(&ext.as_str()) && !ext.is_empty() {
            continue;
        }
        let body = tree.get(rel).cloned().unwrap_or_default();
        for m in GRADER_VERDICT_MARKERS {
            if let Some(where_) = body.find(m) {
                let a = where_.saturating_sub(60);
                let b = (where_ + 120).min(body.len());
                return Err(format!("harness file {rel:?} contains grader-verdict marker {m:?} at offset {where_} ({:?}); remove or rename that string -- files carrying it cannot be served as evidence to later tasks", &body[a..b]));
            }
        }
    }
    Ok(())
}

/// Copy the task's source material under `root`, minus answer-key paths.
pub fn copy_source(adapter: &dyn BenchmarkAdapter, task_id: &str, root: &Path) -> usize {
    let Some(src) = adapter.task_files(task_id) else { return 0 };
    let src_path = Path::new(&src);
    if !src_path.is_dir() {
        return 0;
    }
    let dst = root.join("source");
    let globs = &adapter.spec().leak_globs;
    let mut n = 0usize;
    for p in walk_files(src_path) {
        let rel = rel_posix(src_path, &p);
        if leak_match(&rel, globs) {
            continue;
        }
        let to = dst.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if crate::util::write_file_bin(&to, &std::fs::read(&p).unwrap_or_default()).is_ok() {
            n += 1;
        }
    }
    if n > 0 {
        let _ = assert_no_leak_paths(&dst.to_string_lossy(), globs);
    }
    n
}

pub struct BuildArgs<'a> {
    pub dest: PathBuf,
    pub adapter: &'a dyn BenchmarkAdapter,
    pub task_id: &'a str,
    pub rollouts: &'a [RunView],
    pub harness_dir: Option<&'a str>,
    pub library_dir: Option<&'a str>,
    pub pool: &'a [(String, String, Option<RunView>)],
    pub decisions: &'a BTreeMap<String, String>,
    pub obs_trunc: Option<usize>,
}

pub fn build(args: BuildArgs<'_>) -> Result<ContextTree, String> {
    let dest = args.dest.clone();
    if dest.exists() {
        remove_dir_all_opt(&dest);
    }
    std::fs::create_dir_all(&dest).map_err(|e| format!("mkdir {}: {e}", dest.display()))?;
    let trunc = args.obs_trunc.unwrap_or(args.adapter.spec().obs_trunc);
    let spec = args.adapter.spec();

    write_file(&dest.join("task.md"), &args.adapter.task_prompt(args.task_id))?;
    let source_files = copy_source(args.adapter, args.task_id, &dest);
    for (label, notes) in args.decisions {
        let body = if notes.is_empty() { "No decision notes returned." } else { notes.as_str() };
        write_file(&dest.join("decisions").join(format!("{label}.md")), body)?;
    }

    let mut got_r = Vec::new();
    let mut got_d = Vec::new();
    let mut failed_r = Vec::new();
    let names_only = spec.proposer_deliverables == "names";
    if !args.rollouts.is_empty() {
        let _ = std::fs::create_dir_all(dest.join("rollouts"));
        let _ = std::fs::create_dir_all(dest.join("deliverables"));
    }
    for r in args.rollouts {
        let failure = write_rollout(&dest, r, args.adapter, trunc, names_only);
        if !failure.is_empty() {
            failed_r.push(failure);
        } else {
            got_r.push(r.label.clone());
        }
        got_d.push(r.label.clone());
    }

    let mut n_h = 0usize;
    if let Some(hd) = args.harness_dir {
        if Path::new(hd).is_dir() {
            assert_no_leak_paths(hd, &spec.leak_globs)?;
            n_h = copy_tree(Path::new(hd), &dest.join("harness"));
        }
    }

    let got_p = write_pool(&dest, args.pool, args.adapter, trunc, names_only)?;

    let mut lib = false;
    if let Some(ld) = args.library_dir {
        if Path::new(ld).is_dir() && !walk_files(Path::new(ld)).is_empty() {
            assert_no_leak_paths(ld, &spec.leak_globs)?;
            copy_dir_all(Path::new(ld), &dest.join("library"), &|_| false)?;
            lib = true;
        }
    }

    assert_no_leak_paths(&dest.to_string_lossy(), &spec.leak_globs)?;
    assert_no_grader_verdicts(&dest.to_string_lossy())?;

    if !args.rollouts.is_empty() && got_r.is_empty() {
        return Err(format!(
            "no trajectory could be rendered for ANY rollout -- the proposer would be adapting on nothing: {}",
            failed_r.iter().take(4).cloned().collect::<Vec<_>>().join("; ")
        ));
    }

    Ok(ContextTree {
        root: dest.to_string_lossy().into_owned(),
        task_id: args.task_id.into(),
        rollouts: got_r,
        deliverables: got_d,
        harness_files: n_h,
        library: lib,
        pool: got_p,
        failed: failed_r,
        deliverables_mode: if names_only { "names".into() } else { "contents".into() },
        source_files,
        decisions: args.decisions.len(),
    })
}

fn copy_tree(src: &Path, dst: &Path) -> usize {
    let mut n = 0usize;
    for p in walk_files(src) {
        if p.extension().and_then(|e| e.to_str()) == Some("pyc") {
            continue;
        }
        let rel = rel_posix(src, &p);
        let to = dst.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if crate::util::write_file_bin(&to, &std::fs::read(&p).unwrap_or_default()).is_ok() {
            n += 1;
        }
    }
    n
}

fn write_rollout(dest: &Path, r: &RunView, adapter: &dyn BenchmarkAdapter, trunc: usize, names_only: bool) -> String {
    let mut failure = String::new();
    match adapter.trajectory(&r.run_dir, trunc) {
        Ok(t) => {
            let _ = write_file(&dest.join("rollouts").join(format!("{}.md", r.label)), &t);
        }
        Err(e) => {
            let _ = write_file(&dest.join("rollouts").join(format!("{}.md", r.label)), &format!("(trajectory unavailable: {e})"));
            failure = format!("{}: {}", r.label, e);
        }
    }

    let mut per_file: BTreeMap<String, String> = BTreeMap::new();
    if names_only {
        let _ = write_file(&dest.join("deliverables").join(&r.label).join("INDEX.md"), &listing_md(&r.label, &[]));
    } else if let Some(files) = adapter.deliverable_files(&r.run_dir) {
        per_file = files;
    }
    if per_file.is_empty() {
        if !names_only {
            let text = adapter.deliverable_text(&r.run_dir);
            let _ = write_file(
                &dest.join("deliverables").join(format!("{}.md", r.label)),
                if text.is_empty() { "(no deliverable produced)" } else { &text },
            );
        }
        return failure;
    }

    let d = dest.join("deliverables").join(&r.label);
    let _ = std::fs::create_dir_all(&d);
    let mut index = format!("# {} produced {} file(s)\n\n", r.label, per_file.len());
    for (name, body) in &per_file {
        let safe = if name.is_empty() { "unnamed".to_string() } else { name.replace('/', "__") };
        let suffix = if safe.ends_with(".txt") { "" } else { ".txt" };
        let _ = write_file(&d.join(format!("{safe}{suffix}")), body);
        index.push_str(&format!("- `{name}`  ({} chars extracted)\n", body.chars().count()));
    }
    index.push_str("\nEach `.txt` is the artifact converted to text by the SAME reader the work\nis assessed through, so reason about correctness from these -- an artifact\nthat does not survive that conversion is treated as unreadable however good\nit looks.\n");
    let _ = write_file(&d.join("INDEX.md"), &index);
    failure
}

fn listing_md(label: &str, names: &[String]) -> String {
    format!(
        "# {label} produced {} file(s)\n\n{label}: {names:?}\n\n{}\n\nCONTENTS ARE WITHHELD ON THIS PATH, DELIBERATELY. You are shown WHICH files the rollout produced and not what is inside them. Reason about the work from the TRAJECTORY -- what was attempted, what was observed, what the run did with what it saw -- and from the file set itself.\n",
        names.len(),
        names.iter().map(|n| format!("- `{n}`")).collect::<Vec<_>>().join("\n")
    )
}

fn write_pool(dest: &Path, pool: &[(String, String, Option<RunView>)], adapter: &dyn BenchmarkAdapter, trunc: usize, names_only: bool) -> Result<Vec<String>, String> {
    let mut got = Vec::new();
    for (label, cand_dir, roll) in pool {
        let d = dest.join("pool").join(label);
        std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
        if !cand_dir.is_empty() && Path::new(cand_dir).is_dir() {
            assert_no_leak_paths(cand_dir, &adapter.spec().leak_globs)?;
            copy_tree(Path::new(cand_dir), &d.join("harness"));
            let surface = adapter.substrate().surface();
            let reference = harness_tree::read_tree(&surface, &dest.join("harness").to_string_lossy());
            let candidate = harness_tree::read_tree(&surface, cand_dir);
            let diff = unified_diff(&reference, &candidate, label);
            let _ = write_file(&d.join("harness.diff"), &diff);
        }
        if let Some(roll) = roll {
            match adapter.trajectory(&roll.run_dir, trunc) {
                Ok(t) => {
                    let _ = write_file(&d.join("rollout.md"), &t);
                    let produced = if names_only {
                        listing_md(label, &[])
                    } else {
                        let t = adapter.deliverable_text(&roll.run_dir);
                        if t.is_empty() { "(nothing produced)".to_string() } else { t }
                    };
                    let _ = write_file(&d.join("produced.md"), &produced);
                }
                Err(e) => {
                    let _ = write_file(&d.join("rollout.md"), &format!("(unavailable: {e})"));
                }
            }
        }
        got.push(label.clone());
    }
    Ok(got)
}

fn unified_diff(reference: &BTreeMap<String, String>, candidate: &BTreeMap<String, String>, label: &str) -> String {
    let mut names: Vec<&String> = reference.keys().chain(candidate.keys()).collect();
    names.sort();
    names.dedup();
    let mut out = String::new();
    for name in names {
        let a = reference.get(name).map(|s| s.as_str()).unwrap_or("");
        let b = candidate.get(name).map(|s| s.as_str()).unwrap_or("");
        if a == b {
            continue;
        }
        out.push_str(&format!("--- current/{name}\n+++ {label}/{name}\n"));
        let al: Vec<&str> = a.lines().collect();
        let bl: Vec<&str> = b.lines().collect();
        out.push_str(&format!("@@ -1,{} +1,{} @@\n", al.len(), bl.len()));
        for l in &al {
            if !bl.contains(l) {
                out.push_str(&format!("-{l}\n"));
            }
        }
        for l in &bl {
            if !al.contains(l) {
                out.push_str(&format!("+{l}\n"));
            }
        }
    }
    out
}

/// The short pointer to the evidence on disk: the job, where the evidence is, and the
/// instruction to open it.
pub fn mission(tree: &ContextTree, job: &str) -> String {
    let parts = [
        job.trim().to_string(),
        String::new(),
        "# YOUR EVIDENCE".to_string(),
        String::new(),
        "It is on disk, in `context/`. Read it -- do not answer from this message alone.".to_string(),
        String::new(),
        tree.layout(),
        String::new(),
        "Every trajectory EVENT is present: the trajectory was not clipped to fit this mission. An individual observation may contain an explicit renderer-truncation marker; that marker is ours, not behavior by the solver. Do not diagnose it as a solver failure.".to_string(),
        String::new(),
        "Read `task.md` and the current harness first. Inventory every available rollout or candidate and inspect each at least once before deciding. For a candidate, compare what changed from its editing baseline, what behavior changed in its rollout, what improved, and what regressed or remained unresolved. Then deep-read the evidence relevant to any edit. Cite the specific trajectory moment behind every change; one you cannot trace to a moment is speculation.".to_string(),
    ];
    parts.join("\n")
}

pub fn json_summary(tree: &ContextTree) -> Json {
    let mut o = Json::obj();
    o.set("root", Json::str(tree.root.clone()));
    o.set("task_id", Json::str(tree.task_id.clone()));
    o.set("rollouts", Json::Arr(tree.rollouts.iter().cloned().map(Json::Str).collect()));
    o.set("deliverables", Json::Arr(tree.deliverables.iter().cloned().map(Json::Str).collect()));
    o.set("harness_files", Json::int(tree.harness_files as i64));
    o.set("library", Json::Bool(tree.library));
    o.set("pool", Json::Arr(tree.pool.iter().cloned().map(Json::Str).collect()));
    o
}
