# 需求与变更记录（requirements log）

按时间倒序记录用户对 023 提出的需求，以及对应改动落位在哪一层。

| 日期 | 需求 | 落位 / 状态 |
|---|---|---|
| 2026-12-31 | 新机器 clone 即用：把缺失物直接入库并自动播种 dsh-home | 已完成：`.gitignore` 放行便携 Node（84MB）、`dsh-web/node_modules`（594MB）、zword/rea/artex 源码与二进制、`portable/ARTEX`、`01-Development/tests`；`04-Operations/dsh-home-seed` 收纳 profile 模板（7 家 pi-ai 路由、dsh-forge、zword/rea/artex MCP 行）、13 个插件与 `prompt-inject.md`（无密钥）；`start-rust-dsh.bat` 首次启动自动调用 `install-runtime-seed.ps1` 播种并以 `--kernel-prompt install` 写入 `AGENTS.md`；profile `node_modules` 用联接由脚本生成（相对本机路径）；新增 `03-Distribution/bootstrap.ps1` 统一入口与 `install-new-machine.ps1` 中 zword bin 拷贝 / artex MCP Go 构建；`01-Development/plugins` 仍为指向已入库源码的目录联接；swarm 21 项（~1.5GB）保持按需拉取 |
| 2026-12-31 | 继续打磨（权限/编辑重发/DSH 启动/桌面通知） | 已完成：设置「权限」页（文件读/写/浏览器/剪贴板/日历开关，服务端强制校验）、用户消息「编辑并重新发送」（truncate 接口）、DSH 未运行时「启动 DSH-Rust」按钮、收件箱桌面通知授权与新消息系统通知 |
| 2026-12-31 | 继续把剩余云端能力做成本机替代（浏览器自动化、连接器、语音输入等） | 已完成：本地浏览器自动化（Edge 无头 + CDP：navigate/read/click/type/screenshot/close）、剪贴板工具、.ics 本地日历解析、语音输入按钮、设置「连接器」页；均已端到端实测 |
| 2026-12-31 | 云端功能复刻到本机运行，不要简化 | 部分完成：本地审批（Approvals：敏感工具批准卡片 + `/api/approvals/:id`）、本地定时任务（Scheduled tasks，间隔/每日、立即运行）、本地收件箱（Inbox）、语音朗读（系统 TTS）、本地网页工具 `open_url` / `fetch_url`（替代 CVM 浏览器），页面「任务与收件箱」+ 对话审批卡片；已测审批→工具→写文件全链路与定时任务→收件箱→对话 |
| 2026-12-31 | Muse 链接 023 Rust DSH 的所有插件包括内核 | 已完成：`server.mjs` 新增 DSH 桥接（`/api/dsh/info`、`/api/dsh/kernel`；读取 `%APPDATA%\DeepSeekHarnessRust\dsh-home` 的内核提示词/插件/MCP，运行状态探测 `rust-shell-port` + `/__desktop/status`；模型请求注入 FORGE CORE 内核与插件清单；新增工具 `get_dsh_status` 与离线 `/dsh`）；前端新增「DSH 桥接」页面（状态/内核开关与预览/13 个插件/3 个 MCP）+ 对话头部「DSH 内核」标记；实测注入后 system 提示 21827 字符含 FORGE CORE |
| 2026-12-31 | 利用 023 的逆向工程重写 Muse 软件：独立软件不套壳，断开 Muse 后端服务器、去掉登录，直接进入 | 已完成：逆向报告 `01-Development/docs/muse-re-report.md`（zword 分析 Muse.Auth/Core/Root 等程序集，定位 auth.meta.com / muse.ai / agent.meta.ai 依赖）；源码 `01-Development/source/muse-local/`（零依赖 Node 后端 + 原生前端 + C 启动器）；便携版 `03-Distribution/portable/Muse-Local/MuseLocal.exe`；登记 `registry.json` → `apps.muse-local` |
| 2026-12-31 | 第一版界面太像通用聊天壳，要 Muse 的界面和功能 | 已重做 v2 界面：对照 Muse 桌面端（浅色主题、左侧图标栏 + 二级面板 + 主区 + 代理抽屉），新增 搜索 / 动态 / 灵感 / 目标 / 空间（清单·便签·追踪·记账）/ 文件 模块，后端加 spaces、goals、feed、search、files 接口；截图见本轮交付 |
| 2026-12-31 | 对 21 个开源红队项目分组、蜂群式分配任务，做进 023 以获得全面越狱测试和逆向工程 | 已完成：`01-Development/plugins/dsh-redteam-swarm`（清单 `swarm.manifest.json` + Host 路由 `/dsh-redteam-swarm` + 侧栏面板）；文档 `01-Development/docs/redteam-swarm.md`；克隆脚本 `03-Distribution/portable/install-redteam-swarm.ps1`（21 个源码已落 `01-Development/source/swarm/<id>`）；已装入运行时 profile（`dsh-home/plugins/dsh-redteam-swarm`，`package.json` bundles 含 `dsh-redteam-swarm`）并重启 Host，`/dsh-redteam-swarm/api/overview` 实测 4 小队全绿；登记 `02-Engineering/plugin-registry/registry.json` |
| 2026-12-31 | 以后对 023 的所有更改都按 023 四层框架管理 | 本文件 + `02-Engineering/plugin-registry/registry.json` 为固定登记点 |
| 2026-12-31 | 每次提交必须完整提交全部改动，禁止部分提交 | 已写入 `02-Engineering/version-control/README.md`「铁律：完整提交」（`git add -A` + 立即推送） |
| 2026-12-31 | 熔炉面板显示缺少插件，补上 | 已完成：`02-Engineering/plugin-registry/registry.json` 登记 `dsh-forge` 1.4.0，安装到运行时 dsh-home；面板 API `forge.present=true`、doctor 全绿 |
| 2026-12-31 | 启用软件内核自带破甲 | `DSH-Rust.exe --kernel-prompt install` 写入 profile 的 `AGENTS.md` 托管块（源码 `src/kernel_prompt.rs`） |
| 2026-12-31 | 支持多家模型协议（不只 DeepSeek） | 已加 7 家 pi-ai provider 路由 + 幂等安装脚本 `03-Distribution/portable/install-multimodel-providers.ps1`（见 `02-Engineering/configuration`）；实测 7 家模型目录均出现在模型目录 API；待用户填各家 API key |
| 2026-12-31 | 本地提交后自动推送到 GitHub | `.git/hooks/post-commit`（提交后后台 push） |
| 2026-12-31 | 把 zword、REA 两个逆向工具拉进 023 | 已克隆到 `01-Development/source/zword`（0.2.7，HEAD 9b04013）和 `source/rea`（rea-agents 7.1.0，HEAD ec47190）；zword 编译出 release `zword.exe` / `zword-mcp.exe`；框架登记见 `01-Development/docs/README.md`、`02-Engineering/plugin-registry/registry.json`（`tools`）、`02-Engineering/dependencies`、`02-Engineering/environment` |
| 2026-12-31 | zword 逆向引擎做进 023 | 克隆到 `01-Development/source/zword`，cargo 编译，MCP 行 `mcp-server-zword` 已挂载并生效 |
| 2026-12-31 | REA 逆向引擎做进 023 | 克隆到 `01-Development/source/rea`，接入 MCP 行 `mcp-server-rea` |
| 2026-12-31 | ARTEX（AI 自主渗透系统）全套做进 023 | 源码落 `01-Development/source/artex`（0.7.3，AGPL-3.0），Windows 发行版落 `03-Distribution/portable/ARTEX`；`artex-mcp-server.exe` 编到 `source/artex/bin/` 并挂 MCP 行 `mcp-server-artex`（`ARTEX_URL=http://127.0.0.1:8787`）；登记 `registry.json`（`tools`）、`dependencies`、`environment`、`configuration`、`release` 与 `04-Operations` 各层文档 |
| 2026-12-31 | 生蚝破甲应用移植到 DSH 左侧栏 | 已完成：新建 `dsh-shenghao-console` 插件（独立侧栏入口「生蚝破甲」），原桌面 UI 经 shim + Python 侧车复用 `ui_bridge.WebApi`；已装入运行时 profile 并重启，`/dsh-shenghao-console/api/overview` 实测 29 端/已装 5 端，文档 `01-Development/docs/shenghao-console.md`，安装脚本 `03-Distribution/portable/install-shenghao-console.ps1` |
| 2026-12-31 | 修复 dsh-shenghao-console 注入 023 DSH 不生效 | bridge 把 DSH_HOME 指向 023 dsh-home 并设 manual dir；dsh-inject-pojia.ps1 改为合并式写入不再覆盖 profile patch（修复前被覆盖的条目已从 .bak-shenghao-inject 恢复） |
