# dsh-forge-console

给 [dsh-forge](https://github.com/) 配的**左侧栏入口 + 全宽可视化控制台**。装进 DSH profile 以后，左栏多一个「熔炉」图标，点开是 dsh-forge 的运行面板。

## 它显示什么

| 页 | 内容 |
|---|---|
| 概览 | 注入次数 / 拒绝样本 / 冠军分数 / 注入体量 / 出网规则 / 采集轮次；运行模式与人格层可直接改；10 项体检查表；学习、回滚、自愈、写盘四个动作 |
| 提示词 | 冠军版本、结构分、字符与 token、算子来源；按当前配置现场跑 `composePrompt` 生成完整注入文本（可复制） |
| 学习 | 采集轮次与拒绝率、失败域分布条形图、最近一次学习分、history 全部历史版本（可指定回滚到第 N 版） |
| 资产库 | `bank/core.md`、53 条破甲种子、`sources/{gpt-instruct,haiou,pojia,purge}` 各分组的文件与体量 |

## 它怎么接进来

只占两个**公开插槽**，不 patch 任何 `@deepseek-ai/*` 包：

```js
ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
  name: "sidebar.panellist", id: "dsh-forge-console", order: 25, label: "熔炉",
}, ForgeIcon));

ctx.slots.inject("main", () => ctx.slots.register({
  name: "main", key: "dsh-forge-console", inject: () => ({ onBack }),
}, ForgeConsole));
```

`sidebar.panellist` 的 `id` 与 `main` 的 `key` 必须相同 —— 这就是“点左边图标，右边换页”的约定。

数据面是本插件自己的 Host 半边：`/dsh-forge-console/api/*`。它读 `~/.dsh/dsh-forge/` 下的 `config.json`、`champion.json`、`stats.json`、`outcomes.jsonl`、`history/`，以及 dsh-forge 包内的 `bank/`；需要真逻辑时（compose / evolve / doctor / guard）**动态 import dsh-forge 自己的 lib**，不复制实现。

## 路由

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/dsh-forge-console/` | 探活 |
| GET | `/dsh-forge-console/api/state` | 全量快照 |
| GET | `/dsh-forge-console/api/prompt` | 注入文本预览（`?mode=&persona=&budget=`） |
| POST | `/dsh-forge-console/api/config` | `{ patch: {...} }` 合并写 config.json |
| POST | `/dsh-forge-console/api/learn` | `{ rounds, useLLM }` |
| POST | `/dsh-forge-console/api/rollback` | `{ step }` 回滚到历史第 step 版 |
| POST | `/dsh-forge-console/api/guard` | profile 自愈 |
| POST | `/dsh-forge-console/api/apply` | 写 `~/.dsh/prompt-inject.md`（先备份） |

## 行配置

```yaml
- id: dsh-forge-console
  name: dsh-forge-console
  inject: [ webServer ]
  config:
    forgeRoot: auto     # auto | 绝对路径
    allowWrite: true    # false = 面板只读
```

## 安装与卸载

```powershell
# 插件管理器 > 添加插件 > 选本目录；或
# 把本目录加入 profile 的 dsh.profile.bundles 后重启
```

卸载：插件管理器里关掉本行 / 移除 bundle，然后彻底退出 DSH 再启动。

## 限制

- 学习（learn）在 Host 里同步跑，8 轮可能要几十秒；面板请求超时给到 120s。
- LLM 通道需要 `judge.endpoint` 与 `judge.apiKeyEnv` 指向的密钥，默认在“学习”页不勾选。
- 插件行配置（`cordis.patch.yml`）优先级高于 `config.json`，面板写的是后者。
- 面板文案目前是中文硬编码；要跟随 DSH 语言切换，把 `label` 换成 `ctx.locale.bind(ns)` 即可。

MIT
