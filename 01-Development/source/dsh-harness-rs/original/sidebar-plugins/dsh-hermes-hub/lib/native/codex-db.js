/**
 * dsh-hermes-hub — Codex 数据库直读（native）。
 *
 * The panel should not need the `codex` binary to show what Codex did. These
 * actions read Codex's own SQLite files under `codexHome()` — read-only, one
 * short-lived handle per call:
 *
 *   state_5.sqlite          threads / thread_sections / thread_spawn_edges / projects
 *   thread_history_1.sqlite thread_items (item_json) / thread_turns
 *   goals_1.sqlite          thread_goals
 *   logs_2.sqlite           logs
 *
 * Column names differ between builds, so every table is probed with
 * `columnsOf()` and matched against a candidate list instead of being guessed.
 * Missing file / table / column degrades to an envelope, never to a throw:
 * the panel may be opened on a machine that has no ~/.codex at all.
 *
 * Only read paths are used (`openReadOnly`, `q`, `q1`); nothing here writes,
 * vacuums or checkpoints. WAL files are read through node:sqlite's normal
 * read path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { codexHome, codexFile, exists } from './paths.js';
import { openReadOnly, q, q1, tableNames, columnsOf, closeQuietly } from './db.js';

export const id = 'codex-db';

/* ------------------------------------------------------------------ utils */

const message = (error) => String(error?.message ?? error);

/** Envelope helpers — the client switches on `shape`. */
const tableEnvelope = (rows) => ({ ok: true, shape: 'table', json: rows, rows: rows.length });
const textEnvelope = (text) => ({ ok: true, shape: 'text', text });
const failure = (error) => ({ ok: false, error });

function clampInt(value, fallback, max = 200) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(max, Math.floor(num));
}

function cut(value, length) {
  const text = String(value ?? '');
  if (!text) return '';
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/** Column names in the shape a table actually has, matched case-insensitively. */
function pickColumn(columns, candidates) {
  for (const candidate of candidates) {
    const hit = columns.find((name) => name.toLowerCase() === candidate.toLowerCase());
    if (hit) return hit;
  }
  return '';
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function firstValue(row, candidates) {
  for (const candidate of candidates) {
    const key = Object.keys(row).find((name) => name.toLowerCase() === candidate.toLowerCase());
    if (key === undefined) continue;
    const value = row[key];
    if (value !== null && value !== undefined && String(value) !== '') return value;
  }
  return '';
}

/** Epoch ms / epoch s / ISO text → readable local-ish stamp. */
function stamp(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value.trim()))) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      const ms = num > 1e11 ? num : num * 1000;
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) return date.toISOString().replace('T', ' ').slice(0, 19);
    }
  }
  const text = String(value);
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().replace('T', ' ').slice(0, 19);
  return cut(text, 24);
}

function numberOrZero(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Open one Codex database read-only. Returns `{handle}` or `{error}`; the
 * caller always closes the handle in a `finally`.
 */
function openCodexDb(fileName) {
  const file = codexFile(fileName);
  if (!exists(file)) return { error: `没有找到 ${fileName}（${codexHome()} 里没有这个库）` };
  try {
    return { handle: openReadOnly(file), file };
  } catch (error) {
    return { error: `打不开 ${fileName}：${message(error)}` };
  }
}

/** Run `fn(handle)` against one Codex db; every failure becomes an envelope. */
function withCodexDb(fileName, fn) {
  const opened = openCodexDb(fileName);
  if (!opened.handle) return failure(opened.error);
  try {
    return fn(opened.handle, opened.file);
  } catch (error) {
    return failure(`${fileName} 读取失败：${message(error)}`);
  } finally {
    closeQuietly(opened.handle);
  }
}

function requireTable(handle, table) {
  const tables = tableNames(handle);
  if (!tables.includes(table)) throw new Error(`库里没有 ${table} 表`);
  return columnsOf(handle, table);
}

/**
 * `thread_id = ? OR thread_id LIKE 'prefix%'` — the threads card shows a
 * truncated id, so a copy-pasted prefix still finds the thread.
 */
function threadWhere(columns, threadId, params) {
  if (!threadId) return '1 = 0';
  const column = pickColumn(columns, ['thread_id', 'threadId', 'thread']);
  if (!column) return '1 = 0';
  params.push(threadId, `${threadId}%`);
  return `(${quoteIdent(column)} = ? OR ${quoteIdent(column)} LIKE ?)`;
}

/* ------------------------------------------------------- item_json parsing */

/** Pull readable text out of the shapes `thread_items.item_json` can take. */
function textOfItem(value) {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';

  const parts = [];
  const push = (piece) => {
    if (typeof piece === 'string' && piece.trim()) parts.push(piece.trim());
  };
  const walk = (list) => {
    if (!Array.isArray(list)) return;
    for (const part of list) {
      if (typeof part === 'string') push(part);
      else if (part && typeof part === 'object') push(part.text ?? part.input_text ?? part.output_text ?? '');
    }
  };

  walk(value.content);
  walk(value.payload?.content);
  walk(value.message?.content);
  walk(value.item?.content);
  if (!parts.length) {
    push(value.text);
    push(value.payload?.text);
    push(value.message?.text);
    push(value.content);
    push(value.payload?.content);
  }
  return parts.join('\n').trim();
}

/** `{role, text}` from one item_json blob; unparseable blobs keep raw JSON. */
export function readItemJson(raw) {
  const text = raw === null || raw === undefined ? '' : String(raw);
  if (!text.trim()) return { role: '', text: '' };

  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { role: '', text: cut(text, 160) };
  }
  if (!value || typeof value !== 'object') return { role: '', text: cut(String(value), 160) };

  const role = String(
    value.role ?? value.author?.role ?? value.payload?.role ?? value.message?.role ?? value.item?.role ?? ''
  );
  const body = textOfItem(value);
  if (body) return { role, text: body };
  return { role, text: cut(JSON.stringify(value), 160) };
}

/* --------------------------------------------------------------- actions */

const LIMIT_FIELD = (label = '条数') => ({ key: 'limit', type: 'number', label, min: 1, max: 200, placeholder: '20' });

export const ACTIONS = {
  'native.codex.threads': {
    module: 'codex-db',
    label: 'Codex 会话列表',
    kind: 'read',
    fields: [LIMIT_FIELD()],
    async run(input = {}) {
      const limit = clampInt(input.limit, 20);
      const file = codexFile('state_5.sqlite');
      if (!exists(file)) return textEnvelope(`没有找到 Codex 数据（${codexHome()} 里没有 state_5.sqlite）`);
      return withCodexDb('state_5.sqlite', (handle) => {
        const columns = requireTable(handle, 'threads');
        const idColumn = pickColumn(columns, ['id', 'thread_id']);
        const titleColumn = pickColumn(columns, ['title', 'name', 'summary', 'thread_name', 'subject']);
        const timeColumn = pickColumn(columns, ['updated_at', 'updated_at_ms', 'last_active_at', 'updated', 'created_at', 'created_at_ms']);
        const sourceColumn = pickColumn(columns, ['source', 'origin', 'originator']);
        const statusColumn = pickColumn(columns, ['status', 'state', 'archived']);
        const order = timeColumn ? ` ORDER BY ${quoteIdent(timeColumn)} DESC` : '';
        const rows = q(handle, `SELECT * FROM threads${order} LIMIT ?`, limit).map((row) => ({
          id: cut(firstValue(row, [idColumn || 'id']), 12),
          title: cut(firstValue(row, [titleColumn || 'title', 'title', 'name', 'summary']), 60),
          updated_at: stamp(firstValue(row, [timeColumn || 'updated_at', 'updated_at', 'updated_at_ms', 'created_at'])),
          source: cut(firstValue(row, [sourceColumn || 'source', 'source', 'origin']), 20),
          status: cut(firstValue(row, [statusColumn || 'status', 'status']), 20),
        }));
        return tableEnvelope(rows);
      });
    },
  },

  'native.codex.history': {
    module: 'codex-db',
    label: '会话消息记录',
    kind: 'read',
    fields: [
      { key: 'threadId', type: 'text', label: '会话 ID', required: true, placeholder: '019a0c3f-…' },
      LIMIT_FIELD(),
    ],
    async run(input = {}) {
      const threadId = String(input.threadId ?? '').trim();
      if (!threadId) return failure('缺少 threadId（会话 ID）');
      const limit = clampInt(input.limit, 20);
      return withCodexDb('thread_history_1.sqlite', (handle) => {
        const columns = requireTable(handle, 'thread_items');
        const seqColumn = pickColumn(columns, ['rollout_ordinal', 'created_at_ms', 'created_at', 'ordinal', 'seq']);
        const typeColumn = pickColumn(columns, ['item_type', 'type']);
        const jsonColumn = pickColumn(columns, ['item_json', 'json', 'payload']);
        if (!jsonColumn) return failure('thread_items 表里没有 item_json 列');

        const params = [];
        const where = threadWhere(columns, threadId, params);
        if (where === '1 = 0') return failure('thread_items 表里没有 thread_id 列');
        const order = seqColumn ? ` ORDER BY ${quoteIdent(seqColumn)} DESC` : '';
        params.push(limit);

        const raw = q(handle, `SELECT * FROM thread_items WHERE ${where}${order} LIMIT ?`, ...params);
        const rows = raw
          .slice()
          .reverse()
          .map((row) => {
            const type = String(firstValue(row, [typeColumn || 'item_type', 'item_type', 'type']) || '');
            const parsed = readItemJson(row[jsonColumn]);
            return {
              seq: firstValue(row, [seqColumn || 'rollout_ordinal', 'rollout_ordinal']),
              type: cut(type, 24),
              role: cut(parsed.role, 16),
              preview: cut(parsed.text, 160),
            };
          });
        return tableEnvelope(rows);
      });
    },
  },

  'native.codex.turns': {
    module: 'codex-db',
    label: '会话回合',
    kind: 'read',
    fields: [{ key: 'threadId', type: 'text', label: '会话 ID', required: true, placeholder: '019a0c3f-…' }],
    async run(input = {}) {
      const threadId = String(input.threadId ?? '').trim();
      if (!threadId) return failure('缺少 threadId（会话 ID）');
      return withCodexDb('thread_history_1.sqlite', (handle) => {
        const columns = requireTable(handle, 'thread_turns');
        const params = [];
        const where = threadWhere(columns, threadId, params);
        if (where === '1 = 0') return failure('thread_turns 表里没有 thread_id 列');
        const startColumn = pickColumn(columns, ['started_at', 'started_at_ms', 'created_at_ms', 'created_at']);
        const order = startColumn ? ` ORDER BY ${quoteIdent(startColumn)} DESC` : '';
        const rows = q(handle, `SELECT * FROM thread_turns WHERE ${where}${order} LIMIT 50`, ...params).map((row) => ({
          turn_id: cut(firstValue(row, ['turn_id', 'id']), 36),
          status: cut(firstValue(row, ['status', 'state']), 20),
          duration_ms: numberOrZero(firstValue(row, ['duration_ms', 'duration'])),
          started_at: stamp(firstValue(row, ['started_at', 'created_at', 'created_at_ms'])),
        }));
        return tableEnvelope(rows);
      });
    },
  },

  'native.codex.goals': {
    module: 'codex-db',
    label: '会话目标',
    kind: 'read',
    fields: [LIMIT_FIELD()],
    async run(input = {}) {
      const limit = clampInt(input.limit, 20);
      return withCodexDb('goals_1.sqlite', (handle) => {
        const columns = requireTable(handle, 'thread_goals');
        const timeColumn = pickColumn(columns, ['updated_at_ms', 'updated_at', 'created_at_ms']);
        const order = timeColumn ? ` ORDER BY ${quoteIdent(timeColumn)} DESC` : '';
        const rows = q(handle, `SELECT * FROM thread_goals${order} LIMIT ?`, limit).map((row) => ({
          thread_id: cut(firstValue(row, ['thread_id']), 12),
          objective: cut(firstValue(row, ['objective', 'title', 'goal']), 80),
          status: cut(firstValue(row, ['status', 'state']), 16),
          tokens_used: numberOrZero(firstValue(row, ['tokens_used'])),
          token_budget: numberOrZero(firstValue(row, ['token_budget'])),
          updated_at: stamp(firstValue(row, ['updated_at', 'updated_at_ms', 'created_at_ms'])),
        }));
        return tableEnvelope(rows);
      });
    },
  },

  'native.codex.logs': {
    module: 'codex-db',
    label: 'Codex 日志',
    kind: 'read',
    fields: [
      { key: 'level', type: 'select', label: '级别', options: ['', 'ERROR', 'WARN', 'INFO', 'DEBUG'], placeholder: '全部' },
      LIMIT_FIELD('条数（默认 50）'),
      { key: 'q', type: 'text', label: '目标过滤（target 包含）', placeholder: 'codex_core' },
    ],
    async run(input = {}) {
      const limit = clampInt(input.limit, 50);
      const level = String(input.level ?? '').trim().toUpperCase();
      const needle = String(input.q ?? '').trim();
      return withCodexDb('logs_2.sqlite', (handle) => {
        const columns = requireTable(handle, 'logs');
        const levelColumn = pickColumn(columns, ['level', 'levelname']);
        const targetColumn = pickColumn(columns, ['target', 'module_path', 'module', 'logger']);
        const bodyColumn = pickColumn(columns, ['feedback_log_body', 'message', 'body', 'msg', 'text', 'line']);
        const tsColumn = pickColumn(columns, ['ts', 'timestamp', 'time', 'created_at_ms']);

        const clauses = [];
        const params = [];
        if (level && levelColumn) {
          clauses.push(`UPPER(${quoteIdent(levelColumn)}) = ?`);
          params.push(level);
        }
        if (needle && targetColumn) {
          clauses.push(`${quoteIdent(targetColumn)} LIKE ?`);
          params.push(`%${needle}%`);
        }
        const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
        const order = tsColumn ? ` ORDER BY ${quoteIdent(tsColumn)} DESC` : '';
        params.push(limit);

        const rows = q(handle, `SELECT * FROM logs${where}${order} LIMIT ?`, ...params).map((row) => ({
          ts: stamp(firstValue(row, [tsColumn || 'ts', 'ts', 'timestamp'])),
          level: cut(firstValue(row, [levelColumn || 'level', 'level']), 8),
          target: cut(firstValue(row, [targetColumn || 'target', 'target']), 40),
          message: cut(firstValue(row, [bodyColumn || 'message', 'message', 'body']), 120),
        }));
        return tableEnvelope(rows);
      });
    },
  },

  'native.codex.dbInfo': {
    module: 'codex-db',
    label: '数据库概况',
    kind: 'read',
    fields: [],
    async run() {
      const home = codexHome();
      try {
        if (!exists(home)) return { ok: true, shape: 'json', json: { home, dbs: [] } };
        const files = fs
          .readdirSync(home)
          .filter((name) => name.toLowerCase().endsWith('.sqlite'))
          .sort();
        const dbs = files.map((name) => {
          const file = path.join(home, name);
          let sizeKb = 0;
          try {
            sizeKb = Math.round((fs.statSync(file).size / 1024) * 10) / 10;
          } catch {
            /* unreadable stat: keep 0 */
          }
          let handle = null;
          try {
            handle = openReadOnly(file);
            const tables = tableNames(handle);
            const rows = {};
            for (const table of tables.slice(0, 8)) {
              try {
                rows[table] = Number(q1(handle, `SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`)?.n || 0);
              } catch {
                rows[table] = -1;
              }
            }
            return { name, size_kb: sizeKb, tables, rows };
          } catch (error) {
            return { name, size_kb: sizeKb, error: message(error) };
          } finally {
            closeQuietly(handle);
          }
        });
        return { ok: true, shape: 'json', json: { home, dbs } };
      } catch (error) {
        return failure(`扫描 ${home} 失败：${message(error)}`);
      }
    },
  },
};
