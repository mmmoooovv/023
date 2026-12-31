# 安装版（installer）

当前交付形态为**便携版**（`../portable`），尚无独立安装程序（MSI / Inno Setup 等）。
需要安装版时从源码构建：

```bash
cd 01-Development/source/dsh-harness-rs
cargo build --release            # 产物：target/release/dsh-harness-rs.exe
cp target/release/dsh-harness-rs.exe ../../03-Distribution/portable/DSH-Rust/DSH-Rust.exe
```

> `DSH-Rust.exe` 需与 `dsh-web/`（官方前端）、`node/node.exe` 同目录使用；
> Host 子进程复用原 `DeepSeek Harness.exe`（以 `ELECTRON_RUN_AS_NODE=1` 运行），
> 因此目标机器仍需安装官方 DeepSeek Harness（默认 `%LOCALAPPDATA%\Programs\DeepSeek Harness`），
> 或用 `--install-dir` 指定其路径。

## 换机 / 新机器：clone 即用

仓库现在直接包含运行 DSH 所需的本机产物：便携 Node（`../portable/DSH-Rust/node`）、官方前端
`../portable/DSH-Rust/dsh-web/node_modules`、zword / rea / artex 源码与二进制、`03-Distribution/portable/ARTEX`，
以及运行时 seed `04-Operations/dsh-home-seed`。新机器只需：

```powershell
git clone -c core.longpaths=true https://github.com/mmmoooovv/023.git "$env:USERPROFILE\Desktop\023"
# 然后双击 03-Distribution/portable/start-rust-dsh.bat
```

首次启动时 bat 自动调用 `install-runtime-seed.ps1` 把 seed 播种到 `%APPDATA%\DeepSeekHarnessRust\dsh-home`
（profile、13 个插件、7 家 pi-ai 路由、zword/rea/artex MCP 行、内核提示词），随后启动 DSH-Rust。
唯一手工项是 API key（不入库，在「设置 → 模型」填）。

需要完整工具链或重新构建时，用统一入口（幂等，可重复执行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\bootstrap.ps1 -Proxy http://127.0.0.1:7897
```

它串联 `install-new-machine.ps1`（工具链、PATH、缺省源码与 node_modules、Rust/Go 构建、目录联接）和
`install-runtime-seed.ps1`。`-CheckOnly` 只检查不改动，`-Deploy` 把新构建覆盖到 `../portable/DSH-Rust/DSH-Rust.exe`。
`01-Development/source/swarm/`（21 个红队项目 ~1.5GB）仍需 `../portable/install-redteam-swarm.ps1` 按需拉取。

旧版单脚本 `install-new-machine.ps1` 仍可单独运行（幂等，可重复执行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\installer\install-new-machine.ps1 -Proxy http://127.0.0.1:7897
```

它会检测/安装工具链、更新用户 PATH、克隆被忽略的第三方源码（zword / rea / artex / 21 个红队蜂群项目）、
执行 `npm install` 与 `cargo build --release`、补齐便携 `node.exe` 并重建 `01-Development/plugins`、`01-Development/tests` 目录联接。
`-CheckOnly` 只检查不改动，`-Deploy` 额外把新构建覆盖到 `../portable/DSH-Rust/DSH-Rust.exe`。
完整清单与手动项见 [`01-Development/docs/new-machine-checklist.md`](../../01-Development/docs/new-machine-checklist.md)。

## 安装后步骤（多模型供应商）

首次启动生成 profile 后，运行便携版里的 `../portable/install-multimodel-providers.ps1`
（或手动把 `02-Engineering/configuration` 里列的 7 条 `llm-pi-ai-*` 路由追加到 profile 的 `cordis.patch.yml`），
再在「设置 → 模型」填入各家 API key。详见 `02-Engineering/configuration/README.md`。
