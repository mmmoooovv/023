# Muse 桌面端逆向分析报告（→ Muse 本地版重写依据）

- 分析日期：2026-12-31
- 样本：`Facebook.Muse_7.19.0.0_x64__8xx8rvfyw5nnt`（`C:\Program Files\WindowsApps\...`），安装器 `C:\Users\h2\Downloads\Muse from Meta Installer.exe`
- 工具：023 内 `zword`（`01-Development/source/zword/bin/zword.exe`）+ `strings` / PowerShell Appx 查询
- 目的：弄清 Meta Muse 的登录与后端依赖，为「Muse 本地版」独立重写提供依据（不复制其代码与资源）

## 1. 包与运行形态

| 项 | 结论 |
|---|---|
| 身份 | `Facebook.Muse`，Publisher `CN=6E08453F-...`，版本 `7.19.0.0`，x64，Store 签名 |
| 类型 | MSIX/Appx 包，入口 `Muse.Root.exe`（`Windows.FullTrustApplication`） |
| UI 技术 | WinUI 3（`Microsoft.WinUI.dll`）+ WebView2 宿主；界面主体是 `Embed\hatch\index.html`（47.8 MB 单文件 React/Endo 包，1022 个 endo-chunk，i18n 21 MB / 46 种语言） |
| 运行时 | .NET 10 自包含（`coreclr.dll`、`hostfxr.dll`），`Muse.*.dll` 为 IL 程序集 |
| 能力声明 | `internetClient`、`runFullTrust`、`unvirtualizedResources`、日历/联系人、麦克风/摄像头/位置 |
| 协议 | 自定义协议 `hatch://`（连接器 OAuth 回调）；StartupTask；Toast 通知 COM 激活 |
| 安装器 | `Muse from Meta Installer.exe` 是 .NET 安装引导程序（`InstallProductAsync` / `GetProductEntitlementAsync`），通过商店 / ProductId 安装 |

## 2. 客户端组件（zword inspect 统计）

| 程序集 | 方法数 | 职责（据字符串与命名） |
|---|---:|---|
| `Muse.Core.dll` | 22 482 | WebView 桥、本地工具（浏览器控制、文件访问、日历/联系人、通知、代理 prompt） |
| `Muse.Auth.dll` | 18 186 | Meta 账号登录、WebView 登录窗、token 校验、passkey / 一次性登录 |
| `Muse.Root.dll` | 9 288 | 主壳、窗口、托盘、启动项、`hatch://` 路由、登录窗口 XAML |
| `Muse.Automation.dll` | 3 262 | UI 自动化 / 输入控制 |
| `Muse.Node.Abstractions.dll` | 2 037 | 运行时节点抽象 |
| `Muse.ChromeHost.exe` / `Muse.FileWorker.exe` / `sandbox.exe` | — | Chrome 宿主（`MuseChromeHost.exe` 执行别名）、文件工作进程、CVM 沙箱进程 |

PDB 路径（未剥离符号路径字符串）：
`D:\full-fbsource\xplat\hatch\windows\src\Muse.Root\obj\x64\Release\net10.0-windows...`、
`...\Muse.Auth\...`、`...\Muse.Core\...`、`...\Muse.Automation\...`、`...\Muse.Node.Abstractions\...`

## 3. 登录链路（需要「去掉」的部分）

从 `Muse.Auth.dll` / `Muse.Root.dll` 的字符串提取：

- 页面 origin 限定：`https://muse.ai`、`https://auth.meta.com`（注入脚本只在这两个 origin 生效）
- 登录接口：`/hatch/auth/login_options`、`/hatch/auth/dbl_login`、`/hatch/verify_oauth_token`
- 登录窗口：`LoginWindow.cs`、`NativeAuthRootView.cs`、`NativeAuthChooserScreens.cs`、`NativeAuthCredentialScreens.cs`
- 登录方式：账号密码、Passkey（`PasskeyLoginEnabled`）、一次性登录（`OneTapLoginEligible`）、2FA（`2fa_login_success` / `2fa_login_failed`）
- 回调：`hatch://frl_login`、`/hatch://checkpokpoints`；401 时提示 `session_invalid; relogin required`
- Token 失效预算：`login budget exhausted` / `re-login already required`

## 4. 后端依赖（重写时全部不连接）

| 域名 | 用途 |
|---|---|
| `muse.ai` | Web 应用本体与 API 网关（`/api/chat/`、`/api/auth/check`、`/api/chat/delete-turn`、`/api/browser/*`、`/api/artifacts`、`/api/checkout/*` 等上百个端点）；`/_windows/chunks/` 动态 chunk |
| `auth.meta.com` / `auth.muse.ai` / `*.od.auth.meta.com` | Meta 账号 OAuth / 登录 WebView |
| `agent.meta.ai` | 设置页、连接器授权（`/connectors/connect/...`） |
| `gateway.meta.ai/ws` | 实时 WebSocket 网关 |
| `shortwave.meta.ai/voyager/v1/asr/duplex` | 语音输入 ASR 流 |
| `accountscenter.meta.com` / `www.meta.com` | 账号中心与帮助页 |

`Embed\hatch\metaconfig.json` 内是发版开关（`hatch_web:*` feature gates），如 `hatch_multi_login_support`、`hatch_web_cvm`（云端虚拟机）、`hatch_wallet_*`、`hatch_subscription_enabled` 等约 100 项，全部依赖官方后端，本地重写不适用。

## 5. 重写决策

官方客户端的所有 AI 能力都在 Meta 云端（含 CVM 云虚拟机、browser lease、订阅计费），所以「去掉登录 + 断开后端」的忠实重写只能是**本地优先客户端**：

| 原 Muse 能力 | Muse 本地版实现 |
|---|---|
| Meta 账号登录（auth.meta.com） | **无登录**：启动即进入，本地账号「本地用户」 |
| muse.ai / agent.meta.ai 后端 | **不连接**：服务端内置域名黑名单（`muse.ai`/`meta.ai`/`meta.com`/`facebook.com` 等），配置这些地址直接拒绝；界面 CSP 限制 `connect-src 'self'` |
| 云端聊天 / 会话同步 | 本地 Node 服务 + `%USERPROFILE%\.muse-local\store.json` 持久化 |
| 云端模型 | 离线内置指令（时间/计算/笔记/文件），或用户自选 Ollama / LM Studio / 任意 OpenAI 兼容端点（服务端统一做地址校验） |
| 云端 agent + 工具调用 | OpenAI 兼容 function calling 循环 + 本地工具：时间、计算、笔记、本地工作区文件读写（限 `workspace` 目录） |
| WinUI 3 + WebView2 + 47MB hatch 前端 | 从零编写的 Node 后端（零依赖）+ 纯原生 HTML/CSS/JS 前端（自研 Markdown 渲染与高亮），Edge `--app` 独立窗口承载 |
| 安装包 | 便携版：`MuseLocal.exe`（C 启动器）+ `app\` 目录 |

## 6. 交付位置

- 源码：`01-Development/source/muse-local/`（`server.mjs`、`public/`、`launcher/launcher.c`）
- 便携版：`03-Distribution/portable/Muse-Local/`（`MuseLocal.exe`、`MuseLocal.cmd`、`app/`、`README.md`）
- 登记：`02-Engineering/plugin-registry/registry.json`（`apps`）、`01-Development/docs/requirements-log.md`
