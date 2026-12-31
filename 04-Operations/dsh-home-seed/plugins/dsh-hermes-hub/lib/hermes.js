/**
 * dsh-hermes-hub — Hermes side.
 *
 * A whitelist of CLI actions, each with a fixed subcommand shape and typed
 * fields. The browser can only pick an action id and fill those fields; it can
 * never hand us an argv. That keeps a copy-pasted prompt from turning the panel
 * into a shell.
 *
 * Flags here were checked against `hermes.exe <cmd> -h` (2026-10-27) and against
 * the argv shapes recorded in the earlier hermes-mod-* bundles, so nothing is
 * guessed from memory.
 */
import fs from 'node:fs';
import { run, parseJsonLoose } from './cli.js';

const CANDIDATES = [
  process.env.DSH_HERMES_BIN,
  'C:\\Users\\11\\AppData\\Local\\hermes\\bin\\hermes.exe',
  'C:\\Users\\11\\AppData\\Local\\Programs\\Hermes\\hermes.exe',
  process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\hermes\\bin\\hermes.exe` : '',
  'C:\\Users\\11\\AppData\\Local\\hermes\\hermes.exe',
].filter(Boolean);

let cachedBin;

export function hermesBin() {
  if (cachedBin !== undefined) return cachedBin;
  for (const candidate of CANDIDATES) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        cachedBin = candidate;
        return cachedBin;
      }
    } catch {
      /* keep looking */
    }
  }
  cachedBin = CANDIDATES[1] || 'hermes';
  return cachedBin;
}

export async function probe() {
  const bin = hermesBin();
  const exists = (() => {
    try {
      return fs.existsSync(bin);
    } catch {
      return false;
    }
  })();
  if (!exists) {
    return { bin, exists: false, ok: false, version: '', error: '找不到 hermes.exe（可用 DSH_HERMES_BIN 指定）' };
  }
  const result = await run(bin, ['--version'], { timeoutMs: 30000 });
  const text = (result.stdout || result.stderr || '').trim();
  const lines = text.split(/\r?\n/).filter(Boolean);
  const headline = lines.find((line) => /Hermes Agent v/i.test(line)) || '';
  const versionMatch = /v(\d+\.\d+\.\d+(?:[-.\w]*))\s*(?:\(([^)]+)\))?/i.exec(headline || text);
  const installMatch = /Install method:\s*(\S+)/i.exec(text);
  return {
    bin,
    exists: true,
    ok: result.ok,
    version: versionMatch ? `v${versionMatch[1]}${versionMatch[2] ? ` (${versionMatch[2]})` : ''}` : lines[0] || '',
    installMethod: installMatch ? installMatch[1] : '',
    headline: headline || lines[0] || '',
    raw: lines.slice(0, 8),
    error: result.ok ? '' : text.slice(0, 300),
    ms: result.ms,
  };
}

/* ------------------------------------------------------------------ inputs */

function text(value, max = 400) {
  const str = String(value ?? '').replace(/\u0000/g, '').trim();
  return str.length > max ? str.slice(0, max) : str;
}

function num(value, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function flag(name, value) {
  if (value === undefined || value === null || value === '' || value === false) return [];
  return [name, String(value)];
}

const NAME_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

/* ----------------------------------------------------------------- catalog */

/**
 * Every action: module (card), kind (read/write/danger), fields (for the form),
 * and build(input) → argv for `hermes`.
 */
export const ACTIONS = {
  /* --- gateway ------------------------------------------------------- */
  'gateway.status': {
    module: 'gateway',
    label: '网关状态',
    kind: 'read',
    fields: [{ key: 'deep', type: 'bool', label: '深度检查（--deep）' }],
    build: (input) => ['gateway', 'status', ...flag('--deep', input.deep ? '1' : '')],
  },
  'gateway.list': {
    module: 'gateway',
    label: '平台列表',
    kind: 'read',
    fields: [],
    build: () => ['gateway', 'list'],
  },
  'gateway.channels': {
    module: 'gateway',
    label: '频道目录',
    kind: 'read',
    fields: [{ key: 'platform', type: 'text', label: '平台（可空）', placeholder: 'telegram' }],
    build: (input) => ['send', '--list', ...(NAME_RE.test(text(input.platform, 40)) ? [text(input.platform, 40)] : [])],
  },
  'gateway.ensure': {
    module: 'gateway',
    label: '启动本地运行时',
    kind: 'write',
    fields: [],
    timeoutMs: 180000,
    build: () => ['gateway', 'ensure'],
  },
  'gateway.start': {
    module: 'gateway',
    label: '启动网关服务',
    kind: 'write',
    fields: [],
    timeoutMs: 180000,
    build: () => ['gateway', 'start'],
  },
  'gateway.stop': {
    module: 'gateway',
    label: '停止网关',
    kind: 'danger',
    fields: [],
    timeoutMs: 120000,
    build: () => ['gateway', 'stop'],
  },
  'gateway.send': {
    module: 'gateway',
    label: '发消息',
    kind: 'write',
    fields: [
      { key: 'platform', type: 'text', label: '平台', required: true, placeholder: 'telegram' },
      { key: 'to', type: 'text', label: '接收方（--to，可空=默认频道）', placeholder: '123456789' },
      { key: 'body', type: 'long', label: '正文', required: true, placeholder: '来自 DSH 模块中枢的测试消息' },
    ],
    build: (input) => [
      'send',
      text(input.body, 4000),
      ...flag('--platform', text(input.platform, 40)),
      ...flag('--to', text(input.to, 80)),
    ],
  },

  /* --- kanban -------------------------------------------------------- */
  'kanban.list': {
    module: 'kanban',
    label: '任务列表',
    kind: 'read',
    fields: [
      { key: 'status', type: 'text', label: '状态过滤（可空）', placeholder: 'todo / running / blocked / done' },
      { key: 'mine', type: 'bool', label: '只看我的（--mine）' },
    ],
    build: (input) => [
      'kanban',
      'list',
      '--json',
      ...flag('--status', text(input.status, 40)),
      ...(input.mine ? ['--mine'] : []),
    ],
  },
  'kanban.stats': {
    module: 'kanban',
    label: '看板统计',
    kind: 'read',
    fields: [],
    build: () => ['kanban', 'stats', '--json'],
  },
  'kanban.create': {
    module: 'kanban',
    label: '建任务',
    kind: 'write',
    fields: [
      { key: 'title', type: 'text', label: '标题', required: true, placeholder: '把 Hermes 模块接进面板' },
      { key: 'body', type: 'long', label: '正文（可空）' },
      { key: 'assignee', type: 'text', label: '指派给（可空）', placeholder: 'default' },
    ],
    build: (input) => [
      'kanban',
      'create',
      text(input.title, 200),
      '--json',
      ...flag('--body', text(input.body, 4000)),
      ...flag('--assignee', text(input.assignee, 60)),
    ],
  },
  'kanban.complete': {
    module: 'kanban',
    label: '完成任务',
    kind: 'write',
    fields: [
      { key: 'taskId', type: 'text', label: '任务 ID', required: true },
      { key: 'summary', type: 'text', label: '完成摘要（可空）' },
    ],
    build: (input) => [
      'kanban',
      'complete',
      text(input.taskId, 80),
      ...flag('--summary', text(input.summary, 500)),
    ],
  },
  'kanban.comment': {
    module: 'kanban',
    label: '评论',
    kind: 'write',
    fields: [
      { key: 'taskId', type: 'text', label: '任务 ID', required: true },
      { key: 'body', type: 'long', label: '评论内容', required: true },
    ],
    build: (input) => ['kanban', 'comment', text(input.taskId, 80), text(input.body, 2000)],
  },

  /* --- cron ---------------------------------------------------------- */
  'cron.list': {
    module: 'cron',
    label: '任务列表',
    kind: 'read',
    fields: [],
    build: () => ['cron', 'list'],
  },
  'cron.runs': {
    module: 'cron',
    label: '运行记录',
    kind: 'read',
    fields: [
      { key: 'jobId', type: 'text', label: '任务 ID（可空=全部）' },
      { key: 'limit', type: 'number', label: '条数（1-500）', min: 1, max: 500 },
    ],
    build: (input) => [
      'cron',
      'runs',
      ...(NAME_RE.test(text(input.jobId, 60)) ? [text(input.jobId, 60)] : []),
      ...flag('--limit', num(input.limit, 1, 500)),
    ],
  },
  'cron.create': {
    module: 'cron',
    label: '新建定时',
    kind: 'write',
    fields: [
      { key: 'schedule', type: 'text', label: '排期', required: true, placeholder: '30m / every 2h / 0 9 * * *' },
      { key: 'prompt', type: 'long', label: '提示词', required: true, placeholder: '每天早上汇总未完成看板任务' },
      { key: 'name', type: 'text', label: '名称（可空）' },
      { key: 'deliver', type: 'text', label: '投递目标（可空）', placeholder: 'telegram' },
    ],
    build: (input) => [
      'cron',
      'create',
      text(input.schedule, 80),
      text(input.prompt, 2000),
      ...flag('--name', text(input.name, 80)),
      ...flag('--deliver', text(input.deliver, 80)),
    ],
  },
  'cron.run': {
    module: 'cron',
    label: '立即运行',
    kind: 'write',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    build: (input) => ['cron', 'run', text(input.jobId, 80)],
  },
  'cron.pause': {
    module: 'cron',
    label: '暂停',
    kind: 'write',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    build: (input) => ['cron', 'pause', text(input.jobId, 80)],
  },
  'cron.resume': {
    module: 'cron',
    label: '恢复',
    kind: 'write',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    build: (input) => ['cron', 'resume', text(input.jobId, 80)],
  },
  'cron.remove': {
    module: 'cron',
    label: '删除',
    kind: 'danger',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    build: (input) => ['cron', 'remove', text(input.jobId, 80)],
  },

  /* --- sessions ------------------------------------------------------ */
  'sessions.list': {
    module: 'sessions',
    label: '会话列表',
    kind: 'read',
    fields: [
      { key: 'limit', type: 'number', label: '条数', min: 1, max: 200 },
      { key: 'source', type: 'text', label: '来源过滤（可空）', placeholder: 'cli / telegram' },
    ],
    build: (input) => [
      'sessions',
      'list',
      ...flag('--limit', num(input.limit, 1, 200)),
      ...flag('--source', text(input.source, 40)),
    ],
  },
  'sessions.stats': {
    module: 'sessions',
    label: '库统计',
    kind: 'read',
    fields: [],
    build: () => ['sessions', 'stats'],
  },
  'sessions.pinned': {
    module: 'sessions',
    label: '置顶会话',
    kind: 'read',
    fields: [],
    build: () => ['sessions', 'pinned', '--json'],
  },
  'sessions.export': {
    module: 'sessions',
    label: '导出 JSONL',
    kind: 'read',
    fields: [
      { key: 'sessionId', type: 'text', label: '会话 ID（推荐）' },
      { key: 'limit', type: 'number', label: '条数（可空）', min: 1, max: 50 },
    ],
    timeoutMs: 120000,
    build: (input) => [
      'sessions',
      'export',
      '--format',
      'jsonl',
      '-',
      '--yes',
      ...flag('--session-id', text(input.sessionId, 80)),
      ...flag('--limit', num(input.limit, 1, 50)),
    ],
  },

  /* --- skills -------------------------------------------------------- */
  'skills.list': {
    module: 'skills',
    label: '已装技能',
    kind: 'read',
    fields: [{ key: 'enabledOnly', type: 'bool', label: '只看启用（--enabled-only）' }],
    build: (input) => ['skills', 'list', ...(input.enabledOnly ? ['--enabled-only'] : [])],
  },
  'skills.search': {
    module: 'skills',
    label: '搜索技能',
    kind: 'read',
    fields: [
      { key: 'query', type: 'text', label: '关键词', required: true, placeholder: 'pdf' },
      { key: 'limit', type: 'number', label: '条数', min: 1, max: 30 },
    ],
    timeoutMs: 180000,
    build: (input) => [
      'skills',
      'search',
      text(input.query, 120),
      ...flag('--limit', num(input.limit, 1, 30)),
    ],
  },
  'skills.inspect': {
    module: 'skills',
    label: '技能详情',
    kind: 'read',
    fields: [{ key: 'identifier', type: 'text', label: '标识', required: true, placeholder: 'owner/repo/skill' }],
    timeoutMs: 120000,
    build: (input) => ['skills', 'inspect', text(input.identifier, 200)],
  },

  /* --- diagnostics --------------------------------------------------- */
  'diag.status': {
    module: 'diag',
    label: '组件状态',
    kind: 'read',
    fields: [{ key: 'deep', type: 'bool', label: '深度检查（--deep）' }],
    timeoutMs: 120000,
    build: (input) => ['status', '--full', ...(input.deep ? ['--deep'] : [])],
  },
  'diag.doctor': {
    module: 'diag',
    label: '依赖体检',
    kind: 'read',
    fields: [],
    timeoutMs: 180000,
    build: () => ['doctor'],
  },
  'diag.logs': {
    module: 'diag',
    label: '日志',
    kind: 'read',
    fields: [
      { key: 'log', type: 'text', label: '日志名（agent/errors/gateway/gui/list）', placeholder: 'agent' },
      { key: 'lines', type: 'number', label: '行数', min: 5, max: 400 },
      { key: 'level', type: 'text', label: '最低级别（可空）', placeholder: 'ERROR' },
    ],
    build: (input) => [
      'logs',
      ...(NAME_RE.test(text(input.log, 40)) ? [text(input.log, 40)] : []),
      ...flag('-n', num(input.lines, 5, 400)),
      ...flag('--level', text(input.level, 20)),
    ],
  },
  'diag.usage': {
    module: 'diag',
    label: '账号用量',
    kind: 'read',
    fields: [{ key: 'provider', type: 'text', label: 'Provider（可空）' }],
    timeoutMs: 60000,
    okCodes: [0, 1],
    build: (input) => ['usage', '--json', ...flag('--provider', text(input.provider, 60))],
  },
  'diag.insights': {
    module: 'diag',
    label: '用量洞察',
    kind: 'read',
    fields: [{ key: 'days', type: 'number', label: '最近多少天', min: 1, max: 365 }],
    timeoutMs: 180000,
    build: (input) => ['insights', ...flag('--days', num(input.days, 1, 365))],
  },
  'diag.monitoring': {
    module: 'diag',
    label: '监控配置',
    kind: 'read',
    fields: [],
    build: () => ['monitoring', 'status'],
  },

  /* --- system -------------------------------------------------------- */
  'system.memoryStatus': {
    module: 'system',
    label: '记忆状态',
    kind: 'read',
    fields: [],
    build: () => ['memory', 'status'],
  },
  'system.configShow': {
    module: 'system',
    label: '配置总览',
    kind: 'read',
    fields: [],
    build: () => ['config', 'show'],
  },
  'system.webhooks': {
    module: 'system',
    label: 'Webhook 订阅',
    kind: 'read',
    fields: [],
    build: () => ['webhook', 'list'],
  },
  'system.approvals': {
    module: 'system',
    label: '审批挖掘',
    kind: 'read',
    fields: [{ key: 'limit', type: 'number', label: '条数', min: 1, max: 50 }],
    timeoutMs: 120000,
    build: (input) => ['approvals', 'suggest', ...flag('--limit', num(input.limit, 1, 50))],
  },
  'system.pause': {
    module: 'system',
    label: '全局急停',
    kind: 'danger',
    fields: [],
    build: () => ['pause'],
  },
  'system.resume': {
    module: 'system',
    label: '解除急停',
    kind: 'write',
    fields: [],
    build: () => ['resume'],
  },
  'system.backup': {
    module: 'system',
    label: '备份',
    kind: 'write',
    fields: [{ key: 'quick', type: 'bool', label: '快速快照（--quick）' }],
    timeoutMs: 300000,
    build: (input) => ['backup', ...(input.quick ? ['--quick'] : [])],
  },
  'system.checkpoints': {
    module: 'system',
    label: '检查点',
    kind: 'read',
    fields: [],
    build: () => ['checkpoints', 'status'],
  },

  /* --- chat ---------------------------------------------------------- */
  'chat.oneshot': {
    module: 'chat',
    label: '派活（-z）',
    kind: 'write',
    fields: [
      { key: 'prompt', type: 'long', label: '任务提示词', required: true, placeholder: '把 ~/notes 里今天的记录汇成一页摘要' },
      { key: 'model', type: 'text', label: '模型（可空）' },
    ],
    timeoutMs: 300000,
    maxChars: 40000,
    build: (input) => [
      '-z',
      text(input.prompt, 6000),
      ...flag('--model', text(input.model, 80)),
    ],
  },
  'chat.modelInfo': {
    module: 'chat',
    label: '当前模型 / 配置',
    kind: 'read',
    fields: [],
    build: () => ['config', 'show'],
  },
};

export function actionCatalog() {
  return Object.entries(ACTIONS).map(([id, action]) => ({
    id,
    module: action.module,
    label: action.label,
    kind: action.kind,
    fields: action.fields || [],
  }));
}

/** Validate required fields before spawning anything. */
export function validate(id, input) {
  const action = ACTIONS[id];
  if (!action) return `未知动作：${id}`;
  for (const field of action.fields || []) {
    if (!field.required) continue;
    const value = text(input?.[field.key], 10);
    if (!value) return `「${field.label}」不能为空`;
  }
  return '';
}

/**
 * Run one whitelisted action. Returns a render-ready envelope:
 * `shape` tells the panel whether to draw a table, a JSON block or plain text.
 */
export async function runAction(id, input = {}) {
  const action = ACTIONS[id];
  if (!action) return { ok: false, action: id, error: `未知动作：${id}` };
  const problem = validate(id, input);
  if (problem) return { ok: false, action: id, error: problem };

  const argv = action.build(input || {});
  const bin = hermesBin();
  const result = await run(bin, argv, {
    timeoutMs: action.timeoutMs || 90000,
    maxChars: action.maxChars || 24000,
  });

  const accepted = action.okCodes ? action.okCodes.includes(result.code) : result.code === 0;
  const payload = { ...result, ok: accepted && !result.timedOut };
  const parsed = parseJsonLoose(result.stdout);
  let shape = 'text';
  if (Array.isArray(parsed)) shape = 'table';
  else if (parsed && typeof parsed === 'object') shape = 'json';

  return {
    ok: payload.ok,
    action: id,
    module: action.module,
    label: action.label,
    kind: action.kind,
    argv: payload.argv,
    code: payload.code,
    timedOut: payload.timedOut,
    ms: payload.ms,
    stdout: payload.stdout,
    stderr: payload.stderr,
    shape,
    json: shape === 'text' ? undefined : parsed,
    rows: shape === 'table' ? parsed.length : undefined,
  };
}

/**
 * Cheap counts for the overview cards. Each probe is a read-only CLI call and
 * failures degrade to `null` instead of blocking the whole snapshot.
 */
export async function overview() {
  const bin = hermesBin();
  const safe = async (args, timeoutMs = 60000) => {
    const result = await run(bin, args, { timeoutMs });
    return parseJsonLoose(result.stdout);
  };

  const [kanbanTasks, cronText, sessionsText, skillsText] = await Promise.all([
    safe(['kanban', 'list', '--json']),
    run(bin, ['cron', 'list'], { timeoutMs: 60000 }),
    run(bin, ['sessions', 'stats'], { timeoutMs: 60000 }),
    run(bin, ['skills', 'list'], { timeoutMs: 60000 }),
  ]);

  const cronJobs = (cronText.stdout || '')
    .split(/\r?\n/)
    .filter((line) => /^\s*[0-9a-f]{6,}|^\s*[-•]|job/i.test(line) && !/No scheduled jobs/i.test(line)).length;

  return {
    kanban: {
      total: Array.isArray(kanbanTasks) ? kanbanTasks.length : null,
      running: Array.isArray(kanbanTasks)
        ? kanbanTasks.filter((task) => /running|doing|progress/i.test(String(task?.status ?? task?.state ?? ''))).length
        : null,
    },
    cron: { jobs: cronJobs, raw: (cronText.stdout || '').split(/\r?\n/).slice(0, 4).join('\n') },
    sessions: { text: (sessionsText.stdout || '').split(/\r?\n/).slice(0, 6).join('\n') },
    skills: { count: countSkillLines(skillsText.stdout || '') },
  };
}

function countSkillLines(text) {
  const lines = String(text || '').split(/\r?\n/);
  let count = 0;
  let started = false;
  for (const line of lines) {
    if (/^\s*[─━-]{3,}/.test(line)) {
      started = true;
      continue;
    }
    if (started && /^\s*\S/.test(line)) count += 1;
  }
  return count || null;
}
