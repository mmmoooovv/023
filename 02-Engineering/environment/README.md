# 环境管理（environment）

本机（DESKTOP-L1FLB45，Windows 10 x64）已补齐的工具链（均安装到用户目录，无管理员权限，已写入用户 PATH）：

| 工具 | 版本 | 安装位置 | 用途 |
|---|---|---|---|
| git | 2.56.1 (windows) | `C:\Program Files\Git`（系统已有） | 版本控制 |
| Rust / cargo | rustc 1.101.0 / cargo 1.101.0（`stable-x86_64-pc-windows-gnu`） | `C:\Users\h2\.cargo\bin`（rustup 已有，已补进 PATH） | 构建 `dsh-harness-rs` 与 `zword` |
| gcc (MinGW-w64) | 16.2.0（ucrt, posix-seh, WinLibs） | `C:\Users\h2\tools\mingw64\bin` | GNU 工具链链接器/编译 C 依赖（cargo gnu target 需要） |
| Node.js / npm | v26.15.1（LTS）/ npm 11.21.3 | `C:\Users\h2\tools\node` | 前端 / 插件 / JS 工具 |
| Python | 3.13.18（uv 托管，含 pip 26.3.1） | `C:\Users\h2\AppData\Roaming\uv\python\cpython-3.13.18-windows-x86_64-none`，shim：`C:\Users\h2\.local\bin\python.exe` / `python3.13.exe` | harness2（要求 `>=3.12,<3.14`） |
| uv | 0.14.0 | `C:\Users\h2\.local\bin` | Python 版本 / 依赖管理 |
| gh (GitHub CLI) | 2.108.0 | `C:\Users\h2\tools\gh\bin` | GitHub 操作（需 `gh auth login`） |
| ripgrep | 14.1.1 | `C:\Users\h2\tools\rg` | 代码搜索 |
| Go | go1.27.2 windows/amd64 | `C:\Users\h2\tools\go\go\bin`（zip 解压，未写用户 PATH） | 构建 ARTEX `artex-mcp-server.exe` |

## 用户 PATH（2026-12-31 更新，顺序即优先级）

```
C:\Users\h2\tools\node;C:\Users\h2\tools\mingw64\bin;C:\Users\h2\tools\gh\bin;C:\Users\h2\tools\rg;
C:\Users\h2\.local\bin;C:\Users\h2\.cargo\bin;C:\Users\h2\AppData\Roaming\npm;
C:\Users\h2\AppData\Local\Microsoft\WindowsApps;C:\Users\h2\bin
```

> 说明：把工具目录排在 `WindowsApps` 之前，避免 `python` 被应用商店空壳拦截；`python`/`python3.13` shim 在 `~/.local/bin`。
> 新开终端生效；旧终端需重新打开。

## 未安装 / 按需安装

- Docker Desktop：需要管理员权限 + WSL2 + 重启，未安装（如需使用可后续单独处理）
- Go / Java / .NET：本项目当前不需要，未安装
- 便携版自带 `C:\Users\h2\Desktop\023\03-Distribution\portable\DSH-Rust\node\node.exe`（Node v24 系）用于 Host 子进程，与系统 Node 互不影响

## 常用命令

```powershell
node -v; npm -v; python --version; uv --version; cargo --version; rustc --version; gcc --version; gh --version; rg --version
```

## 第三方逆向工具

- `zword`：在 `01-Development/source/zword` 下 `cargo build --release`，产物 `target/release/zword.exe` 与 `target/release/zword-mcp.exe`（构建目录已 git 忽略）。注意 bash 里 `cargo` 不在 PATH，需用 `C:/Users/h2/.cargo/bin/cargo.exe` 或 PowerShell。
- `rea`：Node 工具（`rea-agents 7.1.0`），按 README 用 `npx rea-agents setup` 接入；`third_party/` 子模块未初始化，暂不需要。

## 第三方 AI 渗透平台（ARTEX）

- 源码：`01-Development/source/artex`（ARTEX 0.7.3，Go + Next.js，AGPL-3.0）。
- 运行版：`03-Distribution/portable/ARTEX`，含 Windows 预编译 `artex.exe`（约 86 MB）、`start.bat`、`skills/`、`wordlists/`。
- 构建 MCP 服务（本次用新装的 Go 工具链）：
  `cd 01-Development/source/artex && /c/Users/h2/tools/go/go/bin/go.exe build -trimpath -o bin/artex-mcp-server.exe ./cmd/artex-mcp-server`
- 运行前置：需要 PostgreSQL（`artex.exe` 唯一外部依赖）和 LLM API；完整隔离执行需 Docker（本机未安装，可用 `ARTEX_SANDBOX=off` 降级）。

## 网络代理（GitHub 克隆）

直连 GitHub 会 reset / timeout（实测 2026-12-31）。本机 Clash 监听 `127.0.0.1:7897`，
克隆 21 个红队蜂群项目前先设代理：

```powershell
$env:HTTPS_PROXY = 'http://127.0.0.1:7897'; $env:HTTP_PROXY = 'http://127.0.0.1:7897'
powershell -ExecutionPolicy Bypass -File 03-Distribution/portable/install-redteam-swarm.ps1
```

## 换机安装（新机器）

换机器时工具链、`node_modules`、Rust `target/`、便携 `node/`、被忽略的第三方源码与目录联接都不在仓库里。
一键恢复：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution/installer/install-new-machine.ps1 -Proxy http://127.0.0.1:7897
```

加 `-CheckOnly` 只检查不改动。脚本按本文的版本与安装位置自动安装缺失工具、写用户 PATH，并补齐仓库外内容；
无法自动完成的手动项（官方 DeepSeek Harness、官方前端 `node_modules`、`%APPDATA%\DeepSeekHarnessRust`、API key 等）见
[`01-Development/docs/new-machine-checklist.md`](../../01-Development/docs/new-machine-checklist.md)。

## 备注

- 首次使用前需 `git config --global user.name/user.email`（若未配置）
- `gh auth login` 需要交互式浏览器授权，未执行
