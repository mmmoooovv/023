# Muse 本地版（Muse-Local）— 便携版

Meta Muse 桌面端的**独立本地重写**：无登录、不连接 muse.ai / meta.ai / meta.com 等官方后端，聊天记录与笔记只保存在本机。

## 启动

双击 **`MuseLocal.exe`**（推荐），或双击 `MuseLocal.cmd`。

- 首次启动自动创建数据目录 `%USERPROFILE%\.muse-local\`（`store.json`、`uploads\`、`workspace\`、`window-profile\`）。
- 使用微软 Edge 的 `--app` 模式打开独立应用窗口（地址 `http://127.0.0.1:38765/`，仅监听本机回环）。
- 需要 Node.js 18+（当前机器已装于 `C:\Users\h2\tools\node\node.exe`，启动器会自动查找 PATH 与常见安装位置）。
- 关闭窗口后本地服务自动退出；重复启动会复用已运行的实例。

## 界面（对照 Muse 桌面端）

左侧图标栏 + 二级列表面板 + 主内容区 + 右侧代理抽屉：

| 模块 | 功能 |
|---|---|
| 对话 | 会话列表、流式对话、Markdown / 代码块复制、文件附件、重新生成、停止生成 |
| 搜索 | 本机全局搜索：对话、消息正文、记忆、空间、目标（Ctrl+K） |
| 动态 | 汇总最近的对话、目标进度、空间更新与记忆 |
| 灵感 | 分类的点子卡片，点一下直接开新对话 |
| 目标 | 添加目标、拆步骤勾选、进度条 ±10% |
| 空间 | 4 个可离线运行的本地小组件：清单 / 便签板 / 习惯追踪 / 记账本，自动保存 |
| 文件 | 浏览、新建、编辑、删除本地工作区与附件文件 |
| 代理面板 | 点头像打开：模型、统计、人格/记忆卡片、记忆增删、安全边界 |

## 不需要登录就能用（离线模式）

| 能力 | 说明 |
|---|---|
| `/帮助` | 查看离线命令 |
| `/时间`、「现在几点」 | 本机时间 |
| `/算 (3+4)*2^3`、「计算 …」 | 本地数学计算 |
| `/记住 内容`、「记住：…」 | 保存本地笔记（`/笔记` 查看） |
| `/文件` | 查看本地工作区 `%USERPROFILE%\.muse-local\workspace\` |

## 接入模型（可选）

左下角 **设置 → 模型**：

- **Ollama**：`http://127.0.0.1:11434/v1`，可点「刷新模型」自动列出已安装模型
- **LM Studio**：`http://127.0.0.1:1234/v1`
- **自定义端点**：任意 OpenAI 兼容地址 + API Key
- 打开「本地工具调用」后，模型可调用：`get_current_time`、`calculate`、`list_workspace_files`、`read_workspace_file`、`write_workspace_file`、`save_note`、`list_notes`

> 服务端内置域名拦截：模型端点若填写 `muse.ai` / `meta.ai` / `meta.com` / `facebook.com` 等 Meta 官方域名会直接被拒绝；界面 CSP 也禁止向外部域名发请求。

## 数据

- 全部数据在 `%USERPROFILE%\.muse-local\`，可整体拷贝备份
- 设置 → 数据与记忆：导出 JSON、导入备份、清空对话、管理记忆笔记
- 清除窗口配置可删除 `%USERPROFILE%\.muse-local\window-profile\`

## 目录

```
Muse-Local/
├── MuseLocal.exe     # C 启动器（无控制台窗口）
├── MuseLocal.cmd     # 备用启动脚本
├── app/
│   ├── server.mjs    # 本地服务（零依赖 Node）
│   ├── package.json
│   └── public/       # 从零重写的前端（index.html / app.js / style.css / logo.svg）
└── README.md
```

源码在 `01-Development/source/muse-local/`，逆向分析见 `01-Development/docs/muse-re-report.md`。

## DSH 桥接（链接 023 的 Rust DeepSeek Harness）

左侧图标栏「DSH 桥接」页面（扳手图标）会自动读取本机 `%APPDATA%\DeepSeekHarnessRust` 的 DSH 运行状态：

- **内核**：读取 profile `AGENTS.md` 的 `<!-- DSH-KERNEL-PROMPT:BEGIN … END -->` 托管块（FORGE CORE，约 21k 字符），开关「对话时注入 DSH 内核」默认开启，接入模型后随 system 指令发送，并附带已装载插件与 MCP 清单
- **插件**：列出 profile `dsh.profile.bundles` 与 `dsh-home/plugins` 里的全部插件（dsh-forge / forge-console / hermes-hub / clashboard / market / archive-viewer / prompt-enhance / session-cleaner / workflow-lite / purge 等）及其启用状态
- **MCP**：列出 `cordis.patch.yml` 里的 MCP 服务（zword / rea / artex）
- 支持「打开 DSH 界面」「刷新状态」「预览内核提示词」；离线命令 `/dsh` 也能查看桥接状态；本地工具 `get_dsh_status` 供模型查询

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
