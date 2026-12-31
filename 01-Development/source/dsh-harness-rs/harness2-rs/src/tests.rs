//! Focused regressions mirroring the upstream workflow tests.

#![cfg(test)]

use crate::demo::{run_demo, DemoAdapter, DemoProposer};
use crate::spec::BenchmarkAdapter;
use crate::json::Json;
use crate::schedule::{self, mode_token, ns};
use crate::tree::{self, SurfaceSpec};
use crate::util::Tree;

fn tmp_dir(name: &str) -> String {
    let p = std::env::temp_dir().join(format!("h2rs-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).unwrap();
    p.to_string_lossy().into_owned()
}

fn summary_json(dir: &str) -> Json {
    let text = std::fs::read_to_string(std::path::Path::new(dir).join("summary.json")).unwrap();
    Json::parse(&text).unwrap()
}

#[test]
fn ns_and_mode_tokens() {
    assert_eq!(ns("demo", "oc", "agg", 2, None, "").unwrap(), "demo-oc-agg2");
    assert_eq!(ns("demo", "oc", "seq", 2, Some(7), "t1").unwrap(), "demo-oc-seq2-s7-t1");
    assert!(ns("demo", "oc", "bad", 2, None, "").is_err());
    assert!(ns("demo", "", "agg", 2, None, "").is_err());
    assert!(ns("demo", "oc", "agg", 2, Some(1), "s3").is_err());
    assert_eq!(mode_token("parallel").unwrap(), "agg");
    assert_eq!(mode_token("sequential").unwrap(), "seq");
    assert_eq!(mode_token("agg").unwrap(), "agg");
    assert!(mode_token("nope").is_err());
}

#[test]
fn tree_validate_and_regex() {
    let surface = SurfaceSpec::opencode();
    assert!(tree::is_allowed(&surface, "scripts/summarize.py"));
    assert!(tree::is_allowed(&surface, "skills/foo/SKILL.md"));
    assert!(!tree::is_allowed(&surface, "skills/Bad/SKILL.md"));
    assert!(!tree::is_allowed(&surface, "../escape.md"));

    let mut t: Tree = Tree::new();
    for a in &surface.always_on {
        t.insert(a.clone(), String::new());
    }
    t.insert("scripts/summarize.py".into(), "print('hi')\n".into());
    t.insert("systemprompt.md".into(), "Use scripts/summarize.py to total.\n".into());
    let census = tree::validate(&surface, &t, false, None, &[]).unwrap();
    assert_eq!(census.get("scripts").and_then(|v| v.as_i64()), Some(1));

    // Skill without description fails.
    t.insert("skills/x/SKILL.md".into(), "name: x\n".into());
    assert!(tree::validate(&surface, &t, false, None, &[]).is_err());

    // autotrigger repairs an untriggered skill (remove the bad one first, and make the
    // always-on prompt not mention the skill id, like real prompts).
    t.remove("skills/x/SKILL.md");
    t.insert("systemprompt.md".into(), "Reconcile the ledger.\n".into());
    t.insert("skills/ledger-skill/SKILL.md".into(), "name: ledger-skill\ndescription: handles ledgers\n".into());
    let fixed = tree::autotrigger(&surface, &mut t, None);
    assert_eq!(fixed, vec!["ledger-skill".to_string()]);
    assert!(t.get("guardrails.md").unwrap().contains("load the `ledger-skill` skill"));
    tree::validate(&surface, &t, false, None, &[]).unwrap();
}

#[test]
fn grader_verdict_tripwire() {
    let mut t: Tree = Tree::new();
    t.insert("systemprompt.md".into(), "{\"pass_rate\": 1}".into());
    assert!(crate::context::assert_tree_has_no_grader_verdicts(&t).is_err());
    let mut ok: Tree = Tree::new();
    ok.insert("systemprompt.md".into(), "hello".into());
    crate::context::assert_tree_has_no_grader_verdicts(&ok).unwrap();
}

#[test]
fn recursion_demo_resume_and_library() {
    let root = tmp_dir("demo");
    let adapter = DemoAdapter::new(std::path::Path::new(&root));
    let proposer = DemoProposer::new(adapter.spec.channels.get("proposer").unwrap().clone());
    let tasks = adapter.tasks("all");
    let lib_root = std::path::Path::new(&root).join("library").join("k2");
    let result = schedule::run_domain(
        "accounting",
        &tasks,
        2,
        &adapter,
        &proposer,
        &adapter.spec.runs_root.clone(),
        &lib_root.to_string_lossy(),
        &["agg".into(), "seq".into()],
        None,
        "",
        "finals",
    );
    assert_eq!(result.get("failed").and_then(|v| v.as_i64()), Some(0));
    assert_eq!(result.get("done").and_then(|v| v.as_i64()), Some(2));
    let exec1 = *adapter.executions.lock().unwrap();
    let calls1 = proposer.call_count();
    assert!(exec1 > 0 && calls1 > 0);

    let s = summary_json(&std::path::Path::new(&adapter.spec.runs_root).join("demo-oc-agg2").join("ledger-1").to_string_lossy());
    assert_eq!(s.get("status").and_then(|v| v.as_str()), Some("ok"));
    for mode in ["agg", "seq"] {
        let ledger = s.get("modes").unwrap().get(mode).unwrap().get("ledger").unwrap();
        assert_eq!(ledger.get("R").and_then(|v| v.as_i64()), Some(8));
        assert_eq!(ledger.get("P").and_then(|v| v.as_i64()), Some(6));
        let sel = s.get("selections").unwrap().get(mode).unwrap();
        assert_eq!(sel.get("ok").and_then(|v| v.as_bool()), Some(true));
        let run_dir = sel.get("chosen_run_dir").and_then(|v| v.as_str()).unwrap();
        let answer = std::fs::read_to_string(std::path::Path::new(run_dir).join("answer.txt")).unwrap();
        assert_eq!(answer.trim(), "Total: 85.15", "mode {mode} chose the positive-only filter answer");
    }

    // Resume: second run skips both tasks with zero new executions/editor calls.
    let result2 = schedule::run_domain(
        "accounting",
        &tasks,
        2,
        &adapter,
        &proposer,
        &adapter.spec.runs_root.clone(),
        &lib_root.to_string_lossy(),
        &["agg".into(), "seq".into()],
        None,
        "",
        "finals",
    );
    assert_eq!(result2.get("failed").and_then(|v| v.as_i64()), Some(0));
    assert_eq!(*adapter.executions.lock().unwrap(), exec1);
    assert_eq!(proposer.call_count(), calls1);
    let statuses: Vec<String> = result2.get("tasks").and_then(|v| v.as_arr()).map(|a| a.iter().map(|t| t.get("status").and_then(|s| s.as_str()).unwrap_or("").to_string()).collect()).unwrap_or_default();
    assert_eq!(statuses, vec!["skipped".to_string(), "skipped".to_string()]);

    // Library prefix: ledger-2 starts with ledger-1 already in the library for both modes.
    let tasks2 = result2.get("tasks").and_then(|v| v.as_arr()).unwrap();
    let before = tasks2[1].get("library_entries_before").unwrap();
    assert_eq!(before.get("agg").and_then(|v| v.as_i64()), Some(1));
    assert_eq!(before.get("seq").and_then(|v| v.as_i64()), Some(1));

    // Reflections + selection artifacts exist.
    let work = std::path::Path::new(&adapter.spec.runs_root).join("demo-oc-agg2").join("ledger-1");
    for rel in ["reflection/seq2/adoption.json", "reflection/seq2/harness/scripts/summarize.py", "selection/agg2/selection.json", "harnesses/agg2/scripts/summarize.py", "harnesses/c1/scripts/summarize.py"] {
        assert!(work.join(rel).is_file(), "missing {rel}");
    }

    // Evidence tree: the library is carried into the next task's evidence (ledger-2 starts
    // with ledger-1 in the library for both modes); reference_answer.txt is excluded.
    let work2 = std::path::Path::new(&adapter.spec.runs_root).join("demo-oc-agg2").join("ledger-2");
    let ctx_lib = work2.join("context").join("inv1").join("library").join("harnesses").join("ledger-1");
    assert!(ctx_lib.is_dir(), "library not carried into evidence: {}", ctx_lib.display());
    assert!(!work2.join("context").join("inv1").join("source").join("reference_answer.txt").exists());
}

#[test]
fn demo_k1_is_single_step() {
    let root = tmp_dir("demo-k1");
    let out = std::path::Path::new(&root).join("out");
    let result = run_demo(&out.to_string_lossy(), 1, "parallel").unwrap();
    assert_eq!(result.get("done").and_then(|v| v.as_i64()), Some(2));
    let s = summary_json(&std::path::Path::new(&out).join("runs").join("demo-oc-agg1").join("ledger-1").to_string_lossy());
    let ledger = s.get("modes").unwrap().get("agg").unwrap().get("ledger").unwrap();
    assert_eq!(ledger.get("R").and_then(|v| v.as_i64()), Some(4));
    assert_eq!(ledger.get("P").and_then(|v| v.as_i64()), Some(3));
    let sel = s.get("selections").unwrap().get("agg").unwrap();
    assert_eq!(sel.get("trivial").and_then(|v| v.as_bool()), Some(true));
    assert_eq!(sel.get("chosen_label").and_then(|v| v.as_str()), Some("agg1"));
}
