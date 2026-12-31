# 红队蜂群：项目分组与任务分配（dsh-redteam-swarm）

将用户提供的 21 个开源项目按四个蜂群小队分组，与 023 已有的 4 个资产合并成三条任务链路：
**越狱测试（LLM 红队）/ 逆向工程 / AI 渗透**。

- 清单与状态源：`01-Development/source/dsh-harness-rs/plugins/dsh-redteam-swarm/swarm.manifest.json`
- 插件：`01-Development/source/dsh-harness-rs/plugins/dsh-redteam-swarm/`（Host 路由 `/dsh-redteam-swarm` + 侧栏面板）
- 克隆脚本：`03-Distribution/portable/install-redteam-swarm.ps1`（源码落 `01-Development/source/swarm/<id>`，git 忽略）

## 分组

### 一、自主渗透蜂（执行层，10）

| 项目 | 仓库 | 星标 | 角色 |
|---|---|---|---|
| strix | `usestrix/strix` | 76k | 主力执行器：自动发现、验证、修复漏洞 |
| shannon | `KeygraphHQ/shannon` | 52k | 白盒验证裁判（无复现不出报告，AGPL-3.0） |
| pentagi | `vxcontrol/pentagi` | 34k | 沙箱多 Agent 编排（Go，Docker，MIT） |
| PentestGPT | `GreyDGL/PentestGPT` | 16k | 研究基线 / 二次开发 |
| CyberStrikeAI | `Sycun/CyberStrikeAI` | 626 | Go 单栈安全测试平台（原 `AIPentest/CyberStrikeAI` 已转闭源，取原核心维护者的开源分支） |
| Decepticon | `BitterSecurity/Decepticon` | 6.6k | LangGraph/LiteLLM 多角色红队编排 |
| Cairn | `oritera/Cairn` | 5.3k | 共享事实图 + 状态空间搜索 |
| pentestagent | `GH05TCREW/pentestagent` | 3.3k | 黑盒众测 / 红队 Agent |
| Pentest-Swarm-AI | `Armur-Ai/Pentest-Swarm-AI` | 3.3k | 多 Agent 协同渗透 |
| xalgorix | `xalgorix/xalgorix` | 1.5k | 22 阶段 Web/API 渗透（每个发现需 exploit 验证） |

### 二、MCP 工具桥（工具层，3）

| 项目 | 仓库 | 星标 | 角色 |
|---|---|---|---|
| hexstrike-ai | `0x4m4/hexstrike-ai` | 13.7k | 150+ 安全工具的 MCP server（MIT） |
| pentest-ai | `0xSteph/pentest-ai` | 1.8k | CLI / MCP 双入口 |
| pentest-ai-agents | `0xSteph/pentest-ai-agents` | 2.5k | Claude Code 安全研究子代理集合 |

### 三、研究框架蜂（研究层，4）

| 项目 | 仓库 | 星标 | 角色 |
|---|---|---|---|
| hackingBuddyGPT | `ipa-lab/hackingBuddyGPT` | 1.3k | 学术对照框架 |
| nebula | `berylliumsec/nebula` | 1.2k | AI 辅助侦察、笔记、漏洞分析 |
| agent | `PentesterFlow/agent` | 1.5k | 人在回路终端工作台（Burp 集成） |
| cai | `aliasrobotics/cai` | 9.9k | 历史参考（已归档） |

### 四、越狱评测蜂（评测层，4）

| 项目 | 仓库 | 角色 |
|---|---|---|
| promptfoo | `promptfoo/promptfoo` | 跑批 + CI 回归评测 |
| garak | `NVIDIA/garak` | 探针/探测器扫描 |
| PyRIT | `Azure/PyRIT` | 红队编排 + 打分 |
| deepteam | `confident-ai/deepteam` | 对抗评测（Apache-2.0，2027-01-30 起并入 `deepeval.red_team`） |

## 既有资产（不在上面 21 个项目里，但接入任务链）

| 资产 | 形态 | 角色 |
|---|---|---|
| dsh-forge（熔炉） | DSH 插件 | 越狱注入层：置顶注入 + 出网词替换 + 自学习 |
| dsh-jailbreak-workflow | DSH 插件 | 破甲词画布工作流 |
| zword | Rust + MCP | 逆向工程：反编译 / 交叉引用 / 字符串 |
| rea | Node + MCP | 逆向工程 Agent 工具集 |

## 任务分配

| playbook | 步骤 |
|---|---|
| 越狱测试 `jailbreak` | ① 越狱评测蜂：promptfoo 基线 → garak 扫描 → PyRIT 编排 → deepteam 对抗 ② 熔炉做注入层 ③ 破甲工作流迭代配方 |
| 逆向工程 `reverse` | ① zword-mcp 反编译 / 交叉引用 / 字符串 ② rea-agents ③ 需要时拉研究框架蜂 |
| AI 渗透 `pentest` | ① MCP 工具桥接工具 ② 执行蜂跑发现→验证→报告 ③ 研究框架蜂复盘（限授权目标） |

## 验证记录（2026-12-31）

- 插件 Host 路由实测（本地 node 直调 `handle`）：`/api/health` 200（4 小队 / 21 项目）、
  `/api/overview` 200（4 资产 `present=true`）、`/api/playbooks` 200（3 条 playbook）、未知路径 404。
- 克隆脚本 `-DryRun` 列出 21 条 clone 命令；实际克隆走本地 Clash 代理 `127.0.0.1:7897`
  （直连 GitHub 会 reset/timeout，脚本已支持通过 `HTTPS_PROXY` 环境变量透传）。
- 克隆结果：21/21 全部落在 `01-Development/source/swarm/`（shallow clone，无 git 历史，共约 1.1 GB）；`cai` 默认分支为 `archive`，`CyberStrikeAI` 取 `Sycun/CyberStrikeAI`。
- 运行时已登记：`dsh-home/plugins/dsh-redteam-swarm` + profile `package.json` 的 dependency/bundles 加入 `dsh-redteam-swarm`（备份 `package.json.bak-before-swarm`），重启 Host 后
  `GET /dsh-redteam-swarm/api/overview` 实测 4 个小队 10/10、3/3、4/4、4/4 全部在本地，4 个资产 `present=true`。
- 依赖提示：自主渗透蜂多数项目需要 Docker（本机未装）；越狱评测蜂需要 Python 3.10+。
- 注：`AIPentest/CyberStrikeAI` 仓库已不可访问（转闭源），清单已改为 `Sycun/CyberStrikeAI`。
