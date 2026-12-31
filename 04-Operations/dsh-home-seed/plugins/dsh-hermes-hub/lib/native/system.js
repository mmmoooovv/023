/**
 * dsh-hermes-hub — native "system" module.
 *
 * The plugin's own housekeeping: where its data lives, what it holds, which
 * settings the user picked, which commands are pre-approved, and a plain
 * folder backup. Nothing here touches hermes.exe; Hermes is only read once, by
 * the best-effort importer below, and only to seed the approval whitelist.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  all,
  db,
  getMeta,
  importedAt,
  markImported,
  run,
  setMeta,
  sqlite,
  stats,
  tx,
} from './db.js';
import { codexHome, dataDir, dbFile, ensureDataDir, exists, exportDir, hermesHome, now } from './paths.js';

export const id = 'system';

const SETTINGS_KEY = 'settings';
/** Only these knobs may be written through `setSetting`. */
const SETTING_KEYS = ['codexBin', 'defaultWorkspace', 'schedulerIntervalMs', 'theme'];
/** Files bigger than this are skipped by `backup`. */
const BACKUP_MAX_BYTES = 50 * 1024 * 1024;
/** Import modules whose timestamps the report shows. */
const IMPORT_MODULES = ['kanban', 'cron', 'sessions', 'skills'];

/* ------------------------------------------------------------------ utils */

const fail = (error) => ({ ok: false, error: String(error?.message ?? error) });

function kb(file) {
  try {
    return Math.round((fs.statSync(file).size / 1024) * 10) / 10;
  } catch {
    return null;
  }
}

function tokens(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** A pattern matches when all of its words are the leading words of the command. */
function matches(pattern, commandTokens) {
  const want = tokens(pattern);
  if (!want.length || want.length > commandTokens.length) return false;
  return want.every((word, index) => word === commandTokens[index]);
}

function canonicalKey(key) {
  const wanted = String(key ?? '').trim().toLowerCase();
  return SETTING_KEYS.find((name) => name.toLowerCase() === wanted) || '';
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/* --------------------------------------------------------------- settings */

function readSettings() {
  const raw = getMeta(SETTINGS_KEY, {});
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      /* a hand-edited kv row: fall through to empty */
    }
  }
  return {};
}

function settingsEnvelope() {
  const settings = readSettings();
  return {
    ok: true,
    shape: 'json',
    json: { settings, keys: SETTING_KEYS },
  };
}

/* ----------------------------------------------------------------- status */

function probeHermes() {
  try {
    const home = hermesHome();
    const present = exists(home);
    return {
      home,
      exists: present,
      kanban: present && exists(path.join(home, 'kanban.db')),
      state: present && exists(path.join(home, 'state.db')),
    };
  } catch {
    return { home: '', exists: false, kanban: false, state: false };
  }
}

function probeCodex() {
  try {
    const home = codexHome();
    const present = exists(home);
    return { home, exists: present, threads: present && exists(path.join(home, 'sessions')) };
  } catch {
    return { home: '', exists: false, threads: false };
  }
}

function schedulerState() {
  try {
    const value = getMeta('scheduler.state', null);
    if (value === null || value === undefined) return 'unknown';
    if (typeof value === 'string') return value || 'unknown';
    return JSON.stringify(value);
  } catch {
    return 'unknown';
  }
}

function status() {
  const tables = stats();
  const file = (tables && tables.file) || dbFile();
  return {
    db: { file, size_kb: kb(file), tables },
    dataDir: dataDir(),
    hermes: probeHermes(),
    codex: probeCodex(),
    node: process.version,
    sqlite: sqlite.ok,
    scheduler: schedulerState(),
  };
}

/* ------------------------------------------------------------------- kv */

function approvalsTable() {
  return all('SELECT pattern, note, added_at, source FROM approvals ORDER BY added_at DESC, pattern ASC').map((row) => ({
    pattern: String(row.pattern ?? ''),
    note: String(row.note ?? ''),
    added_at: String(row.added_at ?? ''),
    source: String(row.source ?? 'manual'),
  }));
}

function addApproval(pattern, note) {
  run(
    `INSERT INTO approvals(pattern, note, added_at, source) VALUES(?, ?, ?, ?)
     ON CONFLICT(pattern) DO UPDATE SET note = excluded.note`,
    pattern,
    note,
    now(),
    'manual',
  );
}

/* ----------------------------------------------------------------- backup */

function walkFiles(root, rel, out) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!rel && entry.name === 'exports') continue; // never nest backups in backups
    const abs = path.join(root, entry.name);
    const next = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) walkFiles(abs, next, out);
    else if (entry.isFile()) out.push({ abs, rel: next });
  }
}

function backup() {
  const source = ensureDataDir();
  const target = path.join(exportDir(), `backup-${stamp()}`);
  const entries = [];
  walkFiles(source, '', entries);

  const notes = [];
  let files = 0;
  let bytes = 0;
  for (const entry of entries) {
    // WAL/SHM 是活库的附属文件，单独复制没有意义（还可能和主库对不上）。
    if (/-wal$|-shm$/.test(entry.rel)) {
      notes.push(`${entry.rel} 属于 WAL 附属文件，已跳过`);
      continue;
    }
    let size = 0;
    try {
      size = fs.statSync(entry.abs).size;
    } catch {
      notes.push(`读不到 ${entry.rel}，已跳过`);
      continue;
    }
    if (size > BACKUP_MAX_BYTES) {
      notes.push(`${entry.rel} 超过 50MB（${Math.round(size / 1024 / 1024)}MB），已跳过`);
      continue;
    }
    const destination = path.join(target, entry.rel);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (/\.db$/i.test(entry.rel)) {
      // 用 VACUUM INTO 拿一致的快照：直接 copy 正在被 WAL 写入的库会得到坏文件。
      try {
        const escaped = destination.replace(/'/g, "''");
        db().exec(`VACUUM INTO '${escaped}'`);
        files += 1;
        try {
          bytes += fs.statSync(destination).size;
        } catch {
          bytes += size;
        }
        continue;
      } catch (error) {
        notes.push(`${entry.rel} 快照失败（${String(error?.message ?? error).slice(0, 80)}），退回普通复制`);
      }
    }
    fs.copyFileSync(entry.abs, destination);
    files += 1;
    bytes += size;
  }

  return { dir: target, files, bytes, notes };
}

/* ------------------------------------------------------------ diagnostics */

function importLine(module) {
  try {
    const detail = importedAt(module);
    if (!detail) return '未导入';
    const at = typeof detail === 'object' ? detail.at || detail : detail;
    return String(at);
  } catch {
    return '未知';
  }
}

function diagnostics() {
  const tables = stats();
  const file = (tables && tables.file) || dbFile();
  const size = kb(file);
  const hermes = probeHermes();
  const codex = probeCodex();
  const dir = dataDir();
  const counts = tables?.ok
    ? `tasks ${tables.tasks} · comments ${tables.comments} · jobs ${tables.jobs} · runs ${tables.runs} · ` +
      `sessions ${tables.sessions} · messages ${tables.messages} · skills ${tables.skills} · approvals ${tables.approvals}`
    : `读不到（${tables?.error || '未知原因'}）`;

  const lines = [
    'DSH Hermes Hub 体检报告',
    `生成时间    ${now()}`,
    '',
    '— 存储 —',
    `数据目录    ${dir}${exists(dir) ? '' : '（不存在）'}`,
    `数据库      ${file}${size === null ? '（不存在）' : `  ${size} KB`}`,
    `引擎        node:sqlite ${sqlite.ok ? '可用' : `不可用（${sqlite.error || '未知原因'}）`} · Node ${process.version}`,
    `表行数      ${counts}`,
    `备份目录    ${path.join(dir, 'exports')}`,
    '',
    '— Hermes 数据（只读）—',
    `目录        ${hermes.home || '(未知)'}${hermes.exists ? '' : '（不存在）'}`,
    `kanban.db   ${hermes.kanban ? '有' : '无'}    state.db  ${hermes.state ? '有' : '无'}`,
    '',
    '— Codex 数据（只读）—',
    `目录        ${codex.home || '(未知)'}${codex.exists ? '' : '（不存在）'}`,
    `sessions/   ${codex.threads ? '有' : '无'}`,
    '',
    '— 导入记录 —',
    ...IMPORT_MODULES.map((module) => `${module.padEnd(10)}  ${importLine(module)}`),
    '',
    '— 调度器 —',
    `kv scheduler.state = ${schedulerState()}`,
  ];

  return lines.join('\n');
}

/* --------------------------------------------------------------- importer */

/** Pull `- pattern` items out of an allowlist block in Hermes' config.yaml. */
function parseAllowlist(raw) {
  const found = [];
  const lines = String(raw).split(/\r?\n/);
  let keyIndent = -1;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (keyIndent < 0) {
      const key = line.match(/^(\s*)([A-Za-z0-9_.-]*(?:allow_?list|allowed_commands|approved_commands))\s*:\s*$/i);
      if (key) keyIndent = key[1].length;
      continue;
    }

    const indent = line.length - line.trimStart().length;
    if (indent <= keyIndent) {
      keyIndent = -1; // block ended, maybe another one starts on this line
      const key = line.match(/^(\s*)([A-Za-z0-9_.-]*(?:allow_?list|allowed_commands|approved_commands))\s*:\s*$/i);
      if (key) keyIndent = key[1].length;
      continue;
    }

    const item = line.match(/^\s*[-*]\s+(.+)$/);
    if (!item) continue;
    let value = item[1].trim();
    value = value.replace(/\s+#.*$/, '').trim(); // drop trailing comment
    value = value.replace(/^['"]|['"]$/g, '').trim();
    if (value) found.push(value);
  }

  return [...new Set(found)];
}

export async function importFromHermes() {
  const file = path.join(hermesHome(), 'config.yaml');
  if (!exists(file)) {
    return { ok: true, imported: { approvals: 0 }, notes: ['没有找到 config.yaml，跳过白名单导入'] };
  }

  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return { ok: true, imported: { approvals: 0 }, notes: [`读取 config.yaml 失败：${error.message}`] };
  }

  const patterns = parseAllowlist(raw);
  if (!patterns.length) {
    return { ok: true, imported: { approvals: 0 }, notes: ['config.yaml 里没找到可解析的白名单'] };
  }

  let added = 0;
  try {
    tx(() => {
      for (const pattern of patterns) {
        const result = run(
          `INSERT INTO approvals(pattern, note, added_at, source) VALUES(?, ?, ?, ?)
           ON CONFLICT(pattern) DO NOTHING`,
          pattern,
          '',
          now(),
          'hermes',
        );
        if (Number(result?.changes || 0) > 0) added += 1;
      }
    });
    markImported('system', { approvals: added, patterns: patterns.length });
  } catch (error) {
    return fail(error);
  }

  return {
    ok: true,
    imported: { approvals: added },
    notes: [`config.yaml 解析出 ${patterns.length} 条白名单，新增 ${added} 条，其余已存在`],
  };
}

/* ---------------------------------------------------------------- actions */

export const ACTIONS = {
  'native.system.status': {
    module: 'system',
    label: '状态总览',
    kind: 'read',
    fields: [],
    async run() {
      try {
        return { ok: true, shape: 'json', json: status() };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.settings': {
    module: 'system',
    label: '读取设置',
    kind: 'read',
    fields: [],
    async run() {
      try {
        return settingsEnvelope();
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.setSetting': {
    module: 'system',
    label: '修改设置',
    kind: 'write',
    fields: [
      {
        key: 'key',
        type: 'select',
        label: '设置项',
        required: true,
        options: SETTING_KEYS,
        placeholder: 'codexBin / defaultWorkspace / schedulerIntervalMs / theme',
      },
      { key: 'value', type: 'text', label: '值', required: true },
    ],
    async run(input) {
      try {
        const key = canonicalKey(input?.key);
        if (!key) {
          return { ok: false, error: `不支持的设置项：${input?.key ?? ''}（可选：${SETTING_KEYS.join(' / ')}）` };
        }
        if (input?.value === undefined || input?.value === null || String(input.value) === '') {
          return { ok: false, error: '值不能为空' };
        }

        let value = input.value;
        if (key === 'schedulerIntervalMs') {
          const number = Number(value);
          if (!Number.isFinite(number) || number <= 0) return { ok: false, error: 'schedulerIntervalMs 必须是正数（毫秒）' };
          value = number;
        } else {
          value = String(value);
        }

        const settings = { ...readSettings(), [key]: value };
        setMeta(SETTINGS_KEY, settings);
        return { ok: true, shape: 'json', json: { settings, keys: SETTING_KEYS } };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.approvals': {
    module: 'system',
    label: '审批白名单',
    kind: 'read',
    fields: [],
    async run() {
      try {
        const json = approvalsTable();
        return { ok: true, shape: 'table', json, rows: json.length };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.addApproval': {
    module: 'system',
    label: '加入白名单',
    kind: 'write',
    fields: [
      { key: 'pattern', type: 'text', label: '命令前缀', required: true, placeholder: 'git status' },
      { key: 'note', type: 'text', label: '备注' },
    ],
    async run(input) {
      try {
        const pattern = String(input?.pattern ?? '').trim();
        if (!pattern) return { ok: false, error: '命令前缀不能为空' };
        const note = String(input?.note ?? '').trim();
        addApproval(pattern, note);
        return { ok: true, shape: 'json', json: { pattern, note, added: true } };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.removeApproval': {
    module: 'system',
    label: '移出白名单',
    kind: 'danger',
    fields: [{ key: 'pattern', type: 'text', label: '命令前缀', required: true, placeholder: 'git status' }],
    async run(input) {
      try {
        const pattern = String(input?.pattern ?? '').trim();
        if (!pattern) return { ok: false, error: '命令前缀不能为空' };
        const result = run('DELETE FROM approvals WHERE pattern = ?', pattern);
        const removed = Number(result?.changes || 0) > 0;
        return { ok: true, shape: 'json', json: { pattern, removed } };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.checkApproval': {
    module: 'system',
    label: '检查命令是否放行',
    kind: 'read',
    fields: [{ key: 'command', type: 'text', label: '命令', required: true, placeholder: 'git status --short' }],
    async run(input) {
      try {
        const command = String(input?.command ?? '').trim();
        if (!command) return { ok: false, error: '命令不能为空' };
        const commandTokens = tokens(command);
        const candidates = approvalsTable()
          .map((row) => ({ pattern: row.pattern, note: row.note, words: tokens(row.pattern).length }))
          .filter((row) => row.words > 0)
          .sort((left, right) => right.words - left.words);
        const hit = candidates.find((row) => matches(row.pattern, commandTokens));
        return {
          ok: true,
          shape: 'json',
          json: { allowed: Boolean(hit), matched: hit ? hit.pattern : '', command },
        };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.backup': {
    module: 'system',
    label: '备份数据',
    kind: 'write',
    fields: [],
    async run() {
      try {
        return { ok: true, shape: 'json', json: backup() };
      } catch (error) {
        return fail(error);
      }
    },
  },

  'native.system.diagnostics': {
    module: 'system',
    label: '体检报告',
    kind: 'read',
    fields: [],
    async run() {
      try {
        return { ok: true, shape: 'text', text: diagnostics() };
      } catch (error) {
        return fail(error);
      }
    },
  },
};
