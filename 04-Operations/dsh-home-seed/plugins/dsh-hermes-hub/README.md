# dsh-hermes-hub — Hermes × Codex 模块中枢（v2「脱钩」）

给 DeepSeek Harness（DSH）补一块可视化面板：左侧栏「模块中枢」，点开是全宽操作台。

v2 的核心变化：**Hermes 的六个模块不再依赖 `hermes.exe`，改成读写插件自己的 SQLite**
（`~/.dsh/storages/dsh-hermes-hub/hub.db`）。Hermes 的数据只在「导入」时读一次，
导入之后把 Hermes 删掉，看板 / 定时 / 会话 / 技能 / 系统这些卡片照常工作。
Codex 侧新增「Codex 数据库」模块，直接读 `~/.codex/*.sqlite`，不需要 codex 二进制。

> 截图：`docs/screenshots/`

## 两种后端，一个面板

Hermes 模块页顶部有个开关：

| 后端 | 数据在哪 | 需要什么 | 适合 |
| --- | --- | --- | --- |
| **独立存储**（默认） | 插件自己的 `hub.db` | 只要 DSH（`node:sqlite`，Electron 44 自带） | 长期用、不想被 Hermes 安装状态绑架 |
| **本机 Hermes** | Hermes 自己的 `state.db` / `kanban.db` / `cron` | `hermes.exe` 在，且网关在跑 | 想用它的模型、发消息、跑 `-z` |

「独立存储」下每个模块都有「从 Hermes 导入」按钮，概览页还有「一键导入 Hermes 数据」。
导入是幂等的，重复点不会重复插行。

### 哪些真能脱钩

| 模块 | 独立存储 | 说明 |
| --- | --- | --- |
| 任务看板 | ✅ 完全独立 | 建/完成/评论/统计/查详情，全在 hub.db |
| 定时任务 | ✅ 完全独立 | 自解析 `30m` / `every 2h` / `daily 09:00` / 5 段 cron；到点由面板调度器记账 |
| 会话存档 | ✅ 完全独立 | 导入后能列、搜（中文 LIKE）、看详情、导出 JSONL、置顶 |
| 技能生态 | ✅ 完全独立 | 扫 `~/.hermes/skills`、`~/.claude/skills`、`~/.codex/skills`、`~/.dsh/skills`，建索引、搜索、看正文 |
| 系统 / 审批 / 备份 | ✅ 完全独立 | 审批白名单、设置、体检、备份到 `exports/` |
| 消息网关 | ❌ 只能桥接 | 要的是常驻进程 + 平台凭据，不是数据 |
| 派活 `-z` | ❌ 只能桥接 | 要的是一个会跑模型的执行体 |
| 诊断观测 | ⚠️ 部分 | `system.diagnostics` 给本地面板体检；`hermes status/doctor` 仍需 CLI |

## 数据与表

`hub.db`（WAL，`busy_timeout` 4s）里的表：

`tasks` `task_comments` `task_runs` `cron_jobs` `cron_runs` `sessions` `messages`
`skills` `approvals` `kv`

导入幂等键：任务/会话用 `id = 'hermes:<原id>'` + `ON CONFLICT DO UPDATE`（保留本地
pinned / 完成状态），评论与消息用 `external_id` 去重。导入时间记在 `kv` 的
`import.hermes.<模块>`，面板会显示。

## 原生动作

```
native.kanban.list / stats / create / complete / comment / show / reopen
native.cron.list / create / run / toggle / remove / runs / status
native.sessions.list / stats / search / detail / export / pin / remove / importInfo
native.skills.scan / list / search / inspect / toggle / stats
native.system.status / settings / setSetting / approvals / addApproval / removeApproval / checkApproval / backup / diagnostics
native.codex.threads / history / turns / goals / logs / dbInfo
```

全部是白名单动作 + 字段校验，`/api/native/run` 只接受这些 id。

## Codex 侧

11 张卡不变（执行 / 会话恢复 / 审批沙箱 / apply_patch / AGENTS.md / exec / MCP / 模型 /
用量 / 斜杠命令 / 配置），新增第 12 张「Codex 数据库」：

- `state_5.sqlite` → threads
- `thread_history_1.sqlite` → thread_items（消息）/ thread_turns
- `goals_1.sqlite` → thread_goals
- `logs_2.sqlite` → logs（2 万行量级，带 LIMIT）

全部 `readOnly` 打开，缺库缺表优雅降级。列名靠 `PRAGMA table_info` 探测，不硬编码。

## 安装 / 卸载

插件目录：`C:\Users\11\.dsh\plugins\dsh-hermes-hub`，已链接进
`~/.dsh/profiles/desktop/node_modules` 并写进该 profile 的 `dependencies` 与
`dsh.profile.bundles`。改代码后**重启 DSH**（客户端 bundle 在启动时快照）。

卸载：从 `bundles` 和 `dependencies` 各删一项、删链接、重启。
`~/.dsh/storages/dsh-hermes-hub/` 是你的数据，卸载前先跑一次「备份」。

## 能力矩阵

26 项对比（面板「能力矩阵」页同源）：DSH 缺失 11、部分覆盖 11、对等 3、DSH 更强 1。
缺的 11 项里，看板 / 急停 / 审批挖掘 / 备份 / webhook 已能在面板里补（独立存储或桥接），
密钥出口安全、多终端后端、LSP、Computer Use、Worktree 回收属于架构型缺口，只标注不做假按钮。

## API

```
GET  /dsh-hermes-hub/api/modules         矩阵 + 模块卡 + 桥接动作目录
GET  /dsh-hermes-hub/api/overview        Hermes 版本 + Codex 概览
GET  /dsh-hermes-hub/api/hermes/stats    桥接模式的计数
POST /dsh-hermes-hub/api/hermes/run      {action, input} → hermes.exe
GET  /dsh-hermes-hub/api/native          原生动作目录 + 库统计 + 导入时间
GET  /dsh-hermes-hub/api/native/stats    各表行数
POST /dsh-hermes-hub/api/native/run      {action, input} → hub.db
POST /dsh-hermes-hub/api/native/import   {module|'all'} → 从 Hermes 导入
GET  /dsh-hermes-hub/api/codex/*         会话 / 配置 / MCP / 用量 / 斜杠 / run-info
POST /dsh-hermes-hub/api/codex/patch|exec|slash|config|mcp
```

## 测试

```bash
NODE="C:\Users\11\.workbuddy\binaries\node\versions\22.22.2-6\node.exe"

$NODE test/smoke.mjs           # 桥接路由 + 真实 hermes 只读 + 补丁引擎
$NODE test/client-render.mjs   # 面板 SSR 渲染（含两种后端）
$NODE test/native-routes.mjs   # 原生路由联调（独立数据目录 + 假 Hermes 库）
$NODE test/native-kanban.mjs   # 各模块单测（自带 fixture，不碰真实数据）
$NODE test/native-cron.mjs
$NODE test/native-sessions.mjs
$NODE test/native-skills.mjs
$NODE test/native-system.mjs
$NODE test/native-codex.mjs
```

真机（需要以 `--remote-debugging-port=9222` 启动 DSH 才跑）：
`cdp-probe / cdp-logs / cdp-flow / cdp-flow2 / cdp-flow3`。

## 结构

```
dsh-hermes-hub/
├── index.js              Host：一条前缀路由，桥接 + 原生两套动作
├── lib/cli.js            spawn 封装（超时/截断/UTF-8）
├── lib/hermes.js         桥接动作白名单（hermes.exe argv）
├── lib/codex.js          Codex 文件层：config.toml / rollout / AGENTS / exec / 斜杠
├── lib/patch.js          apply_patch 解析与应用（含 dry-run）
├── lib/matrix.js         26 行能力矩阵 + 模块卡定义
├── lib/native/
│   ├── db.js             共享 SQLite 层（自有库 + 外部只读句柄）
│   ├── paths.js          数据目录 / Hermes home / Codex home
│   ├── index.js          原生模块注册表 + 导入编排 + 调度器生命周期
│   ├── kanban.js  cron.js  sessions.js  skills.js  system.js  codex-db.js
├── client.js             四个页签 + 侧栏图标 + 样式
├── docs/NATIVE-CONTRACT.md  原生模块施工契约
└── test/                 10 套测试 + CDP 脚本 + 截图
```

## 已知边界

- **网关 / 派活**永远只能桥接：它们要的是进程与平台凭据，不是数据库。
- 定时器的动作是**记账**：到点写一条 `due` 记录并推进 `next_run_at`；真正执行提示词需要执行体（Hermes 网关或未来的 DSH 任务队列）。
- 备份是**复制**不是打包：`exports/backup-<时间>/`，单文件 >50MB 跳过并在报告里列出。
- 写 Hermes 的库是**不做**的：所有外部库都是 `readOnly`，只读不写，绝不会把 Hermes 的数据改坏。
- 面板只能选动作 + 填字段：argv 由 Host 固定模板拼装，SQL 全参数化。
