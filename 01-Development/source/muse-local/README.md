# muse-local — Muse 本地版（源码）

从零重写的 Meta Muse 桌面端替代品：离线优先、无登录、不连接 Meta 后端。

## 技术栈

- `server.mjs`：Node 18+ 零依赖 HTTP 服务 —— 静态文件、JSON API、SSE 流式对话、OpenAI 兼容 provider 代理、本地工具循环、JSON 文件存储
- `public/`：原生 HTML/CSS/ES Module 前端 —— 无构建步骤、无外部依赖；自研 Markdown 渲染与语法高亮
- `launcher/launcher.c`：Windows 启动器（MinGW 编译，`-mwindows -O2 -s`），定位 node 并隐藏启动服务

## 运行

```powershell
cd 01-Development/source/muse-local
node server.mjs --open     # 打开独立应用窗口（Edge --app）
node server.mjs            # 只起服务，浏览器访问 http://127.0.0.1:38765
```

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `MUSE_LOCAL_PORT` | `38765` | 监听端口（仅绑定 `127.0.0.1`） |
| `MUSE_LOCAL_DATA` | `%USERPROFILE%\.muse-local` | 数据目录 |
| `EDGE_EXE` | 自动查找 | Edge 可执行文件路径 |

## 安全边界

- 服务只监听 `127.0.0.1`；前端 CSP `connect-src 'self'`，页面内不会发任何外部请求
- `BLOCKED_HOSTS` 拦截 Meta 官方域名（`muse.ai`、`meta.ai`、`meta.com`、`facebook.com` 等）：保存设置、测试连接、发起对话时都会校验，命中即报错
- 唯一允许的出站请求是用户自己配置的 OpenAI 兼容端点（`/models`、`/chat/completions`）
- 本地工具的文件读写限定在 `数据目录\workspace\` 之内（路径越界拒绝）

## 主要 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/state` | 启动数据：profile、settings、会话摘要、memory、runtime（版本/目录/黑名单） |
| POST | `/api/conversations` | 新建会话 |
| GET/PATCH/DELETE | `/api/conversations/:id` | 读取 / 重命名·置顶·清空 / 删除 |
| POST | `/api/chat` | 发送消息或 `{regenerate:true}`；SSE 事件：`start` `delta` `tool` `error` `done` |
| PUT | `/api/settings` | 保存设置（含模型端点与密钥） |
| POST | `/api/provider/models` · `/api/provider/test` | 拉取模型列表 / 测试连接 |
| GET/POST/DELETE | `/api/memory` | 本地记忆笔记 |
| GET | `/api/export` | 导出全部数据 |
| POST | `/api/import` · `/api/wipe` | 导入备份 / 清空数据 |

## 目录

```
muse-local/
├── server.mjs          # 后端
├── package.json
├── public/
│   ├── index.html
│   ├── app.js          # 前端逻辑（状态、Markdown 渲染、SSE 接收、设置弹窗）
│   ├── style.css
│   └── logo.svg
└── launcher/
    └── launcher.c      # MuseLocal.exe 启动器源码
```

便携版构建（本机命令）：

```powershell
# 拷贝 app 文件
copy server.mjs ..\..\..\03-Distribution\portable\Muse-Local\app\
xcopy public ..\..\..\03-Distribution\portable\Muse-Local\app\public\ /E /Y
# 编译启动器
gcc launcher\launcher.c -o ..\..\..\03-Distribution\portable\Muse-Local\MuseLocal.exe -mwindows -O2 -s
```

## DSH 桥接（可选）

`server.mjs` 会读取本机 `%APPDATA%\DeepSeekHarnessRust\dsh-home`（或 `~/.dsh`）：

- `GET /api/dsh/info`：DSH 运行状态（`rust-shell-port` + `/__desktop/status`）、内核提示词信息、profile 全部插件（bundles + `plugins/`）、MCP 服务
- `GET /api/dsh/kernel`：内核提示词全文（`AGENTS.md` 的 `DSH-KERNEL-PROMPT` 托管块）
- `settings.dsh.useKernel`（默认开启）：`buildMessages()` 把内核提示词 + `[DSH 已装载插件]`/`[DSH MCP 服务]` 清单拼进 system 指令
- 本地工具 `get_dsh_status`、离线命令 `/dsh` 可查询桥接状态

## 本地替代云端能力

| Muse 云端能力 | 本机替代实现 |
|---|---|
| Approvals 审批 | 模型调用 `write_workspace_file` / `save_note` 前在对话里弹出「需要你的批准」卡片（允许/拒绝，90 秒超时表示拒绝），由 `settings.requireApproval` 控制 |
| Scheduled tasks 定时任务 | 左侧「任务与收件箱」：按间隔/每天定时在本地执行一句话任务，自动生成对话并写入收件箱；支持立即运行、启停 |
| Inbox 收件箱 | 任务结果与通知，支持已读/删除/清空/打开对应对话，未读提醒 |
| Voice 语音 | 消息操作「朗读」用系统 TTS（Edge speechSynthesis）本地播报 |
| CVM 浏览器 | 本地工具 `open_url`（默认浏览器打开）与 `fetch_url`（本地抓取网页正文） |
| Connectors 连接器 | 用本地工作区/文件/记忆/DSH 桥接替代外部账号；外部 OAuth 连接器保持不可用并标注 |

## 本机浏览器 / 剪贴板 / 日历 / 语音输入

- **本地浏览器自动化**（替代 CVM）：Edge 无头实例 + DevTools 协议，工具 `browser_navigate` / `browser_read` / `browser_click` / `browser_type` / `browser_screenshot`（存 `workspace/screenshots/`）/ `browser_close`
- **剪贴板连接器**：`clipboard_read` / `clipboard_write`（PowerShell `Get-Clipboard` / `Set-Clipboard`）
- **本地日历**：把 `.ics` 放进工作区，工具 `read_calendar` 解析日程；也可以在日历里读事件
- **语音输入**：输入框麦克风按钮，用浏览器原生 SpeechRecognition（可用性取决于运行环境）
- 设置新增「连接器」页：本机连接器（工作区/附件/记忆/日历/剪贴板/浏览器/DSH）与外部账号（不可用）
