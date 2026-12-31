# 自动化脚本（automation）

| 脚本 | 位置 | 作用 |
|---|---|---|
| 启动便携版 | `03-Distribution/portable/start-rust-dsh.bat` | 启动 `DSH-Rust/DSH-Rust.exe` |
| 一键 bootstrap | `03-Distribution/bootstrap.ps1` | 新机器统一入口：调用 `install-new-machine.ps1` + `install-runtime-seed.ps1`，末了启动 DSH；`-CheckOnly` 只检查 |
| 运行时 seed | `03-Distribution/installer/install-runtime-seed.ps1` | 把 `04-Operations/dsh-home-seed` 播种到 `%APPDATA%\DeepSeekHarnessRust\dsh-home`（插件、profile、node_modules 联接、rea-agents、内核提示词）；`start-rust-dsh.bat` 首次启动自动调用 |
| 换机安装 | `03-Distribution/installer/install-new-machine.ps1` | 新机器一键恢复：检测/安装工具链、更新用户 PATH、克隆第三方源码、`npm install`、`cargo build --release`、复制便携 node、重建目录联接；幂等，支持 `-CheckOnly` / `-Proxy` / `-Skip*` / `-Deploy`；说明见 `01-Development/docs/new-machine-checklist.md` |
| 红队蜂群克隆 | `03-Distribution/portable/install-redteam-swarm.ps1` | 按 `swarm.manifest.json` 浅克隆 21 个项目到 `01-Development/source/swarm/<id>`；支持 `-Squad` / `-Only` / `-DryRun`；幂等 |
| harness2 脚本 | `01-Development/source/dsh-harness-rs/harness2/scripts/` | `run_jobbench.sh`、`run_lab.sh`、`run_workbuddy.sh`、`check_setup.py`、`check_provenance.py`、`split_tasks.py`（bash / python） |
| 自检 | `src/self_test.rs`（`cargo test`） | 隔离沙盒端到端自检（mock Host / mock 前端） |
| 构建 | 见 `03-Distribution/installer/README.md` | `cargo build --release` |

> 约定：新增自动化脚本放这里并登记；涉及密钥的脚本只从环境变量读取。
