# dsh-plugin-archive-viewer

归档对话查看器 — 把 DSH 里**已经归档（从侧栏隐藏）的会话**读回来。

DSH 的「归档」是一次软隐藏：会话离开侧栏，日志、标题、工具调用全都还在磁盘上。
侧栏只有在打开「显示归档」过滤器时才列出归档行，而且点开会被拒绝
（`archivedNotOpenable`）——归档之后实际上没有地方能读回内容。这个插件补上那块。

## 能力

- **侧栏全局面板**：侧栏出现「归档对话」入口，主区域整块面板渲染。
- **列表**：标题、首条用户消息、所属 Workspace/目录、最后活动时间、日志大小，可搜索。
- **正文**：按时间顺序还原用户消息、助手回答和工具调用（工具参数可展开），
  思考过程（reasoning）不混进正文。
- **一键恢复**：行尾按钮直接取消归档，走官方 `ctx.uiWorkspace.unarchiveSession`，
  不自己改索引文件。
- **复制会话 ID**：便于再用别的工具定位。

## 安装

插件目录已经放在 `~/.dsh/plugins/dsh-plugin-archive-viewer/`，装进 profile：

```bash
node install.mjs                  # 默认 desktop profile
node install.mjs --profile=web    # 或装进 web profile
node install.mjs --dry-run        # 只打印计划
node install.mjs --uninstall      # 卸载
```

它会做三件事（等价于 Web UI「插件管理」页的 installBundle）：

1. `profiles/<profile>/node_modules/<name>` 建 junction 指向本目录；
2. `profiles/<profile>/package.json` 的 `dependencies[name] = "link:<abs>"`；
3. 把包名追加进 `dsh.profile.bundles`。

写完后 `patchReload` 会在 2~3 秒内重新组合 profile，刷新页面就能在侧栏看到入口。
没生效就完全退出再打开。

## 自检

```bash
node test/host-logic.mjs
```

只读地跑一遍本机真实数据：多帧 zstd 解压、事件提取、归档索引、会话详情。

Host 路由也可以直接打（端口是当前 GUI 的端口）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/archive-viewer/api/list` | 归档会话列表（`?refresh=1` 跳过 4s 缓存） |
| GET | `/archive-viewer/api/session?id=<id>` | 单个会话的完整消息流 |
| GET | `/archive-viewer/api/state` | 数据根、zstd 可用性 |
| GET | `/archive-viewer/api/diag` | 安装体检：包清单、`client.js`、各 profile 的依赖/软链/bundles 登记 |

> `diag` 是在首版之后补的，需要 Host 进程重启一次才会出现；其余三个路由即装即用。

## 数据来源

| 用途 | 路径 |
| --- | --- |
| 归档集合、Workspace 归属 | `<home>/storages/workspace.json` |
| 标题、cwd、首条输入、token | `<home>/storages/session_projcache/sessions/<id>.json` |
| 会话正文 | `<home>/sessions/<bucket>/<id>/session.v*.jsonl.zstd` |

`<home>` 解析顺序：`$DSH_HOME` → 插件自身路径反推（本目录在 `<home>/plugins/` 下）
→ `~/.dsh` → `~/.dsh-beta`。也可以用 patch 里的 `config.home` 固定成绝对路径。

归档集合优先读当前进程里 `ctx.workspaceRegistry.archivedSessionIds` 的活状态
（刚归档、还没落盘的会话只在它那里），落盘的 `workspace.json` 作为兜底，两者取并集。

## 实现要点

**会话日志是多帧 zstd。** 日志每次落盘追加一帧，整份文件是一串独立帧；只调一次
`zstdDecompressSync` 只会拿到第一帧（正好是那行 `session` 头）。所以按魔数
`28 B5 2F FD` 切开逐帧解，坏帧跳过后继续——这是这个插件最容易踩的坑。

**正文只挑四种事件。** `user/message`、`assistant/message`（仅 `text` 块）、
`tool/call`、`system/message`；`step/*`、`job/*`、`request/*` 是运行时骨架，
`assistant/message` 里的 `reasoning` 是思考过程，读归档的人不需要它们。

**单次上限。** 详情最多 600 条消息、单条 20000 字符、工具参数 1200 字符；
超了会在面板上显示「已截断」而不是把 2 MB 文本塞进浏览器。

**不猜目录编码。** `sessions/<bucket>/` 的 bucket 名是按 cwd 编码的，不同 profile
之间还会变，所以直接扫一层 bucket、用目录名（就是 session id）建索引。

## 边界

- 只读归档索引；唯一的写操作是「恢复」，且复用官方 `uiWorkspace.unarchiveSession`。
- 不删会话、不改标题、不动日志文件。
- 侧栏「显示归档」过滤器是宿主自带功能，与本插件不冲突：插件只是提供了另一个
  能真正把内容读出来的入口。
