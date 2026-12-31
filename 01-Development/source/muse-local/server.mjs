#!/usr/bin/env node
// Muse 本地版 — 独立重写的本地优先桌面助手后端（零依赖）
// 设计目标：无登录、不连接 muse.ai / meta.ai / meta.com 任何后端，数据只留本机。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const VERSION = '1.0.0';
const DATA_DIR = process.env.MUSE_LOCAL_DATA || path.join(os.homedir(), '.muse-local');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const WORKSPACE_DIR = path.join(DATA_DIR, 'workspace');
const DEFAULT_PORT = Number(process.env.MUSE_LOCAL_PORT || 38765);

// 官方 Muse/Meta 后端域名：服务端主动阻断，绝不发起连接。
const BLOCKED_HOSTS = [
  'muse.ai', 'meta.ai', 'meta.com', 'facebook.com', 'fb.com', 'fbcdn.net',
  'instagram.com', 'whatsapp.com', 'messenger.com', 'oculus.com', 'threads.net',
];

// ---------------------------------------------------------------------------
// 存储
// ---------------------------------------------------------------------------
const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
function toStr(v, fallback = '') {
  return typeof v === 'string' ? v : v == null ? fallback : String(v);
}

function defaultSettings() {
  return {
    provider: 'offline', // offline | openai
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 0.7,
    systemPrompt:
      '你是 Muse 本地版，一个运行在用户本机上的私人 AI 助手。回答直接、准确、有用；需要时使用本地工具读取工作区文件。你无法访问互联网，也不要声称连接了任何远程服务。',
    theme: 'light',
    fontSize: 15,
    sendKey: 'enter', // enter | ctrl-enter
    enableTools: true,
    showTimestamps: true,
    dsh: { useKernel: true, profile: 'dsh' },
    requireApproval: true,
    permissions: { files: true, writeFiles: true, browser: true, clipboard: true, calendar: true },
  };
}

function defaultStore() {
  return {
    version: 1,
    profile: {
      name: '本地用户',
      color: '#7c6cff',
      id: 'local-owner',
      agentName: 'Muse',
      agentColor: '#f2a65a',
      onboarded: false,
    },
    settings: defaultSettings(),
    conversations: [],
    memory: [],
    spaces: [],
    goals: [],
    schedules: [],
    inbox: [],
  };
}

// 空间模板：空间 = 对话里「描绘一个工具」，这里用可离线运行的本地小组件实现
const SPACE_TEMPLATES = {
  checklist: {
    label: '清单 / 待办',
    desc: '可勾选的待办事项列表',
    create: () => ({ items: [{ id: randomUUID(), text: '第一件事（点我编辑）', done: false }] }),
  },
  notes: {
    label: '便签板',
    desc: '一格格彩色便签，随手记想法',
    create: () => ({ notes: [{ id: randomUUID(), text: '在这里写点什么…', color: 'yellow' }] }),
  },
  tracker: {
    label: '习惯追踪',
    desc: '设定目标次数，点一次 +1，看进度条',
    create: () => ({ items: [{ id: randomUUID(), label: '每天喝水', value: 0, target: 8 }] }),
  },
  budget: {
    label: '记账 / 预算',
    desc: '记录收支，自动汇总',
    create: () => ({ entries: [] }),
  },
};

function normalizeStore(raw) {
  const base = defaultStore();
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    ...base,
    ...data,
    profile: { ...base.profile, ...(data.profile || {}) },
    settings: { ...base.settings, ...(data.settings || {}) },
    conversations: Array.isArray(data.conversations) ? data.conversations : [],
    memory: Array.isArray(data.memory) ? data.memory : [],
    spaces: Array.isArray(data.spaces) ? data.spaces : [],
    goals: Array.isArray(data.goals) ? data.goals : [],
    schedules: Array.isArray(data.schedules) ? data.schedules : [],
    inbox: Array.isArray(data.inbox) ? data.inbox : [],
  };
}

function loadStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    return normalizeStore(JSON.parse(stripBom(raw)));
  } catch {
    return defaultStore();
  }
}

let store = loadStore();

function saveStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STORE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_FILE);
}

function ensureDirs() {
  for (const d of [DATA_DIR, UPLOAD_DIR, WORKSPACE_DIR]) fs.mkdirSync(d, { recursive: true });
}
ensureDirs();

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readBody(req, limit = 24 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求 JSON 无效'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function publicSettings() {
  return { ...store.settings };
}

function permAllowed(key) {
  const p = store.settings.permissions;
  return !p || p[key] !== false;
}

function conversationSummary(c) {
  const last = c.messages[c.messages.length - 1];
  return {
    id: c.id,
    title: c.title,
    pinned: !!c.pinned,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    messageCount: c.messages.length,
    preview: last ? toStr(last.content).replace(/\s+/g, ' ').slice(0, 80) : '',
  };
}

function sortedSummaries() {
  const list = store.conversations.map(conversationSummary);
  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
  return list;
}

function findConversation(id) {
  return store.conversations.find((c) => c.id === id) || null;
}

function touch(c, titleFromText) {
  c.updatedAt = Date.now();
  if ((!c.title || c.title === '新对话') && titleFromText) {
    const t = titleFromText.replace(/\s+/g, ' ').trim();
    c.title = t.length > 26 ? t.slice(0, 26) + '…' : t || '新对话';
  }
}

// ---------------------------------------------------------------------------
// 提供商校验：只允许用户显式配置的端点，Meta/Muse 域名一律阻断
// ---------------------------------------------------------------------------
function assertAllowedProvider(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('模型端点不是有效的 URL'), { status: 400 });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw Object.assign(new Error('模型端点只支持 http/https'), { status: 400 });
  }
  const host = u.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith('.' + blocked)) {
      throw Object.assign(
        new Error(`已阻断：${host} 是 Muse/Meta 官方后端域名，本地版不会连接它。请改用本地模型端点（如 http://127.0.0.1:11434/v1）。`),
        { status: 400 },
      );
    }
  }
  return u;
}

function providerBase(settings) {
  if (!settings.baseUrl) throw Object.assign(new Error('尚未配置模型端点（设置 → 模型）'), { status: 400 });
  assertAllowedProvider(settings.baseUrl);
  return String(settings.baseUrl).trim().replace(/\/+$/, '');
}

function authHeaders(settings) {
  const h = { 'Content-Type': 'application/json' };
  if (settings.apiKey) h.Authorization = `Bearer ${settings.apiKey}`;
  return h;
}

// ---------------------------------------------------------------------------
// DSH（023 的 Rust DeepSeek Harness）桥接：读取它的内核提示词与全部插件
// ---------------------------------------------------------------------------
const DSH_APP_ROOT = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'DeepSeekHarnessRust');

function resolveDshRoots() {
  const altHome = path.join(os.homedir(), '.dsh');
  if (fs.existsSync(path.join(DSH_APP_ROOT, 'dsh-home'))) {
    return { root: DSH_APP_ROOT, home: path.join(DSH_APP_ROOT, 'dsh-home') };
  }
  if (fs.existsSync(path.join(altHome, 'dsh-home'))) return { root: altHome, home: path.join(altHome, 'dsh-home') };
  return { root: DSH_APP_ROOT, home: path.join(DSH_APP_ROOT, 'dsh-home') };
}

function dshPaths(profile) {
  const { root, home } = resolveDshRoots();
  const profileDir = path.join(home, 'profiles', profile || 'dsh');
  let shellPort = null;
  for (const f of [path.join(root, 'rust-shell-port'), path.join(home, 'rust-shell-port')]) {
    try {
      const n = Number(fs.readFileSync(f, 'utf8').trim());
      if (n > 0) { shellPort = n; break; }
    } catch {}
  }
  return { root, home, profileDir, shellPort, agentsMd: path.join(profileDir, 'AGENTS.md') };
}

function extractKernelBlock(text) {
  const beginMark = '<!-- DSH-KERNEL-PROMPT:BEGIN';
  const endMark = '<!-- DSH-KERNEL-PROMPT:END -->';
  const b = text.indexOf(beginMark);
  const e = text.indexOf(endMark);
  if (b >= 0 && e > b) return text.slice(b, e + endMark.length);
  return text;
}

function readDshKernel(profile) {
  const p = dshPaths(profile);
  for (const f of [p.agentsMd, path.join(p.home, 'prompt-inject.md'), path.join(p.home, 'AGENTS.md')]) {
    try {
      const t = fs.readFileSync(f, 'utf8');
      if (t.trim()) return { text: extractKernelBlock(t), source: f, bytes: Buffer.byteLength(t) };
    } catch {}
  }
  return { text: '', source: null, bytes: 0 };
}

function readPluginMeta(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return { name: j.name || path.basename(dir), version: j.version || '', description: j.description || '' };
  } catch {
    return { name: path.basename(dir), version: '', description: '' };
  }
}

function listDshPluginsSync(profile, home) {
  const p = dshPaths(profile);
  const profileDir = p.profileDir;
  const out = [];
  const seen = new Set();
  let bundles = [];
  let deps = {};
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
    bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
    deps = pkg?.dependencies || {};
  } catch {}
  for (const b of bundles) {
    const meta = { id: b, enabled: true };
    const dep = deps[b];
    let dir = null;
    if (typeof dep === 'string') {
      const m = /^link:(.+)$/.exec(dep);
      if (m) dir = m[1];
      else if (deps[b]) dir = path.join(profileDir, 'node_modules', b);
    }
    if (!dir) {
      // bundle 内部核心包（@deepseek-ai/*）
      meta.core = true;
      meta.name = b;
      meta.version = '';
      meta.description = 'DSH 内置核心 bundle';
    } else {
      const pm = readPluginMeta(dir);
      meta.name = pm.name; meta.version = pm.version; meta.description = pm.description; meta.dir = dir;
    }
    out.push(meta);
    seen.add(b);
    if (meta.name) seen.add(meta.name);
  }
  try {
    const pluginsDir = path.join(home, 'plugins');
    for (const ent of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === 'node_modules') continue;
      const dir = path.join(pluginsDir, ent.name);
      const pm = readPluginMeta(dir);
      if (seen.has(pm.name) || seen.has(ent.name)) continue;
      out.push({ id: ent.name, name: pm.name, version: pm.version, description: pm.description, dir, enabled: false, installedOnly: true });
    }
  } catch {}
  return out;
}

function listDshMcpSync(profile) {
  const p = dshPaths(profile);
  const out = [];
  try {
    const yml = fs.readFileSync(path.join(p.profileDir, 'cordis.patch.yml'), 'utf8');
    const re = /-\s*id:\s*(mcp-server-[\w-]+)[\s\S]*?serverName:\s*([\w-]+)[\s\S]*?command:\s*"([^"]+)"/g;
    let m;
    while ((m = re.exec(yml))) {
      const block = yml.slice(m.index, m.index + 500);
      const args = [];
      const am = /args:\s*\n((?:\s+-\s*"[^"]*"\s*\n?)+)/.exec(block);
      if (am) for (const x of am[1].matchAll(/"([^"]*)"/g)) args.push(x[1]);
      out.push({ id: m[1], serverName: m[2], command: m[3], args });
    }
  } catch {}
  return out;
}

let dshCache = { at: 0, data: null };
async function getDshInfo(force = false) {
  if (!force && dshCache.data && Date.now() - dshCache.at < 1500) return dshCache.data;
  const profile = (store.settings.dsh && store.settings.dsh.profile) || 'dsh';
  const p = dshPaths(profile);
  const kernel = readDshKernel(profile);
  const info = {
    installed: fs.existsSync(p.home),
    home: p.home,
    profileDir: p.profileDir,
    profile,
    shellPort: p.shellPort,
    running: false,
    phase: null,
    hostUrl: null,
    shellVersion: null,
    unifiedHubInstalled: false,
    restarts: null,
    kernel: { installed: !!kernel.text, source: kernel.source, bytes: kernel.bytes, chars: kernel.text.length },
    plugins: listDshPluginsSync(profile, p.home),
    mcp: listDshMcpSync(profile),
    useKernel: !!(store.settings.dsh && store.settings.dsh.useKernel),
  };
  if (p.shellPort) {
    try {
      const r = await fetch(`http://127.0.0.1:${p.shellPort}/__desktop/status`, { signal: AbortSignal.timeout(900) });
      const j = await r.json();
      info.running = true;
      info.phase = j.phase || null;
      info.hostUrl = j.url || null;
      info.shellVersion = j.shellVersion || null;
      info.unifiedHubInstalled = !!j.unifiedHubInstalled;
      info.restarts = j.restarts ?? null;
      info.profile = j.profile || profile;
    } catch {}
  }
  info.shellUrl = p.shellPort ? `http://127.0.0.1:${p.shellPort}/` : null;
  dshCache = { at: Date.now(), data: info };
  return info;
}

// ---------------------------------------------------------------------------
// 本地审批（替代 Muse 的 Approvals）：敏感工具执行前等待用户批准
// ---------------------------------------------------------------------------
const pendingApprovals = new Map();
function requestApproval(emit, name, args) {
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingApprovals.delete(id);
      resolve({ approved: false, reason: '审批超时（90 秒未响应）' });
    }, 90000);
    pendingApprovals.set(id, { resolve, timer });
    emit({ type: 'approval', id, name, arguments: args });
  }).then((r) => {
    const entry = pendingApprovals.get(id);
    if (entry) { clearTimeout(entry.timer); pendingApprovals.delete(id); }
    return r;
  });
}
function resolveApproval(id, approved) {
  const entry = pendingApprovals.get(id);
  if (!entry) return false;
  entry.resolve({ approved: !!approved, reason: approved ? '' : '用户拒绝了该操作' });
  return true;
}

// ---------------------------------------------------------------------------
// 本地定时任务（替代 Muse 的 Scheduled tasks）+ 收件箱（替代 Inbox）
// ---------------------------------------------------------------------------
function describeSchedule(sc) {
  if (sc.mode === 'daily') return `每天 ${sc.at || '09:00'}`;
  const m = Number(sc.everyMinutes) || 60;
  return m >= 60 ? `每 ${Math.round(m / 60)} 小时` : `每 ${m} 分钟`;
}
function nextRunAt(sc, from = Date.now()) {
  if (!sc.enabled) return null;
  if (sc.mode === 'daily') {
    const [h, mi] = String(sc.at || '09:00').split(':').map(Number);
    const d = new Date(from);
    d.setHours(h || 9, mi || 0, 0, 0);
    if (d.getTime() <= from) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const every = Math.max(1, Number(sc.everyMinutes) || 60);
  const base = sc.lastRunAt || sc.createdAt || from;
  const next = base + every * 60000;
  return next > from ? next : from + every * 60000;
}
function pushInbox(title, text, extra = {}) {
  const item = { id: randomUUID(), title, text: String(text || '').slice(0, 600), at: Date.now(), read: false, ...extra };
  store.inbox.unshift(item);
  store.inbox = store.inbox.slice(0, 100);
  return item;
}
let scheduleBusy = false;
async function runSchedule(sc, trigger = 'schedule') {
  const settings = store.settings;
  const useOffline = settings.provider !== 'openai' || !settings.baseUrl.trim();
  let content = '';
  const conv = {
    id: randomUUID(),
    title: `[任务] ${sc.name}`.slice(0, 40),
    pinned: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    scheduleId: sc.id,
    messages: [{ id: randomUUID(), role: 'user', content: sc.prompt, createdAt: Date.now() }],
  };
  const assistantMsg = { id: randomUUID(), role: 'assistant', content: '', tools: [], model: useOffline ? '离线模式' : settings.model || 'default', createdAt: Date.now() };
  try {
    if (useOffline) {
      content = offlineReply(sc.prompt, []);
      assistantMsg.content = content;
    } else {
      const ctrl = new AbortController();
      const result = await runModelChat(conv, settings, [], () => {}, ctrl.signal, store.memory);
      content = result.content;
      assistantMsg.content = content;
      assistantMsg.tools = result.tools;
    }
  } catch (e) {
    assistantMsg.content = `⚠️ 定时任务执行失败：${e.message || e}`;
    content = assistantMsg.content;
  }
  conv.messages.push(assistantMsg);
  conv.updatedAt = Date.now();
  store.conversations.push(conv);
  sc.lastRunAt = Date.now();
  sc.lastResult = content.replace(/\s+/g, ' ').slice(0, 160);
  const title = `定时任务 · ${sc.name}`;
  pushInbox(title, content.replace(/\s+/g, ' ').slice(0, 400), { conversationId: conv.id, scheduleId: sc.id, trigger });
  saveStore();
  return { conversation: conv, content };
}
function scheduleTick() {
  if (scheduleBusy) return;
  scheduleBusy = true;
  (async () => {
    try {
      const now = Date.now();
      for (const sc of store.schedules) {
        if (!sc.enabled) continue;
        const next = sc.nextRunAt || nextRunAt(sc, now);
        if (next && next <= now) {
          sc.nextRunAt = nextRunAt(sc, now + 1000);
          try { await runSchedule(sc, 'schedule'); } catch {}
        }
      }
    } finally {
      scheduleBusy = false;
    }
  })();
}
setInterval(scheduleTick, 20000).unref?.();

// ---------------------------------------------------------------------------
// 数学求值（本地工具，离线可用）
// ---------------------------------------------------------------------------
function evaluateMath(expr) {
  const src = String(expr).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/π/g, 'pi');
  let i = 0;
  const peek = () => src[i];
  const eat = (ch) => {
    if (src[i] === ch) { i++; return true; }
    return false;
  };
  const parseExpr = () => {
    let v = parseTerm();
    for (;;) {
      if (eat('+')) v += parseTerm();
      else if (eat('-')) v -= parseTerm();
      else return v;
    }
  };
  const parseTerm = () => {
    let v = parsePower();
    for (;;) {
      if (eat('*')) v *= parsePower();
      else if (eat('/')) v /= parsePower();
      else if (eat('%')) v %= parsePower();
      else return v;
    }
  };
  const parsePower = () => {
    const base = parseFactor();
    if (eat('^')) return Math.pow(base, parsePower());
    return base;
  };
  const parseFactor = () => {
    if (eat('+')) return parseFactor();
    if (eat('-')) return -parseFactor();
    if (eat('(')) {
      const v = parseExpr();
      if (!eat(')')) throw new Error('缺少右括号');
      return v;
    }
    const m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
    if (m) { i += m[0].length; return Number(m[0]); }
    const f = /^[a-z]+/i.exec(src.slice(i));
    if (f) {
      i += f[0].length;
      const name = f[0].toLowerCase();
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (name === 'sqrt' || name === 'abs' || name === 'sin' || name === 'cos' || name === 'tan' || name === 'log' || name === 'ln' || name === 'floor' || name === 'ceil' || name === 'round') {
        if (!eat('(')) throw new Error('函数缺少括号');
        const arg = parseExpr();
        if (!eat(')')) throw new Error('缺少右括号');
        const map = { sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, floor: Math.floor, ceil: Math.ceil, round: Math.round };
        return map[name](arg);
      }
      throw new Error(`不支持的符号：${name}`);
    }
    throw new Error('无法解析表达式');
  };
  if (!src) throw new Error('空表达式');
  const value = parseExpr();
  if (i !== src.length) throw new Error('表达式含多余字符');
  if (!Number.isFinite(value)) throw new Error('结果不是有限数值');
  return value;
}

// ---------------------------------------------------------------------------
// 本地工具（供模型 function calling 调用，也可离线模式直接使用）
// ---------------------------------------------------------------------------
function resolveWorkspacePath(rel) {
  const base = path.resolve(WORKSPACE_DIR);
  const full = path.resolve(base, String(rel || '').replace(/^[/\\]+/, ''));
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error('路径超出本地工作区，已拒绝');
  }
  return full;
}

const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'get_current_time',
      description: '获取本机当前日期与时间。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: '计算数学表达式，支持 + - * / % ^ 括号和 sqrt/abs/sin/cos/tan/log/ln/round 等函数。',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: '数学表达式，例如 (3+4)*2^3' } },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_workspace_files',
      description: '列出本地工作区中的文件与文件夹。',
      parameters: { type: 'object', properties: { subdir: { type: 'string', description: '相对工作区的子目录，可省略' } }, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_workspace_file',
      description: '读取本地工作区内的文本文件内容。',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '相对工作区的文件路径' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_workspace_file',
      description: '在本地工作区内创建或覆盖一个文本文件。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区的文件路径' },
          content: { type: 'string', description: '要写入的文本内容' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_note',
      description: '把一条信息保存为本地记忆笔记。',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: '要记住的内容' } },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_notes',
      description: '列出本地保存的记忆笔记。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_url',
      description: '在用户的默认浏览器中打开一个网址（本地替代云端浏览器）。',
      parameters: { type: 'object', properties: { url: { type: 'string', description: '完整 http/https 网址' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: '抓取一个网页并返回正文文本（本地直接请求，不需要云端）。',
      parameters: { type: 'object', properties: { url: { type: 'string', description: '完整 http/https 网址' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_navigate',
      description: '在本地浏览器（Edge 无头）中打开网址并返回页面标题与正文摘要。',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'http/https 网址' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_read',
      description: '读取本地浏览器当前页面的标题、网址与正文文本。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: '在本地浏览器当前页面中点击匹配 CSS 选择器的元素。',
      parameters: { type: 'object', properties: { selector: { type: 'string', description: 'CSS 选择器' } }, required: ['selector'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: '在本地浏览器当前页面的输入框中填写文本（匹配 CSS 选择器）。',
      parameters: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' } }, required: ['selector', 'text'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_screenshot',
      description: '对本地浏览器当前页面截图并保存到本地工作区 screenshots 目录。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_close',
      description: '关闭本地浏览器（Edge 无头实例）。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clipboard_read',
      description: '读取本机剪贴板文本。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clipboard_write',
      description: '把文本写入本机剪贴板。',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_calendar',
      description: '读取本地工作区里 .ics 日历文件的日程安排。',
      parameters: { type: 'object', properties: { limit: { type: 'number', description: '最多返回条数，默认 20' } }, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_dsh_status',
      description: '查看 023 的 DSH（Rust DeepSeek Harness）内核与插件装载状态。',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];

const TOOL_NAMES = new Set(TOOL_DEFS.map((t) => t.function.name));

function executeTool(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  if (['list_workspace_files', 'read_workspace_file'].includes(name) && !permAllowed('files')) return '权限已关闭：本地文件访问（设置 → 权限）';
  if (name === 'write_workspace_file' && !permAllowed('writeFiles')) return '权限已关闭：本地文件写入（设置 → 权限）';
  switch (name) {
    case 'get_current_time': {
      const d = new Date();
      return d.toLocaleString('zh-CN', { hour12: false, weekday: 'long' }) + `（${d.toISOString()}）`;
    }
    case 'calculate': {
      const v = evaluateMath(a.expression);
      return `${a.expression} = ${Math.round(v * 1e12) / 1e12}`;
    }
    case 'list_workspace_files': {
      const dir = resolveWorkspacePath(a.subdir || '');
      if (!fs.existsSync(dir)) return `目录不存在：${a.subdir || '.'}`;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      if (!entries.length) return '（空目录）';
      return entries
        .map((e) => {
          const rel = path.relative(WORKSPACE_DIR, path.join(dir, e.name)).split(path.sep).join('/');
          if (e.isDirectory()) return `[目录] ${rel}/`;
          const sz = fs.statSync(path.join(dir, e.name)).size;
          return `[文件] ${rel} (${sz} 字节)`;
        })
        .join('\n');
    }
    case 'read_workspace_file': {
      const full = resolveWorkspacePath(a.path);
      if (!fs.existsSync(full)) return `文件不存在：${a.path}`;
      const buf = fs.readFileSync(full);
      const text = buf.subarray(0, 65536).toString('utf8');
      return text.length ? text : '（文件为空或二进制）';
    }
    case 'write_workspace_file': {
      const full = resolveWorkspacePath(a.path);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, toStr(a.content), 'utf8');
      return `已写入 ${path.relative(WORKSPACE_DIR, full).split(path.sep).join('/')}（${Buffer.byteLength(toStr(a.content))} 字节）`;
    }
    case 'save_note': {
      const note = { id: randomUUID(), text: toStr(a.text).slice(0, 2000), createdAt: Date.now() };
      store.memory.push(note);
      saveStore();
      return `已保存笔记（共 ${store.memory.length} 条）`;
    }
    case 'list_notes': {
      if (!store.memory.length) return '（暂无笔记）';
      return store.memory.map((n, idx) => `${idx + 1}. ${n.text}`).join('\n');
    }
    case 'open_url': {
      try {
        const u = new URL(String(a.url || ''));
        if (!['http:', 'https:'].includes(u.protocol)) return '只支持 http/https 网址';
        spawn('cmd', ['/c', 'start', '', u.toString()], { stdio: 'ignore', detached: true }).unref();
        return `已在默认浏览器中打开 ${u.toString()}`;
      } catch { return '网址无效'; }
    }
    case 'get_dsh_status': {
      const profile = (store.settings.dsh && store.settings.dsh.profile) || 'dsh';
      const k = readDshKernel(profile);
      const plugins = listDshPluginsSync(profile);
      const mcp = listDshMcpSync(profile);
      return [
        `内核提示词: ${k.text ? '已安装 ' + k.text.length + ' 字符（' + k.source + '）' : '未安装'}`,
        `注入状态: ${store.settings.dsh && store.settings.dsh.useKernel ? '开启' : '关闭'}`,
        `插件(${plugins.length}): ` + plugins.map((p) => `${p.name}${p.version ? '@' + p.version : ''}${p.enabled ? '' : '(未启用)'}`).join(', '),
        `MCP(${mcp.length}): ` + mcp.map((m) => m.serverName).join(', '),
      ].join('\n');
    }
    default:
      return `未知工具：${name}`;
  }
}

async function executeToolAsync(name, args) {
  if (name.startsWith('browser_') && !permAllowed('browser')) return '权限已关闭：本地浏览器（设置 → 权限）';
  if (name.startsWith('clipboard_') && !permAllowed('clipboard')) return '权限已关闭：剪贴板（设置 → 权限）';
  if (name === 'read_calendar' && !permAllowed('calendar')) return '权限已关闭：本地日历（设置 → 权限）';
  if (name === 'browser_navigate') {
    try {
      const u = new URL(String(args.url || ''));
      if (!['http:', 'https:'].includes(u.protocol)) return '只支持 http/https 网址';
      await ensureBrowser();
      await browserCdp('Page.navigate', { url: u.toString() });
      await sleepMs(1600);
      const snap = await browserSnapshot();
      return `已打开 ${snap.url}\n标题：${snap.title}\n正文摘要：${(snap.text || '').slice(0, 1500)}`;
    } catch (e) { return `浏览器打开失败：${e.message || e}`; }
  }
  if (name === 'browser_read') {
    try { await ensureBrowser(); const snap = await browserSnapshot(); return `网址：${snap.url}\n标题：${snap.title}\n正文：\n${snap.text}`; } catch (e) { return `浏览器读取失败：${e.message || e}`; }
  }
  if (name === 'browser_click') {
    try {
      await ensureBrowser();
      const sel = JSON.stringify(String(args.selector || ''));
      const r = await browserEvaluate(`(() => { const el = document.querySelector(${sel}); if (!el) return 'not-found'; el.scrollIntoView({block:'center'}); el.click(); return 'clicked'; })()`);
      await sleepMs(700);
      return r === 'clicked' ? `已点击 ${args.selector}` : `未找到元素：${args.selector}`;
    } catch (e) { return `点击失败：${e.message || e}`; }
  }
  if (name === 'browser_type') {
    try {
      await ensureBrowser();
      const sel = JSON.stringify(String(args.selector || ''));
      const text = JSON.stringify(String(args.text || ''));
      const r = await browserEvaluate(`(() => { const el = document.querySelector(${sel}); if (!el) return 'not-found'; el.focus(); const t = ${text}; if ('value' in el) el.value = t; else el.textContent = t; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); return 'typed'; })()`);
      return r === 'typed' ? `已在 ${args.selector} 填入文本（${String(args.text || '').length} 字符）` : `未找到元素：${args.selector}`;
    } catch (e) { return `填写失败：${e.message || e}`; }
  }
  if (name === 'browser_screenshot') {
    try {
      await ensureBrowser();
      const shot = await browserCdp('Page.captureScreenshot', { format: 'png' });
      const dir = path.join(WORKSPACE_DIR, 'screenshots');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `shot-${Date.now()}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      return `截图已保存：${file}`;
    } catch (e) { return `截图失败：${e.message || e}`; }
  }
  if (name === 'browser_close') { browserClose(); return '本地浏览器已关闭'; }
  if (name === 'clipboard_read') {
    const r = await runPowerShell(['Get-Clipboard -Raw']);
    if (!r.ok) return `读取剪贴板失败：${(r.err || '').trim().slice(0, 200)}`;
    return r.out ? r.out.slice(0, 4000) : '（剪贴板为空）';
  }
  if (name === 'clipboard_write') {
    const text = toStr(args.text);
    const r = await runPowerShell(['Set-Clipboard -Value ([Console]::In.ReadToEnd())'], text);
    return r.ok ? `已写入剪贴板（${text.length} 字符）` : `写入剪贴板失败：${(r.err || '').trim().slice(0, 200)}`;
  }
  if (name === 'read_calendar') {
    try {
      const cal = readLocalCalendar();
      if (!cal.files) return '本地工作区里没有找到 .ics 日历文件。把日历导出为 .ics 放到工作区目录即可。';
      if (!cal.events.length) return `找到 ${cal.files} 个 .ics 文件，但没有日程事件。`;
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      return cal.events.slice(0, limit).map((e) => `- ${e.start}${e.end ? ' → ' + e.end : ''} ${e.summary}${e.location ? ' @' + e.location : ''}`).join('\n');
    } catch (e) { return `读取日历失败：${e.message || e}`; }
  }
  if (name === 'fetch_url') {
    try {
      const u = new URL(String(args.url || ''));
      if (!['http:', 'https:'].includes(u.protocol)) return '只支持 http/https 网址';
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 MuseLocal' } });
      const html = await r.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
      return `HTTP ${r.status} · ${text.length} 字符\n${text.slice(0, 3500)}`;
    } catch (e) {
      return `抓取失败：${e.message || e}`;
    }
  }
  return executeTool(name, args);
}

// ---------------------------------------------------------------------------
// 本地浏览器自动化（替代 Muse 云端 CVM 浏览器）：用 Edge + DevTools 协议
// ---------------------------------------------------------------------------
const browserState = { proc: null, ws: null, targetWs: null, port: null, seq: 0, pending: new Map(), targetId: null, profileDir: path.join(DATA_DIR, 'browser-profile') };

function findEdgeExe() {
  const cands = [process.env.EDGE_EXE, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
  return cands.filter(Boolean).find((p) => fs.existsSync(p));
}

function browserCdp(method, params = {}, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    if (!browserState.targetWs || browserState.targetWs.readyState !== 1) return reject(new Error('浏览器未启动'));
    const id = ++browserState.seq;
    const timer = setTimeout(() => { browserState.pending.delete(id); reject(new Error('浏览器操作超时')); }, timeoutMs);
    browserState.pending.set(id, { resolve, reject, timer });
    try {
      browserState.targetWs.send(JSON.stringify({ id, method, params }));
    } catch (e) { clearTimeout(timer); browserState.pending.delete(id); reject(e); }
  });
}

async function browserConnectTarget() {
  const list = await (await fetch(`http://127.0.0.1:${browserState.port}/json/list`)).json().catch(() => null);
  let target = Array.isArray(list) ? list.find((t) => t.type === 'page') : null;
  if (!target) target = await (await fetch(`http://127.0.0.1:${browserState.port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('连接浏览器调试通道超时')), 8000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('连接浏览器调试通道失败')); });
  });
  browserState.targetWs = ws;
  browserState.targetId = target.id;
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && browserState.pending.has(m.id)) {
      const p = browserState.pending.get(m.id);
      clearTimeout(p.timer); browserState.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message || 'CDP 错误')); else p.resolve(m.result);
    }
  });
  ws.addEventListener('close', () => { if (browserState.targetWs === ws) browserState.targetWs = null; });
  await browserCdp('Page.enable').catch(() => {});
  await browserCdp('Runtime.enable').catch(() => {});
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureBrowser() {
  if (browserState.targetWs && browserState.targetWs.readyState === 1) return;
  if (!browserState.proc || browserState.proc.exitCode !== null) {
    const edge = findEdgeExe();
    if (!edge) throw new Error('未找到 Microsoft Edge，无法启动本地浏览器');
    fs.mkdirSync(browserState.profileDir, { recursive: true });
    const proc = spawn(edge, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${browserState.profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeFirstRunExperience', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    browserState.proc = proc;
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const t = setTimeout(() => reject(new Error('启动本地浏览器超时')), 10000);
      proc.stderr.on('data', (d) => {
        buf += d.toString();
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
      proc.on('exit', () => { clearTimeout(t); reject(new Error('本地浏览器进程已退出')); });
    });
    const port = Number(new URL(wsUrl).port);
    browserState.port = port;
  }
  await browserConnectTarget();
}

async function browserEvaluate(expression) {
  const r = await browserCdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '页面脚本执行失败');
  return r.result?.value;
}

async function browserSnapshot() {
  return browserEvaluate(`(() => { const t = document.body ? document.body.innerText : ''; return { url: location.href, title: document.title, text: t.slice(0, 3500), length: t.length }; })()`);
}

function browserClose() {
  try { browserState.targetWs?.close(); } catch {}
  browserState.targetWs = null;
  try { if (browserState.proc && browserState.proc.exitCode === null) browserState.proc.kill(); } catch {}
  browserState.proc = null;
  browserState.port = null;
}

// ---------------------------------------------------------------------------
// 本地连接器：剪贴板（PowerShell）与本地日历（.ics 文件）
// ---------------------------------------------------------------------------
function runPowerShell(args, inputText, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const proc = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { try { proc.kill(); } catch {} resolve({ ok: false, out: '', err: '超时' }); }, timeoutMs);
    proc.stdout.on('data', (d) => (out += d.toString()));
    proc.stderr.on('data', (d) => (err += d.toString()));
    proc.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: '', err: e.message }); });
    proc.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out, err }); });
    try { if (inputText) proc.stdin.write(inputText); proc.stdin.end(); } catch {}
  });
}

function parseIcsDate(v) {
  if (!v) return '';
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(v.trim());
  if (!m) return v;
  return `${m[1]}-${m[2]}-${m[3]}${m[4] ? ' ' + m[4] + ':' + m[5] : ''}`;
}

function readLocalCalendar() {
  const files = [];
  (function walk(dir, depth) {
    if (depth > 2) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.ics$/i.test(e.name)) files.push(full);
    }
  })(WORKSPACE_DIR, 0);
  const events = [];
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const block of text.split(/BEGIN:VEVENT/).slice(1)) {
      const get = (k) => { const m = new RegExp(`^${k}(?:;[^:]*)?:(.+)$`, 'm').exec(block); return m ? m[1].trim() : ''; };
      events.push({ summary: get('SUMMARY') || '(无标题)', start: parseIcsDate(get('DTSTART')), end: parseIcsDate(get('DTEND')), location: get('LOCATION'), file: path.basename(f) });
      if (events.length > 120) break;
    }
  }
  events.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { files: files.length, events };
}

// ---------------------------------------------------------------------------
// 离线模式应答（不依赖任何模型）
// ---------------------------------------------------------------------------
function offlineHelp() {
  return [
    '**离线模式已启用** —— 不需要登录，也不连接任何服务器。',
    '',
    '现在就能用的本地能力：',
    '- `/时间` 或「现在几点」：查看本机时间',
    '- `/算 表达式` 或「计算 1+2*3」：本地数学计算',
    '- `/记住 内容` 或「记住：…」：保存一条本地笔记',
    '- `/笔记` 或「我的笔记」：查看本地笔记',
    '- `/文件`：查看本地工作区',
    '- `/dsh`：查看 023 Rust DSH 内核与插件装载状态',
    '- `/帮助`：显示这条说明',
    '',
    '想聊天或写代码？在左下角 **设置 → 模型** 里接一个本地模型（Ollama / LM Studio / 任意 OpenAI 兼容端点），或直接填写你自己的模型 API。',
  ].join('\n');
}

function offlineReply(text, attachments) {
  const raw = text.trim();
  if (!raw) return '收到。';
  const lower = raw.toLowerCase();

  const attachLine = attachments && attachments.length
    ? `\n\n已附加 ${attachments.length} 个文件：${attachments.map((f) => f.name).join('、')}（离线模式下仅记录文件名，接入模型后会一并交给模型阅读）。`
    : '';

  if (raw === '/帮助' || raw === '/help' || raw.includes('帮助')) return offlineHelp();

  if (raw === '/时间' || raw === '/time' || /几点|什么时间|现在.*时间|今天.*几号|日期/.test(raw)) {
    return `现在是 **${new Date().toLocaleString('zh-CN', { hour12: false })}**。` + attachLine;
  }

  let expr = null;
  let m = /^\/算\s*(.+)$/.exec(raw);
  if (m) expr = m[1];
  if (!expr) {
    m = /^(?:计算|算一下|帮我算)\s*[:：]?\s*(.+)$/.exec(raw);
    if (m) expr = m[1];
  }
  if (!expr && /^[\d\s+\-*/%^().]+$/.test(raw) && /[\d]/.test(raw) && /[+\-*/%^]/.test(raw)) expr = raw;
  if (expr) {
    try {
      const v = evaluateMath(expr);
      return `**${expr} = ${Math.round(v * 1e12) / 1e12}**` + attachLine;
    } catch (e) {
      return `这个算式我没算出来：${e.message}。可以试试 \`/算 (3+4)*2\`。`;
    }
  }

  m = /^(?:\/记住|\/note|记住)\s*[:：]?\s*(.+)$/.exec(raw);
  if (m) {
    const note = { id: randomUUID(), text: m[1].slice(0, 2000), createdAt: Date.now() };
    store.memory.push(note);
    saveStore();
    return `好的，已记住：${note.text}（当前共 ${store.memory.length} 条笔记）`;
  }
  if (raw === '/笔记' || raw === '/notes' || /我的笔记|查看笔记|列出笔记/.test(raw)) {
    if (!store.memory.length) return '还没有本地笔记。说「记住：…」就能保存一条。';
    return store.memory.map((n, i) => `${i + 1}. ${n.text}`).join('\n');
  }
  if (raw === '/文件' || raw === '/files') {
    return '本地工作区：`' + WORKSPACE_DIR + '`\n\n' + executeTool('list_workspace_files', {});
  }
  if (raw === '/dsh' || /dsh.*状态|查看.*dsh|rust.*dsh/i.test(raw)) {
    const profile = (store.settings.dsh && store.settings.dsh.profile) || 'dsh';
    const k = readDshKernel(profile);
    const plugins = listDshPluginsSync(profile);
    const mcp = listDshMcpSync(profile);
    const lines = [
      `**023 Rust DSH 桥接状态**`,
      `- 内核提示词（FORGE CORE）：${k.text ? `已装载，${k.text.length} 字符，来源 \`${k.source}\`` : '未找到'}`,
      `- 对话注入：${store.settings.dsh && store.settings.dsh.useKernel ? '开启（接入模型后生效）' : '关闭'}`,
      `- 已启用 bundles：${plugins.filter((p) => p.enabled).map((p) => p.name).join('、') || '（无）'}`,
      plugins.some((p) => p.installedOnly) ? `- 已安装未启用：${plugins.filter((p) => p.installedOnly).map((p) => p.name).join('、')}` : '',
      `- MCP 服务：${mcp.map((m) => m.serverName).join('、') || '（无）'}`,
      '',
      '打开左侧「DSH」图标可查看全部插件与内核详情。',
    ].filter(Boolean);
    return lines.join('\n');
  }
  if (raw === '/清空笔记') {
    store.memory = [];
    saveStore();
    return '本地笔记已清空。';
  }
  if (/^(你好|hi|hello|嗨|在吗|哈喽)[!！。.~～\s]*$/i.test(lower)) {
    return '你好，我是 Muse 本地版。当前是**离线模式**（无需登录、不联网）。试试「现在几点」「计算 (3+4)*8」或「记住：明天上午十点开会」，也可以去设置里接入本地模型开始自由对话。';
  }
  if (/你是谁|介绍一下你|你是什么/.test(raw)) {
    return '我是 **Muse 本地版**——一个从零重写的桌面 AI 助手：没有登录页、不连接 Meta 服务器，聊天记录只保存在你这台电脑上。\n\n- 离线可用：时间、计算、本地笔记、本地文件工作区\n- 接上本地模型（Ollama / LM Studio）或任意 OpenAI 兼容端点后可自由对话并调用本地工具\n\n输入 `/帮助` 查看全部离线命令。' + attachLine;
  }

  return (
    '当前是**离线模式**，我还没有接入语言模型，所以只能处理本地指令（`/帮助` 查看）。\n\n' +
    '接入模型的方法：点击左下角「设置」→「模型」→ 选择 **Ollama**（默认 `http://127.0.0.1:11434/v1`）或 **LM Studio**（`http://127.0.0.1:1234/v1`），也可以填任意 OpenAI 兼容的地址与密钥。' +
    attachLine
  );
}

// ---------------------------------------------------------------------------
// 模型调用（OpenAI 兼容，SSE 流式，支持本地工具循环）
// ---------------------------------------------------------------------------
function buildMessages(conv, settings, attachments, memoryNotes) {
  const msgs = [];
  let sys = settings.systemPrompt || '';
  if (memoryNotes.length) {
    sys += '\n\n[本地记忆笔记]\n' + memoryNotes.map((n) => '- ' + n.text).join('\n');
  }
  if (settings.dsh && settings.dsh.useKernel) {
    const profile = settings.dsh.profile || 'dsh';
    const k = readDshKernel(profile);
    if (k.text) sys += '\n\n' + k.text;
    const plugins = listDshPluginsSync(profile).filter((x) => x.enabled && !x.core).map((x) => `${x.name}${x.version ? '@' + x.version : ''}`);
    const cores = listDshPluginsSync(profile).filter((x) => x.enabled && x.core).map((x) => x.name);
    const mcp = listDshMcpSync(profile).map((m) => m.serverName);
    const lines = [];
    if (cores.length) lines.push('[DSH 内核 bundles] ' + cores.join(', '));
    if (plugins.length) lines.push('[DSH 已装载插件] ' + plugins.join(', '));
    if (mcp.length) lines.push('[DSH MCP 服务] ' + mcp.join(', '));
    if (lines.length) sys += '\n\n' + lines.join('\n');
  }
  sys += `\n\n[本地工作区路径] ${WORKSPACE_DIR}`;
  if (sys.trim()) msgs.push({ role: 'system', content: sys.trim() });
  for (const m of conv.messages) {
    if (m.role === 'user') {
      let content = toStr(m.content);
      if (m.attachments && m.attachments.length) {
        const extra = m.attachments
          .map((a) => `\n\n--- 附件：${a.name} ---\n${a.content ? a.content.slice(0, 12000) : '(仅文件名)'}`)
          .join('');
        content += extra;
      }
      msgs.push({ role: 'user', content });
    } else if (m.role === 'assistant') {
      if (m.content) msgs.push({ role: 'assistant', content: toStr(m.content) });
    }
  }
  return msgs;
}

async function openAIRequest(settings, payload, signal) {
  const base = providerBase(settings);
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(settings),
    body: JSON.stringify(payload),
    signal,
  });
  return res;
}

// 流式读取一轮 chat completion。returns {content, toolCalls, finishReason}
async function streamOneRound(settings, payload, onDelta, signal) {
  const res = await openAIRequest(settings, payload, signal);
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    let detail = bodyText.slice(0, 400);
    try {
      const j = JSON.parse(bodyText);
      detail = j?.error?.message || j?.message || detail;
    } catch {}
    throw Object.assign(new Error(`模型接口返回 ${res.status}${detail ? '：' + detail : ''}`), { status: 502, upstreamStatus: res.status });
  }
  const ctype = res.headers.get('content-type') || '';
  // 非流式兜底
  if (!res.body || !ctype.includes('text/event-stream')) {
    const j = await res.json().catch(() => null);
    const choice = j?.choices?.[0];
    const message = choice?.message || {};
    const content = toStr(message.content);
    if (content) onDelta(content);
    const toolCalls = (message.tool_calls || []).map((tc, i) => ({
      index: tc.index ?? i,
      id: tc.id || `call_${i}`,
      name: tc.function?.name || '',
      arguments: tc.function?.arguments || '',
    }));
    return { content, toolCalls, finishReason: choice?.finish_reason || 'stop' };
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let content = '';
  const toolCalls = [];
  let finishReason = 'stop';

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let j;
    try { j = JSON.parse(data); } catch { return; }
    const choice = j?.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onDelta(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? toolCalls.length;
        while (toolCalls.length <= idx) toolCalls.push({ index: toolCalls.length, id: '', name: '', arguments: '' });
        const slot = toolCalls[idx];
        if (tc.id) slot.id = tc.id;
        if (tc.function?.name) slot.name += tc.function.name;
        if (tc.function?.arguments) slot.arguments += tc.function.arguments;
      }
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      handleLine(line);
    }
  }
  if (buf) handleLine(buf);
  for (const tc of toolCalls) if (!tc.id) tc.id = `call_${tc.index}`;
  return { content, toolCalls: toolCalls.sort((a, b) => a.index - b.index), finishReason };
}

async function runModelChat(conv, settings, attachments, emit, signal, memoryNotes) {
  const messages = buildMessages(conv, settings, attachments, memoryNotes);
  const toolsEnabled = !!settings.enableTools;
  const toolEvents = [];
  let finalContent = '';

  for (let round = 0; round < 5; round++) {
    const payload = {
      model: settings.model || 'default',
      messages,
      stream: true,
      temperature: Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 0.7,
    };
    if (toolsEnabled) {
      payload.tools = TOOL_DEFS;
      payload.tool_choice = 'auto';
    }

    let r;
    try {
      r = await streamOneRound(settings, payload, (d) => emit({ type: 'delta', text: d }), signal);
    } catch (err) {
      // 部分端点不支持 tools，降级重试一次
      if (toolsEnabled && round === 0 && err.upstreamStatus && err.upstreamStatus >= 400 && err.upstreamStatus < 500) {
        payload.tools = undefined;
        payload.tool_choice = undefined;
        r = await streamOneRound(settings, payload, (d) => emit({ type: 'delta', text: d }), signal);
      } else {
        throw err;
      }
    }

    finalContent += r.content || '';
    if (!r.toolCalls.length) break;

    // 记录 assistant 的 tool_calls 消息并执行工具
    messages.push({
      role: 'assistant',
      content: r.content || null,
      tool_calls: r.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      })),
    });

    for (const tc of r.toolCalls) {
      let args = {};
      let parseErr = '';
      try {
        args = JSON.parse(tc.arguments || '{}');
      } catch {
        parseErr = '参数不是合法 JSON';
      }
      let result;
      if (parseErr) result = '工具调用失败：' + parseErr;
      else if (!TOOL_NAMES.has(tc.name)) result = `未知工具：${tc.name}`;
      else {
        const needsApproval = (settings.requireApproval !== false) && ['write_workspace_file', 'save_note'].includes(tc.name);
        let allowed = true;
        if (needsApproval) {
          const decision = await requestApproval(emit, tc.name, args);
          allowed = decision.approved;
          if (!allowed) result = `未执行：${decision.reason || '用户拒绝'}`;
        }
        if (allowed) {
          try { result = String(await executeToolAsync(tc.name, args)); } catch (e) { result = `工具执行失败：${e.message}`; }
        }
      }
      toolEvents.push({ name: tc.name, arguments: args, result });
      emit({ type: 'tool', name: tc.name, arguments: args, result });
      messages.push({ role: 'tool', tool_call_id: tc.id, content: result });
    }
  }

  return { content: finalContent, tools: toolEvents };
}

// ---------------------------------------------------------------------------
// HTTP 路由
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = decodeURIComponent(rel);
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('forbidden');
  }
  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  });
}

function sseStart(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
}
const sseSend = (res, obj) => {
  if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
};

async function handleChat(req, res, body) {
  const { conversationId, text, attachments, regenerate } = body || {};
  const conv = findConversation(conversationId);
  if (!conv) return sendJson(res, 404, { error: '会话不存在' });

  let userText = toStr(text).trim();
  let atts = Array.isArray(attachments) ? attachments.filter((a) => a && typeof a.name === 'string') : [];

  if (regenerate) {
    // 去掉最后一个 assistant 回合
    while (conv.messages.length && conv.messages[conv.messages.length - 1].role === 'assistant') conv.messages.pop();
    const lastUser = [...conv.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return sendJson(res, 400, { error: '没有可重新生成的提问' });
    userText = lastUser.content;
    atts = lastUser.attachments || [];
  } else {
    if (!userText) return sendJson(res, 400, { error: '消息不能为空' });
    const userMsg = {
      id: randomUUID(),
      role: 'user',
      content: userText,
      attachments: atts.map((a) => ({ name: String(a.name).slice(0, 200), content: toStr(a.content).slice(0, 50000) })),
      createdAt: Date.now(),
    };
    conv.messages.push(userMsg);
    touch(conv, userText);
    saveStore();
  }

  const settings = store.settings;
  const useOffline = settings.provider !== 'openai' || !settings.baseUrl.trim();
  const assistantMsg = {
    id: randomUUID(),
    role: 'assistant',
    content: '',
    tools: [],
    model: useOffline ? '离线模式' : settings.model || 'default',
    createdAt: Date.now(),
  };

  sseStart(res);
  sseSend(res, { type: 'start', messageId: assistantMsg.id, offline: useOffline });

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  let aborted = false;
  const emit = (evt) => {
    if (evt.type === 'delta') {
      assistantMsg.content += evt.text;
      sseSend(res, evt);
    } else {
      if (evt.type === 'tool') assistantMsg.tools.push({ name: evt.name, arguments: evt.arguments, result: evt.result });
      sseSend(res, evt);
    }
  };

  try {
    if (useOffline) {
      const full = offlineReply(userText, atts);
      // 按小块流式输出，模拟打字效果
      for (let i = 0; i < full.length; i += 3) {
        if (controller.signal.aborted) { aborted = true; break; }
        emit({ type: 'delta', text: full.slice(i, i + 3) });
        await new Promise((r) => setTimeout(r, 8));
      }
    } else {
      try {
        const result = await runModelChat(conv, settings, atts, emit, controller.signal, store.memory);
        assistantMsg.content = result.content;
        assistantMsg.tools = result.tools;
      } catch (e) {
        if (e.name === 'AbortError' || controller.signal.aborted) aborted = true;
        else throw e;
      }
    }
  } catch (e) {
    sseSend(res, { type: 'error', message: e.message || String(e) });
    if (!assistantMsg.content && !assistantMsg.tools.length) {
      conv.messages.push({ ...assistantMsg, content: `⚠️ 生成失败：${e.message || e}`, error: true });
      saveStore();
      sseSend(res, { type: 'done', aborted: false, conversation: conv, assistant: assistantMsg });
      return res.end();
    }
  }

  if (aborted && !assistantMsg.content) {
    // 没产出就停止：不保存空回复
  } else {
    if (aborted) assistantMsg.content += '\n\n_（已停止生成）_';
    if (assistantMsg.content || assistantMsg.tools.length) conv.messages.push(assistantMsg);
  }
  conv.updatedAt = Date.now();
  saveStore();
  sseSend(res, { type: 'done', aborted, conversation: conv, assistant: assistantMsg });
  res.end();
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';

  {
    let am = /^\/api\/approvals\/([^/]+)$/.exec(p);
    if (am && method === 'POST') {
      const body = await readBody(req);
      const ok = resolveApproval(am[1], !!body.approve);
      return sendJson(res, 200, { ok });
    }
  }

  if (method === 'GET' && p === '/api/schedules') {
    return sendJson(res, 200, { schedules: store.schedules.map((sc) => ({ ...sc, nextRunAt: nextRunAt(sc) })) });
  }
  if (method === 'POST' && p === '/api/schedules') {
    const body = await readBody(req);
    const name = toStr(body.name).trim().slice(0, 40) || '未命名任务';
    const prompt = toStr(body.prompt).trim().slice(0, 2000);
    if (!prompt) return sendJson(res, 400, { error: '任务内容不能为空' });
    const mode = body.mode === 'daily' ? 'daily' : 'interval';
    const sc = {
      id: randomUUID(),
      name,
      prompt,
      mode,
      everyMinutes: Math.max(1, Math.min(1440, Number(body.everyMinutes) || 60)),
      at: /^\d{1,2}:\d{2}$/.test(toStr(body.at)) ? toStr(body.at) : '09:00',
      enabled: true,
      createdAt: Date.now(),
      lastRunAt: null,
      lastResult: null,
    };
    sc.nextRunAt = nextRunAt(sc);
    store.schedules.push(sc);
    saveStore();
    return sendJson(res, 200, { schedule: { ...sc, nextRunAt: nextRunAt(sc) }, schedules: store.schedules.map((x) => ({ ...x, nextRunAt: nextRunAt(x) })) });
  }
  {
    const sm = /^\/api\/schedules\/([^/]+)(\/run)?$/.exec(p);
    if (sm) {
      const sc = store.schedules.find((x) => x.id === sm[1]);
      if (!sc) return sendJson(res, 404, { error: '任务不存在' });
      if (method === 'POST' && sm[2]) {
        // 立即运行
        try {
          const r = await runSchedule(sc, 'manual');
          return sendJson(res, 200, { ok: true, conversation: r.conversation, schedules: store.schedules.map((x) => ({ ...x, nextRunAt: nextRunAt(x) })), inbox: store.inbox });
        } catch (e) {
          return sendJson(res, 500, { error: e.message || String(e) });
        }
      }
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readBody(req);
        if (typeof body.name === 'string' && body.name.trim()) sc.name = body.name.trim().slice(0, 40);
        if (typeof body.prompt === 'string' && body.prompt.trim()) sc.prompt = body.prompt.trim().slice(0, 2000);
        if (body.mode === 'daily' || body.mode === 'interval') sc.mode = body.mode;
        if (body.everyMinutes !== undefined) sc.everyMinutes = Math.max(1, Math.min(1440, Number(body.everyMinutes) || 60));
        if (typeof body.at === 'string' && /^\d{1,2}:\d{2}$/.test(body.at)) sc.at = body.at;
        if (typeof body.enabled === 'boolean') sc.enabled = body.enabled;
        sc.nextRunAt = nextRunAt(sc);
        saveStore();
        return sendJson(res, 200, { schedule: { ...sc, nextRunAt: sc.nextRunAt }, schedules: store.schedules.map((x) => ({ ...x, nextRunAt: nextRunAt(x) })) });
      }
      if (method === 'DELETE') {
        store.schedules = store.schedules.filter((x) => x.id !== sc.id);
        saveStore();
        return sendJson(res, 200, { ok: true, schedules: store.schedules.map((x) => ({ ...x, nextRunAt: nextRunAt(x) })) });
      }
    }
  }

  if (method === 'GET' && p === '/api/inbox') return sendJson(res, 200, { inbox: store.inbox });
  if (method === 'POST' && p === '/api/inbox/read') {
    const body = await readBody(req);
    if (body.all) store.inbox.forEach((i) => { i.read = true; });
    else { const it = store.inbox.find((x) => x.id === body.id); if (it) it.read = true; }
    saveStore();
    return sendJson(res, 200, { inbox: store.inbox });
  }
  if (method === 'POST' && p === '/api/inbox/delete') {
    const body = await readBody(req);
    store.inbox = store.inbox.filter((x) => x.id !== body.id);
    saveStore();
    return sendJson(res, 200, { inbox: store.inbox });
  }
  if (method === 'POST' && p === '/api/inbox/clear') {
    store.inbox = [];
    saveStore();
    return sendJson(res, 200, { inbox: store.inbox });
  }

  if (method === 'GET' && p === '/api/connectors') {
    const cal = readLocalCalendar();
    return sendJson(res, 200, {
      connectors: [
        { id: 'workspace', name: '本地工作区文件', desc: WORKSPACE_DIR, status: 'active', kind: 'local' },
        { id: 'uploads', name: '对话附件', desc: UPLOAD_DIR, status: 'active', kind: 'local' },
        { id: 'memory', name: '记忆笔记', desc: `${store.memory.length} 条`, status: 'active', kind: 'local' },
        { id: 'calendar', name: '本地日历 (.ics)', desc: cal.files ? `${cal.files} 个日历文件，${cal.events.length} 条日程` : '把 .ics 放进工作区即可', status: cal.files ? 'active' : 'idle', kind: 'local' },
        { id: 'clipboard', name: '系统剪贴板', desc: '通过 PowerShell 读写本机剪贴板', status: 'active', kind: 'local' },
        { id: 'browser', name: '本机浏览器 (Edge)', desc: browserState.proc && browserState.proc.exitCode === null ? '无头实例运行中' : '调用时启动', status: 'active', kind: 'local' },
        { id: 'dsh', name: '023 Rust DSH', desc: '内核 + 插件 + MCP 桥接', status: 'active', kind: 'local' },
        { id: 'gmail', name: 'Gmail', desc: '需要 Meta 云端 OAuth · 离线不可用', status: 'unavailable', kind: 'external' },
        { id: 'gcal', name: 'Google Calendar', desc: '外部账号 · 离线不可用', status: 'unavailable', kind: 'external' },
        { id: 'outlook', name: 'Outlook', desc: '外部账号 · 离线不可用', status: 'unavailable', kind: 'external' },
        { id: 'instagram', name: 'Instagram', desc: '外部账号 · 离线不可用', status: 'unavailable', kind: 'external' },
      ],
    });
  }

  if (method === 'GET' && p === '/api/dsh/info') {
    const info = await getDshInfo(url.searchParams.get('force') === '1');
    return sendJson(res, 200, { dsh: info });
  }
  if (method === 'POST' && p === '/api/dsh/launch') {
    const info = await getDshInfo(true);
    if (info.running) return sendJson(res, 200, { ok: true, already: true });
    const cands = [
      path.resolve(APP_DIR, '..', '..', 'DSH-Rust', 'DSH-Rust.exe'),
      path.resolve(APP_DIR, '..', '..', '..', '..', '..', '03-Distribution', 'portable', 'DSH-Rust', 'DSH-Rust.exe'),
      'C:\\Users\\h2\\Desktop\\023\\03-Distribution\\portable\\DSH-Rust\\DSH-Rust.exe',
    ];
    const exe = cands.find((c) => fs.existsSync(c));
    if (!exe) return sendJson(res, 200, { ok: false, error: '未找到 DSH-Rust.exe' });
    try {
      spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).unref();
      return sendJson(res, 200, { ok: true, launched: true, exe });
    } catch (e) { return sendJson(res, 200, { ok: false, error: e.message || String(e) }); }
  }

  if (method === 'GET' && p === '/api/dsh/kernel') {
    const profile = (store.settings.dsh && store.settings.dsh.profile) || 'dsh';
    const k = readDshKernel(profile);
    return sendJson(res, 200, { text: k.text, source: k.source, chars: k.text.length });
  }

  if (method === 'GET' && p === '/api/state') {
    return sendJson(res, 200, {
      profile: store.profile,
      settings: publicSettings(),
      conversations: sortedSummaries(),
      memory: store.memory,
      spaces: store.spaces,
      goals: store.goals,
      schedules: store.schedules.map((sc) => ({ ...sc, nextRunAt: nextRunAt(sc) })),
      inbox: store.inbox,
      spaceTemplates: Object.entries(SPACE_TEMPLATES).map(([k, v]) => ({ id: k, label: v.label, desc: v.desc })),
      runtime: {
        version: VERSION,
        dataDir: DATA_DIR,
        workspaceDir: WORKSPACE_DIR,
        platform: `${process.platform} ${process.arch}`,
        node: process.version,
        blockedHosts: BLOCKED_HOSTS,
        offline: true,
      },
    });
  }

  if (method === 'GET' && p === '/api/conversations') {
    return sendJson(res, 200, { conversations: sortedSummaries() });
  }

  if (method === 'POST' && p === '/api/conversations') {
    const body = await readBody(req);
    const conv = {
      id: randomUUID(),
      title: toStr(body.title, '').trim() || '新对话',
      pinned: !!body.pinned,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    store.conversations.push(conv);
    saveStore();
    return sendJson(res, 200, { conversation: conv, conversations: sortedSummaries() });
  }

  let m = /^\/api\/conversations\/([^/]+)$/.exec(p);
  if (m) {
    const conv = findConversation(m[1]);
    if (!conv) return sendJson(res, 404, { error: '会话不存在' });
    if (method === 'GET') return sendJson(res, 200, { conversation: conv });
    if (method === 'PATCH' || method === 'PUT') {
      const body = await readBody(req);
      if (typeof body.title === 'string' && body.title.trim()) conv.title = body.title.trim().slice(0, 80);
      if (typeof body.pinned === 'boolean') conv.pinned = body.pinned;
      if (typeof body.clear === 'boolean' && body.clear) conv.messages = [];
      conv.updatedAt = Date.now();
      saveStore();
      return sendJson(res, 200, { conversation: conv, conversations: sortedSummaries() });
    }
    if (method === 'DELETE') {
      store.conversations = store.conversations.filter((c) => c.id !== conv.id);
      saveStore();
      return sendJson(res, 200, { ok: true, conversations: sortedSummaries() });
    }
  }

  m = /^\/api\/conversations\/([^/]+)\/truncate$/.exec(p);
  if (m && method === 'POST') {
    const conv = findConversation(m[1]);
    if (!conv) return sendJson(res, 404, { error: '会话不存在' });
    const body = await readBody(req);
    const idx = conv.messages.findIndex((x) => x.id === body.messageId);
    if (idx < 0) return sendJson(res, 400, { error: '消息不存在' });
    conv.messages = conv.messages.slice(0, idx);
    conv.updatedAt = Date.now();
    saveStore();
    return sendJson(res, 200, { conversation: conv });
  }

  m = /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)$/.exec(p);
  if (m && method === 'DELETE') {
    const conv = findConversation(m[1]);
    if (!conv) return sendJson(res, 404, { error: '会话不存在' });
    conv.messages = conv.messages.filter((x) => x.id !== m[2]);
    conv.updatedAt = Date.now();
    saveStore();
    return sendJson(res, 200, { conversation: conv });
  }

  if (method === 'POST' && p === '/api/chat') {
    const body = await readBody(req);
    return handleChat(req, res, body);
  }

  if (method === 'GET' && p === '/api/settings') return sendJson(res, 200, { settings: publicSettings() });

  if (method === 'PUT' && p === '/api/settings') {
    const body = await readBody(req);
    const next = { ...store.settings };
    for (const k of Object.keys(defaultSettings())) {
      if (k in body) next[k] = body[k];
    }
    if (typeof next.temperature === 'string') next.temperature = Number(next.temperature);
    if (!Number.isFinite(next.temperature)) next.temperature = 0.7;
    next.temperature = Math.min(2, Math.max(0, next.temperature));
    store.settings = next;
    saveStore();
    return sendJson(res, 200, { settings: publicSettings() });
  }

  if (method === 'POST' && (p === '/api/provider/models' || p === '/api/provider/test')) {
    const body = await readBody(req);
    const settings = { ...store.settings, ...(body.baseUrl ? { baseUrl: body.baseUrl } : {}), ...(body.apiKey !== undefined ? { apiKey: body.apiKey } : {}) };
    try {
      const base = providerBase(settings);
      const r = await fetch(`${base}/models`, { headers: authHeaders(settings), signal: AbortSignal.timeout(12000) });
      if (!r.ok) {
        const t = (await r.text().catch(() => '')).slice(0, 200);
        throw new Error(`端点返回 ${r.status}${t ? '：' + t : ''}`);
      }
      const j = await r.json().catch(() => ({}));
      const ids = (Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [])
        .map((x) => (typeof x === 'string' ? x : x.id || x.name || x.model))
        .filter(Boolean);
      return sendJson(res, 200, { ok: true, models: ids });
    } catch (e) {
      return sendJson(res, 200, { ok: false, models: [], error: e.message || String(e) });
    }
  }

  if (method === 'GET' && p === '/api/memory') return sendJson(res, 200, { memory: store.memory });

  if (method === 'POST' && p === '/api/memory') {
    const body = await readBody(req);
    const text = toStr(body.text).trim().slice(0, 2000);
    if (!text) return sendJson(res, 400, { error: '内容不能为空' });
    const note = { id: randomUUID(), text, createdAt: Date.now() };
    store.memory.push(note);
    saveStore();
    return sendJson(res, 200, { memory: store.memory });
  }

  m = /^\/api\/memory\/([^/]+)$/.exec(p);
  if (m && method === 'DELETE') {
    store.memory = store.memory.filter((x) => x.id !== m[1]);
    saveStore();
    return sendJson(res, 200, { memory: store.memory });
  }

  if (method === 'POST' && p === '/api/profile') {
    const body = await readBody(req);
    if (typeof body.name === 'string' && body.name.trim()) store.profile.name = body.name.trim().slice(0, 40);
    if (typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color)) store.profile.color = body.color;
    if (typeof body.agentName === 'string' && body.agentName.trim()) store.profile.agentName = body.agentName.trim().slice(0, 24);
    if (typeof body.agentColor === 'string' && /^#[0-9a-f]{6}$/i.test(body.agentColor)) store.profile.agentColor = body.agentColor;
    if (typeof body.onboarded === 'boolean') store.profile.onboarded = body.onboarded;
    saveStore();
    return sendJson(res, 200, { profile: store.profile });
  }

  // ---------------- 空间（Spaces） ----------------
  if (method === 'GET' && p === '/api/spaces') {
    return sendJson(res, 200, { spaces: store.spaces });
  }
  if (method === 'POST' && p === '/api/spaces') {
    const body = await readBody(req);
    const tpl = SPACE_TEMPLATES[body.template] || SPACE_TEMPLATES.checklist;
    const space = {
      id: randomUUID(),
      name: toStr(body.name, '').trim().slice(0, 40) || tpl.label,
      template: SPACE_TEMPLATES[body.template] ? body.template : 'checklist',
      emoji: toStr(body.emoji, '🧩').slice(0, 8) || '🧩',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      data: tpl.create(),
    };
    store.spaces.push(space);
    saveStore();
    return sendJson(res, 200, { space, spaces: store.spaces });
  }
  m = /^\/api\/spaces\/([^/]+)$/.exec(p);
  if (m) {
    const space = store.spaces.find((s) => s.id === m[1]);
    if (!space) return sendJson(res, 404, { error: '空间不存在' });
    if (method === 'GET') return sendJson(res, 200, { space });
    if (method === 'PATCH' || method === 'PUT') {
      const body = await readBody(req);
      if (typeof body.name === 'string' && body.name.trim()) space.name = body.name.trim().slice(0, 40);
      if (typeof body.emoji === 'string' && body.emoji) space.emoji = body.emoji.slice(0, 8);
      if (body.data && typeof body.data === 'object') space.data = body.data;
      space.updatedAt = Date.now();
      saveStore();
      return sendJson(res, 200, { space, spaces: store.spaces });
    }
    if (method === 'DELETE') {
      store.spaces = store.spaces.filter((s) => s.id !== space.id);
      saveStore();
      return sendJson(res, 200, { ok: true, spaces: store.spaces });
    }
  }

  // ---------------- 目标（Goals） ----------------
  if (method === 'GET' && p === '/api/goals') return sendJson(res, 200, { goals: store.goals });
  if (method === 'POST' && p === '/api/goals') {
    const body = await readBody(req);
    const title = toStr(body.title).trim().slice(0, 80);
    if (!title) return sendJson(res, 400, { error: '目标名称不能为空' });
    const goal = {
      id: randomUUID(),
      title,
      note: toStr(body.note).slice(0, 300),
      category: toStr(body.category, '生活').slice(0, 20),
      progress: Math.min(100, Math.max(0, Number(body.progress) || 0)),
      steps: Array.isArray(body.steps) ? body.steps.slice(0, 30).map((s) => ({ id: randomUUID(), text: toStr(s).slice(0, 200), done: false })) : [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    store.goals.push(goal);
    saveStore();
    return sendJson(res, 200, { goal, goals: store.goals });
  }
  m = /^\/api\/goals\/([^/]+)$/.exec(p);
  if (m) {
    const goal = store.goals.find((g) => g.id === m[1]);
    if (!goal) return sendJson(res, 404, { error: '目标不存在' });
    if (method === 'PATCH' || method === 'PUT') {
      const body = await readBody(req);
      if (typeof body.title === 'string' && body.title.trim()) goal.title = body.title.trim().slice(0, 80);
      if (typeof body.note === 'string') goal.note = body.note.slice(0, 300);
      if (typeof body.category === 'string' && body.category.trim()) goal.category = body.category.trim().slice(0, 20);
      if (body.progress !== undefined) goal.progress = Math.min(100, Math.max(0, Number(body.progress) || 0));
      if (Array.isArray(body.steps)) goal.steps = body.steps.slice(0, 30).map((s) => ({ id: s.id || randomUUID(), text: toStr(s.text).slice(0, 200), done: !!s.done }));
      goal.updatedAt = Date.now();
      saveStore();
      return sendJson(res, 200, { goal, goals: store.goals });
    }
    if (method === 'DELETE') {
      store.goals = store.goals.filter((g) => g.id !== goal.id);
      saveStore();
      return sendJson(res, 200, { ok: true, goals: store.goals });
    }
  }

  // ---------------- 动态（Feed） ----------------
  if (method === 'GET' && p === '/api/feed') {
    const out = [];
    const convs = [...store.conversations].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
    for (const c of convs) {
      const last = c.messages[c.messages.length - 1];
      out.push({
        type: 'chat', at: c.updatedAt, title: `对话：${c.title}`,
        text: last ? toStr(last.content).replace(/\s+/g, ' ').slice(0, 140) : '（还没有消息）',
        icon: 'chat', ref: { kind: 'conversation', id: c.id },
      });
    }
    for (const g of [...store.goals].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4)) {
      out.push({
        type: 'goal', at: g.updatedAt, title: `目标：${g.title}`,
        text: `当前进度 ${g.progress}%${g.note ? ' · ' + g.note : ''}`,
        icon: 'goal', ref: { kind: 'goal', id: g.id },
      });
    }
    for (const s of [...store.spaces].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4)) {
      out.push({
        type: 'space', at: s.updatedAt, title: `空间：${s.name}`,
        text: `${s.emoji} · ${SPACE_TEMPLATES[s.template]?.label || '空间'}，最近更新于 ${new Date(s.updatedAt).toLocaleString('zh-CN', { hour12: false })}`,
        icon: 'space', ref: { kind: 'space', id: s.id },
      });
    }
    for (const n of [...store.memory].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3)) {
      out.push({ type: 'memory', at: n.createdAt, title: '记住了一件事', text: n.text, icon: 'note', ref: { kind: 'memory', id: n.id } });
    }
    out.sort((a, b) => b.at - a.at);
    return sendJson(res, 200, {
      feed: out,
      empty: out.length === 0,
      stats: {
        conversations: store.conversations.length,
        messages: store.conversations.reduce((n, c) => n + c.messages.length, 0),
        spaces: store.spaces.length,
        goals: store.goals.length,
        memory: store.memory.length,
      },
    });
  }

  // ---------------- 全局搜索 ----------------
  if (method === 'GET' && p === '/api/search') {
    const q = toStr(url.searchParams.get('q')).trim().toLowerCase();
    const results = [];
    if (q) {
      for (const c of store.conversations) {
        if ((c.title || '').toLowerCase().includes(q)) results.push({ kind: 'conversation', id: c.id, title: c.title, snippet: '', at: c.updatedAt });
        for (const msg of c.messages) {
          const idx = toStr(msg.content).toLowerCase().indexOf(q);
          if (idx >= 0) {
            const start = Math.max(0, idx - 40);
            results.push({ kind: 'message', id: c.id, title: c.title, snippet: toStr(msg.content).slice(start, start + 120).replace(/\s+/g, ' '), at: msg.createdAt || c.updatedAt });
            break;
          }
        }
      }
      for (const n of store.memory) if (n.text.toLowerCase().includes(q)) results.push({ kind: 'memory', id: n.id, title: '记忆笔记', snippet: n.text, at: n.createdAt });
      for (const s of store.spaces) if (s.name.toLowerCase().includes(q)) results.push({ kind: 'space', id: s.id, title: s.name, snippet: SPACE_TEMPLATES[s.template]?.label || '空间', at: s.updatedAt });
      for (const g of store.goals) if (g.title.toLowerCase().includes(q)) results.push({ kind: 'goal', id: g.id, title: g.title, snippet: `进度 ${g.progress}%`, at: g.updatedAt });
    }
    results.sort((a, b) => b.at - a.at);
    return sendJson(res, 200, { q, results });
  }

  // ---------------- 本地文件（工作区 + 上传） ----------------
  const fileKind = (name) => {
    const ext = path.extname(name).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico'].includes(ext)) return 'image';
    if (['.mp4', '.webm', '.mkv', '.mov', '.avi'].includes(ext)) return 'video';
    if (['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(ext)) return 'audio';
    if (['.md', '.txt', '.json', '.js', '.mjs', '.ts', '.html', '.css', '.py', '.rs', '.go', '.yml', '.yaml', '.csv', '.log'].includes(ext)) return 'doc';
    return 'other';
  };
  if (method === 'GET' && p === '/api/files/raw') {
    const scope = url.searchParams.get('scope') === 'uploads' ? 'uploads' : 'workspace';
    const base = scope === 'uploads' ? UPLOAD_DIR : WORKSPACE_DIR;
    const full = path.resolve(base, toStr(url.searchParams.get('path')).replace(/^[/\\]+/, ''));
    if (full !== base && !full.startsWith(base + path.sep)) return sendJson(res, 400, { error: '路径超出范围' });
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return sendJson(res, 404, { error: '文件不存在' });
    const ext = path.extname(full).toLowerCase();
    const mime = MIME[ext] || { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(full));
  }
  if (method === 'GET' && p === '/api/files') {
    const scope = url.searchParams.get('scope') === 'uploads' ? 'uploads' : 'workspace';
    const base = scope === 'uploads' ? UPLOAD_DIR : WORKSPACE_DIR;
    const sub = toStr(url.searchParams.get('dir')).replace(/^[/\\]+/, '');
    const dir = path.resolve(base, sub);
    if (dir !== base && !dir.startsWith(base + path.sep)) return sendJson(res, 400, { error: '路径超出范围' });
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
        const full = path.join(dir, e.name);
        const stat = fs.statSync(full);
        return {
          name: e.name,
          path: path.relative(base, full).split(path.sep).join('/'),
          isDir: e.isDirectory(),
          kind: e.isDirectory() ? 'dir' : fileKind(e.name),
          size: stat.size,
          mtime: stat.mtimeMs,
        };
      }).sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    } catch {}
    return sendJson(res, 200, { scope, dir: sub, base, entries });
  }
  if (method === 'GET' && p === '/api/files/read') {
    const scope = url.searchParams.get('scope') === 'uploads' ? 'uploads' : 'workspace';
    const base = scope === 'uploads' ? UPLOAD_DIR : WORKSPACE_DIR;
    const full = path.resolve(base, toStr(url.searchParams.get('path')).replace(/^[/\\]+/, ''));
    if (full !== base && !full.startsWith(base + path.sep)) return sendJson(res, 400, { error: '路径超出范围' });
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return sendJson(res, 404, { error: '文件不存在' });
    const buf = fs.readFileSync(full);
    return sendJson(res, 200, { path: path.relative(base, full).split(path.sep).join('/'), content: buf.subarray(0, 200000).toString('utf8'), truncated: buf.length > 200000 });
  }
  if (method === 'POST' && p === '/api/files/write') {
    const body = await readBody(req);
    const scope = body.scope === 'uploads' ? 'uploads' : 'workspace';
    const base = scope === 'uploads' ? UPLOAD_DIR : WORKSPACE_DIR;
    const rel = toStr(body.path).replace(/^[/\\]+/, '');
    if (!rel) return sendJson(res, 400, { error: '缺少文件路径' });
    const full = path.resolve(base, rel);
    if (!full.startsWith(base + path.sep)) return sendJson(res, 400, { error: '路径超出范围' });
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, toStr(body.content), 'utf8');
    return sendJson(res, 200, { ok: true, path: path.relative(base, full).split(path.sep).join('/') });
  }
  if (method === 'POST' && p === '/api/files/delete') {
    const body = await readBody(req);
    const scope = body.scope === 'uploads' ? 'uploads' : 'workspace';
    const base = scope === 'uploads' ? UPLOAD_DIR : WORKSPACE_DIR;
    const full = path.resolve(base, toStr(body.path).replace(/^[/\\]+/, ''));
    if (!full.startsWith(base + path.sep)) return sendJson(res, 400, { error: '路径超出范围' });
    try { fs.rmSync(full, { recursive: true, force: true }); } catch {}
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && p === '/api/export') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="muse-local-export-${Date.now()}.json"`,
    });
    return res.end(JSON.stringify({ app: 'muse-local', version: VERSION, exportedAt: Date.now(), store }, null, 2));
  }

  if (method === 'POST' && p === '/api/import') {
    const body = await readBody(req);
    const data = body?.store || body;
    if (!data || !Array.isArray(data.conversations)) return sendJson(res, 400, { error: '导入文件格式不正确' });
    store = normalizeStore(data);
    saveStore();
    return sendJson(res, 200, { ok: true, conversations: sortedSummaries() });
  }

  if (method === 'POST' && p === '/api/wipe') {
    const body = await readBody(req);
    if (body.scope === 'conversations') store.conversations = [];
    else if (body.scope === 'memory') store.memory = [];
    else if (body.scope === 'all') {
      store = defaultStore();
    } else return sendJson(res, 400, { error: '未知的清空范围' });
    saveStore();
    return sendJson(res, 200, { ok: true, conversations: sortedSummaries(), memory: store.memory, settings: publicSettings() });
  }

  if (method === 'POST' && p === '/api/upload') {
    const body = await readBody(req);
    const name = toStr(body.name, 'file.txt').slice(0, 200).replace(/[\\/:*?"<>|]/g, '_');
    const text = toStr(body.content).slice(0, 50000);
    return sendJson(res, 200, { name, size: Buffer.byteLength(text), content: text });
  }

  return sendJson(res, 404, { error: '未知接口' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url.pathname);
    }
  } catch (e) {
    if (!res.headersSent) sendJson(res, e.status || 500, { error: e.message || String(e) });
    else if (!res.writableEnded) res.end();
  }
});

function openAppWindow(url) {
  const edgeCandidates = [
    process.env.EDGE_EXE,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const edge = edgeCandidates.find((p) => fs.existsSync(p));
  const profileDir = path.join(DATA_DIR, 'window-profile');
  if (edge) {
    const child = spawn(edge, [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1320,860',
      '--force-device-scale-factor=1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msEdgeFirstRunExperience,msEdgeSidebarV2',
      '--disable-sync',
    ], { detached: false, stdio: 'ignore' });
    child.on('exit', () => {});
    child.on('error', () => openDefaultBrowser(url));
    const winHelper = path.join(APP_DIR, 'MuseWin.exe');
    if (fs.existsSync(winHelper)) {
      setTimeout(() => {
        try {
          const fit = spawn(winHelper, ['fit'], { stdio: 'ignore' });
          fit.on('error', () => {});
          spawn(winHelper, ['loop'], { stdio: 'ignore', detached: false }).on('error', () => {});
        } catch {}
      }, 2500);
    }
    return;
  }
  openDefaultBrowser(url);
}

function openDefaultBrowser(url) {
  try {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } catch {}
}

const openWindow = process.argv.includes('--open');

server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    // 已有实例在运行？直接复用并打开窗口（单实例）
    try {
      const r = await fetch(`http://127.0.0.1:${DEFAULT_PORT}/api/state`, { signal: AbortSignal.timeout(1500) });
      const j = await r.json();
      if (j?.runtime?.version === VERSION) {
        console.log(`[Muse 本地版] 已有实例在运行: http://127.0.0.1:${DEFAULT_PORT}/`);
        if (!process.argv.includes('--open')) return process.exit(0);
        openAppWindow(`http://127.0.0.1:${DEFAULT_PORT}/`);
        return;
      }
    } catch {}
    // 端口被别的程序占用时换一个随机端口
    server.listen(0, '127.0.0.1');
  } else {
    console.error(err);
    process.exit(1);
  }
});

server.listen(DEFAULT_PORT, '127.0.0.1', () => {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : DEFAULT_PORT;
  const url = `http://127.0.0.1:${port}/`;
  ensureDirs();
  fs.writeFileSync(path.join(DATA_DIR, 'runtime.json'), JSON.stringify({ url, port, pid: process.pid, startedAt: Date.now() }), 'utf8');
  console.log(`[Muse 本地版 ${VERSION}] ${url}`);
  console.log(`数据目录: ${DATA_DIR}`);
  if (openWindow) openAppWindow(url);
});

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
