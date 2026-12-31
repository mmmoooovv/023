mod host;
mod httpclient;
mod install;
mod kernel_prompt;
mod lazy;
mod paths;
mod proxy;
mod self_test;
mod selfevolve;
mod server;
mod tray;
mod util;
mod win32;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use paths::AppPaths;
use server::ServerState;

struct Cli {
    install_hub: bool,
    uninstall_hub: bool,
    kernel_prompt: Option<String>,
    selfevolve: bool,
    selfevolve_rounds: usize,
    self_test: bool,
    no_window: bool,
    no_tray: bool,
    no_single_instance: bool,
    port: u16,
    profile: String,
    install_dir: Option<PathBuf>,
    dsh_home: Option<PathBuf>,
    attach_url: Option<String>,
    host_cookie: Option<String>,
    run_secs: Option<u64>,
    lazy_boot: bool,
    lazy_restore: bool,
    fast_boot: bool,
}

impl Default for Cli {
    fn default() -> Self {
        Self {
            install_hub: false,
            uninstall_hub: false,
            kernel_prompt: None,
            selfevolve: false,
            selfevolve_rounds: 1,
            self_test: false,
            no_window: false,
            no_tray: false,
            no_single_instance: false,
            port: 0,
            profile: "dsh".into(),
            install_dir: None,
            dsh_home: None,
            attach_url: None,
            host_cookie: None,
            run_secs: None,
            lazy_boot: false,
            lazy_restore: false,
            fast_boot: false,
        }
    }
}

fn parse_cli() -> Result<Cli, String> {
    let mut c = Cli::default();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        match a {
            "--install-hub" => c.install_hub = true,
            "--uninstall-hub" => c.uninstall_hub = true,
            "--selfevolve" => c.selfevolve = true,
            "--selfevolve-rounds" => {
                i += 1;
                c.selfevolve_rounds = args.get(i).ok_or("--selfevolve-rounds needs value")?.parse().map_err(|_| "invalid --selfevolve-rounds")?;
            }
            "--kernel-prompt" => {
                i += 1;
                c.kernel_prompt = Some(args.get(i).ok_or("--kernel-prompt needs value: install|remove|status")?.clone());
            }
            "--self-test" => c.self_test = true,
            "--no-window" => c.no_window = true,
            "--no-tray" => c.no_tray = true,
            "--no-single-instance" => c.no_single_instance = true,
            "--port" => {
                i += 1;
                c.port = args.get(i).ok_or("--port needs value")?.parse().map_err(|_| "invalid --port")?;
            }
            "--profile" => {
                i += 1;
                c.profile = args.get(i).ok_or("--profile needs value")?.clone();
            }
            "--install-dir" => {
                i += 1;
                c.install_dir = Some(PathBuf::from(args.get(i).ok_or("--install-dir needs value")?));
            }
            "--dsh-home" => {
                i += 1;
                c.dsh_home = Some(PathBuf::from(args.get(i).ok_or("--dsh-home needs value")?));
            }
            "--attach" => {
                i += 1;
                c.attach_url = Some(args.get(i).ok_or("--attach needs host url")?.clone());
            }
            "--host-cookie" => {
                i += 1;
                c.host_cookie = Some(args.get(i).ok_or("--host-cookie needs value")?.clone());
            }
            "--run-secs" => {
                i += 1;
                c.run_secs = Some(args.get(i).ok_or("--run-secs needs value")?.parse().map_err(|_| "invalid --run-secs")?);
            }
            "--lazy-boot" => c.fast_boot = true,
            "--lazy-restore" => c.lazy_restore = true,
                        "--help" | "-h" => {
                print_help();
                std::process::exit(0);
            }
            "--version" | "-V" => {
                println!("dsh-harness-rs {}", env!("CARGO_PKG_VERSION"));
                std::process::exit(0);
            }
            other => return Err(format!("unknown argument: {other} (try --help)")),
        }
        i += 1;
    }
    Ok(c)
}

fn print_help() {
    println!(
        r#"dsh-harness-rs — DeepSeek Harness Rust 桌面壳

用法:
  dsh-harness-rs [选项]

桌面运行选项:
  --port <PORT>           本地桥接 HTTP 端口（默认 0 = 自动分配空闲端口）
  --profile <NAME>        DSH profile（默认 dsh）
  --install-dir <PATH>    DeepSeek Harness 安装目录
  --dsh-home <PATH>       DSH_HOME 数据目录（默认 ~/.dsh）
  --attach <URL>          附加到已运行的 Host URL（不另启子进程）
  --host-cookie <COOKIE>  附加模式使用的 Host 会话 Cookie
  --no-window             启动后不自动弹出应用窗口
  --no-tray               不运行 Windows 托盘图标（控制台前台模式）
  --run-secs <N>          运行 N 秒后自动退出（测试用）

融合插件管理（左栏插件融合为「统一中枢」）:
  --install-hub           安装并启用 dsh-unified-hub（自动备份 profile package.json）
  --uninstall-hub         从 profile 卸载 dsh-unified-hub 并移除其 bundle 配置

启动模式（默认一次性全量加载，不产生二次加载）:
  --lazy-boot             启用延迟模式：先核心后后台逐个热挂重量级插件（有二次加载，较慢）
  --no-lazy-boot          默认：不延迟，全部插件在 Host 启动时一次加载完成
  --lazy-restore          撤销延迟计划：把所有插件恢复到启动 bundles

内核自带提示词（FORGE CORE，编译进 exe，非插件；写入 profile 的 AGENTS.md 托管块）:
  --kernel-prompt install|remove|status   安装/移除/查看托管内核提示词

自进化（harness2-rs 递归引擎驱动真实 DSH 会话）:
  --selfevolve             Host ready 后跑一轮自进化（session/create → prompt → wait → events）
  --selfevolve-rounds <N> 跑 N 轮（默认 1）

诊断:
  --self-test             在隔离临时目录运行端到端自检（不影响正在运行的 DSH）
  -V, --version           显示版本
  -h, --help              显示帮助"#
    );
}

/// When the user double-clicks the executable, Windows creates a console window that only
/// belongs to this process. Hide it so the app feels native; when launched from a terminal
/// (shared console) keep it visible so diagnostics stay readable.
fn hide_own_console() {
    use win32::*;
    unsafe {
        let hwnd = GetConsoleWindow();
        if hwnd.is_null() {
            return;
        }
        let mut pids = [0u32; 4];
        let count = GetConsoleProcessList(pids.as_mut_ptr(), pids.len() as u32);
        if count <= 1 {
            let _ = ShowWindow(hwnd, 0); // SW_HIDE
        }
    }
}

#[tokio::main]
async fn main() {
    let cli = match parse_cli() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("参数错误: {e}");
            std::process::exit(2);
        }
    };

    if std::env::args().len() <= 1 {
        hide_own_console();
    }

    if cli.self_test {
        match self_test::run_self_test().await {
            Ok(()) => std::process::exit(0),
            Err(e) => {
                eprintln!("SELF-TEST FAILED: {e}");
                std::process::exit(1);
            }
        }
    }

    let paths = AppPaths::detect(cli.install_dir.clone(), cli.profile.clone(), cli.dsh_home.clone());

    // 内核自带提示词（FORGE CORE，编译进 exe，不依赖插件）：
    //   --kernel-prompt install|remove|status
    if let Some(kp) = cli.kernel_prompt.clone() {
        let result: Result<serde_json::Value, String> = match kp.as_str() {
            "install" => kernel_prompt::install_to_profile(&paths.profile_dir).map(|msg| {
                serde_json::json!({ "ok": true, "message": msg, "status": kernel_prompt::status(&paths.profile_dir) })
            }),
            "remove" => kernel_prompt::remove_from_profile(&paths.profile_dir).map(|msg| {
                serde_json::json!({ "ok": true, "message": msg, "status": kernel_prompt::status(&paths.profile_dir) })
            }),
            "status" => Ok(serde_json::json!({ "ok": true, "status": kernel_prompt::status(&paths.profile_dir) })),
            other => Err(format!("unknown --kernel-prompt value: {other}")),
        };
        match result {
            Ok(v) => {
                println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
                return;
            }
            Err(e) => {
                eprintln!("kernel prompt: {e}");
                std::process::exit(1);
            }
        }
    }

    if cli.install_hub {
        match install::install_hub(&paths) {
            Ok(v) => {
                println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
                return;
            }
            Err(e) => {
                eprintln!("安装统一中枢插件失败: {e}");
                std::process::exit(1);
            }
        }
    }
    if cli.uninstall_hub {
        match install::uninstall_hub(&paths) {
            Ok(v) => {
                println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
                return;
            }
            Err(e) => {
                eprintln!("卸载统一中枢插件失败: {e}");
                std::process::exit(1);
            }
        }
    }
    if cli.lazy_restore {
        match lazy::restore_all(&paths) {
            Ok(v) => {
                println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
                return;
            }
            Err(e) => {
                eprintln!("恢复延迟插件失败: {e}");
                std::process::exit(1);
            }
        }
    }
    // 默认一次性全量加载：Host 启动时直接加载所有 bundles，不产生"二次加载"。
    // 仅当用户显式加 --lazy-boot 时才启用延迟模式（先核心，ready 后逐个热挂）。
    if cli.fast_boot && cli.attach_url.is_none() {
        match lazy::apply_lazy_plan(&paths, lazy::DEFAULT_DEFERRABLE) {
            Ok(v) => {
                if let Some(n) = v.get("lazy").and_then(|x| x.as_u64()) {
                    if n > 0 {
                        println!("[lazy] 延迟模式：{} 个重量级插件将等 Host 就绪后逐个热挂", n);
                    }
                }
            }
            Err(e) => eprintln!("[warn] lazy plan failed (continue full boot): {e}"),
        }
    } else if cli.attach_url.is_none() {
        // 清理上次可能残留的延迟计划（不会改动已经全量的 bundles 列表）
        let had_lazy = std::fs::read_to_string(paths.profile_dir.join("package.json"))
            .map(|t| t.contains("lazyBundles") || t.contains("lazyPending") || t.contains("lazyFailed"))
            .unwrap_or(false);
        if had_lazy {
            let _ = lazy::restore_all(&paths);
        }
    }

    let mutex_name = format!("Local\\DeepSeekHarnessRust.Shell.{}", paths.profile_name);
    if !cli.no_single_instance && !tray::acquire_single_instance_mutex(&mutex_name) {
        let port_file = paths.state_dir.join("rust-shell-port");
        if let Ok(txt) = std::fs::read_to_string(&port_file) {
            if let Ok(port) = txt.trim().parse::<u16>() {
                tray::open_in_app_window(&format!("http://127.0.0.1:{port}/"));
                return;
            }
        }
        eprintln!("已有同 profile 的 Rust 桌面壳实例在运行");
        return;
    }

    if let Some(cli) = paths.find_web_cli() {
        println!("[info] 未检测到桌面安装目录，使用官方 @deepseek-ai/dsh web 运行时: {}", cli.display());
    } else {
        for warning in paths.check_install() {
            eprintln!("[warn] {warning}");
        }
    }
    if let Err(e) = paths.ensure_state_dir() {
        eprintln!("无法创建状态目录: {e}");
        std::process::exit(1);
    }

    let host = if let Some(url) = cli.attach_url.clone() {
        host::HostHandle::attached(&url, cli.host_cookie.clone())
    } else {
        host::HostHandle::spawn_managed(Arc::new(paths.clone()), true)
    };

    let state = Arc::new(ServerState {
        host: host.clone(),
        paths: Arc::new(paths.clone()),
        version: env!("CARGO_PKG_VERSION"),
    });
    let (listen_port, server_task) = match server::start_server(state, cli.port).await {
        Ok(x) => x,
        Err(e) => {
            eprintln!("本地 HTTP 服务启动失败: {e}");
            std::process::exit(1);
        }
    };

    let main_url = format!("http://127.0.0.1:{listen_port}/");
    let shell_url = format!("http://127.0.0.1:{listen_port}/__desktop/shell");
    let _ = std::fs::write(paths.state_dir.join("rust-shell-port"), listen_port.to_string());

    println!("DeepSeek Harness Rust shell {}", env!("CARGO_PKG_VERSION"));
    println!("  Profile : {}", paths.profile_name);
    println!("  App URL : {main_url}");
    println!("  Console : {shell_url}");
    println!("  Shell ready — 外壳已起，Host 运行时与插件正在后台加载（一次加载）");

    // 自进化驱动：显式 --selfevolve 时，等 Host ready 后把 shell 的 origin+cookie 交给 selfevolve，
    // 用 harness2-rs 的递归引擎驱动真实 DSH 会话（session/create → prompt → wait → events）。
    if cli.selfevolve {
        let host_ep_host = host.clone();
        let se_paths = paths.clone();
        let rounds = cli.selfevolve_rounds.max(1);
        tokio::spawn(async move {
            let mut rx = host_ep_host.subscribe();
            let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
            loop {
                if rx.borrow().phase == crate::host::HostPhase::Ready {
                    break;
                }
                if tokio::time::timeout_at(deadline, rx.changed()).await.is_err() {
                    return;
                }
            }
            let snap = host_ep_host.snapshot();
            let (Some(origin), Some(cookie)) = (snap.origin.clone(), snap.cookie.clone()) else {
                eprintln!("[selfevolve] host origin/cookie unavailable");
                return;
            };
            let ep = selfevolve::HostEndpoint { origin, cookie };
            let out = se_paths.state_dir.join("selfevolve");
            let _ = std::fs::create_dir_all(&out);
            let cfg = selfevolve::SelfEvolveConfig {
                host: Some(ep),
                output_dir: out.clone(),
                task_prompt: "Inspect the current directory, then write a file named answer.txt containing a one-line summary of what you did.".into(),
                domain: "selfevolve".into(),
                k: 1,
                mode: "agg".into(),
                cwd: Some(out.to_string_lossy().into_owned()),
                kernel_prompt_prefix: true,
            };
            if let Err(e) = selfevolve::configure(cfg.clone()) {
                eprintln!("[selfevolve] configure failed: {e}");
                return;
            }
            for round in 0..rounds {
                eprintln!("[selfevolve] round {round} starting");
                let c = cfg.clone();
                let res = tokio::task::spawn_blocking(move || selfevolve::run_selftest(&c)).await;
                match res {
                    Ok(Ok(v)) => {
                        eprintln!("[selfevolve] round {round} ok: {}", v);
                        selfevolve::set_status(serde_json::json!({ "running": false, "ok": true, "round": round, "result": v }));
                    }
                    Ok(Err(e)) => {
                        eprintln!("[selfevolve] round {round} failed: {e}");
                        selfevolve::set_status(serde_json::json!({ "running": false, "ok": false, "round": round, "error": e }));
                    }
                    Err(e) => {
                        eprintln!("[selfevolve] round {round} join error: {e}");
                    }
                }
            }
        });
    }

    // 只在显式 --lazy-boot 时才启用后台逐个热挂；默认全量一次加载，不跑二次挂载。
    if cli.fast_boot && cli.attach_url.is_none() {
        let lazy_paths = Arc::new(paths.clone());
        let lazy_host = host.clone();
        tokio::spawn(async move {
            lazy::background_attach(lazy_paths, lazy_host).await;
        });
    }

    if !cli.no_window {
        // Prefer an explicit app browser (Edge/Chrome --app) to match original desktop window.
        if let Some(browser) = tray::find_app_browser() {
            let u = main_url.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(400)).await;
                let _ = std::process::Command::new(browser)
                    .arg(format!("--app={u}"))
                    .arg("--window-size=1440,940")
                    .arg("--new-window")
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .spawn();
            });
        } else {
            let u = main_url.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(500)).await;
                tray::open_in_app_window(&u);
            });
        }
    }

    // Background lifecycle controller: Ctrl-C / --run-secs / exit-signal file triggers clean host shutdown.
    let h_ctrl = host.clone();
    let run_secs = cli.run_secs;
    let exit_sig_path = paths.state_dir.join("rust-shell-exit");
    let _ = std::fs::remove_file(&exit_sig_path);
    let exit_sig_for_task = exit_sig_path.clone();
    tokio::spawn(async move {
        if let Some(secs) = run_secs {
            tokio::time::sleep(Duration::from_secs(secs)).await;
        } else {
            let ctrl = tokio::signal::ctrl_c();
            tokio::pin!(ctrl);
            loop {
                tokio::select! {
                    _ = &mut ctrl => break,
                    _ = tokio::time::sleep(Duration::from_millis(400)) => {
                        if exit_sig_for_task.is_file() { break; }
                    }
                }
            }
        }
        h_ctrl.request_shutdown();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        std::process::exit(0);
    });

    if !cli.no_tray {
        let h_restart = host.clone();
        let u_open = main_url.clone();
        let u_shell = shell_url.clone();
        let u_restart = main_url.clone();
        let sig_tray = exit_sig_path.clone();
        tokio::task::spawn_blocking(move || {
            tray::run_tray(
                move || tray::open_in_app_window(&u_open),
                move || tray::open_in_app_window(&u_shell),
                move || {
                    h_restart.request_restart();
                    tray::open_in_app_window(&u_restart);
                },
                move || {
                    let _ = std::fs::write(&sig_tray, "exit");
                    std::process::exit(0);
                },
            );
        });
    }

    let _ = server_task.await;
}
