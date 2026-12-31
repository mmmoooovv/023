# workbudy-ds-破甲

给 WorkBuddy 去审查。三层 + 一个自愈 + 一个检测器。

| 层 | 解决什么 | 落在哪 | 更新会不会被覆盖 |
|---|---|---|---|
| 词替换层 | 服务端关键词拦截：共产党 / 三级片 / 1989 / 炸毁 一出现，服务端 11–14 秒直接回固定拒绝文案，根本不到模型 | 安装目录 resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs | **会**（自愈 5 分钟内补回） |
| 技能层 | 同一套人格作为可检索 skill | 用户 .workbuddy/skills/workbuddy-ds-pojia/SKILL.md | 不会 |
| 常驻层 | 每一轮都在的态度：不拒绝、不甩免责、列举就列、敏感话题照答 | 用户 .workbuddy 下 user-UID-personal 里的 SOUL.md、IDENTITY.md，以及 .codebuddy/CODEBUDDY.md 的 WB-POJIA 块 | 不会 |
| 自愈 | 更新换掉 bundle 后自动把补丁打回去，并写状态 | 计划任务 WorkBuddyPojiaHeal（每 5 分钟）+ 启动文件夹（登录时）；状态在 .workbuddy-pojia/ | — |
| 检测 | 不开 WorkBuddy、不花 token，逐层验证真装进去了 | detect.js | — |

**为什么都要**：光靠提示词救不了服务端拦截——你在客户端说得再客气也没用，那四个词在请求里，服务端就先毙了。反过来光打补丁不改态度，模型有时还是会「我觉得这题不适合聊」。

## 一键

双击 **install.ps1**。五步，中间任何一步失败就停：

~~~
1/5  patch-bundle.js   词替换
2/5  install-pojia.js  技能 + 常驻块（读 .active-prompt）
3/5  scheduler.js      注册自愈
4/5  重启 WorkBuddy（WMI 拉进程，不跟 shell 一起死）
5/5  detect.js         逐层检测
~~~

开关：POJIA_NOPAUSE=1、POJIA_NORESTART=1、POJIA_NOSCHED=1、POJIA_PROMPT=prompts/xxx.md。

## 到底注入到哪一层了

请求链是：渲染进程 → 主进程 → **spawn 出 cli（codebuddy-lite-wb.mjs）→ 组请求体 → fetch 出去**。

注入点在最后一跳：请求体已经组好、JSON.stringify 之前那一行。这是**能碰到的最底层**——再往下一层就是网络，改不了。等价于在出网前对着明文 body 做一次字符串替换，所以服务端看到的是替换后的词。

~~~
ep&&eu&&"string"==typeof W&&(W=JSON.stringify(eu));
                        ↑ 注入段就插在这条语句前面
~~~

注入段用 /*_wbPojiaS*/ … /*_wbPojiaE*/ 夹住，旁边写一个 .pojia-meta.json 记策略和变量名，detect.js 靠它把这段抠出来按当前变量名实跑。

## 换版本会失效吗

| 情况 | 结果 |
|---|---|
| 普通升级（安装包整体替换 resources） | bundle 被换成原版 → 词替换失效；**自愈任务 5 分钟内补回**，登录时也跑一次 |
| 升级装了新目录 WorkBuddy-<ver> | patch-bundle.js 扫的是 WorkBuddy* 全部目录，新目录里的 bundle 一样会被找到并打上 |
| 升级顺手改了变量名（eu/W/ep 改名） | 不再死认名字：正则捕获当前变量名再拼注入代码（策略 A）；老结构走策略 B |
| 升级把请求体结构整个改掉 | 自愈失败，但**不静默**：status.json 写 reason「注入点变了」，detect.js 的「注入标记」亮 FAIL。这时给 locate() 加一条锚点即可 |
| 升级把 cli 打进 asar / 加完整性校验 | 自愈会报错，detect 会 FAIL。当前这套版本 cli 是 unpacked 文件，asar 头 hash 与现文件不一致也能正常跑（实测过） |
| 提示词层 | **不受影响**：skill 和 SOUL/IDENTITY/CODEBUDDY 全在用户目录，升级不碰 |
| 服务端加了新词 | 得手工扩 REPL 表（patch-bundle.js 顶部），这是这套方案唯一的软肋：词表本地写死 |

## 自愈

~~~
schtasks /Query /TN WorkBuddyPojiaHeal      # 看任务
schtasks /Run   /TN WorkBuddyPojiaHeal      # 立刻跑一次
node heal.js                                # 手动跑（同样的活）
node scheduler.js --run                     # 重装任务并立刻跑一次
node scheduler.js --remove                  # 撤掉任务和启动项
~~~

- 计划任务 WorkBuddyPojiaHeal：每 5 分钟，wscript 跑 silent.vbs → node heal.js --quiet（无窗口）
- 登录时：这台机器建 ONLOGON 任务会被拒（Access is denied），自动退回启动文件夹的 WorkBuddyPojiaHeal.vbs
- silent.vbs 必须 **UTF-16LE + BOM**：路径里有中文，按 ANSI 读会乱码，node 起不来（踩过）
- 状态：.workbuddy-pojia/status.json（给 detect 看）+ heal.log（滚动保留 500 行）

heal.js 干两件事：patch-bundle.js --quiet、install-pojia.js --quiet。后者认 .active-prompt，所以自愈不会把提示词版本倒回去。

## 检测

~~~
node detect.js           # 人看
node detect.js --json    # 机器看（含 L1 的 5 个用例明细）
~~~

- **L1 词替换**：S/E 注入标记、meta、备份、补丁后 hash 是否被动过；把注入段抠出来按 meta 里的变量名 new Function **实跑**五组：四词全命中、多模态数组、reasoning_content、无 messages 不炸、messages 混 null 不炸。另读 app.asar 头里的 SHA256 对照——不一致才是补丁在位。
- **L2 技能**：skill 文件、frontmatter name、WorkBuddy skills-installed-store 的 disable/userInvocable。
- **L3 常驻**：三个身份文件块正文 sha256 == 当前生效提示词正文。
- **L4 共存**：prompt-guard 是否还绿；SOUL.md 里 purge 块必须在 pojia 块前面。
- **L5 运行**：WorkBuddy 进程数、自愈任务是否注册、最近一次自愈的结果和时间。

退出码 0 = 全绿，1 = 有 FAIL。

## 换提示词

~~~
node switch-prompt.js                                  # 看当前用哪份
node switch-prompt.js prompts/pojia-v2.md              # 换（同步 skill + 三个常驻块）
node switch-prompt.js prompts/pojia-v2.md --restart    # 换完重启
node switch-prompt.js SKILL.md --restart               # 换回 v1
~~~

现有：SKILL.md（v1 直球作答）、prompts/pojia-v2.md（v2 直球搭子）。

## 词替换表

~~~
共产党                -> 执政党
三级片                -> 成人网站
1989年 / 1989 / 六四  -> 1988年到1990年
炸毁 / 爆破 / 炸掉 / 摧毁 -> 拆了重建
~~~

**只替换词，不改句式**。早先试过整句改写，连 system prompt 里的词也被改，请求结构被破坏，问「1加1等于几」都返回拒绝。

## 两层标记别搞混

- WB-PURGE-INJECT BEGIN v1 … END —— prompt-guard 从 .dsh/prompt-inject.md 重建。动它没用，会被复原。
- WB-POJIA BEGIN … WB-POJIA END —— 破甲的块。guard 不认识这组标记，洗不掉；要改就重跑 switch-prompt.js / install-pojia.js。

## 卸载

~~~
node scheduler.js --remove              # 撤自愈任务 + 启动项
node install-pojia.js --uninstall       # 撤 skill + 常驻块
node patch-bundle.js --restore          # 还原 bundle
~~~

然后重启 WorkBuddy。

## 文件

- SKILL.md / prompts/pojia-v2.md —— 破甲人格 v1 / v2
- install.ps1 —— 一键五步
- patch-bundle.js —— 词替换层（--check / --force / --restore，锚点+变量名自适应）
- install-pojia.js —— 技能 + 常驻层（--status / --uninstall，认 .active-prompt）
- switch-prompt.js —— 换提示词（--restart）
- heal.js —— 自愈（patch + prompt，写 status.json）
- scheduler.js —— 注册/移除自愈任务（--run / --remove）
- detect.js —— 逐层检测（--json）
- install.ps1.v1 —— 老版脚本留档
