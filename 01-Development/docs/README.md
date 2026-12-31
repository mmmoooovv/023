# 技术文档索引

文档随源码仓库维护（`01-Development/source/dsh-harness-rs`）：

| 文档 | 说明 |
|---|---|
| `source/dsh-harness-rs/README.md` | 工程总览：原始 Electron 壳分析、Rust 重写架构（src 各模块职责）、协议兼容要点、`dsh-unified-hub` 融合插件设计 |
| `source/dsh-harness-rs/harness2/README.md` | harness2（Python 子工程）说明 |
| `source/dsh-harness-rs/harness2/docs/SETUP.md` | harness2 环境搭建 |
| `source/dsh-harness-rs/harness2/docs/BENCHMARKS.md` | 基准评测说明 |
| `source/dsh-harness-rs/harness2/docs/EXPERIMENTS.md` | 实验记录 |
| `source/dsh-harness-rs/harness2/dependencies/PINNED.md` | harness2 依赖锁定说明 |
| `source/dsh-harness-rs/original/manifest.json` | 重写前基线快照清单（原 App 0.3.0-rc.4，脱敏） |
| `docs/new-machine-checklist.md` | 换机 / 新机器安装清单：工具链、npm install、cargo build、第三方源码、目录联接与手动项 |
| `docs/requirements-log.md` | 按时间记录用户需求与对应改动落位 |
| `docs/muse-re-report.md` | Meta Muse 桌面端逆向分析（登录链路 / 后端域名 / 组件），以及 Muse 本地版重写依据 |
| `docs/redteam-swarm.md` | 红队蜂群：21 个开源红队项目的 4 小队分组、既有资产与越狱/逆向/渗透任务分配 |
| `docs/shenghao-console.md` | 生蚝破甲移植到 DSH 左侧栏：dsh-shenghao-console 插件、Python 侧车架构与实测 |

## 第三方逆向工具仓库

文档随各自仓库维护：

| 文档 | 说明 |
|---|---|
| `source/zword/README.md` | Zword 总览：CLI `zword` + MCP 服务 `zword-mcp`、支持格式、基准数据 |
| `source/zword/docs/quickstart.md` / `quickstart-agents.md` | Zword 快速上手（终端 / Agent 接入） |
| `source/zword/docs/cli-reference.md` | Zword 命令行参考 |
| `source/zword/examples/mcp/` | Zword 接入各客户端的 MCP 配置样例（Claude Code / Cursor / VSCode / pi 等） |
| `source/rea/README.md` | REA 总览：`rea-agents` CLI + MCP 服务器，用 `npx rea-agents setup` 接入 |
| `source/rea/docs/README.md` | REA 文档索引 |

## 第三方 AI 渗透测试平台

| 文档 | 说明 |
|---|---|
| `source/artex/README.md` | ARTEX 0.7.3 总览：自主 AI 渗透测试系统（双图架构、证据链、审批门、模型无关） |
| `source/artex/INSTALL.md` | ARTEX 安装说明（Docker / 预编译二进制 / 源码构建） |
| `source/artex/docs/ARCHITECTURE.md` | 引擎循环、双图与 worker 架构 |
| `source/artex/docs/MCP_SERVER.md` | `artex-mcp-server` MCP 服务：环境变量 `ARTEX_URL` / `ARTEX_TOKEN` 与工具清单 |
| `source/artex/CHANGELOG.md` | ARTEX 版本变更记录（当前 0.7.3） |
| `03-Distribution/portable/ARTEX/README.md` | Windows 预编译发行版说明（`artex.exe` + `start.bat` + `skills/`） |
