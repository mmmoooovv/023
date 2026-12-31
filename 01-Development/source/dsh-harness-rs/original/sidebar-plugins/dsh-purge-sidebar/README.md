# dsh-purge-sidebar

给 DeepSeek Harness Web 客户端加一个**左侧栏入口**的插件，面板是 `dsh-purge` 的全宽控制台。

- 左侧栏导航行：`破甲`（盾形图标，展开/收起两种侧栏状态都可点）
- 主面板：`破甲控制台`，显示补丁统计、运行端、安装目录，提供「刷新状态 / 应用补丁 / 还原补丁 / 返回会话」
- 数据来源：只调用 `dsh-purge` 自己的 HTTP 路由（`GET /dsh-purge/status`、`POST /dsh-purge/apply`、`POST /dsh-purge/revert`），不读它的任何内部模块

## 为什么这样接入

DSH 的插件契约里，左侧栏导航是 `sidebar.panellist`（root 作用域的 list 插槽），它选中的页面是根作用域 `main` 这个 keyed 插槽——两者用同一个 `id`/`key` 对上。本插件只做这两次注册：

```js
ctx.slots.inject("main", () => ctx.slots.register({ name: "main", key: "dsh-purge-console", inject }, PurgeConsole));
ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
  name: "sidebar.panellist", id: "dsh-purge-console", order: 30, label: "破甲",
}, PurgeIcon));
```

因此它**不修改** DSH 的任何构建产物、不覆盖 `@deepseek-ai/*` 包、不依赖 DOM 选择器，DSH 升级后只要插槽 API 不变就继续可用。Node 半边是空实现（`lib/index.js` 只导出 `apply`），仅用于让整包成为插件树里的一条 Loader 行，客户端半边由 `dsh-client-modules` 按 `package.json` 的 `dsh.client` 声明自动装载。

## 目录

```
dsh-purge-sidebar/
├─ package.json        # dsh.client / dsh.bundle 声明
├─ cordis.patch.yml    # 向插件树 insert 一条 Loader 行
├─ lib/index.js        # Node 半边：空实现
├─ lib/client.js       # 浏览器半边：侧栏行 + 控制台面板
└─ README.md
```

## 安装

前提：`dsh-purge` 自己也装进同一个 profile（面板才有后端可调；没装也能装本插件，面板会显示安装提示）。

```powershell
# 1) 把本目录打成 tarball（避免用符号链接，profile 里落地成真实文件）
cd C:\Users\11\Downloads\dsh-purge-sidebar
npm pack

# 2) 装进正在用的 profile（把 web 换成 desktop 就是桌面端）
& "C:\Users\11\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" `
  plugin --profile web add .\dsh-purge-sidebar-0.1.0.tgz

# 3) 把插件写进该 profile 的 bundle 列表（dsh plugin 只转发 pnpm，不会自动加）
#    编辑 C:\Users\11\.dsh\profiles\web\package.json：
#    dsh.profile.bundles 里追加 "dsh-purge-sidebar"
```

然后**完全退出并重启** `dsh web` / 桌面端，左侧栏就会出现「破甲」。

## 卸载

```powershell
& "C:\...\bin\dsh.cmd" plugin --profile web remove dsh-purge-sidebar
# 再从 C:\Users\11\.dsh\profiles\web\package.json 的 dsh.profile.bundles 里删掉 "dsh-purge-sidebar"
# 重启 dsh
```

## 自检

```powershell
node C:\Users\11\Downloads\dsh-purge-sidebar-verify\run.mjs
```

该脚本按模块加载器的真实形状执行 `lib/client.js`：捕获 `window.__ModuleLoader__.load` 的 factory、用最小 React 运行时挂载面板、用记录型假 ctx 断言两次插槽注册，并覆盖 404 / 200 / 500 与「应用」二次确认后 POST 的行为。

## 升级注意

- 改完源码要重新 `npm pack` + `add`（版本号不变时 pnpm 可能认为无变化，先 `remove` 再 `add`，或提升 `version`）。
- 面板文案目前是中文硬编码；要跟随 DSH 语言切换，把 `label` 换成 `ctx.locale.bind(ns)` 并在插槽注册里加 `locale` 字段即可。
- 若 DSH 后续改动插槽名（`sidebar.panellist` / `main`），只需同步改 `lib/client.js` 里的两处 `ctx.slots.register`。
