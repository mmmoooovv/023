use std::env;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AppPaths {
    #[allow(dead_code)]
    pub install_dir: PathBuf,
    /// All install locations that were considered during auto-detection (for diagnostics).
    pub install_candidates: Vec<PathBuf>,
    #[allow(dead_code)]
    pub resources_dir: PathBuf,
    #[allow(dead_code)]
    pub app_dir: PathBuf,
    pub dsh_dir: PathBuf,
    pub dsh_home: PathBuf,
    pub profile_name: String,
    pub profile_dir: PathBuf,
    pub primary_runtime: PathBuf,
    pub electron_exe: PathBuf,
    pub bundled_node: PathBuf,
    pub pnpm_entry: PathBuf,
    pub node_bin_dir: PathBuf,
    pub frame_receiver: PathBuf,
    pub web_frontend_dist: PathBuf,
    pub state_dir: PathBuf,
}

pub fn home_dir() -> PathBuf {
    env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from(r"C:\Users\Default"))
}

pub fn dsh_home_default() -> PathBuf {
    if let Some(explicit) = env::var_os("DSH_HOME") {
        return PathBuf::from(explicit);
    }
    // The portable app keeps its own DSH data home under %APPDATA%\DeepSeekHarnessRust,
    // so it neither depends on nor collides with a system-wide/legacy `~/.dsh` setup
    // (other tools patch ~/.dsh/profile bundles and would otherwise break this app).
    if let Some(appdata) = env::var_os("APPDATA") {
        return PathBuf::from(appdata)
            .join("DeepSeekHarnessRust")
            .join("dsh-home");
    }
    home_dir().join(".dsh")
}

pub fn find_node_in_path() -> Option<PathBuf> {
    env::var_os("PATH").and_then(|p| {
        env::split_paths(&p)
            .map(|d| d.join("node.exe"))
            .find(|c| c.is_file())
    })
}

/// Bundled Node.js shipped next to the shell executable so the app is portable across
/// machines without a system-wide `node` install. Looks at the exe's own directory first,
/// then a few parent directories (covers `target/release/` during development too).
pub fn find_bundled_node_near_exe() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    let mut dir = exe.parent().map(Path::to_path_buf)?;
    for _ in 0..4 {
        let candidates = [
            dir.join("node").join("node.exe"),
            dir.join("runtime").join("node.exe"),
            dir.join("runtime").join("node").join("node.exe"),
            dir.join("dsh-web").join("node").join("node.exe"),
        ];
        if let Some(hit) = candidates.into_iter().find(|c| c.is_file()) {
            return Some(hit);
        }
        match dir.parent() {
            Some(parent) => dir = parent.to_path_buf(),
            None => break,
        }
    }
    None
}

fn push_candidate(list: &mut Vec<PathBuf>, p: PathBuf) {
    if p.as_os_str().is_empty() || list.iter().any(|x| x == &p) {
        return;
    }
    list.push(p);
}

/// Candidate install directories in priority order. The old implementation hardcoded
/// `C:\Users\11\AppData\Local\Programs\DeepSeek Harness`, which breaks as soon as the
/// repository or app is used under a different Windows account / drive.
pub fn install_dir_candidates() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();

    if let Some(explicit) = env::var_os("DSH_INSTALL_DIR") {
        push_candidate(&mut out, PathBuf::from(explicit));
    }
    if let Some(local) = env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        push_candidate(&mut out, local.join("Programs").join("DeepSeek Harness"));
        push_candidate(&mut out, local.join("DeepSeek Harness"));
    }
    if let Some(pf) = env::var_os("ProgramFiles") {
        push_candidate(&mut out, PathBuf::from(pf).join("DeepSeek Harness"));
    }
    if let Some(pf86) = env::var_os("ProgramFiles(x86)") {
        push_candidate(&mut out, PathBuf::from(pf86).join("DeepSeek Harness"));
    }

    // Portable / repo-adjacent layouts: `<exe dir>\DeepSeek Harness`, `<repo>\DeepSeek Harness`, ...
    if let Ok(exe) = env::current_exe() {
        let mut base = exe.parent().map(Path::to_path_buf);
        for _ in 0..4 {
            if let Some(dir) = base {
                push_candidate(&mut out, dir.join("DeepSeek Harness"));
                base = dir.parent().map(Path::to_path_buf);
            } else {
                break;
            }
        }
    }

    // Legacy snapshot machine fallback, only used if it still exists.
    push_candidate(&mut out, PathBuf::from(r"C:\Users\11\AppData\Local\Programs\DeepSeek Harness"));

    out
}

fn looks_like_install(dir: &Path) -> bool {
    dir.join("resources").is_dir() || dir.join("DeepSeek Harness.exe").is_file()
}

fn detect_install_dir(override_dir: Option<PathBuf>) -> (PathBuf, Vec<PathBuf>) {
    if let Some(p) = override_dir {
        return (p.clone(), vec![p]);
    }
    let candidates = install_dir_candidates();
    if let Some(explicit) = env::var_os("DSH_INSTALL_DIR") {
        // An explicit environment override wins even if it is misconfigured; check_install()
        // will then report exactly what is missing instead of silently picking another copy.
        let p = PathBuf::from(explicit);
        return (p, candidates);
    }
    for cand in &candidates {
        if cand.is_dir() && looks_like_install(cand) {
            return (cand.clone(), candidates);
        }
    }
    // Nothing valid found: point at the standard per-user location for a clear error message.
    let fallback = candidates
        .iter()
        .find(|p| p.to_string_lossy().contains("Programs"))
        .cloned()
        .or_else(|| candidates.first().cloned())
        .unwrap_or_else(|| PathBuf::from(r"DeepSeek Harness"));
    (fallback, candidates)
}

impl AppPaths {
    pub fn detect(install_override: Option<PathBuf>, profile: String, dsh_home_override: Option<PathBuf>) -> Self {
        let (install_dir, install_candidates) = detect_install_dir(install_override);
        let resources_dir = install_dir.join("resources");
        let app_dir = resources_dir.join("app");
        let dsh_dir = app_dir.join("dsh");
        let dsh_home = dsh_home_override.unwrap_or_else(dsh_home_default);
        let profile_dir = dsh_home.join("profiles").join(&profile);
        let primary_runtime = resources_dir.join("runtime").join("primary-runtime");
        let electron_exe = install_dir.join("DeepSeek Harness.exe");
        let bundled_node = primary_runtime
            .join("dependencies")
            .join("node")
            .join("bin")
            .join("node.exe");
        let pnpm_entry = primary_runtime
            .join("dependencies")
            .join("pnpm")
            .join("bin")
            .join("pnpm.mjs");
        // Original main.js: nodeBin = join(process.resourcesPath, "runtime", "bin")
        let node_bin_dir = resources_dir.join("runtime").join("bin");
        let frame_receiver = resources_dir
            .join("app.asar.unpacked")
            .join("lib")
            .join("native")
            .join("win32-x64")
            .join("frame-forwarding.node");
        let web_frontend_dist = dsh_dir
            .join("node_modules")
            .join("@deepseek-ai")
            .join("dsh-web-frontend")
            .join("dist");

        let state_dir = env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| dsh_home.clone())
            .join("DeepSeekHarnessRust");

        Self {
            install_dir,
            install_candidates,
            resources_dir,
            app_dir,
            dsh_dir,
            dsh_home,
            profile_name: profile,
            profile_dir,
            primary_runtime,
            electron_exe,
            bundled_node,
            pnpm_entry,
            node_bin_dir,
            frame_receiver,
            web_frontend_dist,
            state_dir,
        }
    }

    pub fn ensure_state_dir(&self) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.state_dir)
    }

    pub fn node_program(&self) -> (PathBuf, bool) {
        // Returns (program, is_electron). Electron in Node mode matches native addon ABI 1:1.
        if self.electron_exe.is_file() {
            (self.electron_exe.clone(), true)
        } else if self.bundled_node.is_file() {
            (self.bundled_node.clone(), false)
        } else if let Some(node) = find_bundled_node_near_exe() {
            // Portable distribution: Node ships inside the app folder.
            (node, false)
        } else if let Some(node) = find_node_in_path() {
            // Fallback for machines where only the npm CLI/runtime is present.
            (node, false)
        } else {
            (self.bundled_node.clone(), false)
        }
    }

    /// Locate a published `@deepseek-ai/dsh` CLI installation (`lib/bin.js`). When the
    /// private `dsh-desktop-host` is absent, the shell can still drive the official
    /// `dsh web` host as its backend instead of failing.
    pub fn find_web_cli(&self) -> Option<PathBuf> {
        let rel = ["node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"];
        let mut candidates: Vec<PathBuf> = Vec::new();

        if let Some(explicit) = env::var_os("DSH_CLI") {
            let p = PathBuf::from(explicit);
            if p.is_file() {
                candidates.push(p);
            } else {
                let mut d = p;
                for part in rel {
                    d = d.join(part);
                }
                candidates.push(d);
            }
        }
        let mut d = self.dsh_dir.clone();
        for part in rel {
            d = d.join(part);
        }
        candidates.push(d);

        if let Ok(exe) = env::current_exe() {
            let mut base = exe.parent().map(Path::to_path_buf);
            for _ in 0..4 {
                if let Some(dir) = base {
                    for prefix in ["dsh-web", "dsh-runtime", "vendor/dsh-web", ""] {
                        let root = if prefix.is_empty() { dir.clone() } else { dir.join(prefix) };
                        let mut p = root;
                        for part in rel {
                            p = p.join(part);
                        }
                        candidates.push(p);
                    }
                    base = dir.parent().map(Path::to_path_buf);
                } else {
                    break;
                }
            }
        }
        if let Some(appdata) = env::var_os("APPDATA") {
            let mut p = PathBuf::from(appdata).join("npm");
            for part in rel {
                p = p.join(part);
            }
            candidates.push(p);
        }
        candidates.into_iter().find(|p| p.is_file())
    }

    pub fn launcher_path(&self) -> std::io::Result<PathBuf> {
        self.ensure_state_dir()?;
        let p = self.state_dir.join("host-launcher.cjs");
        std::fs::write(&p, include_str!("launcher.js"))?;
        Ok(p)
    }

    pub fn check_install(&self) -> Vec<String> {
        let mut problems = Vec::new();
        if !looks_like_install(&self.install_dir) {
            let tried = self
                .install_candidates
                .iter()
                .map(|p| p.display().to_string())
                .collect::<Vec<_>>()
                .join(" | ");
            problems.push(format!(
                "DeepSeek Harness install not found at {} (auto-detected candidates: {}). \
                 Install DeepSeek Harness or pass --install-dir <PATH> / set DSH_INSTALL_DIR.",
                self.install_dir.display(),
                tried
            ));
            return problems;
        }
        let must = [
            ("profile package.json", self.profile_dir.join("package.json")),
            ("dsh package dir", self.dsh_dir.join("package.json")),
            ("web frontend index.html", self.web_frontend_dist.join("index.html")),
            ("host entry", self.dsh_dir.join("node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js")),
            ("node binary", self.bundled_node.clone()),
            ("pnpm entry", self.pnpm_entry.clone()),
        ];
        for (label, p) in must {
            if !p.exists() {
                problems.push(format!("missing {label}: {}", p.display()));
            }
        }
        problems
    }
}

pub fn is_path_inside(child: &Path, parent: &Path) -> bool {
    match (child.canonicalize(), parent.canonicalize()) {
        (Ok(c), Ok(p)) => c.starts_with(&p),
        _ => false,
    }
}
