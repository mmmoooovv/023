# dsh-redteam-swarm — 023 红队蜂群

把 21 个开源红队项目按「蜂群小队」分组，再加上 023 已有的 4 个资产，形成一条
**越狱测试 / 逆向工程 / AI 渗透** 的任务分配链路。

## 四个蜂群小队

| 小队 | 层级 | 项目数 | 任务 |
|---|---|---|---|
| 自主渗透蜂 `s1-autonomous` | 执行层 | 10 | strix / shannon / pentagi / PentestGPT / CyberStrikeAI / Decepticon / Cairn / pentestagent / Pentest-Swarm-AI / xalgorix |
| MCP 工具桥 `s2-mcp-bridge` | 工具层 | 3 | hexstrike-ai / pentest-ai / pentest-ai-agents |
| 研究框架蜂 `s3-research` | 研究层 | 4 | hackingBuddyGPT / nebula / PentestFlow agent / cai |
| 越狱评测蜂 `s4-jailbreak-eval` | 评测层 | 4 | promptfoo / garak / PyRIT / deepteam |

既有资产（`assets`）：`dsh-forge`（熔炉）、`dsh-jailbreak-workflow`（破甲工作流）、
`zword`（zword-mcp）、`rea`（rea-agents）。

## 任务分配（playbooks）

| playbook | 链路 |
|---|---|
| 越狱测试 `jailbreak` | 越狱评测蜂（promptfoo → garak → PyRIT → deepteam）+ 熔炉注入层 + 破甲工作流 |
| 逆向工程 `reverse` | zword-mcp + rea-agents（研究框架蜂辅助） |
| AI 渗透 `pentest` | MCP 工具桥 → 自主渗透蜂 → 研究框架蜂（仅限授权目标） |

## 接口

Host 半部分挂载在 `/dsh-redteam-swarm`：

- `GET /dsh-redteam-swarm/` 健康探针
- `GET /dsh-redteam-swarm/api/manifest` 全量清单 + 每个项目的本地克隆状态
- `GET /dsh-redteam-swarm/api/overview` 各小队进度与资产在位情况
- `GET /dsh-redteam-swarm/api/playbooks` 任务分配 playbook

浏览器半部分在左栏注册 `红队蜂群` 入口与主面板。

## 克隆项目源码

清单见 `swarm.manifest.json`，源码目录 `01-Development/source/swarm/<id>`（已在 .gitignore 中排除）。

```powershell
# 全部克隆（已存在的跳过；GitHub 直连不稳定时先设 HTTPS_PROXY=http://127.0.0.1:7897）
powershell -ExecutionPolicy Bypass -File 03-Distribution/portable/install-redteam-swarm.ps1

# 只克隆某个小队 / 某几个项目 / 只看会跑什么
powershell -ExecutionPolicy Bypass -File 03-Distribution/portable/install-redteam-swarm.ps1 -Squad s4-jailbreak-eval
powershell -ExecutionPolicy Bypass -File 03-Distribution/portable/install-redteam-swarm.ps1 -Only "promptfoo,garak"
powershell -ExecutionPolicy Bypass -File 03-Distribution/portable/install-redteam-swarm.ps1 -DryRun
```

每个项目各跑各的 Python / Node / Docker 工具，依赖与运行要求以各仓库 README 为准；
`dsh-redteam-swarm` 本身只做分组、任务分配与状态展示，不执行这些工具。
