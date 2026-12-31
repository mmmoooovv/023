# 换机 / 新机器安装清单（new-machine checklist）

给 023 换一台 Windows 电脑时，GitHub 上的 `mmmoooovv/023` **现已包含**运行 DSH 所需的本机产物：
便携 Node 运行时、官方 `dsh-web` 前端 `node_modules`、zword / rea / artex 的源码与可执行文件，
以及 `04-Operations/dsh-home-seed`（profile、插件、多模型路由、MCP 行、`prompt-inject.md`）。
所以默认路径是 **clone 后双击启动脚本即可**，无需预先跑安装脚本。

- 克隆即用：`git clone -c core.longpaths=true https://github.com/mmmoooovv/023.git` → 双击 `03-Distribution/portable/start-rust-dsh.bat`
  （首次启动自动把 `04-Operations/dsh-home-seed` 播种到 `%APPDATA%\DeepSeekHarnessRust\dsh-home`）
- 仍需工具链/重新构建时：[`03-Distribution/bootstrap.ps1`](../../03-Distribution/bootstrap.ps1)
  （串联 `install-new-machine.ps1` + `install-runtime-seed.ps1`，幂等，支持 `-CheckOnly`）
- 工具链的**版本、安装位置、用户 PATH 顺序**以 [`02-Engineering/environment/README.md`](../../02-Engineering/environment/README.md) 为准。

`.gitignore` 仍排除：`01-Development/source/swarm/`（21 个项目 ~1.5GB，按需用
`install-redteam-swarm.ps1` 拉取）、`target/` 构建缓存、`*.log`、密钥与凭据。

---

## 0. 前提

- Windows 10/11 x64，已安装 **git**（`git --version` 可用）。
- 能访问 GitHub；直连不通时使用本机 Clash 代理 `http://127.0.0.1:7897`（见环境 README「网络代理」一节）。
- 无需管理员权限：所有工具都装到 `%USERPROFILE%\tools`、`%USERPROFILE%\.local\bin`、`%USERPROFILE%\.cargo\bin`。

## 1. 克隆仓库

```powershell
git clone -c core.longpaths=true https://github.com/mmmoooovv/023.git "$env:USERPROFILE\Desktop\023"
cd "$env:USERPROFILE\Desktop\023"
# 直连失败时：
# git -c core.longpaths=true -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 clone https://github.com/mmmoooovv/023.git "$env:USERPROFILE\Desktop\023"
git config --global user.name  "<你的名字>"      # 若未配置
git config --global user.email "<你的邮箱>"
```

## 2. 启动（默认路径：不用跑脚本）

克隆后直接双击 `03-Distribution\portable\start-rust-dsh.bat`。首次启动时 bat 会：

1. 发现 `%APPDATA%\DeepSeekHarnessRust\dsh-home\profiles\dsh\package.json` 不存在；
2. 调用 `03-Distribution\installer\install-runtime-seed.ps1`，把 `04-Operations\dsh-home-seed`
   播种到 dsh-home（插件副本、profile 模板代入本机路径、`node_modules` 联接、rea-agents、内核提示词 `AGENTS.md`）；
3. 拉起 `DSH-Rust.exe`。之后在「设置 → 模型」填写各家 API key 即可。

需要完整工具链 / 重新编译时再用统一入口（幂等，可重复执行）：

```powershell
cd "$env:USERPROFILE\Desktop\023"
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\bootstrap.ps1 -Proxy http://127.0.0.1:7897
```

先只检查、不改动（只读预览）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\installer\install-new-machine.ps1 -CheckOnly
```

脚本按 7 步执行，每一步都会输出 `OK` / `FIXED` / `WARN` / `FAIL` / `SKIP`，末尾汇总；有 `FAIL` 时退出码为 1：

| 步骤 | 做什么 | 对应 `.gitignore` / 仓库外内容 |
|---|---|---|
| 1. Toolchains | 检测 node、npm、gcc、gh、ripgrep、uv、python、cargo、rustc、go；缺失则下载安装到用户目录 | 全部工具链 |
| 2. User PATH | 按环境 README 的顺序把工具目录前置写入用户 PATH（排在 `WindowsApps` 之前） | — |
| 3. Third-party sources | 已入库的 zword / rea / artex 检测存在即跳过；仅 `install-redteam-swarm.ps1` 按需拉 21 个红队蜂群项目到 `source/swarm` | `01-Development/source/swarm/`（仅此项仍在 `.gitignore`） |
| 4. node_modules | `portable/DSH-Rust/dsh-web/node_modules` 已入库，检测存在即跳过；缺失时才 `npm install` | — |
| 5. Rust build | `cargo build --release`（主工程 + zword）；加 `-Deploy` 才把新 exe 拷进 `portable/DSH-Rust/DSH-Rust.exe` | `target/` |
| 6. Portable node | `portable/DSH-Rust/node/` 已入库，检测存在即跳过；缺失时才从系统 Node 复制 | — |
| 7. Junctions | 重建 `01-Development/plugins` 目录联接（指向已入库的 `source/dsh-harness-rs/plugins`）；`tests` 已以实体目录入库 | `01-Development/plugins` |

常用参数：

| 参数 | 作用 |
|---|---|
| `-CheckOnly` | 只检查不改动（适合巡检） |
| `-Proxy <url>` | git / 下载走代理；不传时读取 `HTTPS_PROXY` / `HTTP_PROXY` |
| `-SkipTools` / `-SkipNpm` / `-SkipBuild` / `-SkipSources` / `-SkipJunctions` | 跳过对应步骤 |
| `-Deploy` | 构建后覆盖 `03-Distribution/portable/DSH-Rust/DSH-Rust.exe` |
| `-NodeUrl` `-MinGWUrl` `-GhUrl` `-RgUrl` `-UvUrl` `-GoUrl` `-RustupUrl` | 覆盖下载地址（镜像 / 版本升级时使用） |

## 3. 脚本无法代劳的手动项

| 项目 | 原因 | 做法 |
|---|---|---|
| 官方 DeepSeek Harness | 需要图形安装程序，默认装到 `%LOCALAPPDATA%\Programs\DeepSeek Harness`；Host 子进程复用它的 `DeepSeek Harness.exe` | 从官网下载安装；或启动 `DSH-Rust.exe` 时加 `--install-dir <路径>` |
| 运行时会话数据 | `%APPDATA%\DeepSeekHarnessRust\dsh-home` 的 sessions/storages/dsh-forge 状态不入库 | 首次启动由 seed 自动生成；需要旧会话就把旧机器该目录拷过来 |
| 红队蜂群源码 | `01-Development/source/swarm/`（21 个项目 ~1.5GB）仍在 `.gitignore` | 按需运行 `03-Distribution/portable/install-redteam-swarm.ps1` |
| API key / 凭证 | 不入库 | 启动后在各家「设置 → 模型」里重新填写（`OPENAI_API_KEY` 等，见 `02-Engineering/configuration/README.md`） |
| `gh auth login` | 需要交互式浏览器授权 | 使用 GitHub CLI 前手动执行一次 |
| `artex` 的 PostgreSQL / Docker | 外部服务依赖 | 见 `02-Engineering/environment/README.md`「第三方 AI 渗透平台（ARTEX）」一节 |

## 4. 第三方源码来源

| 目录 | 上游 | 固定版本 | 说明 |
|---|---|---|---|
| `01-Development/source/zword` | `https://github.com/sai2fast/zword.git` | main | Rust 逆向引擎，`cargo build --release` 产出 `zword.exe` / `zword-mcp.exe` |
| `01-Development/source/rea` | `https://github.com/Morluto/Rea.git` | main | Node 工具 `rea-agents 7.1.0`；`third_party/` 子模块按需 `git submodule update --init` |
| `01-Development/source/artex` | `https://github.com/BaaRai/ARTEX.git` | tag `v0.7.3` | Go + Next.js；MCP 二进制需用 Go 构建（见环境 README） |
| `01-Development/source/swarm/<id>` | 21 个项目，清单见 `source/dsh-harness-rs/plugins/dsh-redteam-swarm/swarm.manifest.json` | shallow clone | 由 `03-Distribution/portable/install-redteam-swarm.ps1` 拉取 |

## 5. 验收清单

新开一个终端（让新 PATH 生效），逐条核对：

```powershell
node -v            # v26.15.1
npm -v             # 11.21.3
gcc --version      # 16.2.0 (MinGW-W64 x86_64-ucrt-posix-seh)
gh --version       # 2.108.0
rg --version       # 14.1.1
uv --version       # 0.14.0
python --version   # Python 3.13.18
cargo --version    # 1.101.0
go version         # go1.27.2 windows/amd64
```

- [ ] `powershell -File 03-Distribution\installer\install-new-machine.ps1 -CheckOnly` 的 `FAIL` 为 0
- [ ] `Test-Path 01-Development\plugins\*`、`Test-Path 01-Development\tests\*` 有内容（目录联接生效）
- [ ] `03-Distribution\portable\DSH-Rust\node\node.exe` 存在
- [ ] 构建产物 `01-Development\source\dsh-harness-rs\target\release\dsh-harness-rs.exe` 存在（可选 `-Deploy` 已更新便携版 exe）
- [ ] 双击 `03-Distribution\portable\start-rust-dsh.bat` 能启动，界面正常，模型列表含多模型供应商（需先在设置里填 key）
- [ ] `03-Distribution\integrity\checksums.sha256` 校验：`DSH-Rust.exe`、`dsh-web/package.json`、`start-rust-dsh.bat` 与清单一致；便携版 `node.exe` 若由脚本从系统 Node 复制，哈希会与原始 v24 运行时不同（正常）

## 6. 常见问题

- **`WARN: version mismatch`**：工具已存在但版本与 `02-Engineering/environment/README.md` 不同。多数情况可继续；升级/降级请手动重装或覆盖对应 `-*Url` 参数后重跑脚本。
- **MinGW 解压失败**：脚本用系统自带的 `tar.exe` 解 `.7z`（Windows 10 1803+ 的 bsdtar 支持 7z）。失败时手动安装 WinLibs 16.2.0（UCRT / posix-seh）到 `%USERPROFILE%\tools\mingw64`，确保 `bin\gcc.exe` 存在。
- **目录联接报 `exists as a real directory`**：说明该路径被真实的文件夹占用（不是联接）。脚本不会删除真实目录，请先手动移走它再重跑。
- **npm install 后仍提示 `@deepseek-ai/* is absent`**：这是占位 `package.json` 的已知限制，按第 3 节手动拷贝官方前端 `node_modules`。
- **cargo 构建报找不到 `dlltool` / 链接失败**：确认 `gcc`（MinGW）在 PATH 中，且 Rust 工具链为 `stable-x86_64-pc-windows-gnu`；crates.io 已配置 rsproxy.cn 镜像（`source/dsh-harness-rs/.cargo/config.toml`）。
- **git clone / 下载超时**：确认 Clash 在 `127.0.0.1:7897`，并传 `-Proxy http://127.0.0.1:7897`。

## 7. 相关文档

- 环境与工具链版本：[`02-Engineering/environment/README.md`](../../02-Engineering/environment/README.md)
- 依赖清单与更新方式：[`02-Engineering/dependencies/README.md`](../../02-Engineering/dependencies/README.md)
- 自动化脚本登记：[`02-Engineering/automation/README.md`](../../02-Engineering/automation/README.md)
- 安装/构建说明：[`03-Distribution/installer/README.md`](../../03-Distribution/installer/README.md)
- 便携版说明：[`03-Distribution/portable/README.md`](../../03-Distribution/portable/README.md)
