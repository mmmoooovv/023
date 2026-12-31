/**
 * dsh-hermes-hub — the plugin's own SQLite store.
 *
 * Everything the hub keeps for itself lives here (one file under
 * `~/.dsh/storages/dsh-hermes-hub/hub.db`), which is what makes the panel keep
 * working after Hermes / Codex are uninstalled: after the one-time import the
 * hermes.exe process and ~/.codex are optional inputs, not dependencies.
 *
 * `node:sqlite` ships with Node 22.5+/24 and with Electron 44, so there is no
 * native module to compile and nothing to install. If it is ever missing the
 * plugin still loads: `sqlite.ok` is false and the bridge-only actions keep
 * working, native actions answer with a clear error.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { dbFile, ensureDataDir, now } from './paths.js';

const require = createRequire(import.meta.url);

let DatabaseSync = null;
let sqliteError = '';
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (error) {
  sqliteError = String(error?.message || error);
}

export const sqlite = {
  get ok() {
    return Boolean(DatabaseSync);
  },
  error: sqliteError,
};

const SCHEMA_VERSION = 1;

const DDL = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  assignee TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT DEFAULT '',
  project TEXT DEFAULT '',
  created_by TEXT DEFAULT 'dsh',
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  meta TEXT DEFAULT '{}',
  source TEXT DEFAULT 'native',
  external_id TEXT
);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS tasks_created ON tasks(created_at);

CREATE TABLE IF NOT EXISTS task_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  author TEXT DEFAULT 'dsh',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  external_id TEXT
);
CREATE INDEX IF NOT EXISTS task_comments_task ON task_comments(task_id);

CREATE TABLE IF NOT EXISTS task_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  status TEXT DEFAULT 'done',
  outcome TEXT DEFAULT '',
  note TEXT DEFAULT '',
  started_at TEXT,
  ended_at TEXT,
  external_id TEXT
);
CREATE INDEX IF NOT EXISTS task_runs_task ON task_runs(task_id);

CREATE TABLE IF NOT EXISTS cron_jobs (
  id TEXT PRIMARY KEY,
  name TEXT DEFAULT '',
  schedule TEXT NOT NULL,
  prompt TEXT DEFAULT '',
  deliver TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1,
  created_at TEXT NOT NULL,
  last_run_at TEXT,
  next_run_at TEXT,
  run_count INTEGER DEFAULT 0,
  last_status TEXT DEFAULT '',
  last_error TEXT DEFAULT '',
  source TEXT DEFAULT 'native',
  external_id TEXT
);

CREATE TABLE IF NOT EXISTS cron_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT DEFAULT 'running',
  output TEXT DEFAULT '',
  external_id TEXT
);
CREATE INDEX IF NOT EXISTS cron_runs_job ON cron_runs(job_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT DEFAULT '',
  source TEXT DEFAULT '',
  cwd TEXT DEFAULT '',
  model TEXT DEFAULT '',
  created_at TEXT,
  updated_at TEXT,
  message_count INTEGER DEFAULT 0,
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  pinned INTEGER DEFAULT 0,
  archived INTEGER DEFAULT 0,
  meta TEXT DEFAULT '{}',
  origin TEXT DEFAULT 'native'
);
CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(updated_at);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  role TEXT DEFAULT '',
  content TEXT DEFAULT '',
  tool_name TEXT DEFAULT '',
  tokens INTEGER DEFAULT 0,
  created_at TEXT,
  external_id TEXT
);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id);

CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT DEFAULT '',
  source TEXT DEFAULT 'local',
  path TEXT DEFAULT '',
  trust TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1,
  updated_at TEXT,
  meta TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS skills_source ON skills(source);

CREATE TABLE IF NOT EXISTS approvals (
  pattern TEXT PRIMARY KEY,
  note TEXT DEFAULT '',
  added_at TEXT NOT NULL,
  source TEXT DEFAULT 'manual'
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

let handle = null;

function openHandle() {
  if (handle) return handle;
  if (!DatabaseSync) throw new Error(`node:sqlite 不可用：${sqliteError || '未知原因'}`);
  ensureDataDir();
  const file = dbFile();
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 4000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(DDL);
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0);
  if (current !== SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  handle = db;
  return db;
}

export function db() {
  return openHandle();
}

export function all(sql, ...params) {
  return openHandle().prepare(sql).all(...params);
}

export function get(sql, ...params) {
  return openHandle().prepare(sql).get(...params);
}

export function run(sql, ...params) {
  return openHandle().prepare(sql).run(...params);
}

/** Run `fn` inside BEGIN/COMMIT; rolls back on throw. */
export function tx(fn) {
  const database = openHandle();
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(database);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw error;
  }
}

/** Read-only handle on somebody else's database (Hermes / Codex). */
export function openReadOnly(file) {
  if (!DatabaseSync) throw new Error(`node:sqlite 不可用：${sqliteError || '未知原因'}`);
  if (!fs.existsSync(file)) throw new Error(`没有这个数据库：${file}`);
  const external = new DatabaseSync(file, { readOnly: true });
  try {
    external.exec('PRAGMA busy_timeout = 2000');
  } catch {
    /* older builds may not accept the pragma on a read-only handle */
  }
  return external;
}

/** Query helpers that work on any handle (own or external). */
export function q(external, sql, ...params) {
  return external.prepare(sql).all(...params);
}

export function q1(external, sql, ...params) {
  return external.prepare(sql).get(...params);
}

export function tableNames(external) {
  return q(external, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((row) => row.name);
}

export function hasTable(external, table) {
  return Boolean(q1(external, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", table));
}

export function columnsOf(external, table) {
  // 标识符也要转义：列名来自探测，但表名可能是调用方传进来的。
  const safe = String(table).replace(/"/g, '""');
  return q(external, `PRAGMA table_info("${safe}")`).map((row) => row.name);
}

/** Close an external handle quietly. */
export function closeQuietly(external) {
  try {
    external?.close?.();
  } catch {
    /* already closed */
  }
}

/* ------------------------------------------------------------------- meta */

export function getMeta(key, fallback = null) {
  const row = get('SELECT value FROM kv WHERE key = ?', key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

export function setMeta(key, value) {
  run('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value ?? null));
  return value;
}

export function markImported(module, detail) {
  setMeta(`import.hermes.${module}`, { at: now(), ...(detail || {}) });
}

export function importedAt(module) {
  return getMeta(`import.hermes.${module}`, null);
}

/** Row counts for the overview card. */
export function stats() {
  if (!sqlite.ok) return { ok: false, error: sqliteError };
  const count = (table) => Number(get(`SELECT COUNT(*) AS n FROM ${table}`)?.n || 0);
  return {
    ok: true,
    file: dbFile(),
    tasks: count('tasks'),
    comments: count('task_comments'),
    jobs: count('cron_jobs'),
    runs: count('cron_runs'),
    sessions: count('sessions'),
    messages: count('messages'),
    skills: count('skills'),
    approvals: count('approvals'),
  };
}

/** Tests set DSH_HUB_DATA per case; this drops the cached handle. */
export function resetForTests() {
  try {
    handle?.close?.();
  } catch {
    /* ignore */
  }
  handle = null;
}
