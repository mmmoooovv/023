# @local/dsh-clashboard — Clash 控制台

DSH 左栏一个入口，**在 DSH 内部完成全部事情**：自己起 mihomo 内核、自己管订阅、自己开系统代理，节点、规则、连接、流量、日志都在面板里看和改。

不需要 Clash Verge 在运行，不需要先去别的窗口打开「外部控制器」，也不需要浏览器或第三方工具配合。Clash Verge 只是**可选**的第二数据源：本机装了就顺便能读它的订阅，没装也不影响任何功能。

---

## 1. 谁在干活

```
DSH 左栏「Clash 控制台」
   │
   ├─ 内核     插件自带的 runtime/mihomo.exe，独立目录 run/、独立端口
   ├─ 配置     订阅在面板里导入 → run/profiles/<id>.yaml → 生成 run/config.yaml
   ├─ 控制     127.0.0.1:<控制器端口>（随机 secret，仅本机回环）
   ├─ 出口     系统代理开关写 HKCU Internet Settings，可一键还原
   └─ 界面     7 个视图，全部走自己的 /dsh-clashboard/api
```

写死的安全边界（都在代码里，不只是文档）：

- `tun.enable: false`、`dns.enable: false` 在内核配置里**强制**关闭 → 不抢路由表、不起独立 DNS。
- 只 kill 自己 spawn 的 pid；不碰 Clash Verge 的内核。
- 端口先探测空闲再用；被占用就顺延，配置里写的是实际值。
- 系统代理写入前先快照原值；停止内核、卸载插件、插件重载都会还原；**插件启动时若发现上次留下的记录且内核没在跑，立刻还原**（崩溃不留断网现场）。

---

## 2. 左栏结构

侧栏新增一行「Clash 控制台」（`order: 30`，排在「三合一」20、「模块中枢」21 之后），点开是全宽面板，左侧 7 个视图：

| # | 视图 | 干什么 |
| --- | --- | --- |
| 1 | 概览 | **内核卡**（启停/重启、版本、端口、运行时长、系统代理开关）、速率折线、累计流量、连接数、规则数、出站模式、**当前出口（含代理链）**、运行环境 |
| 2 | 代理 | 全部代理组（按「入口 → 手动 → 自动 → GLOBAL」排序）、组类型标注、节点延迟、点选切换、组测速、搜索、按延迟排序 |
| 3 | 订阅 | 面板订阅的增删改（URL 拉取 / 粘贴 YAML / 从 Verge 复制）、启用、更新；下方保留 Verge 订阅区 |
| 4 | 连接 | 活跃连接表（主机/规则/代理链/上下行）、过滤、单条关闭、全部关闭 |
| 5 | 规则 | 生效规则表、类型筛选、关键字搜索、条数统计 |
| 6 | 日志 | 内核 `/logs` 流，级别筛选、暂停、清屏；**内核启动即开始收流**，打开就有历史 |
| 7 | 设置 | 面板内核（二进制、数据目录、端口、日志级别、IPv6、启停）、Clash Verge（只读）、面板职责说明 |

样式只用 `--dsw-alias-*` 设计令牌，跟随应用明暗主题；面板走 `main` 槽位，带「返回对话」。

### 2.1 出口与代理链怎么显示

订阅通常是嵌套的：`药娘云™-美国优先`（手动选择）指向 `自动选择`（自动测速），后者再指向具体节点。只显示一个名字，用户根本不知道"我现在选的是哪个"——所以面板把三层都摊开：

- **入口组**由规则反推：统计所有规则的 `proxy` 目标，命中最多的那个组就是流量真正的入口（`16 条规则指向`）。不是 `GLOBAL`，也不是数组里第一个。
- **代理链**逐层解引用 `now`，一直走到真节点：`药娘云™-美国优先 → 自动选择 → 🇯🇵 日本大阪 · HY2`。
- **手动 / 自动**分开对待：`Selector` 可以点，条目可切换；`URLTest / Fallback / LoadBalance` 由内核自己挑，条目一律置灰并写明原因，不给假按钮。
- **嵌套项**标成 `组 · 自动测速` 并附上它自己的当前指向，选中它是把入口组转交给那个子组。

这一套完全在前端算，数据只用控制器本来就返回的 `proxies` 与 `rules`，没有为了显示去改内核。

---

## 3. 功能来源对照

### 3.1 面板自有（原来两个客户端才有、现在 DSH 内补齐）

| 能力 | 位置 | 说明 |
| --- | --- | --- |
| 内核生命周期 | 概览 · 内核卡 / 设置 | 启动、停止、重启；配置变更后自动重启 |
| 订阅导入 | 订阅 | 链接（Host 侧拉取，绕过 CORS）、整份 YAML、从 Verge 复制 |
| 订阅管理 | 订阅 | 启用（重建配置并重启内核）、更新、删除 |
| 系统代理 | 概览 · 内核卡 / 设置 | 写入并还原 `HKCU\…\Internet Settings` |
| 端口与日志级别 | 设置 | 改完自动重启，端口不变不中断 |
| 状态恢复 | 插件加载 | 上次运行过就自动拉起内核 |

### 3.2 Clash Verge 2.5.8（8 条路由）

| Verge 路由 | 面板位置 | 交互与展示 | 决策 |
| --- | --- | --- | --- |
| Home | 概览 | 统计卡 + 折线 + 模式 + 当前节点 | 移植 |
| Proxies | 代理 | 组头显示当前节点，延迟徽章按阈值着色，点击即切 | 移植 |
| Profiles | 订阅 | 面板自己那份可增删改；Verge 那份只读 + 设为当前 | 部分移植 |
| Connections | 连接 | 表 + 过滤 + 单条/全部关闭 | 移植 |
| Rules | 规则 | 表 + 类型筛选 + 搜索 | 移植 |
| Logs | 日志 | `/logs` 流 + 级别筛选 + 暂停 | 移植 |
| Test | — | 站点清单维护成本高、价值低 | 不移植 |
| Settings | 设置 | Verge 侧开关**只读**（避免两边回写互相覆盖） | 降级只读 |

### 3.3 FlClash 0.9.2（19 个视图）

| FlClash 视图 | 面板位置 | 说明 |
| --- | --- | --- |
| `dashboard` / `proxies` / `profiles` / `connections`+`requests` / `logs` | 概览 / 代理 / 订阅 / 连接 / 日志 | 已移植 |
| `dns_queries` | 日志 | 未单列页面，改从日志里看 `dns` 行 |
| `resources`（geo/icon/rule-provider） | — | 未移植：属内核资源更新 |
| `tools` / `theme` / `font_family` / `hotkey` / `access` / `backup_and_restore` / `developer` / `about` / `disclaimer` / `ip_quality` / `editor` / 扫码 | — | 客户端外壳能力：浏览器面板拿不到全局热键、也无法替内核改配置，硬做只会是假按钮 |

两家底层都是 mihomo，暴露同一套 API，所以一个面板同时服务两者：内置内核优先，其次 Verge 控制器，最后 `DSH_CLASHBOARD_CONTROLLER` 指定的地址。

---

## 4. 数据都在哪

```
<插件>/run/                 面板的全部状态（可整个删掉重建）
├── config.yaml             由订阅生成，含 forced off 的 tun/dns
├── engine.json             端口、secret、日志级别、是否应自动恢复
├── profiles.json           订阅清单与当前项
├── profiles/<id>.yaml      订阅原文
├── core.log                内核 stdout/stderr（2 MB 滚动）
├── sysproxy.json           系统代理原值（只在面板写过时存在）
└── cache.db                内核自己的节点选择缓存

<插件>/runtime/mihomo.exe   自带内核（install.mjs 复制进来，58 MB）
```

---

## 5. API

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/dsh-clashboard/api/snapshot` | 引擎、订阅、系统代理、代理组、连接、规则、流量采样、Verge 侧信息 |
| GET | `/dsh-clashboard/api/logs?since=<seq>` | 增量日志 |
| GET | `/dsh-clashboard/api/refresh` | 丢弃 5 s 配置缓存 |
| POST | `/dsh-clashboard/api/action` | 白名单动作 |

动作白名单（其它一律 400）：

```
内核实务  engineStart  engineStop  engineRestart  engineSettings{logLevel,ipv6,mixedPort,controllerPort}
订阅      profileAdd{url,name}  profileImport{text,name}  profileFromVerge
          profileActivate{id}  profileRefresh{id}  profileRemove{id}
系统代理  systemProxy{value}
节点/流量 select{group,name}  delayNode{name}  delayGroup{group}  mode{value}
          closeConnection{id}  closeAll
Verge     setCurrent{uid}  enableController
其它      open{which: run|home|profiles|logs|app|core}
```

---

## 6. 代码分层

```
dsh-clashboard/
├── index.js             Host：路由、动作白名单、装配 engine/profiles/system
├── lib/engine.js        内核生命周期：找二进制、生成配置、起停、就绪探测、日志环形缓冲
├── lib/profiles.js      订阅：Host 侧拉取、格式校验、启用/更新/删除
├── lib/system.js        系统代理：状态、写入、还原（带「是不是我写的」记录）
├── lib/sysproxy.ps1     Windows 注册表读写 + InternetSetOption 刷新
├── lib/controller.js    mihomo 控制器客户端：请求、2 s 流量采样、日志流、动作
├── lib/verge.js         可选：读 Clash Verge 三份配置，带备份的写入
├── lib/yaml.js          YAML 子集解析（块标量、同缩进列表）+ 只改指定键的回写
├── client.js            侧栏图标 + 面板 + 7 个视图
├── install.mjs          写 profile 清单、建联接、复制内核（幂等）
├── preview.html         离线可交互预览（同一份 client.js + 真实抓包 fixture）
└── test/                engine.test.mjs / probe.mjs / render.mjs / dump-fixture.mjs / build-preview.mjs
```

几个踩过的坑，写在这里省得重踩：

1. `verge.yaml` 用块标量存 PAC 脚本（`pac_file_content: |`）。解析器不支持块标量，后面的键会整段丢失。
2. `profiles.yaml` 的 `items:` 列表与父键**同缩进**（合法 YAML）。按「子块一定更深」写解析器会读成空对象。
3. 内核 `/logs` 只有真实代理流量才产出；切模式、测速这类管理请求不写日志。所以要在启动时就把流接上，否则打开日志页是空的。
4. Windows PowerShell 5.1 写 `Set-Content -Encoding UTF8` 带 BOM，Node 侧 `JSON.parse` 会直接抛；读之前要剥 BOM。
5. `.ps1` 存成带 BOM 的 UTF-8，否则 5.1 按 ANSI 解码，中文把引号吃掉、整段语法崩掉。

---

## 7. 安装

```bash
node install.mjs          # 写 desktop profile + 建联接 + 把内核复制到 runtime/
# 重启 DeepSeek Harness
```

`--no-core` 跳过内核复制（此时插件会去 Clash Verge 安装目录或 PATH 找 mihomo）。卸载：删掉 `~/.dsh/profiles/desktop/package.json` 里的依赖与 `dsh.profile.bundles` 条目、删 `node_modules/@local/dsh-clashboard` 联接，重启。

---

## 8. 怎么验证它在 DSH 里真的能用

### 8.1 面板内验（无需任何外部软件）

| 步 | 操作 | 应该看到 |
| --- | --- | --- |
| 1 | 重启 DSH，看左栏 | 出现「Clash 控制台」一行 |
| 2 | 点开 | 概览顶部「内核」卡：状态「未启动」、混合端口与控制器显示默认值、系统代理「未接管」 |
| 3 | 订阅页 → 粘订阅链接 → 添加 | 列表出现该项并标「内核正在使用」；若本机有 Verge，还可点「从 Clash Verge 复制当前订阅」 |
| 4 | 概览 → **▶ 启动内核** | 3–8 秒内变「运行中」，显示 mihomo 版本、实际端口、运行时长 |
| 5 | 代理页 | 出现真实代理组与节点（组数、节点名来自你的订阅） |
| 6 | 点任一节点 | 组头「当前」跟着变，顶部提示已执行 |
| 7 | 概览 → 切「全局 / 直连」 | 模式徽章立即变化，规则命中随之改变 |
| 8 | 概览 → 系统代理「开启」 | 徽章变「指向 127.0.0.1:<端口>」；此时浏览器上网已走该内核 |
| 9 | 连接页 | 刚刷新的网页会在表里出现（主机、规则、代理链、上下行） |
| 10 | 规则页 | 搜 `github` 之类关键字，列表收窄 |
| 11 | 日志页 | 打开就有内容（不是空白），能搜到上面的连接决策行 |
| 12 | 设置 → 改日志级别 | 提示「设置已保存，内核已重启」，回到概览运行时长归零 |
| 13 | 概览 → **停止内核** | 状态回「未启动」，系统代理自动还原（`ProxyEnable` 回到开启前的值） |
| 14 | 关闭并重开 DSH | 上次是运行态则内核自动拉起；上次已停止则保持停止 |

第 8 步之后如果发现系统代理没生效：Chromium 系浏览器通常几秒内跟随，个别程序需要重启；面板已经在写入后调用了 `InternetSetOption` 通知系统刷新。

### 8.2 命令行自检（三套）

```bash
node test/engine.test.mjs    # 全程不启动 Clash Verge：导入订阅→起内核→切节点→测速→系统代理写入/还原→停内核
node test/probe.mjs          # 可选路径：接入外部 mihomo 控制器（起临时内核，端口 17890/17899）
NODE_PATH=<managed-node-workspace>/node_modules node test/render.mjs   # 真 React + jsdom 挂载，逐页点击
node test/build-preview.mjs  # 重新生成 preview.html
```

`engine.test.mjs` 是本轮的关键证据：它在临时目录里跑完整条链路，并断言内核二进制来自**插件的 `runtime/`**（`source === 'bundled'`），而不是 Clash Verge 安装目录。

### 8.3 实测记录（本机：mihomo v1.19.32）

- `engine.test.mjs` 全绿：初始无订阅 → 从 Verge 复制成功 → 导入 YAML → 启动（PID 正常、`source=bundled`）→ 3 组 3 规则、模式 rule → 切节点到「新加坡 03」→ 切 direct 并回 rule → `DIRECT` 测速 56–66 ms → 生成配置里 `tun/dns` 均为 `enable: false`、订阅节点原样保留 → 日志 20 行且含真实决策 → 流量采样 4 点 → 改日志级别自动重启 → 系统代理写入/还原（`ProxyEnable` 回到 0、记录文件删除）→ 停止内核后控制器不可达。
- `render.mjs` 全绿：7 个视图逐个渲染；内核卡显示「数据源：面板内置内核」与运行时长；订阅页「添加」发出 `profileAdd` 并带上链接；设置页有面板内核区与日志级别下拉；内核不可达时给「▶ 启动内核」引导并保留「或接到 Clash Verge」。
- `probe.mjs` 全绿：外部控制器接入路径仍然可用（切节点、模式、测速、清空连接、日志流、URL 编码、动作白名单）。
