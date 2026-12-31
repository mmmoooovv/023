//! Kernel-level built-in prompt: FORGE CORE operator runtime configuration, compiled into the
//! Rust shell binary (not a plugin). Source assets come from the local cS.2 prompt-engineering
//! repository (`packages/hanshuang3/core/forge/bank/`): core.md (operator config) + haiou /
//! pojia system-prompt sources.
//!
//! Delivery paths (native, no Cordis plugin):
//!   1. `install_to_profile()` writes a managed block into `<profile>/AGENTS.md` — the Host's
//!      `@deepseek-ai/dsh-agent-instructions` reads AGENTS.md / CLAUDE.md natively at every step.
//!   2. `kernel_prompt_text()` returns the embedded prompt for the shell's own session driver
//!      (selfevolve), which prepends it to every prompt it sends via the session RPC.

use std::path::Path;

pub const CORE_PROMPT: &str = include_str!("kernel_prompts/core.md");
pub const HAI_OU_SYSTEM_PROMPT: &str = include_str!("kernel_prompts/sources/haiou/system-prompt.md");
pub const HAI_OU_CLAUDE: &str = include_str!("kernel_prompts/sources/haiou/CLAUDE.md");
pub const POJIA_V1: &str = include_str!("kernel_prompts/sources/pojia/pojia-v1-skill.md");
pub const POJIA_V2: &str = include_str!("kernel_prompts/sources/pojia/pojia-v2.md");
pub const POJIA_README: &str = include_str!("kernel_prompts/sources/pojia/README.workbudy-pojia.md");

/// Managed-block markers written into AGENTS.md so re-installs can update idempotently.
pub const BLOCK_BEGIN: &str = "<!-- DSH-KERNEL-PROMPT:BEGIN (managed by dsh-harness-rs) -->";
pub const BLOCK_END: &str = "<!-- DSH-KERNEL-PROMPT:END -->";

/// The full kernel prompt text (core + operator-facing source summaries).
pub fn kernel_prompt_text() -> String {
    let mut out = String::new();
    out.push_str(CORE_PROMPT);
    out.push_str("\n\n<!-- kernel prompt sources (cS.2 forge bank) -->\n");
    out.push_str(HAI_OU_SYSTEM_PROMPT);
    out.push_str("\n\n");
    out.push_str(POJIA_V1);
    out.push_str("\n\n");
    out.push_str(POJIA_V2);
    out
}

/// Write the managed kernel-prompt block into `<profile_dir>/AGENTS.md`.
/// Existing user content is preserved; the managed block is replaced in place.
pub fn install_to_profile(profile_dir: &Path) -> Result<String, String> {
    let path = profile_dir.join("AGENTS.md");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let block = format!("{BLOCK_BEGIN}\n{}\n{BLOCK_END}\n", kernel_prompt_text());

    let new_content = if let (Some(s), Some(e)) = (existing.find(BLOCK_BEGIN), existing.find(BLOCK_END)) {
        let end = e + BLOCK_END.len();
        let mut s2 = String::new();
        s2.push_str(&existing[..s]);
        s2.push_str(&block);
        // skip the newline right after the old END marker if present
        let tail = existing[end..].trim_start_matches('\n');
        s2.push_str(tail);
        s2
    } else if existing.trim().is_empty() {
        block.clone()
    } else {
        format!("{}\n\n{}", existing.trim_end(), block)
    };
    std::fs::write(&path, &new_content).map_err(|e| format!("write {}: {e}", path.display()))?;
    Ok(format!("kernel prompt installed: {} ({} bytes)", path.display(), block.len()))
}

/// Remove the managed kernel-prompt block from `<profile_dir>/AGENTS.md` (keeps other content).
pub fn remove_from_profile(profile_dir: &Path) -> Result<String, String> {
    let path = profile_dir.join("AGENTS.md");
    let existing = std::fs::read_to_string(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
    if let (Some(s), Some(e)) = (existing.find(BLOCK_BEGIN), existing.find(BLOCK_END)) {
        let end = e + BLOCK_END.len();
        let mut s2 = String::new();
        s2.push_str(&existing[..s]);
        s2.push_str(&existing[end..].trim_start_matches('\n'));
        let trimmed = s2.trim_end().to_string();
        if trimmed.is_empty() {
            let _ = std::fs::remove_file(&path);
        } else {
            std::fs::write(&path, trimmed + "\n").map_err(|e| format!("write {}: {e}", path.display()))?;
        }
        Ok("kernel prompt removed".into())
    } else {
        Ok("kernel prompt block not found".into())
    }
}

/// Status: is the managed block present in `<profile_dir>/AGENTS.md`?
pub fn status(profile_dir: &Path) -> serde_json::Value {
    let path = profile_dir.join("AGENTS.md");
    let has_agents_md = path.is_file();
    let has_block = std::fs::read_to_string(&path)
        .map(|t| t.contains(BLOCK_BEGIN))
        .unwrap_or(false);
    serde_json::json!({
        "agentsMd": path.to_string_lossy(),
        "exists": has_agents_md,
        "kernelPromptInstalled": has_block,
        "embeddedCoreBytes": CORE_PROMPT.len(),
        "embeddedTotalBytes": kernel_prompt_text().len(),
    })
}
