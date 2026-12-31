/**
 * dsh-hermes-hub — the comparison table the panel draws.
 *
 * One row per capability area. `verdict` says what the row means for the user:
 *
 *   gap      Hermes has it, DSH (as shipped + as installed here) does not
 *   partial  DSH has a weaker local version of it
 *   parity   both have a real implementation
 *   dsh      DSH has it and Hermes does not
 *
 * `module` points at the hub card that closes the gap; `null` means there is
 * nothing to press — the gap is architectural (a gateway process, a remote
 * runtime) and the panel only documents it.
 *
 * Sources: `hermes --help` (all subcommands, 2026-10-27), Hermes README.zh-CN.md,
 * and the installed DSH runtime package list
 * (`resources/app/dsh/desktop-runtime.json`, 382 packages).
 */

export const MATRIX = [
  {
    area: '对话与工具调用',
    hermes: { status: 'full', note: 'TUI + 流式工具输出 + 中断重定向' },
    dsh: { status: 'full', note: '桌面会话 + bash/pwsh/fs/子代理/工作流' },
    verdict: 'parity',
    module: null,
  },
  {
    area: '消息网关（Telegram/Discord/Slack/WhatsApp/Signal/Email）',
    hermes: { status: 'full', note: '单网关进程多平台，语音备忘录转写' },
    dsh: { status: 'none', note: '只有桌面/Web 前端，没有外发平台通道' },
    verdict: 'gap',
    module: 'gateway',
  },
  {
    area: '任务看板（多 profile 协作板 / 派发）',
    hermes: { status: 'full', note: 'kanban create/list/show/complete/comment/stats' },
    dsh: { status: 'partial', note: '只有会话内 todo 列表，无跨会话看板' },
    verdict: 'gap',
    module: 'kanban',
  },
  {
    area: '定时任务（cron + 投递到平台）',
    hermes: { status: 'full', note: 'cron create/list/run/pause/resume/runs + deliver' },
    dsh: { status: 'partial', note: 'schedule 工具只能排本机会话任务，不能投递' },
    verdict: 'partial',
    module: 'cron',
  },
  {
    area: '会话存档与导出（JSONL / FTS5 搜索 / 摘要回溯）',
    hermes: { status: 'full', note: 'sessions list/stats/pinned/export，全库检索' },
    dsh: { status: 'partial', note: 'session-query 只查本机当前会话，无导出' },
    verdict: 'partial',
    module: 'sessions',
  },
  {
    area: '技能生态（搜索/安装/技能包/策展人）',
    hermes: { status: 'full', note: 'skills search/install/inspect + bundles + curator + journey' },
    dsh: { status: 'partial', note: 'skill 工具能加载本地技能，没有注册源与自动维护' },
    verdict: 'partial',
    module: 'skills',
  },
  {
    area: '诊断观测（status/doctor/logs/usage/insights）',
    hermes: { status: 'full', note: '一条命令看全部组件与用量成本' },
    dsh: { status: 'partial', note: '日志分散在 ~/.dsh/logs 与桌面端日志，无统一体检' },
    verdict: 'partial',
    module: 'diag',
  },
  {
    area: '全局急停（pause / resume）',
    hermes: { status: 'full', note: '一键暂停 cron、看板派发与新网关轮次' },
    dsh: { status: 'none', note: '只能逐个会话停止' },
    verdict: 'gap',
    module: 'system',
  },
  {
    area: '审批挖掘（approvals mine → allowlist 提案）',
    hermes: { status: 'full', note: '从历史审批里挖出可安全放行的规则' },
    dsh: { status: 'none', note: '有审批 UI，没有历史挖掘' },
    verdict: 'gap',
    module: 'system',
  },
  {
    area: '备份 / 恢复 / 检查点',
    hermes: { status: 'full', note: 'backup、import、checkpoints inspect/prune' },
    dsh: { status: 'none', note: '无内置备份，靠工作区 git' },
    verdict: 'gap',
    module: 'system',
  },
  {
    area: '多文件夹项目（project）',
    hermes: { status: 'full', note: '命名工作区，可挂多个目录' },
    dsh: { status: 'partial', note: '单工作区 + workspace roots' },
    verdict: 'partial',
    module: null,
  },
  {
    area: '密钥源与出口安全（secrets / egress / 供应链审计）',
    hermes: { status: 'full', note: 'Bitwarden/1Password 密钥源、出网凭证注入防火墙、OSV 审计' },
    dsh: { status: 'none', note: '只有 .credentials.yaml 本地凭据' },
    verdict: 'gap',
    module: null,
  },
  {
    area: 'MoA / fallback 模型链 / 凭据池',
    hermes: { status: 'full', note: 'moa 多模型混合、fallback 链、auth 池' },
    dsh: { status: 'partial', note: '单一默认模型 + provider 切换' },
    verdict: 'partial',
    module: null,
  },
  {
    area: '本地 OpenAI 兼容代理',
    hermes: { status: 'full', note: 'proxy 把 OAuth provider 变成本地端点' },
    dsh: { status: 'partial', note: '有 api-gateway，但不做对外 OpenAI 兼容层' },
    verdict: 'partial',
    module: null,
  },
  {
    area: '多终端后端（Docker/SSH/Daytona/Modal/Singularity）',
    hermes: { status: 'full', note: '六种后端，可跑在云 VM 上' },
    dsh: { status: 'none', note: '只在本机跑 bash/pwsh' },
    verdict: 'gap',
    module: null,
  },
  {
    area: 'LSP 管理',
    hermes: { status: 'full', note: 'lsp 子命令管理语言服务器' },
    dsh: { status: 'none', note: '无 LSP 服务' },
    verdict: 'gap',
    module: null,
  },
  {
    area: 'Computer Use 后端',
    hermes: { status: 'full', note: 'cua-driver 管理' },
    dsh: { status: 'none', note: '无' },
    verdict: 'gap',
    module: null,
  },
  {
    area: 'Webhook 订阅 / bot-to-bot peer',
    hermes: { status: 'full', note: 'webhook、peer 跨机 DM' },
    dsh: { status: 'none', note: '无' },
    verdict: 'gap',
    module: 'system',
  },
  {
    area: 'Worktree 审计回收',
    hermes: { status: 'full', note: 'worktree 清掉已合并分支' },
    dsh: { status: 'none', note: '无' },
    verdict: 'gap',
    module: null,
  },
  {
    area: '皮肤 / 宠物（个性化）',
    hermes: { status: 'full', note: 'skin、pets' },
    dsh: { status: 'partial', note: '只有主题（深/浅）' },
    verdict: 'partial',
    module: null,
  },
  {
    area: '子代理 / 并行 / 工作流',
    hermes: { status: 'full', note: '隔离子代理 + RPC 脚本压缩上下文' },
    dsh: { status: 'full', note: 'subagent / 团队 / workflow 齐全' },
    verdict: 'parity',
    module: null,
  },
  {
    area: 'MCP',
    hermes: { status: 'full', note: '内置 mcp 客户端' },
    dsh: { status: 'full', note: 'dsh-mcp-client，本机已挂 5 台服务器' },
    verdict: 'parity',
    module: null,
  },
  {
    area: '技能/插件市场 UI',
    hermes: { status: 'partial', note: 'skills 子命令 + hub 源' },
    dsh: { status: 'full', note: '插件市场、插件管理面板' },
    verdict: 'dsh',
    module: null,
  },
  {
    area: 'Codex 式补丁工具（apply_patch）',
    hermes: { status: 'partial', note: 'codex-runtime 可挂 codex app-server' },
    dsh: { status: 'partial', note: 'str-replace-editor 只能改单点，无补丁语言' },
    verdict: 'partial',
    module: 'codex-patch',
  },
  {
    area: '审批策略 + 沙箱策略（显式档位）',
    hermes: { status: 'partial', note: 'approval 查询/挖掘，沙箱靠后端' },
    dsh: { status: 'partial', note: 'permission presets + bash-sandbox，但档位不透明' },
    verdict: 'partial',
    module: 'codex-policy',
  },
  {
    area: 'AGENTS.md 层级指令合并',
    hermes: { status: 'partial', note: '有 SOUL/AGENTS 读取' },
    dsh: { status: 'partial', note: 'agent-instructions 读 AGENTS，无可视化合并' },
    verdict: 'partial',
    module: 'codex-agents',
  },
];

export const SUMMARY = (() => {
  const total = MATRIX.length;
  const count = (verdict) => MATRIX.filter((row) => row.verdict === verdict).length;
  return {
    total,
    gap: count('gap'),
    partial: count('partial'),
    parity: count('parity'),
    dsh: count('dsh'),
    hermesOnly: MATRIX.filter((row) => row.verdict === 'gap').map((row) => row.area),
    closable: MATRIX.filter((row) => row.module).length,
  };
})();

/**
 * The Hermes modules the previous integration exposed as model tools. The hub
 * gives each of them a card with buttons; `actions` are the whitelisted action
 * ids from lib/hermes.js.
 */
export const HERMES_MODULES = [
  {
    id: 'gateway',
    title: '消息网关',
    subtitle: 'Telegram / Discord / Slack / WhatsApp / Signal / Email',
    accent: '#2f9e6f',
    why: 'DSH 没有对外通道。Hermes 一个网关进程就把六个平台的会话接进来，还带语音转写。网关本身也能在这张卡里起停，不用开桌面端。',
    actions: [
      'gateway.status',
      'gateway.list',
      'gateway.channels',
      'gateway.ensure',
      'gateway.start',
      'gateway.stop',
      'gateway.send',
    ],
    icon: 'send',
  },
  {
    id: 'kanban',
    native: true,
    title: '任务看板',
    subtitle: '多 profile 协作板，可派发可评论',
    accent: '#3f7bf0',
    why: 'DSH 只有会话里的 todo。这里是跨会话、跨 profile、可分配给子代理的真实板子。',
    actions: ['kanban.list', 'kanban.stats', 'kanban.create', 'kanban.complete', 'kanban.comment'],
    icon: 'board',
  },
  {
    id: 'cron',
    native: true,
    title: '定时任务',
    subtitle: '自然语言定时，结果投递到平台',
    accent: '#8a5cf6',
    why: 'DSH 的 schedule 只能排本机会话；Hermes 的 cron 能把结果发给 Telegram 等通道。',
    actions: ['cron.list', 'cron.runs', 'cron.create', 'cron.run', 'cron.pause', 'cron.resume', 'cron.remove'],
    icon: 'clock',
  },
  {
    id: 'sessions',
    native: true,
    title: '会话存档',
    subtitle: '全库检索 / 统计 / JSONL 导出',
    accent: '#d97706',
    why: 'DSH 的会话查询只到当前会话。这里能翻历史、看体量、导出给别的工具。',
    actions: ['sessions.list', 'sessions.stats', 'sessions.pinned', 'sessions.export'],
    icon: 'archive',
  },
  {
    id: 'skills',
    native: true,
    title: '技能生态',
    subtitle: '注册源搜索 / 安装 / 技能包 / 策展人',
    accent: '#0ea5a4',
    why: 'DSH 能加载本地技能但没有注册源，也没有自动维护。这里能搜、能看、能装。',
    actions: ['skills.list', 'skills.search', 'skills.inspect'],
    icon: 'spark',
  },
  {
    id: 'diag',
    title: '诊断观测',
    subtitle: 'status / doctor / logs / usage / insights',
    accent: '#e2523f',
    why: 'DSH 的日志散在两三个目录。这里一条命令给出组件状态、依赖体检、用量成本。',
    actions: ['diag.status', 'diag.doctor', 'diag.logs', 'diag.usage', 'diag.insights', 'diag.monitoring'],
    icon: 'pulse',
  },
  {
    id: 'system',
    native: true,
    title: '系统 / 审批 / 记忆',
    subtitle: '急停、备份、审批挖掘、记忆状态',
    accent: '#64748b',
    why: '全局刹车、备份恢复、审批历史挖掘——DSH 一个都没有，这里补齐。',
    actions: [
      'system.memoryStatus',
      'system.configShow',
      'system.webhooks',
      'system.approvals',
      'system.pause',
      'system.resume',
      'system.backup',
      'system.checkpoints',
    ],
    icon: 'shield',
  },
  {
    id: 'chat',
    title: '派活 / 单次对话',
    subtitle: 'hermes -z "prompt"（一次性任务）',
    accent: '#4f46e5',
    why: '把 Hermes 当成第二个执行体：一句话派出去，结果回到这个面板。它经由本机网关执行，先在「消息网关」卡里把网关跑起来。',
    actions: ['chat.oneshot', 'chat.model'],
    icon: 'bolt',
  },
];

/** The Codex features reproduced in the hub, each with its own card. */
export const CODEX_MODULES = [
  {
    id: 'codex-run',
    title: 'Codex 执行',
    subtitle: 'codex exec 无窗口跑一轮 · 不打开应用',
    accent: '#22c55e',
    source: 'codex-rs/exec',
    icon: 'bolt',
  },
  {
    id: 'codex-sessions',
    title: '会话 / 恢复',
    subtitle: '~/.codex/sessions 扫描 · 转录 · resume 命令',
    accent: '#10b981',
    source: 'codex-rs/rollout + cli resume',
    icon: 'archive',
  },
  {
    id: 'codex-policy',
    title: '审批 & 沙箱',
    subtitle: 'approval_policy 四档 · sandbox_mode 三档',
    accent: '#f59e0b',
    source: 'docs/sandbox.md · config.md',
    icon: 'shield',
  },
  {
    id: 'codex-patch',
    title: 'apply_patch',
    subtitle: 'Codex 补丁语言：预演 → 落盘',
    accent: '#6366f1',
    source: 'codex-rs/apply-patch',
    icon: 'patch',
  },
  {
    id: 'codex-agents',
    title: 'AGENTS.md',
    subtitle: '目录层级发现 · 合并预览',
    accent: '#ec4899',
    source: 'docs/agents_md.md',
    icon: 'doc',
  },
  {
    id: 'codex-exec',
    title: 'exec 非交互',
    subtitle: '带超时/退出码/输出截断的执行',
    accent: '#0ea5e9',
    source: 'docs/exec.md',
    icon: 'terminal',
  },
  {
    id: 'codex-mcp',
    title: 'MCP 管理',
    subtitle: 'config.toml 里的 mcp_servers 增删启停',
    accent: '#8b5cf6',
    source: 'config.toml [mcp_servers]',
    icon: 'plug',
  },
  {
    id: 'codex-model',
    title: '模型 / Provider',
    subtitle: '当前模型 · provider 表 · 切换',
    accent: '#14b8a6',
    source: 'config.md [model_providers]',
    icon: 'cpu',
  },
  {
    id: 'codex-usage',
    title: '用量统计',
    subtitle: 'token_usage_record 聚合',
    accent: '#ef4444',
    source: 'token_usage_record events',
    icon: 'chart',
  },
  {
    id: 'codex-slash',
    title: '斜杠命令',
    subtitle: '命令目录 + 可直接执行的子集',
    accent: '#a855f7',
    source: 'cli / slash commands',
    icon: 'slash',
  },
  {
    id: 'codex-config',
    title: '配置编辑器',
    subtitle: 'config.toml 原文读写（带备份）',
    accent: '#78716c',
    source: 'docs/config.md',
    icon: 'gear',
  },
];
