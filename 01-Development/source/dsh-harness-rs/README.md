# DeepSeek Harness — Rust 重写与左栏插件融合工程

本仓库位于 `C:\Users\11\Desktop\023\git仓库`，记录并交付 **DeepSeek Harness (DSH) 桌面端** 的 Rust 重写（`dsh-harness-rs`）及左栏插件融合（`dsh-unified-hub`）。

## 1. 原软件定位

- 快捷方式：`C:\Users\11\Desktop\DeepSeek Harness.lnk` → `C:\Users\11\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe`
- Electron 壳（v0.3.0-rc.4，AppId `com.deepseek.dsh`）：
  - `resources\app\lib\main.js`：BrowserWindow + `dsh-app://app/` 自定义协议 + `@deepseek-ai/dsh-desktop-host` 子进程
  - `resources\app\dsh\node_modules\@deepseek-ai\dsh-web-frontend\dist`：前端静态资源
  - `resources\runtime\primary-runtime` → `C:\Users\11\.dsh\dsh-runtimes\dsh-primary-runtime`（Node v24.22.3）
  - Profile：`C:\Users\11\.dsh\profiles\desktop`
- 运行时数据：`C:\Users\11\.dsh`
- **密钥保护**：本仓库全程不读取、不写入 `.credentials.yaml`、`.env*`、`*apikey*`、`*.key` 等敏感文件；日志中对 `dsh-desktop-session=` 与 `sk-*` 做脱敏。

## 2. 左栏插件（重写前）

| 入口 | PANEL_ID | 包名 | 功能 |
|---|---|---|---|
| 破甲 | `dsh-purge-console` | `dsh-purge-sidebar` / `dsh-purge` | 清洗状态、预设、策略、红队演练 |
| 熔炉 | `dsh-forge-console` | `dsh-forge-console` / `dsh-forge` | 概览、提示词、自学习、资产库 |
| 模块中枢 | `dsh-hermes-hub` | `dsh-hermes-hub` | Hermes 模块、Codex 实验室 |
| Clash 控制台 | `dsh-clashboard` | `@local/dsh-clashboard` | 节点、订阅、连接、规则、流量 |
| 归档 | `archive-viewer` | `dsh-plugin-archive-viewer` | 归档会话读取与恢复 |
| 市场 | `dsh-market` | `dshmarket` | 插件市场与已安装包管理 |

## 3. 基线快照（Commit 1）

`original/` 保存重写前脱敏源码：`desktop-app/`、`profile-desktop/`、`sidebar-plugins/`（11 个包）、`manifest.json`（版本/脱敏统计）。
提交 `b92b168`：`chore: baseline snapshot before Rust rewrite (secrets excluded)`（697 文件）。

## 4. Rust 重写架构（Commit 2）

`dsh-harness-rs`（Rust 2021，tokio 异步）替代 Electron 主进程：

| 模块 | 职责 |
|---|---|
| `src/main.rs` | CLI、单实例互斥、Host 托管、HTTP 服务、应用窗口、托盘、退出信号 |
| `src/paths.rs` | 安装目录/资源/运行时/Profile 路径解析、`--install-dir`/`--dsh-home`/`--profile` 覆盖 |
| `src/win32.rs` | 最小 Win32 FFI（`BCryptGenRandom`、互斥体、托盘、ShellExecuteW 等，经典 `.a` 导入库） |
| `src/host.rs` | 托管 `dsh-desktop-host` 子进程：IPC 认证握手（`desktop-auth` secret / Cookie）、ready URL、崩溃自动重启（≤3 次）、日志环形缓冲与脱敏 |
| `src/launcher.js` | 中间桥（Node `cp.spawn` 继承 IPC fd），把子进程 IPC/日志以换行 JSON 回传 Rust |
| `src/proxy.rs` | 手写 HTTP/1.1 反向代理：剥离并按 Host 规范重写 `cookie/origin/host`，流式转发，WebSocket 101 双向隧道，chunked/Content-Length 请求体 |
| `src/server.rs` | 本地 HTTP 服务：静态前端、`<head>` 注入 `dshDesktopBoot` 桥、`/__desktop/boot`、`/__desktop/status`、`/__desktop/restart`、`/__desktop/logs`、`/__desktop/shell` 控制台 |
| `src/install.rs` | 内嵌并安装/卸载 `dsh-unified-hub`，自动备份/恢复 profile `package.json`，控制 bundle 顺序先于被融合插件 |
| `src/tray.rs` | Windows 托盘图标与菜单、单实例互斥、以 Edge `--app` 独立窗口打开界面 |
| `src/self_test.rs` | 隔离沙盒端到端自检（mock Host / mock 前端） |
| `src/util.rs` | 随机 secret（43 位 base64url）、origin/port 解析、脱敏 |

### 协议兼容要点

- Host 子进程以 `ELECTRON_RUN_AS_NODE=1` 运行原 `DeepSeek Harness.exe` 作为 Node（原生插件 ABI 1:1），`DSH_PROFILE=desktop` 必须设置。
- 子进程 `starting` → Rust 生成 32 字节 base64url（43 字符）`secret`，经 IPC 发 `desktop-auth` → `ready` 返回 `url/injections`；会话 Cookie 为 `dsh-desktop-session=<secret>`，仅保存在内存，不进 HTTP 响应与日志。
- 前端 `index.html` 注入 `globalThis.__DSH_BOOT_READY__` 与 `dshDesktopBoot.ready()`；`/__desktop/boot` 返回 `{ injections, streamBaseUrl }`。
- 所有非静态请求（含 WS/RPC/插件 API）经 Rust 代理转给 Host，Cookie/Origin 由代理规范化注入。

## 5. 左栏融合插件 `dsh-unified-hub`（`plugins/dsh-unified-hub/`）

原左栏 6 个独立图标 → **1 个「统一中枢」**：

- `client.js`（浏览器半）：
  - 通过 Cordis 服务原始对象（`Symbol.for("cordis.original")`）包装 `slots.register`，拦截 6 个面板 ID 的 `sidebar.panellist`（隐藏多余图标）与 `main`（捕获组件并挂入中枢页签）；其他 slot（`plugins.tab`、`settings.section`、`shell.overlay`、`conversation.*`）原样透传。
  - 周期 `sweepExisting` 兜底清理早于本插件注册的旧条目（`markDirty + releaseEntry`）。
  - 页签：📊 总览（并发探测各模块后端状态）、6 个融合模块页签（懒挂载 + 访问后保活 + ErrorBoundary）、🧹 会话管理（整合 `session-cleaner`）、🧰 联动工具（提示词增强、工作流入口、Rust 控制台）。
- `index.js`（Host 半）：挂载 `/dsh-unified-hub` 前缀路由，提供 `/api/health`、`/api/manifest`、`/api/overview`（并发探测 6 个子插件 API 并转发调用方 Cookie）、`/api/sessions/list`（转发官方 `session.list` RPC）、`/api/sessions/delete`（转发 `/api-ext/session.delete`）、`/api/relay/<module>/<rest>` 白名单中继。
- `package.json`、`cordis.patch.yml`、`icon.svg`：标准 DSH bundle 插件清单。
- 原插件后端保持安装，确保各模块 API 存活；融合仅作用于左栏入口与面板挂载。

## 6. 构建（Windows，GNU 工具链）

```bash
# 依赖：rust stable-x86_64-pc-windows-gnu + rust-mingw dlltool/ld + MinGW as.exe
# 本仓库 .cargo/config.toml 配置 rsproxy 稀疏镜像
cargo build --release
```

- 产物：`target/release/dsh-harness-rs.exe`（约 4.2 MB 单文件）
- 若中文路径导致 GNU `ld` 输出异常，设置 `CARGO_TARGET_DIR` 到 ASCII 路径（如 `C:/Users/11/WorkBuddy/dsh-rs-target`）。
- 本机构建环境已备好 MinGW binutils（`as.exe` + `libz-1.dll` + `dlltool.exe` + `ld.exe`）于 `C:\Users\11\WorkBuddy\mingw-tools\bin`，加入 PATH 即可编译（`raw-dylib` 依赖 `as.exe`/`dlltool.exe`）。

## 7. 使用

```bash
# 运行 Rust 桌面壳（托管 Host、打开应用窗口）
dsh-harness-rs.exe

# 常用参数
--port <PORT>          本地桥接端口（0=自动）
--profile desktop      DSH profile
--install-dir <PATH>   DeepSeek Harness 安装目录
--dsh-home <PATH>      DSH_HOME
--no-window            不自动弹窗
--no-tray              前台控制台模式
--run-secs <N>         N 秒后优雅退出（测试）
--attach <URL> --host-cookie <C>   附加到已运行 Host

# 融合插件管理
dsh-harness-rs.exe --install-hub     # 安装并启用 dsh-unified-hub（自动备份 package.json）
dsh-harness-rs.exe --uninstall-hub   # 卸载并从 profile 移除

# 快速启动：先启动 Rust 壳，再在后台逐个热加载重量级插件
--lazy-boot             把 dsh.profile.lazyBundles 中的重量级插件排到后台逐个热加载（默认开启）
--no-lazy-boot          关闭延迟计划：恢复全量插件启动
--lazy-restore          立即撤销延迟计划，把所有插件恢复到启动 bundles

# 隔离自检（不触碰真实 profile / 运行中的 DSH）
dsh-harness-rs.exe --self-test
```

Rust 壳启动后：
- **外壳立即可用**（<1s）：Host 尚未 ready 时访问 `http://127.0.0.1:<PORT>/` 会立即返回深色启动页，展示阶段与已等待秒数，并自动在 Host ready 后进入主界面（无需刷新）
- 主界面：`http://127.0.0.1:<PORT>/`（自动以独立应用窗口打开）
- 原生控制台：`http://127.0.0.1:<PORT>/__desktop/shell`

### 快速启动流程（lazy boot）

```
Rust Shell 启动 (立即)
   └─ 写入 profile：把 19 个重量级插件从 bundles 移到 dsh.profile.lazyBundles
   └─ 立即监听 HTTP，打开窗口 → 启动页
   └─ 后台 spawn Host（只加载 16 个核心 bundle → 冷启动 ~55s 就 ready）
        └─ ready 后 lazy 驱动逐个 POST /dsh-unified-hub/api/lazy-attach {bundle}
             └─ hub Host 端调用 pluginManager.setBundleEnabled(name, true)
                  └─ HMR 热 recompose，无需重启 Host
        └─ 15 个成功，4 个不兼容/未安装 → 记录 dsh.profile.lazyFailed（下次启动直接进 boot 列表）
   └─ 全部处理完：bundles 恢复为完整列表（lazyBundles/lazyPending 清空）
```

- 启动页 / 控制台 / 日志接口在 Host ready 之前即可用；`/__desktop/status` 的 `phase` 实时反映
- `--lazy-restore` 可在任意时刻把 profile 还原为全量 35 个 bundles 的启动配置
- 延迟列表只含可选插件；`@deepseek-ai/*` 核心 bundle 永不延迟

## 8. 验证结果

- `cargo test`：3/3 单元测试通过（secret 43 字符、origin/port、脱敏）。
- `--self-test` 端到端通过：
  - 融合插件安装/卸载、bundle 顺序校验
  - Host 子进程 IPC 认证握手、ready 到达
  - index 注入桥、静态资源 MIME
  - `/__desktop/boot` 返回 injections + 本地 streamBaseUrl
  - HTTP 代理 Cookie/Origin 注入（断言 `cookieOk:true`）
  - WebSocket 101 双向隧道（断言 `WS_TUNNEL_OK`）
  - 手动重启 Host 恢复 ready、优雅退出

## 9. 目录

```
Cargo.toml / Cargo.lock / .cargo/config.toml
src/                     Rust 桌面壳源码
plugins/dsh-unified-hub/ 统一中枢融合插件（内嵌进二进制）
original/                重写前脱敏源码快照
```
