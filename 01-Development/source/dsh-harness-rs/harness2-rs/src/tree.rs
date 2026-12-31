//! The c1..c8 component tree: read, validate, write, diff — parametrised by SurfaceSpec.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use crate::util::{is_dir, normalize_rel, rel_posix, walk_files, write_file, Tree};

pub const RESERVED_SCRIPTS: [&str; 3] = ["read_doc.py", "pack.py", "unpack.py"];

#[derive(Debug, Clone)]
pub struct SurfaceSpec {
    pub name: String,
    pub always_on: Vec<String>,
    pub always_on_max: usize,
    pub always_on_cap_reason: String,
    pub skill_dir: String,
    pub skill_name_rule: String,
    pub trigger_hint: String,
    pub autotrigger_file: String,
    pub trigger_line: String,
    pub subagent_requires_mode: bool,
    pub plugin_dir: Option<String>,
    pub hooks_file: Option<String>,
    pub hook_events: Vec<String>,
    pub compile_skill_scripts: bool,
    pub reject_empty_always_on: bool,
    pub stubs: Vec<(String, String)>,
}

impl SurfaceSpec {
    pub fn opencode() -> SurfaceSpec {
        SurfaceSpec {
            name: "opencode".into(),
            always_on: vec![
                "systemprompt.md".into(),
                "guardrails.md".into(),
                "LongTermMEMORY.md".into(),
                "tool_descriptions/tool_guidance.md".into(),
            ],
            always_on_max: 24_000,
            always_on_cap_reason: "every token here competes with the agent's own output budget".into(),
            skill_dir: "skills".into(),
            skill_name_rule: "must_match".into(),
            trigger_hint: "Fix it by adding a trigger line naming `{name}` to systemprompt.md or guardrails.md, e.g. \"When <the situation this skill handles>, load the `{name}` skill.\"".into(),
            autotrigger_file: "guardrails.md".into(),
            trigger_line: "- When {desc}, load the `{name}` skill.\n".into(),
            subagent_requires_mode: true,
            plugin_dir: Some("plugin".into()),
            hooks_file: None,
            hook_events: Vec::new(),
            compile_skill_scripts: false,
            reject_empty_always_on: false,
            stubs: vec![
                ("scripts/README.md".into(), "<!-- c7: deterministic helpers, run as `python3 scripts/<name>.py`. Add one by emitting scripts/<name>.py. -->\n".into()),
                ("sub_agents/README.md".into(), "<!-- c5: delegated subagents, invoked with the `task` tool in their OWN context. Add one as sub_agents/<name>/AGENT.md with frontmatter `mode: subagent` and `description:`. -->\n".into()),
                ("plugin/README.md".into(), "<!-- c8: OpenCode plugins. Acts INSIDE the tool loop -- the only lever that can enforce something the model cannot skip. Add one as plugin/<name>.ts. -->\n".into()),
                ("skills/README.md".into(), "<!-- c6: reusable workflows loaded on demand via the `skill` tool. Add one as skills/<name>/SKILL.md with frontmatter `name:` matching the directory and a `description:`. -->\n".into()),
            ],
        }
    }
}

fn is_name_char(c: char) -> bool {
    c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-'
}

fn valid_name(s: &str) -> bool {
    let mut ch = s.chars();
    match ch.next() {
        Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() => {}
        _ => return false,
    }
    ch.all(is_name_char)
}

/// Full-match helper: does `rel` match `prefix/<name>/SKILL.md`?
fn match_template(rel: &str, surface: &SurfaceSpec, kind: &str) -> bool {
    let sd = &surface.skill_dir;
    match kind {
        "skill" => {
            let Some(rest) = rel.strip_prefix(&format!("{sd}/")) else { return false };
            let Some(name) = rest.strip_suffix("/SKILL.md") else { return false };
            valid_name(name)
        }
        "skill_script" => {
            let Some(rest) = rel.strip_prefix(&format!("{sd}/")) else { return false };
            let Some((name, tail)) = rest.split_once("/scripts/") else { return false };
            if !valid_name(name) || tail.is_empty() {
                return false;
            }
            tail.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
        }
        "subagent" => {
            let Some(rest) = rel.strip_prefix("sub_agents/") else { return false };
            let Some(name) = rest.strip_suffix("/AGENT.md") else { return false };
            valid_name(name)
        }
        "script" => {
            let Some(rest) = rel.strip_prefix("scripts/") else { return false };
            let Some(name) = rest.strip_suffix(".py") else { return false };
            let mut ch = name.chars();
            match ch.next() {
                Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() => {}
                _ => return false,
            }
            ch.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        }
        "plugin" => {
            let Some(pd) = &surface.plugin_dir else { return false };
            let Some(rest) = rel.strip_prefix(&format!("{pd}/")) else { return false };
            let Some(name) = rest.strip_suffix(".ts") else { return false };
            valid_name(name)
        }
        _ => false,
    }
}

pub fn is_allowed(surface: &SurfaceSpec, rel: &str) -> bool {
    let Ok(rel) = normalize_rel(rel) else { return false };
    if surface.always_on.iter().any(|a| a == &rel) {
        return true;
    }
    if let Some(h) = &surface.hooks_file {
        if h == &rel {
            return true;
        }
    }
    for kind in ["skill", "skill_script", "subagent", "script", "plugin"] {
        if match_template(&rel, surface, kind) {
            return true;
        }
    }
    false
}

pub fn skill_names(surface: &SurfaceSpec, tree: &Tree) -> Vec<String> {
    let mut out = BTreeSet::new();
    for rel in tree.keys() {
        if match_template(rel, surface, "skill") {
            let name = rel
                .strip_prefix(&format!("{}/", surface.skill_dir))
                .and_then(|r| r.strip_suffix("/SKILL.md"))
                .unwrap_or("");
            if !name.is_empty() {
                out.insert(name.to_string());
            }
        }
    }
    out.into_iter().collect()
}

pub fn subagent_names(surface: &SurfaceSpec, tree: &Tree) -> Vec<String> {
    let mut out = BTreeSet::new();
    for rel in tree.keys() {
        if match_template(rel, surface, "subagent") {
            let name = rel.strip_prefix("sub_agents/").and_then(|r| r.strip_suffix("/AGENT.md")).unwrap_or("");
            if !name.is_empty() {
                out.insert(name.to_string());
            }
        }
    }
    out.into_iter().collect()
}

fn stub_paths(surface: &SurfaceSpec) -> BTreeSet<String> {
    surface.stubs.iter().map(|(rel, _)| rel.clone()).collect()
}

/// rel -> content for every file on the editable surface, README stubs excluded.
pub fn read_tree(surface: &SurfaceSpec, d: &str) -> Tree {
    read_tree_with_rejected(surface, d, None)
}

pub fn read_tree_with_rejected(surface: &SurfaceSpec, d: &str, mut rejected: Option<&mut Vec<String>>) -> Tree {
    let root = Path::new(d);
    let mut out = Tree::new();
    if !is_dir(d) {
        return out;
    }
    let stubs = stub_paths(surface);
    for p in walk_files(root) {
        let rel = rel_posix(root, &p);
        if stubs.contains(&rel) {
            continue;
        }
        if !is_allowed(surface, &rel) {
            if let Some(r) = rejected.as_deref_mut() {
                r.push(rel);
            }
            continue;
        }
        let body = std::fs::read(&p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        out.insert(rel, body);
    }
    out
}

pub fn is_tree(surface: &SurfaceSpec, d: &str) -> bool {
    let root = Path::new(d);
    is_dir(d) && surface.always_on.iter().any(|a| root.join(a).is_file())
}

/// Materialise an exact editable tree, with always-on files and optional stubs present.
/// Files outside the editable surface are preserved; editable files already there are not.
pub fn write_tree(surface: &SurfaceSpec, tree: &Tree, dest: &str, stubs: bool) -> Result<String, String> {
    let root = Path::new(dest);
    std::fs::create_dir_all(root).map_err(|e| format!("create_dir_all {dest}: {e}"))?;
    let stub_set = stub_paths(surface);
    let existing = walk_files(root);
    for p in existing {
        let rel = rel_posix(root, &p);
        if is_allowed(surface, &rel) || stub_set.contains(&rel) {
            let _ = std::fs::remove_file(&p);
        }
    }
    for a in &surface.always_on {
        let p = root.join(a);
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if !tree.contains_key(a) && !p.exists() {
            write_file(&p, "")?;
        }
    }
    for (rel, content) in tree {
        let norm = normalize_rel(rel)?;
        let p = root.join(norm);
        write_file(&p, content)?;
    }
    if stubs {
        for (rel, body) in &surface.stubs {
            let p = root.join(rel);
            if !p.exists() {
                write_file(&p, body)?;
            }
        }
    }
    Ok(dest.to_string())
}

pub fn always_on_text(surface: &SurfaceSpec, tree: &Tree) -> String {
    surface
        .always_on
        .iter()
        .map(|a| tree.get(a).map(|s| s.as_str()).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Give every skill a trigger line in always-on text; return the names repaired.
pub fn autotrigger(surface: &SurfaceSpec, tree: &mut Tree, always_on_max: Option<usize>) -> Vec<String> {
    let cap = always_on_max.unwrap_or(surface.always_on_max);
    let mut fixed = Vec::new();
    for name in skill_names(surface, tree) {
        let at = always_on_text(surface, tree);
        if at.contains(&name) {
            continue;
        }
        let _ = &at;
        let fm = tree
            .get(&format!("{}/{}/SKILL.md", surface.skill_dir, name))
            .map(|s| s.chars().take(600).collect::<String>())
            .unwrap_or_default();
        let desc = find_line_value(&fm, "description")
            .map(|v| v.trim().trim_end_matches('.').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("the {name} workflow applies"));
        let line = surface.trigger_line.replace("{name}", &name).replace("{desc}", &desc);
        let cur_len = always_on_text(surface, tree).chars().count();
        if cur_len + line.chars().count() + 2 > cap {
            continue;
        }
        let cur = tree.get(&surface.autotrigger_file).cloned().unwrap_or_default();
        let next = if cur.trim().is_empty() {
            line.clone()
        } else {
            format!("{}\n{}", cur.trim_end(), line)
        };
        tree.insert(surface.autotrigger_file.clone(), next);
        fixed.push(name);
    }
    fixed
}

/// Find `^key:\s*(.+)$` in text (first match), returning the value.
pub fn find_line_value(text: &str, key: &str) -> Option<String> {
    for line in text.lines() {
        let trimmed = line.trim_end_matches('\r');
        if let Some(rest) = trimmed.strip_prefix(key) {
            let rest = rest.trim_start();
            if let Some(rest) = rest.strip_prefix(':') {
                return Some(rest.trim().to_string());
            }
        }
    }
    None
}

/// Check that the hooks file is valid JSON with the expected schema.
pub fn check_hooks(surface: &SurfaceSpec, src: &str, errs: &mut Vec<String>) {
    let hf = surface.hooks_file.clone().unwrap_or_default();
    let doc = match crate::json::Json::parse(src) {
        Ok(d) => d,
        Err(e) => {
            errs.push(format!("{hf} is not valid JSON: {e}"));
            return;
        }
    };
    let hooks = doc.get("hooks").and_then(|h| h.as_obj());
    let Some(hooks) = hooks else {
        errs.push(format!("{hf} needs a top-level {{\"hooks\": {{\"<Event>\": [...]}}}} object"));
        return;
    };
    for (event, entries) in hooks {
        if !surface.hook_events.iter().any(|e| e == event) {
            errs.push(format!("{hf}: unknown event {event:?}; the framework dispatches {} (PascalCase)", surface.hook_events.join(", ")));
            continue;
        }
        let Some(list) = entries.as_arr() else {
            errs.push(format!("{hf}: {event} must map to a LIST of matcher entries"));
            continue;
        };
        for (i, entry) in list.iter().enumerate() {
            let Some(inner) = entry.get("hooks").and_then(|h| h.as_arr()) else {
                errs.push(format!("{hf}: {event}[{i}] needs a `hooks` list"));
                continue;
            };
            for h in inner {
                let ty = h.get("type").and_then(|t| t.as_str()).unwrap_or("");
                if ty != "command" {
                    errs.push(format!("{hf}: {event}[{i}] hook type must be \"command\" -- async/prompt/agent hooks are skipped as 'not supported yet'"));
                } else {
                    let cmd = h.get("command").and_then(|c| c.as_str()).unwrap_or("");
                    if cmd.trim().is_empty() {
                        errs.push(format!("{hf}: {event}[{i}] has an empty `command`"));
                    }
                }
            }
        }
    }
}

fn py_compiles(rel: &str, src: &str, errs: &mut Vec<String>) {
    // No Python parser in Rust; a lightweight sanity check: balanced brackets/quotes and a
    // `def`/`print`-bearing file must be non-empty. Syntax-level errors surface at execution.
    let trimmed = src.trim();
    if trimmed.is_empty() {
        errs.push(format!("{rel} is empty -- a script with no body cannot help"));
        return;
    }
    let mut depth = 0i32;
    let mut in_s = false;
    let mut in_d = false;
    let mut esc = false;
    for ch in src.chars() {
        if esc {
            esc = false;
            continue;
        }
        match ch {
            '\\' if in_s || in_d => esc = true,
            '\'' if !in_d => in_s = !in_s,
            '"' if !in_s => in_d = !in_d,
            '#' if !in_s && !in_d => {
                // comment to end of line; handled crudely by skipping nothing here
            }
            '(' | '[' | '{' if !in_s && !in_d => depth += 1,
            ')' | ']' | '}' if !in_s && !in_d => depth -= 1,
            _ => {}
        }
    }
    if depth != 0 {
        errs.push(format!("{rel} has unbalanced brackets (check syntax)"));
    }
}

fn check_skills(surface: &SurfaceSpec, tree: &Tree, body: &str, errs: &mut Vec<String>) -> Vec<String> {
    let skills = skill_names(surface, tree);
    for name in &skills {
        let key = format!("{}/{}/SKILL.md", surface.skill_dir, name);
        let fm: String = tree.get(&key).map(|s| s.chars().take(600).collect()).unwrap_or_default();
        if find_line_value(&fm, "description").map(|v| v.trim().is_empty()).unwrap_or(true) {
            errs.push(format!("{key} needs a `description:` in its frontmatter, or the skill is dropped SILENTLY at load"));
        }
        let m_name = find_line_value(&fm, "name").filter(|v| !v.trim().is_empty());
        match &m_name {
            Some(n) if n.trim() != name => {
                if surface.skill_name_rule == "must_match" {
                    errs.push(format!("{key} needs frontmatter `name: {name}` matching its directory (a mismatch is dropped SILENTLY at load)"));
                } else {
                    errs.push(format!("{key} frontmatter `name: {}` OVERRIDES the directory name at load, so every trigger line naming `{name}` stops matching; drop the `name:` line or make it `name: {name}`", n.trim()));
                }
            }
            None => {
                if surface.skill_name_rule == "must_match" {
                    errs.push(format!("{key} needs frontmatter `name: {name}` matching its directory (a mismatch is dropped SILENTLY at load)"));
                }
            }
            _ => {}
        }
        if !body.contains(name.as_str()) {
            errs.push(format!(
                "skill '{name}' is never named in the always-on text, so the agent will not know to invoke it -- an untriggered skill is dead weight. {}",
                surface.trigger_hint.replace("{name}", name)
            ));
        }
    }
    skills
}

fn check_subagents(surface: &SurfaceSpec, tree: &Tree, allow: bool, errs: &mut Vec<String>) -> Vec<String> {
    let subs = subagent_names(surface, tree);
    if !subs.is_empty() && !allow {
        errs.push(format!("sub_agents are not available on this deployment: {subs:?}"));
    }
    for name in &subs {
        let key = format!("sub_agents/{name}/AGENT.md");
        let fm: String = tree.get(&key).map(|s| s.chars().take(600).collect()).unwrap_or_default();
        if surface.subagent_requires_mode {
            let has_mode = fm.lines().any(|l| l.trim() == "mode: subagent");
            if !has_mode {
                errs.push(format!("{key} needs frontmatter `mode: subagent`"));
            }
        }
        if find_line_value(&fm, "description").map(|v| v.trim().is_empty()).unwrap_or(true) {
            errs.push(format!("{key} needs a `description:`"));
        }
    }
    subs
}

fn check_script_refs(surface: &SurfaceSpec, tree: &Tree, reserved: &[String], errs: &mut Vec<String>) {
    let mut have: BTreeSet<String> = BTreeSet::new();
    for rel in tree.keys() {
        if match_template(rel, surface, "script") || match_template(rel, surface, "skill_script") {
            have.insert(rel.clone());
        }
    }
    for (rel, src) in tree {
        if !(match_template(rel, surface, "skill") || surface.always_on.iter().any(|a| a == rel)) {
            continue;
        }
        for r in find_script_refs(src, surface) {
            let base = r.rsplit('/').next().unwrap_or(&r);
            if reserved.iter().any(|x| x == base) || RESERVED_SCRIPTS.contains(&base) {
                continue;
            }
            if !have.contains(&r) {
                errs.push(format!("{rel} invokes `{r}` but that file is not in the harness"));
            }
        }
    }
}

/// Find `(?:python3?\s+)((?:{sd}/[\w\-]+/)?scripts/[\w.\-]+\.py)` occurrences.
fn find_script_refs(src: &str, surface: &SurfaceSpec) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = src.as_bytes();
    let mut i = 0;
    while i + 7 <= bytes.len() {
        let is_py = src[i..].starts_with("python3 ") || src[i..].starts_with("python ");
        if !is_py {
            i += 1;
            continue;
        }
        let after = if src[i..].starts_with("python3 ") { i + 8 } else { i + 7 };
        let mut j = after;
        while j < bytes.len() && (bytes[j] == b' ' || bytes[j] == b'\t') {
            j += 1;
        }
        // optional skill-dir prefix: <sd>/<name>/ then scripts/
        let rest = &src[j..];
        let mut path_start = j;
        if let Some(r) = rest.strip_prefix(&format!("{}/", surface.skill_dir)) {
            if let Some(slash) = r.find('/') {
                let seg = &r[..slash];
                if !seg.is_empty() && seg.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                    path_start = j + format!("{}/", surface.skill_dir).len();
                    let _ = path_start;
                    path_start = j;
                }
            }
        }
        let rest = &src[path_start..];
        let accept = rest.starts_with("scripts/");
        if accept {
            let end = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-' || c == '/'))
                .unwrap_or(rest.len());
            let candidate = &rest[..end];
            if candidate.ends_with(".py") {
                out.push(candidate.to_string());
            }
            i = path_start + end;
        } else {
            // try sd/<name>/scripts/...
            let prefix = format!("{}/", surface.skill_dir);
            if let Some(r) = src[path_start..].strip_prefix(&prefix) {
                if let Some(slash) = r.find('/') {
                    let seg = &r[..slash];
                    let after_seg = &r[slash + 1..];
                    if seg.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
                        && after_seg.starts_with("scripts/")
                    {
                        let end = after_seg
                            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-' || c == '/'))
                            .unwrap_or(after_seg.len());
                        let candidate = &after_seg[..end];
                        if candidate.ends_with(".py") {
                            out.push(format!("{prefix}{seg}/{candidate}"));
                        }
                        i = path_start + prefix.len() + slash + 1 + end;
                        continue;
                    }
                }
            }
            i += 1;
        }
    }
    out
}

/// Validate a tree; returns a census dict (as JSON) or Err listing every problem.
pub fn validate(
    surface: &SurfaceSpec,
    tree: &Tree,
    allow_subagents: bool,
    always_on_max: Option<usize>,
    reserved_scripts: &[String],
) -> Result<crate::json::Json, String> {
    let mut errs: Vec<String> = Vec::new();
    let cap = always_on_max.unwrap_or(surface.always_on_max);
    let body = always_on_text(surface, tree);

    if body.chars().count() > cap {
        errs.push(format!(
            "always-on content is {} chars, over the {cap} cap; {}",
            body.chars().count(),
            surface.always_on_cap_reason
        ));
    }
    if surface.reject_empty_always_on && body.trim().is_empty() {
        errs.push(format!(
            "{} is empty -- it is the only always-on file on this framework, so an empty one is a harness that does not exist",
            surface.always_on.first().cloned().unwrap_or_default()
        ));
    }

    let skills = check_skills(surface, tree, &body, &mut errs);
    let subs = check_subagents(surface, tree, allow_subagents, &mut errs);

    for (rel, src) in tree {
        if match_template(rel, surface, "script")
            || (surface.compile_skill_scripts && match_template(rel, surface, "skill_script") && rel.ends_with(".py"))
        {
            py_compiles(rel, src, &mut errs);
        }
    }
    if let Some(hf) = &surface.hooks_file {
        if let Some(src) = tree.get(hf) {
            check_hooks(surface, src, &mut errs);
        }
    }
    check_script_refs(surface, tree, reserved_scripts, &mut errs);

    if !errs.is_empty() {
        return Err(errs.join(" | "));
    }
    let mut out = crate::json::Json::obj();
    out.set("always_on_chars", crate::json::Json::int(body.chars().count() as i64));
    out.set("n_files", crate::json::Json::int(tree.len() as i64));
    out.set("skills", crate::json::Json::int(skills.len() as i64));
    out.set("sub_agents", crate::json::Json::int(subs.len() as i64));
    let scripts = tree.keys().filter(|r| match_template(r, surface, "script")).count();
    out.set("scripts", crate::json::Json::int(scripts as i64));
    if surface.plugin_dir.is_some() {
        let plugins = tree.keys().filter(|r| match_template(r, surface, "plugin")).count();
        out.set("plugins", crate::json::Json::int(plugins as i64));
    }
    if surface.hooks_file.is_some() {
        out.set("hooks", crate::json::Json::int(if surface.hooks_file.as_ref().map(|h| tree.contains_key(h)).unwrap_or(false) { 1 } else { 0 }));
    }
    Ok(out)
}

pub fn diff_summary(surface: &SurfaceSpec, before: &Tree, after: &Tree) -> crate::json::Json {
    let added: Vec<&String> = after.keys().filter(|k| !before.contains_key(*k)).collect();
    let removed: Vec<&String> = before.keys().filter(|k| !after.contains_key(*k)).collect();
    let modified: Vec<&String> = before.keys().filter(|k| after.get(*k).map(|v| v != before.get(*k).unwrap()).unwrap_or(false)).collect();
    let delta = always_on_text(surface, after).chars().count() as i64 - always_on_text(surface, before).chars().count() as i64;
    let mut out = crate::json::Json::obj();
    out.set("added", crate::json::Json::Arr(added.into_iter().map(|s| crate::json::Json::str(s.clone())).collect()));
    out.set("removed", crate::json::Json::Arr(removed.into_iter().map(|s| crate::json::Json::str(s.clone())).collect()));
    out.set("modified", crate::json::Json::Arr(modified.into_iter().map(|s| crate::json::Json::str(s.clone())).collect()));
    out.set("always_on_char_delta", crate::json::Json::int(delta));
    out
}

pub fn tree_is_base(surface: &SurfaceSpec, base: &Tree, tree: &Tree) -> bool {
    let d = diff_summary(surface, base, tree);
    let empty = |k: &str| d.get(k).and_then(|v| v.as_arr()).map(|a| a.is_empty()).unwrap_or(true);
    empty("added") && empty("removed") && empty("modified")
}

/// Pairwise line-Jaccard over candidate trees, so collapse to one body is visible.
pub fn diversity(trees: &BTreeMap<String, Tree>) -> crate::json::Json {
    let names: Vec<&String> = trees.keys().collect();
    let mut out = crate::json::Json::obj();
    out.set("n", crate::json::Json::int(names.len() as i64));
    if names.len() < 2 {
        out.set("n_distinct", crate::json::Json::int(names.len() as i64));
        out.set("mean_line_jaccard", crate::json::Json::float(1.0));
        return out;
    }
    let sets: BTreeMap<&String, BTreeSet<String>> = trees
        .iter()
        .map(|(n, t)| {
            let mut s = BTreeSet::new();
            for (rel, c) in t {
                for ln in c.lines() {
                    if !ln.trim().is_empty() {
                        s.insert(format!("{rel}:{ln}"));
                    }
                }
            }
            (n, s)
        })
        .collect();
    let mut sims = Vec::new();
    for i in 0..names.len() {
        for j in i + 1..names.len() {
            let a = &sets[names[i]];
            let b = &sets[names[j]];
            let inter = a.intersection(b).count();
            let union = a.union(b).count();
            sims.push(if union == 0 { 1.0 } else { inter as f64 / union as f64 });
        }
    }
    let distinct: BTreeSet<Vec<(String, String)>> = trees.values().map(|t| t.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).collect();
    out.set("n_distinct", crate::json::Json::int(distinct.len() as i64));
    let mean = sims.iter().sum::<f64>() / sims.len() as f64;
    out.set("mean_line_jaccard", crate::json::Json::float((mean * 10000.0).round() / 10000.0));
    out
}
