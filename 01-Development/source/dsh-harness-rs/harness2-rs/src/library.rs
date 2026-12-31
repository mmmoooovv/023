//! The per-domain experience library R: what earlier tasks in this domain produced.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::json::Json;
use crate::spec::BenchSpec;
use crate::tree as harness_tree;
use crate::tree::SurfaceSpec;
use crate::util::{remove_dir_all_opt, write_file, Tree};

pub fn slug(task_id: &str) -> String {
    task_id.replace('/', "__")
}

pub fn has_experience(experience: Option<&Json>) -> bool {
    let Some(Json::Obj(m)) = experience else { return false };
    ["cue", "lesson", "evidence"].iter().all(|k| m.get(*k).and_then(|v| v.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false))
}

/// One directory name for a domain, never a path.
pub fn domain_dir(domain: &str) -> String {
    let mut out = String::new();
    let mut chars = domain.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '/' || c == '\\' {
            while out.ends_with(' ') {
                out.pop();
            }
            if !out.ends_with("__") {
                out.push_str("__");
            }
            while matches!(chars.peek(), Some(' ') | Some('/') | Some('\\')) {
                chars.next();
            }
        } else {
            out.push(c);
        }
    }
    let t = out.trim().to_string();
    if t.is_empty() {
        "unknown".into()
    } else {
        t
    }
}

#[derive(Debug)]
pub struct Library {
    pub root: PathBuf,
    pub domain: String,
    pub surface: SurfaceSpec,
}

impl Clone for Library {
    fn clone(&self) -> Self {
        Library { root: self.root.clone(), domain: self.domain.clone(), surface: self.surface.clone() }
    }
}

impl Library {
    pub fn new(root: &str, domain: &str, surface: SurfaceSpec) -> Self {
        Library { root: PathBuf::from(root), domain: domain.into(), surface }
    }
    pub fn dir(&self) -> PathBuf {
        self.root.join(domain_dir(&self.domain))
    }
    pub fn index(&self) -> PathBuf {
        self.dir().join("INDEX.md")
    }
    pub fn entry_dir(&self, task_id: &str) -> PathBuf {
        self.dir().join("harnesses").join(slug(task_id))
    }
    pub fn exists(&self) -> bool {
        self.index().is_file()
    }
    pub fn context_dir(&self) -> Option<String> {
        if !self.exists() {
            return None;
        }
        // Mirror upstream `any(self.dir.rglob("EXPERIENCE.md"))`: walk_dir yields entries,
        // so a directory NAMED EXPERIENCE.md would also count; a harness file of that name
        // is the normal case.
        let d = self.dir();
        let has_exp = crate::util::walk_files(&d).iter().any(|p| p.file_name().map(|n| n == "EXPERIENCE.md").unwrap_or(false));
        if has_exp {
            return Some(d.to_string_lossy().into_owned());
        }
        // Fall back to the disk check used by Directory.iterdir.
        match std::fs::read_dir(&d) {
            Ok(rd) => {
                let nested = rd.flatten().any(|e| e.path().is_dir() && crate::util::walk_files(&e.path()).iter().any(|p| p.file_name().map(|n| n == "EXPERIENCE.md").unwrap_or(false)));
                if nested {
                    Some(d.to_string_lossy().into_owned())
                } else {
                    None
                }
            }
            Err(_) => None,
        }
    }
    pub fn entries(&self) -> Vec<String> {
        let d = self.dir().join("harnesses");
        let Ok(rd) = std::fs::read_dir(&d) else { return Vec::new() };
        let mut out: Vec<String> = rd
            .flatten()
            .filter(|e| e.path().is_dir())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        out.sort();
        out
    }
    pub fn tree_of(&self, task_id: &str) -> Tree {
        harness_tree::read_tree(&self.surface, &self.entry_dir(task_id).join("harness").to_string_lossy())
    }
    pub fn forget(&mut self, task_ids: &[String]) {
        let mut removed = false;
        for tid in task_ids {
            let d = self.entry_dir(tid);
            if d.is_dir() {
                remove_dir_all_opt(&d);
                removed = true;
            }
        }
        if removed {
            let _ = self.rebuild_index();
        }
    }
    pub fn retain(&mut self, task_ids: &[String]) {
        let keep: Vec<String> = task_ids.iter().map(|t| slug(t)).collect();
        let forget: Vec<String> = self.entries().into_iter().filter(|e| !keep.contains(e)).collect();
        self.forget(&forget);
    }

    pub fn add(
        &mut self,
        task_id: &str,
        harness: &Tree,
        why: &str,
        label: &str,
        run_id: &str,
        experience: Option<&Json>,
    ) -> Result<Option<String>, String> {
        if !has_experience(experience) {
            return Ok(None);
        }
        crate::context::assert_tree_has_no_grader_verdicts(harness)?;
        let exp = experience.unwrap().clone();
        let mut exp_tree = BTreeMap::new();
        exp_tree.insert("EXPERIENCE.md".to_string(), format!("{}{}", exp.to_string_compact(), why));
        crate::context::assert_tree_has_no_grader_verdicts(&exp_tree)?;

        let d = self.entry_dir(task_id);
        remove_dir_all_opt(&d.join("harness"));
        std::fs::create_dir_all(d.join("harness")).map_err(|e| e.to_string())?;
        harness_tree::write_tree(&self.surface, harness, &d.join("harness").to_string_lossy(), false)?;

        let mut lines = vec![
            format!("# {task_id}"),
            String::new(),
            format!("- adopted: `{label}`{}", if run_id.is_empty() { String::new() } else { format!("  (run `{run_id}`)") }),
            format!("- components: {}", inventory(&self.surface, harness)),
            String::new(),
        ];
        if !why.trim().is_empty() {
            lines.push("## Why this was chosen".into());
            lines.push(why.trim().to_string());
            lines.push(String::new());
        }
        if let Some(edits) = exp.get("edits").and_then(|v| v.as_str()) {
            if !edits.trim().is_empty() {
                lines.push("## What each edit did".into());
                lines.push(edits.trim().to_string());
                lines.push(String::new());
            }
        }
        if exp.get("lesson").is_some() {
            lines.push("## Transferable lesson".into());
            for f in ["cue", "lesson", "evidence", "confidence"] {
                if let Some(v) = exp.get(f).and_then(|v| v.as_str()) {
                    if !v.trim().is_empty() {
                        lines.push(format!("- **{f}**: {}", v.trim()));
                    }
                }
            }
            lines.push(String::new());
        }
        write_file(&d.join("EXPERIENCE.md"), &lines.join("\n"))?;
        self.rebuild_index()?;
        Ok(Some(d.to_string_lossy().into_owned()))
    }

    pub fn rebuild_index(&self) -> Result<PathBuf, String> {
        let mut rows = vec![
            format!("# Library — {}", self.domain),
            String::new(),
            "Each entry is an earlier task in THIS domain whose harness was chosen, stored with its FULL component tree and why it was picked. Browse this index, then open what looks relevant.".to_string(),
            String::new(),
        ];
        for entry in self.entries() {
            let exp_path = self.dir().join("harnesses").join(&entry).join("EXPERIENCE.md");
            let first = crate::util::read_to_string_opt(&exp_path).and_then(|s| s.lines().find(|l| l.starts_with("- **lesson**")).map(|l| l.to_string())).unwrap_or_default();
            rows.push(format!("- `{entry}` — {first}"));
        }
        write_file(&self.index(), &rows.join("\n"))?;
        Ok(self.index())
    }
}

fn inventory(surface: &SurfaceSpec, harness: &Tree) -> String {
    let skills = harness_tree::skill_names(surface, harness);
    let subs = harness_tree::subagent_names(surface, harness);
    let scripts = harness.keys().filter(|r| r.starts_with("scripts/") && r.ends_with(".py")).count();
    format!("always_on={}, skills={}, sub_agents={}, scripts={}", surface.always_on.len(), skills.len(), subs.len(), scripts)
}
