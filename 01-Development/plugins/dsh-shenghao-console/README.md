# dsh-shenghao-console

把桌面版「生蚝破甲」（`C:/Users/h2/Desktop/shenghao-pojia`，v2.7.1）移植为 023 DSH 左侧栏的独立入口。

## 结构

```
dsh-shenghao-console/
  index.js              Host 半：挂 /dsh-shenghao-console 路由 + 管理 Python 侧车
  client.js             Browser 半：sidebar.panellist 入口「生蚝破甲」+ main 面板（iframe）
  cordis.patch.yml      bundle patch（insert 一行，inject webServer，config.appRoot）
  assets/shim.js        把 PyWebView 的 window.pywebview.api 映射到 HTTP 侧车
  bridge/bridge_server.py  Python 侧车：包装 ui_bridge.WebApi（JSON-RPC + SSE）
  icon.svg              侧栏图标
```

## 工作原理

1. 原桌面 UI `ui_app.html` **原样**由 Host 半从 `appRoot` 读取并注入 `assets/shim.js` 后返回。
2. `shim.js` 提供 `window.pywebview.api.<method>(...args)` → `POST /dsh-shenghao-console/api/call`，并触发 `pywebviewready`。
3. Host 半在首次请求时启动 Python 侧车 `bridge/bridge_server.py`（监听 `127.0.0.1` 随机端口），
   侧车 import 生蚝破甲自己的 `ui_bridge.WebApi`，把方法调用转发给它，并把 `WebApi._emit()` 的 JS 片段经 SSE 推回页面。
4. 插件卸载/重启时 Host 半关闭侧车。

## Host 路由

| 路由 | 用途 |
|---|---|
| `GET /dsh-shenghao-console/` 或 `/app` | 原桌面 UI（注入 shim） |
| `GET /dsh-shenghao-console/assets/shim.js` | PyWebView → HTTP shim |
| `GET /dsh-shenghao-console/api/health` | 插件与侧车状态 |
| `GET /dsh-shenghao-console/api/overview` | 29 端探测/破甲摘要（已装/已破甲 key 列表） |
| `POST /dsh-shenghao-console/api/call` | `{"method":"<WebApi 方法>","args":[...]}` |
| `GET /dsh-shenghao-console/api/events` | SSE（`_emit` 输出的 JS 片段） |

## 配置

`cordis.patch.yml` 的 `config`：

- `appRoot`：生蚝破甲源码目录，默认 `C:/Users/h2/Desktop/shenghao-pojia`（也可用环境变量 `SHENGHAO_APP_ROOT`）。
- `python`（可选）：Python 可执行文件路径；缺省依次尝试 `SHENGHAO_PYTHON`、`python`、`python3`、本机已知路径。

## 安装 / 更新

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution/portable/install-shenghao-console.ps1
```

脚本幂等：复制插件到 `%APPDATA%\DeepSeekHarnessRust\dsh-home\plugins\dsh-shenghao-console`，
在 profile `package.json` 加 link 依赖与 bundle、建 `node_modules` 联接，然后请求桌面壳重启。

## 差异说明

- 桌面版由 PyWebView 提供的文件夹选择器，在侧栏里改用 Python `tkinter.filedialog`（`pick_manual_dir`）。
- 其余 38 个 `WebApi` 方法行为与桌面版一致。
