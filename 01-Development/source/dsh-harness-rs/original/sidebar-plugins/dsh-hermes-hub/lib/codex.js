/**
 * dsh-hermes-hub — Codex side.
 *
 * These are the pieces of the codex-main source tree that are actually usable
 * from a GUI, reimplemented against the real on-disk formats:
 *
 *   ~/.codex/sessions/<Y>/<M>/<D>/rollout-*.jsonl   session log + token usage
 *   ~/.codex/config.toml                            policy / model / mcp_servers
 *   AGENTS.md                                       layered project instructions
 *   *** Begin Patch                                 the apply_patch language
 *
 * Nothing here pretends to be the Codex sandbox: on Windows Codex runs
 * unelevated with the OS as the boundary, so the panel reports the policy and
 * applies what it can locally (patch, config, instructions, exec).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyPatch } from './patch.js';

export const APPROVAL_POLICIES = [
  { id: 'untrusted', label: 'untrusted', desc: '只有受信任的命令免审批，其余每次问' },
  { id: 'on-failure', label: 'on-failure', desc: '先跑沙箱，失败后再请求升级审批' },
  { id: 'on-request', label: 'on-request', desc: '模型自己决定何时请求审批（默认）' },
  { id: 'never', label: 'never', desc: '永不请求审批（危险，等同放手）' },
];

export const SANDBOX_MODES = [
  { id: 'read-only', label: 'read-only', desc: '只读：不能写文件、不能联网' },
  { id: 'workspace-write', label: 'workspace-write', desc: '只能写工作区与临时目录' },
  { id: 'danger-full-access', label: 'danger-full-access', desc: '完全放开：无沙箱（本机默认边界）' },
];

export function codexHome() {
  return process.env.CODEX_HOME && process.env.CODEX_HOME.trim()
    ? process.env.CODEX_HOME.trim()
    : path.join(os.homedir(), '.codex');
}

export function configPath() {
  return path.join(codexHome(), 'config.toml');
}

/* ------------------------------------------------------------------ toml */

/** Parse the subset of TOML that Codex's config actually uses. */
export function parseToml(text) {
  const root = [];
  const sections = [];
  let current = { name: '', entries: root };
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  let pending = null;

  const commit = (raw) => {
    const match = /^\s*([A-Za-z0-9_.\-"']+)\s*=\s*([\s\S]*)$/.exec(raw);
    if (!match) return;
    const key = match[1];
    const value = match[2].trim().replace(/\s*\n\s*/g, ' ');
    current.entries.push({ key, value, raw });
  };

  for (const line of lines) {
    if (pending) {
      pending.text += `\n${line}`;
      if (balanced(pending.text)) {
        commit(pending.text);
        pending = null;
      }
      continue;
    }
    if (/^\s*#/.test(line) || !line.trim()) continue;
    const section = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (section) {
      current = { name: section[1].trim(), entries: [] };
      sections.push(current);
      continue;
    }
    if (/^\s*[A-Za-z0-9_.\-"']+\s*=\s*/.test(line)) {
      const value = line.slice(line.indexOf('=') + 1).trim();
      if (!balanced(value)) {
        pending = { text: line };
        continue;
      }
      commit(line);
    }
  }
  return { root, sections };
}

function balanced(value) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const char of value) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"' || char === "'") inString = true;
    else if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') depth -= 1;
  }
  return depth <= 0 && !inString;
}

export function unquote(value) {
  const raw = String(value ?? '').trim();
  if (/^'.*'$/s.test(raw)) return raw.slice(1, -1);
  if (/^".*"$/s.test(raw)) {
    try {
      return JSON.parse(raw.replace(/\\'/g, "'"));
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

function findFlat(parsed, sectionName, key) {
  const bucket = sectionName
    ? parsed.sections.find((section) => section.name === sectionName)?.entries
    : parsed.root;
  const entry = (bucket || []).find((item) => item.key === key);
  return entry ? unquote(entry.value) : undefined;
}

/* ---------------------------------------------------------------- config */

export async function readConfig() {
  const file = configPath();
  let raw = '';
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch {
    return { exists: false, path: file, raw: '', root: {}, sections: [], model: '', provider: '', approval: '', sandbox: '' };
  }
  const parsed = parseToml(raw);
  const sections = parsed.sections.map((section) => ({
    name: section.name,
    entries: section.entries.map((entry) => ({ key: entry.key, value: entry.value })),
  }));
  return {
    exists: true,
    path: file,
    raw,
    bytes: Buffer.byteLength(raw),
    model: findFlat(parsed, '', 'model') || '',
    provider: findFlat(parsed, '', 'model_provider') || '',
    approval: findFlat(parsed, '', 'approval_policy') || '',
    sandbox: findFlat(parsed, '', 'sandbox_mode') || '',
    root: parsed.root.map((entry) => ({ key: entry.key, value: entry.value })),
    sections,
    providers: sections
      .filter((section) => section.name.startsWith('model_providers.'))
      .map((section) => ({
        name: section.name.slice('model_providers.'.length),
        baseUrl: unquote(section.entries.find((entry) => entry.key === 'base_url')?.value || ''),
        wireApi: unquote(section.entries.find((entry) => entry.key === 'wire_api')?.value || ''),
      })),
    mcp: mcpFromSections(sections),
  };
}

function mcpFromSections(sections) {
  return sections
    .filter((section) => section.name.startsWith('mcp_servers.'))
    .map((section) => {
      const name = section.name.slice('mcp_servers.'.length);
      const get = (key) => section.entries.find((entry) => entry.key === key)?.value ?? '';
      return {
        name,
        command: unquote(get('command')),
        args: unquote(get('args')),
        url: unquote(get('url')),
        enabled: unquote(get('enabled')).toLowerCase() !== 'false',
      };
    });
}

async function backupConfig() {
  const file = configPath();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = `${file}.dsh-hub-${stamp}.bak`;
  await fsp.copyFile(file, target);
  return target;
}

/**
 * Set a top-level key (root table). Creates the key if absent and keeps one
 * backup of the previous file. Returns the backup path for the panel to show.
 */
export async function setConfigKey(key, value) {
  const file = configPath();
  if (!fs.existsSync(file)) throw new Error(`config.toml 不存在：${file}`);
  if (!/^[A-Za-z0-9_]+$/.test(key)) throw new Error(`非法键名：${key}`);

  const raw = await fsp.readFile(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const rendered = typeof value === 'string' ? JSON.stringify(value) : String(value);
  const line = `${key} = ${rendered}`;

  let replaced = false;
  let lastRootIndex = -1;
  let inRootRegion = true;
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (/^\[/.test(trimmed)) inRootRegion = false;
    if (!inRootRegion) continue;
    if (new RegExp(`^\\s*${key}\\s*=`).test(lines[index])) {
      lines[index] = line;
      replaced = true;
      lastRootIndex = index;
      break;
    }
    if (trimmed && !trimmed.startsWith('#')) lastRootIndex = index;
  }
  if (!replaced) lines.splice(lastRootIndex + 1, 0, line);

  const backup = await backupConfig();
  await fsp.writeFile(file, lines.join(eol), 'utf8');
  return { backup, key, value: rendered, replaced };
}

/** Replace the whole config.toml after a backup. Empty input is refused so a
 *  stray click cannot wipe the user's policy tables. */
export async function writeRawConfig(raw) {
  const file = configPath();
  const text = String(raw ?? '');
  if (!text.trim()) throw new Error('拒绝写入空配置');
  if (text.length > 512 * 1024) throw new Error('配置过大（>512KB）');
  if (!fs.existsSync(file)) throw new Error(`config.toml 不存在：${file}`);
  const backup = await backupConfig();
  await fsp.writeFile(file, text.replace(/\r\n/g, '\n'), 'utf8');
  const parsed = parseToml(text);
  return { backup, bytes: Buffer.byteLength(text), sections: parsed.sections.length + 1 };
}

/** Set or add `enabled = ...` inside one [mcp_servers.<name>] table. */
export async function setMcpEnabled(name, enabled) {
  const file = configPath();
  const raw = await fsp.readFile(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const header = `[mcp_servers.${name}]`;
  const start = lines.findIndex((line) => line.trim() === header);
  if (start < 0) throw new Error(`找不到 ${header}`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[/.test(lines[index])) {
      end = index;
      break;
    }
  }
  let touched = false;
  for (let index = start + 1; index < end; index += 1) {
    if (/^\s*enabled\s*=/.test(lines[index])) {
      lines[index] = `enabled = ${enabled ? 'true' : 'false'}`;
      touched = true;
      break;
    }
  }
  if (!touched) lines.splice(start + 1, 0, `enabled = ${enabled ? 'true' : 'false'}`);

  const backup = await backupConfig();
  await fsp.writeFile(file, lines.join(eol), 'utf8');
  return { backup, name, enabled };
}

/** Append a minimal stdio MCP server block. */
export async function addMcpServer({ name, command, args }) {
  if (!/^[A-Za-z0-9_.-]{1,60}$/.test(name)) throw new Error('服务器名只能用字母数字 _ . -');
  if (!command) throw new Error('command 不能为空');
  const file = configPath();
  const raw = await fsp.readFile(file, 'utf8');
  if (new RegExp(`^\\[mcp_servers\\.${name}\\]`, 'm').test(raw)) throw new Error(`已存在 ${name}`);
  const argList = String(args || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((item) => JSON.stringify(item))
    .join(', ');
  const block = ['', `[mcp_servers.${name}]`, `command = ${JSON.stringify(command)}`];
  if (argList) block.push(`args = [${argList}]`);
  block.push('enabled = true', '');
  const backup = await backupConfig();
  await fsp.writeFile(file, `${raw.replace(/\s*$/, '')}\n${block.join('\n')}`, 'utf8');
  return { backup, name };
}

/** Remove one [mcp_servers.<name>] table. */
export async function removeMcpServer(name) {
  const file = configPath();
  const raw = await fsp.readFile(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === `[mcp_servers.${name}]`);
  if (start < 0) throw new Error(`找不到 [mcp_servers.${name}]`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[/.test(lines[index])) {
      end = index;
      break;
    }
  }
  lines.splice(start, end - start);
  const backup = await backupConfig();
  await fsp.writeFile(file, lines.join(eol), 'utf8');
  return { backup, name };
}

/* -------------------------------------------------------------- sessions */

const SESSION_RE = /^rollout-.*\.jsonl$/;

function walk(dir, depth, out, maxDepth = 5) {
  if (depth > maxDepth) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, depth + 1, out, maxDepth);
    else if (SESSION_RE.test(entry.name)) out.push(full);
  }
}

function readTitles() {
  const index = path.join(codexHome(), 'session_index.jsonl');
  const map = new Map();
  try {
    const text = fs.readFileSync(index, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item?.id) map.set(item.id, item.thread_name || '');
      } catch {
        /* skip a broken line */
      }
    }
  } catch {
    /* no index: titles stay empty */
  }
  return map;
}

export function listSessions({ limit = 30 } = {}) {
  const files = [];
  walk(path.join(codexHome(), 'sessions'), 0, files);
  const titles = readTitles();
  const sessions = files.map((file) => {
    const stat = fs.statSync(file);
    let meta = null;
    try {
      const handle = fs.openSync(file, 'r');
      const buffer = Buffer.alloc(65536);
      const read = fs.readSync(handle, buffer, 0, buffer.length, 0);
      fs.closeSync(handle);
      const firstLine = buffer.subarray(0, read).toString('utf8').split('\n')[0];
      meta = JSON.parse(firstLine)?.payload ?? null;
    } catch {
      /* unreadable header: still list the file */
    }
    const id = meta?.session_id || meta?.id || path.basename(file);
    return {
      id,
      title: titles.get(id) || '',
      file,
      bytes: stat.size,
      mtime: stat.mtime.toISOString(),
      time: meta?.timestamp || stat.mtime.toISOString(),
      cwd: meta?.cwd || '',
      provider: meta?.model_provider || '',
      cliVersion: meta?.cli_version || '',
      source: meta?.source || '',
      originator: meta?.originator || '',
    };
  });
  sessions.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  return { total: sessions.length, sessions: sessions.slice(0, Math.min(200, Math.max(1, Number(limit) || 30))) };
}

export function sessionDetail(id) {
  if (!id || !/^[A-Za-z0-9-]{4,64}$/.test(id)) throw new Error('会话 ID 不合法');
  const files = [];
  walk(path.join(codexHome(), 'sessions'), 0, files);
  const file = files.find((item) => path.basename(item).includes(id)) || files.find((item) => item.includes(id));
  if (!file) throw new Error(`找不到会话 ${id}`);

  const messages = [];
  const usage = { input: 0, cached: 0, output: 0, reasoning: 0, total: 0 };
  let toolCalls = 0;
  let meta = null;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'session_meta') meta = event.payload;
    if (event.type === 'token_usage_record') {
      const record = event.payload?.usage || {};
      usage.input += Number(record.input_tokens) || 0;
      usage.cached += Number(record.cached_input_tokens) || 0;
      usage.output += Number(record.output_tokens) || 0;
      usage.reasoning += Number(record.reasoning_output_tokens) || 0;
      usage.total += Number(record.total_tokens) || 0;
    }
    if (event.type === 'response_item') {
      const payload = event.payload || {};
      if (payload.type === 'message' && (payload.role === 'user' || payload.role === 'assistant')) {
        const body = (payload.content || [])
          .filter((part) => part?.type === 'input_text' || part?.type === 'output_text' || part?.type === 'text')
          .map((part) => part.text || '')
          .join('\n');
        if (body.trim()) messages.push({ role: payload.role, text: body.slice(0, 4000) });
      }
      if (payload.type === 'function_call' || payload.type === 'local_shell_call') toolCalls += 1;
    }
  }
  return {
    id,
    file,
    meta: meta
      ? {
          cwd: meta.cwd || '',
          provider: meta.model_provider || '',
          cliVersion: meta.cli_version || '',
          timestamp: meta.timestamp || '',
          source: meta.source || '',
        }
      : null,
    usage,
    toolCalls,
    turns: messages.length,
    messages: messages.slice(-40),
    resume: `codex resume ${id}`,
  };
}

export function usage({ days = 30 } = {}) {
  const files = [];
  walk(path.join(codexHome(), 'sessions'), 0, files);
  const since = Date.now() - Math.min(3650, Math.max(1, Number(days) || 30)) * 86400000;
  const totals = { input: 0, cached: 0, output: 0, reasoning: 0, total: 0 };
  const byDay = new Map();
  const byModel = new Map();
  let records = 0;
  let sessions = 0;

  for (const file of files) {
    let text;
    try {
      const stat = fs.statSync(file);
      if (stat.mtimeMs < since) continue;
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    sessions += 1;
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes('token_usage_record')) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type !== 'token_usage_record') continue;
      const usageRecord = event.payload?.usage || {};
      const when = event.timestamp ? new Date(event.timestamp) : null;
      if (when && when.getTime() < since) continue;
      records += 1;
      const key = when ? when.toISOString().slice(0, 10) : 'unknown';
      const bucket = byDay.get(key) || { day: key, total: 0, output: 0 };
      bucket.total += Number(usageRecord.total_tokens) || 0;
      bucket.output += Number(usageRecord.output_tokens) || 0;
      byDay.set(key, bucket);
      totals.input += Number(usageRecord.input_tokens) || 0;
      totals.cached += Number(usageRecord.cached_input_tokens) || 0;
      totals.output += Number(usageRecord.output_tokens) || 0;
      totals.reasoning += Number(usageRecord.reasoning_output_tokens) || 0;
      totals.total += Number(usageRecord.total_tokens) || 0;
      const model = event.payload?.model || event.payload?.model_name || 'unknown';
      byModel.set(model, (byModel.get(model) || 0) + (Number(usageRecord.total_tokens) || 0));
    }
  }

  return {
    days: Number(days) || 30,
    sessions,
    records,
    totals,
    byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-30),
    byModel: [...byModel.entries()].map(([model, total]) => ({ model, total })).sort((a, b) => b.total - a.total),
  };
}

/* ------------------------------------------------------------ AGENTS.md */

export function discoverAgents(cwd) {
  const start = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd();
  const home = codexHome();
  const found = [];
  const seen = new Set();

  const add = (file, scope) => {
    const key = file.toLowerCase();
    if (seen.has(key)) return;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) return;
      seen.add(key);
      const raw = fs.readFileSync(file, 'utf8');
      found.push({
        path: file,
        scope,
        bytes: stat.size,
        lines: raw.split(/\r?\n/).length,
        preview: raw.slice(0, 1200),
        empty: !raw.trim(),
      });
    } catch {
      /* not readable */
    }
  };

  add(path.join(home, 'AGENTS.md'), 'global');

  const chain = [];
  let current = start;
  for (let depth = 0; depth < 12; depth += 1) {
    chain.unshift(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const dir of chain) add(path.join(dir, 'AGENTS.md'), dir === start ? 'cwd' : 'parent');

  return { start, files: found, totalBytes: found.reduce((sum, item) => sum + item.bytes, 0) };
}

/* ------------------------------------------------------------------ exec */

export function execCommand({ command, cwd, timeoutMs = 60000 }) {
  const line = String(command ?? '');
  if (!line.trim()) return Promise.resolve({ ok: false, error: '命令为空' });
  const workdir = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd();
  const limit = Math.min(180000, Math.max(1000, Number(timeoutMs) || 60000));

  return new Promise((resolve) => {
    const started = Date.now();
    const shell = process.env.ComSpec || 'cmd.exe';
    let child;
    try {
      child = spawn(shell, ['/d', '/s', '/c', line], {
        cwd: workdir,
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1' },
      });
    } catch (error) {
      resolve({ ok: false, error: String(error?.message ?? error), ms: 0 });
      return;
    }
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* gone */
      }
    }, limit);
    child.stdout.on('data', (chunk) => {
      if (out.length < 200000) out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (err.length < 60000) err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: String(error?.message ?? error), ms: Date.now() - started });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : -1,
        stdout: out.length > 20000 ? `${out.slice(0, 20000)}\n…[截断 ${out.length}]` : out,
        stderr: err.length > 8000 ? `${err.slice(0, 8000)}\n…[截断]` : err,
        cwd: workdir,
        ms: Date.now() - started,
      });
    });
  });
}

/* ------------------------------------------------------------- codex CLI */

/** Plugin-local settings live next to the code, not in ~/.codex. */
function settingsFile() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'run', 'settings.json');
}

export function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {};
  } catch {
    return {};
  }
}

export function writeSettings(patch) {
  const next = { ...readSettings(), ...(patch || {}) };
  const file = settingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/**
 * Where a `codex` binary could live on this machine.
 *
 * The source tree is Rust, so a working binary normally comes from a local
 * build (`cargo build --release -p codex-cli`) — the panel therefore also
 * accepts a path you saved by hand, and looks next to the extracted source.
 */
export function codexBinCandidates() {
  const home = os.homedir();
  const saved = readSettings().codexBin;
  return [
    saved,
    process.env.DSH_CODEX_BIN,
    path.join(home, '.codex', 'bin', 'codex.exe'),
    path.join(home, '.codex', 'bin', 'codex'),
    path.join(home, 'codex', 'codex-rs', 'target', 'release', 'codex.exe'),
    path.join(home, '.dsh', 'vendored', 'codex-main', 'codex-rs', 'target', 'release', 'codex.exe'),
    path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', 'codex.cmd'),
    path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'codex', 'codex.exe'),
    path.join(home, '.local', 'bin', 'codex'),
    '/usr/local/bin/codex',
  ].filter(Boolean);
}

export function findCodexBin() {
  for (const candidate of codexBinCandidates()) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return '';
}

/** Source tree shipped with the user (source of truth for the reproduction). */
export function sourceHints() {
  const home = os.homedir();
  const guesses = [
    path.join(home, 'WorkBuddy', '2026-10-27-23-19-58', 'src', 'codex', 'codex-main'),
    path.join(home, 'Desktop', 'codex-main'),
    path.join(home, '.dsh', 'vendored', 'codex-main'),
  ];
  return guesses.filter((dir) => {
    try {
      return fs.existsSync(path.join(dir, 'codex-rs', 'Cargo.toml'));
    } catch {
      return false;
    }
  });
}

export async function codexInfo() {
  const bin = findCodexBin();
  const sources = sourceHints();
  const buildHint = sources.length
    ? `cd "${path.join(sources[0], 'codex-rs')}"\ncargo build --release -p codex-cli\n# 产物：${path.join(sources[0], 'codex-rs', 'target', 'release', 'codex.exe')}`
    : 'cargo build --release -p codex-cli   # 在 codex-rs 目录里执行';
  if (!bin) {
    return {
      found: false,
      bin: '',
      sources,
      buildHint,
      candidates: codexBinCandidates(),
      note:
        '面板里除了「跑一轮」，其它 Codex 能力（补丁 / 执行 / 审批沙箱 / AGENTS / MCP / 会话 / 用量）都是按 codex-main 源码在本机直接实现的，不需要 codex 二进制。' +
        '要让「跑一轮」用上真正的 codex 引擎，就在源码目录用 Rust 工具链 build 一次，再把产物路径填到下面 —— 不需要安装任何第三方 CLI。',
    };
  }
  const result = await execCommand({ command: `"${bin}" --version`, timeoutMs: 30000 });
  return {
    found: true,
    bin,
    sources,
    buildHint,
    version: (result.stdout || result.stderr || '').trim().split(/\r?\n/)[0] || '',
    candidates: codexBinCandidates(),
  };
}

/** Register a hand-built codex binary (saved in run/settings.json). */
export function rememberCodexBin(bin) {
  const value = String(bin || '').trim();
  if (!value) {
    writeSettings({ codexBin: '' });
    return { bin: '', exists: false };
  }
  const exists = fs.existsSync(value);
  writeSettings({ codexBin: value });
  return { bin: value, exists };
}

/**
 * Run one non-interactive Codex turn (`codex exec`), headless.
 *
 * Flags verified against codex-rs/exec/src/cli.rs: `--skip-git-repo-check`,
 * `-o/--output-last-message`, `--model`, `--sandbox`, `--json` are all real.
 */
export function codexExec({ prompt, cwd, model, sandbox }) {
  const text = String(prompt || '').trim();
  if (!text) return Promise.resolve({ ok: false, error: '提示词不能为空' });
  const bin = findCodexBin();
  if (!bin) {
    return Promise.resolve({
      ok: false,
      needsBin: true,
      error: '还没有可执行的 codex（源码是 Rust，需要先 build）。面板其它 Codex 能力不依赖它。',
    });
  }
  const workdir = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd();
  const outFile = path.join(os.tmpdir(), `hub-codex-${Date.now()}.txt`);
  const args = ['exec', '--skip-git-repo-check', '-o', outFile];
  if (model) args.push('--model', String(model));
  if (sandbox) args.push('--sandbox', String(sandbox));
  args.push(text);

  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(bin, args, {
        cwd: workdir,
        windowsHide: true,
        shell: false,
        env: { ...process.env, PYTHONUTF8: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ ok: false, error: String(error?.message ?? error) });
      return;
    }
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* gone */
      }
    }, 600000);
    child.stdout.on('data', (chunk) => {
      if (out.length < 200000) out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (err.length < 60000) err += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: String(error?.message ?? error), bin });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let lastMessage = '';
      try {
        lastMessage = fs.readFileSync(outFile, 'utf8');
        fs.rmSync(outFile, { force: true });
      } catch {
        /* no -o file: fall back to stdout */
      }
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : -1,
        bin,
        cwd: workdir,
        ms: Date.now() - started,
        lastMessage: lastMessage.trim(),
        stdout: out.length > 20000 ? `${out.slice(0, 20000)}\n…[截断]` : out,
        stderr: err.length > 8000 ? `${err.slice(0, 8000)}\n…[截断]` : err,
      });
    });
  });
}

/* ------------------------------------------------------------ slash cmds */

export const SLASH_COMMANDS = [
  { cmd: '/status', desc: '会话与账号状态（本地实现）', impl: 'local' },
  { cmd: '/model', desc: '查看或切换默认模型（本地实现，写 config.toml）', impl: 'local' },
  { cmd: '/approvals', desc: '查看或切换 approval_policy（本地实现）', impl: 'local' },
  { cmd: '/sandbox', desc: '查看或切换 sandbox_mode（本地实现）', impl: 'local' },
  { cmd: '/mcp', desc: '列出 config.toml 里的 MCP 服务器（本地实现）', impl: 'local' },
  { cmd: '/diff', desc: '工作区 git diff --stat（本地实现）', impl: 'local' },
  { cmd: '/usage', desc: 'token 用量汇总（本地实现）', impl: 'local' },
  { cmd: '/init', desc: '在当前目录生成 AGENTS.md 骨架（本地实现）', impl: 'local' },
  { cmd: '/new', desc: '新会话：请在 DSH 侧新建会话', impl: 'hint' },
  { cmd: '/resume', desc: '恢复历史会话：用 codex resume <id> 或上面的会话卡', impl: 'hint' },
  { cmd: '/compact', desc: '压缩上下文：Codex CLI 内建，面板仅提示命令', impl: 'hint' },
  { cmd: '/undo', desc: '撤销上一轮：Codex CLI 内建，面板仅提示命令', impl: 'hint' },
  { cmd: '/help', desc: '帮助：Codex 官方文档 developers.openai.com/codex', impl: 'hint' },
];

export async function slashRun({ cmd, args = '', cwd }) {
  const name = String(cmd || '').trim();
  const argument = String(args || '').trim();
  switch (name) {
    case '/status': {
      const config = await readConfig();
      const sessions = listSessions({ limit: 1 });
      return {
        text: [
          `config: ${config.path}${config.exists ? '' : '（不存在）'}`,
          `model: ${config.model || '(未设置)'}  provider: ${config.provider || '(未设置)'}`,
          `approval: ${config.approval || 'on-request(默认)'}  sandbox: ${config.sandbox || 'OS 默认'}`,
          `mcp: ${config.mcp.length} 台  会话总数: ${sessions.total}`,
          `cwd: ${cwd || process.cwd()}`,
        ].join('\n'),
      };
    }
    case '/model': {
      if (!argument) {
        const config = await readConfig();
        return { text: `当前模型：${config.model || '(未设置)'}\n用法：/model <模型名> 切换（写 config.toml，自动备份）` };
      }
      const result = await setConfigKey('model', argument);
      return { text: `已切换模型 → ${argument}\n备份：${result.backup}` };
    }
    case '/approvals': {
      if (!argument) {
        const config = await readConfig();
        return {
          text: `当前 approval_policy：${config.approval || 'on-request(默认)'}\n可选：${APPROVAL_POLICIES.map((item) => item.id).join(' / ')}`,
        };
      }
      if (!APPROVAL_POLICIES.some((item) => item.id === argument)) throw new Error(`未知档位：${argument}`);
      const result = await setConfigKey('approval_policy', argument);
      return { text: `approval_policy → ${argument}\n备份：${result.backup}` };
    }
    case '/sandbox': {
      if (!argument) {
        const config = await readConfig();
        return {
          text: `当前 sandbox_mode：${config.sandbox || 'OS 默认（Windows 为 unelevated）'}\n可选：${SANDBOX_MODES.map((item) => item.id).join(' / ')}`,
        };
      }
      if (!SANDBOX_MODES.some((item) => item.id === argument)) throw new Error(`未知档位：${argument}`);
      const result = await setConfigKey('sandbox_mode', argument);
      return { text: `sandbox_mode → ${argument}\n备份：${result.backup}` };
    }
    case '/mcp': {
      const config = await readConfig();
      if (!config.mcp.length) return { text: 'config.toml 里没有 mcp_servers 段' };
      return {
        text: config.mcp
          .map((item) => `${item.enabled ? '●' : '○'} ${item.name}  ${item.command || item.url}  ${item.args}`.trim())
          .join('\n'),
      };
    }
    case '/diff': {
      const probe = await execCommand({ command: 'git rev-parse --is-inside-work-tree', cwd, timeoutMs: 15000 });
      if (!probe.ok) return { text: '当前目录不是 git 仓库' };
      const diff = await execCommand({ command: 'git --no-pager diff --stat && git --no-pager status --short', cwd, timeoutMs: 30000 });
      return { text: diff.stdout || '(工作区干净)' };
    }
    case '/usage': {
      const data = usage({ days: 30 });
      return {
        text: [
          `最近 ${data.days} 天：${data.sessions} 个会话 / ${data.records} 条用量记录`,
          `input ${data.totals.input}  cached ${data.totals.cached}  output ${data.totals.output}  合计 ${data.totals.total}`,
        ].join('\n'),
      };
    }
    case '/init': {
      const target = path.join(cwd && fs.existsSync(cwd) ? cwd : process.cwd(), 'AGENTS.md');
      if (fs.existsSync(target)) return { text: `AGENTS.md 已存在：${target}` };
      const skeleton = [
        '# AGENTS.md',
        '',
        '本文件给 Codex 与其他编码智能体看，写「怎么在这个仓库里干活」。',
        '',
        '## 构建 / 测试',
        '- 安装：',
        '- 测试：',
        '- 本地运行：',
        '',
        '## 约定',
        '- 提交前必须跑：',
        '- 不要动：',
        '',
      ].join('\n');
      fs.writeFileSync(target, skeleton, 'utf8');
      return { text: `已生成 ${target}` };
    }
    default:
      return { text: `「${name}」不在本地实现范围内。\n${SLASH_COMMANDS.find((item) => item.cmd === name)?.desc || '未知命令'}`, ok: false };
  }
}

/** Apply a patch coming from the panel, with dry-run support. */
export function runPatch({ patch, cwd, dryRun }) {
  const root = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : process.cwd();
  return applyPatch(String(patch || ''), { root, dryRun: Boolean(dryRun) });
}

/* -------------------------------------------------------------- overview */

export async function overview() {
  const config = await readConfig();
  const sessions = listSessions({ limit: 1 });
  const usageData = usage({ days: 30 });
  return {
    home: codexHome(),
    configPath: config.path,
    configExists: config.exists,
    model: config.model,
    provider: config.provider,
    approval: config.approval,
    sandbox: config.sandbox,
    providers: config.providers.length,
    mcp: config.mcp.length,
    sessions: sessions.total,
    tokens30d: usageData.totals.total,
  };
}
