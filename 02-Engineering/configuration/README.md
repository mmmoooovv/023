# 配置规范（configuration）

| 配置 | 位置 | 说明 |
|---|---|---|
| Cargo 源镜像 | `source/dsh-harness-rs/.cargo/config.toml` | crates.io → `sparse+https://rsproxy.cn/index/`，`git-fetch-with-cli = true` |
| 环境变量样例 | `source/dsh-harness-rs/harness2/.env.example` | 复制为 `.env` 本地填写；`.env*` 已被 git 忽略 |
| 插件补丁 | `source/dsh-harness-rs/plugins/dsh-unified-hub/cordis.patch.yml` | 融合插件对侧栏清单的 patch |
| 应用运行时参数 | `DSH-Rust.exe --install-dir <dir> --dsh-home <dir> --profile <name>` | 覆盖 DSH 安装目录 / 数据根（默认 `%USERPROFILE%\.dsh`）/ profile |
| DSH 运行时数据 | `%USERPROFILE%\.dsh\` | `profiles/`、`plugins/`、`AGENTS.md`、`prompt-inject.md`、`managed-prompts/` 等（不在工程目录内） |
| 官方 dsh web 前端 | `portable/DSH-Rust/dsh-web` | 仓库内 `dsh-web` 为相对符号链接，已被 git 忽略 |

约定：密钥类配置（`.credentials.yaml`、`.env`、`*.key`）不入库、不进日志。

## 多模型供应商（pi-ai 路由）

机制：Host 官方 base bundle 已挂载 `@deepseek-ai/dsh-llm-pi-ai`（休眠、无路由），profile 的
`cordis.patch.yml` 用 `@deepseek-ai/dsh-llm-pi-ai/provider` 行逐家添加路由（不重写 Host 的 llm 层）。
已接入 7 家：`openai` / `anthropic` / `google` / `openrouter` / `xai` / `groq` / `moonshotai`。

- 接入位置：运行时 profile `%APPDATA%\DeepSeekHarnessRust\dsh-home\profiles\dsh\cordis.patch.yml`
  底部的 `- insert:` 块（`id: llm-pi-ai-*`）；改前备份为同目录 `cordis.patch.yml.bak-before-multimodel`。
- 新机器/重装：`start-rust-dsh.bat` 首次启动自动用 `04-Operations/dsh-home-seed/profile/cordis.patch.yml`（含 7 条路由）播种；也可单独运行
  `03-Distribution/portable/install-multimodel-providers.ps1`
  （幂等，带时间戳备份，会 POST `/__desktop/restart` 让 Host 重启生效）。
- 密钥：每家通过 `apiKeyEnv` 引用凭据（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、
  `OPENROUTER_API_KEY`、`XAI_API_KEY`、`GROQ_API_KEY`、`MOONSHOT_API_KEY`），经 Host 凭据 seam 解析：
  设置 → 模型 里填入（存进 `dsh-home\.credentials.yaml`，不入库），或设同名系统环境变量。
- 生效条件：Host 重启后 `llm/listProviders` 立刻列出 7 家；某家没配 key 时其模型列表为空
  （`MISSING_CREDENTIAL`），在 设置 → 模型 填好 key 后模型选择器里就会出现该家模型。
- 已核实（2026-12-31，用占位 key 测完即清掉）：7 家目录分别有
  openai 39 / anthropic 18 / google 25 / openrouter 435 / xai 4 / groq 4 / moonshotai 6 个模型。
  当时 `DEEPSEEK_API_KEY` 与 7 家 key 均为未配置状态（所以默认目录为空，需用户自己填 key）。

## 逆向工具 MCP 接入

| 工具 | 源码位置 | 运行形态 | 挂载方式（运行时 profile 的 `cordis.patch.yml`） |
|---|---|---|---|
| zword 0.2.7 | `01-Development/source/zword`（第三方克隆，.gitignore 排除） | Rust，`cargo build --release` 产出 `target/release/zword.exe`、`zword-mcp.exe` | `@deepseek-ai/dsh-mcp-manager/server` 行 `mcp-server-zword`，stdio 直启 `zword-mcp.exe` |
| REA 7.1.0 | `01-Development/source/rea`（第三方克隆，.gitignore 排除） | Node（npm 包 `rea-agents`，Node ≥ 26.12.1） | `mcp-server-rea` 行，`rea-agents mcp` |

改前备份：`cordis.patch.yml.bak-before-zword`。改完重启 Host（`POST /__desktop/restart`）生效。

## ARTEX 渗透平台接入

| 项 | 位置 / 值 |
|---|---|
| 主程序 | `03-Distribution/portable/ARTEX/artex.exe`（0.7.3，Windows amd64） |
| 启动脚本 | `03-Distribution/portable/ARTEX/start.bat`（崩溃自动重启） |
| 配置样例 | `03-Distribution/portable/ARTEX/config.example.json` → 复制为 `config.json`，填 PostgreSQL 连接（默认 `127.0.0.1:5433` / 库 `artex`） |
| 数据库 | PostgreSQL，或用 `ARTEX_PG_DSN` / `ARTEX_PG_*` 环境变量覆盖 |
| 监听地址 | 默认 `127.0.0.1:8787`，可用 `-addr` 参数或 `ARTEX_BIND_ADDR` 调整 |
| 沙箱模式 | 完整隔离需 Docker；无 Docker 时设 `ARTEX_SANDBOX=off` 降级运行 |
| MCP 服务 | `01-Development/source/artex/bin/artex-mcp-server.exe`，stdio，行 `mcp-server-artex` |
| MCP 环境变量 | `ARTEX_URL=http://127.0.0.1:8787`；`ARTEX_TOKEN=<登录 ARTEX 后的操作员 JWT>`（敏感值只放运行时 profile，不入库） |

改前备份：`cordis.patch.yml.bak-before-artex`。改完重启 Host（`POST /__desktop/restart`）生效。
首次使用访问 `http://127.0.0.1:8787/setup`，setup token 在 `artex.exe` 启动日志（stderr）里打印。

## 生蚝破甲侧栏插件（dsh-shenghao-console）

- 插件位置：`01-Development/source/dsh-harness-rs/plugins/dsh-shenghao-console`（联接 `01-Development/plugins/dsh-shenghao-console`）；
  运行时副本 `%APPDATA%\DeepSeekHarnessRust\dsh-home\plugins\dsh-shenghao-console`。
- 注册：profile `package.json` 的 `dependencies` 加 `link:`、`dsh.profile.bundles` 加 `dsh-shenghao-console`，
  `node_modules\dsh-shenghao-console` 联接指向运行时副本；`cordis.patch.yml` 无需手改（bundle 的 patch 自动 insert 一行
  `id: dsh-shenghao-console`，`inject: [webServer]`）。
- 配置项（`cordis.patch.yml` 中该行 `config`）：`appRoot` 默认 `C:/Users/h2/Desktop/shenghao-pojia`（或用 `SHENGHAO_APP_ROOT`），
  `python` 可选（缺省依次尝试 `SHENGHAO_PYTHON`、`python`、`python3`、本机已知路径）。
- 运行时：Host 半按需启动 Python 侧车 `bridge/bridge_server.py`（127.0.0.1 随机端口），复用原桌面版 `ui_bridge.WebApi`；
  Host 路由前缀 `/dsh-shenghao-console`，左侧栏入口「生蚝破甲」独立出现（不在 unified-hub 合并的 6 个 id 里，互不冲突）。
- 安装/刷新：`03-Distribution/portable/install-shenghao-console.ps1`（幂等，改 profile 前自动备份 `package.json.bak-before-shenghao-*`，
  完成后 `POST /__desktop/restart`）。
