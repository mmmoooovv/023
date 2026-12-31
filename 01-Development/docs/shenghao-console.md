# 生蚝破甲移植到 DSH 左侧栏（dsh-shenghao-console）

- 插件源码：`01-Development/source/dsh-harness-rs/plugins/dsh-shenghao-console/`（联接 `01-Development/plugins/dsh-shenghao-console`）
- 原桌面应用：`C:/Users/h2/Desktop/shenghao-pojia`（v2.7.1；UI `ui_app.html` + 桥接 `ui_bridge.py` + 核心 `launcher_v2.2.py`）
- 安装脚本：`03-Distribution/portable/install-shenghao-console.ps1`（幂等；写运行时 dsh-home 并重启）

## 架构

```
DSH 侧栏 main 槽位
  └─ client.js iframe ──► GET /dsh-shenghao-console/app/   （ui_app.html + 注入 assets/shim.js）
                                │
                     shim.js: window.pywebview.api.*
                                │ POST /dsh-shenghao-console/api/call
                                ▼
                       index.js（Host 半，webServer prefix 路由）
                                │ 127.0.0.1 HTTP
                                ▼
             bridge/bridge_server.py（Python 侧车）
                                │ import ui_bridge.WebApi
                                ▼
                  生蚝破甲原桌面桥接与 29 端破甲引擎
```

- 原 `ui_app.html` 不改一行；`shim.js` 用 `Proxy` 把任意 `pywebview.api.<method>(...args)` 映射成 `POST /api/call`，
  并用 `EventSource` 订阅 `/api/events`（SSE）执行 `WebApi._emit()` 推送的 `window.__shx.*` 片段。
- 侧车只监听 `127.0.0.1` 随机端口，由 Host 半按需启动、插件卸载时关闭。

## Host 路由

| 路由 | 用途 |
|---|---|
| `GET /dsh-shenghao-console/`、`/app` | 原桌面 UI（注入 shim） |
| `GET /dsh-shenghao-console/assets/shim.js` | PyWebView → HTTP shim |
| `GET /dsh-shenghao-console/api/health` | 插件与侧车状态 |
| `GET /dsh-shenghao-console/api/overview` | 探测结果摘要（已装/已破甲） |
| `POST /dsh-shenghao-console/api/call` | 调用 `WebApi` 方法 |
| `GET /dsh-shenghao-console/api/events` | SSE 事件流 |

## 侧栏入口

- `sidebar.panellist`：`id: dsh-shenghao-console`，`label: 生蚝破甲`，`order: 24`，独立入口（不并入 dsh-unified-hub）。
- `main`：`key: dsh-shenghao-console`，全高 iframe 加载 `/dsh-shenghao-console/app/`。

## 验证（2026-12-31）

- `GET /dsh-shenghao-console/api/health` → `ok:true`，侧车 `running:true`，`appVersion:2.7.1`。
- `GET /dsh-shenghao-console/api/overview` → `targetsTotal:29, installed:5, injected:0`，`installedKeys:[workbuddy, codex, dsh, claude, cursor]`。
- `POST /api/call` `scan_env` → `{"ok":true}`；`/api/events` 实测收到 `window.__shx.env(...)` 推送。
- 无头 Edge 渲染 `/dsh-shenghao-console/app/`：原桌面「破甲工作台」完整显示（29 端列表、5 端已装、判词量化/技能库/说明书/更新与关于标签均可用）。

## 已知差异

- `pick_manual_dir`：桌面版用 PyWebView 文件夹对话框，侧栏版退化为 Python `tkinter.filedialog`（需桌面会话）。
- 其余方法行为与桌面版一致，直接复用原 `ui_bridge.WebApi`。
