/**
 * dsh-hermes-hub — native sessions module.
 *
 * Hermes' conversation archive is imported once into our own `sessions` /
 * `messages` tables and then served entirely from hub.db: browsing, searching,
 * exporting and pinning keep working after hermes.exe is gone.
 *
 * Search deliberately uses LIKE instead of FTS: SQLite's tokenizers do not
 * split Chinese, so MATCH would miss every CJK query. A LIKE scan with an
 * escaped pattern is fine at the scale of a personal session archive.
 */
import {
  all,
  closeQuietly,
  columnsOf,
  get,
  hasTable,
  importedAt,
  markImported,
  openReadOnly,
  q,
  run,
  sqlite,
  tx,
} from './db.js';
import { exists, hermesFile } from './paths.js';

export const id = 'sessions';

const DEFAULT_LIST = 30;
const DEFAULT_SEARCH = 20;
const DEFAULT_DETAIL = 30;
const MAX_MESSAGES = 5000;

const ID_WIDTH = 18;
const SNIPPET_RADIUS = 40;
const CONTENT_LIMIT = 2000;

/* ------------------------------------------------------------- utilities */

/** Hermes stores unix seconds (REAL); everything here is ISO text. */
function isoFromSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const date = new Date(n * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/** `yyyy-mm-dd hh:mm` in local time, for the table column. */
function fmtLocal(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function clip(text, max) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function clipId(value) {
  const s = String(value ?? '');
  return s.length > ID_WIDTH ? `${s.slice(0, ID_WIDTH - 1)}…` : s;
}

/**
 * Accept either the full id or a unique prefix (the list shows a short form).
 * Returns '' when nothing or more than one row matches.
 */
function resolveSessionId(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const exact = all('SELECT id FROM sessions WHERE id = ?', value)[0];
  if (exact) return String(exact.id);
  const hits = all('SELECT id FROM sessions WHERE id LIKE ? LIMIT 2', `${value}%`);
  return hits.length === 1 ? String(hits[0].id) : '';
}

function intOf(value, fallback, min, max) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function textOf(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function parseMeta(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

/** Escape LIKE wildcards so a query of `50%` stays literal. */
function likePattern(term) {
  return `%${String(term).replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** Codepoint-safe substring search (keeps emoji from being cut in half). */
function indexOfSeq(haystack, needle) {
  if (!needle.length) return 0;
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function lowerChars(chars) {
  return chars.map((ch) => {
    const lower = ch.toLowerCase();
    return lower.length === 1 ? lower : ch;
  });
}

/** `前缀…命中[词]…后缀`, 40 characters of context on each side. */
function snippet(content, term, radius = SNIPPET_RADIUS) {
  const chars = Array.from(String(content ?? '').replace(/\s+/g, ' ').trim());
  const needle = Array.from(String(term ?? ''));
  const at = needle.length ? indexOfSeq(lowerChars(chars), lowerChars(needle)) : -1;
  if (at < 0) return clip(chars.join(''), radius * 2);

  const start = Math.max(0, at - radius);
  const end = Math.min(chars.length, at + needle.length + radius);
  const before = chars.slice(start, at).join('');
  const hit = chars.slice(at, at + needle.length).join('');
  const after = chars.slice(at + needle.length, end).join('');
  return `${start > 0 ? '…' : ''}${before}[${hit}]${after}${end < chars.length ? '…' : ''}`;
}

function requireSqlite() {
  if (!sqlite.ok) return `node:sqlite 不可用：${sqlite.error || '未知原因'}`;
  return '';
}

function safe(fn) {
  return async (input = {}) => {
    const broken = requireSqlite();
    if (broken) return { ok: false, error: broken };
    try {
      return await fn(input || {});
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  };
}

function sessionRow(sessionId) {
  return get('SELECT * FROM sessions WHERE id = ?', String(sessionId));
}

/* --------------------------------------------------------------- actions */

export const ACTIONS = {
  'native.sessions.list': {
    module: 'sessions',
    label: '会话列表',
    kind: 'read',
    fields: [
      { key: 'limit', type: 'number', label: '条数', min: 1, max: 500, placeholder: '30' },
      { key: 'source', type: 'text', label: '来源过滤（可空）', placeholder: 'cli / telegram' },
      { key: 'pinnedOnly', type: 'bool', label: '只看置顶' },
    ],
    run: safe(async (input) => {
      const limit = intOf(input.limit, DEFAULT_LIST, 1, 500);
      const source = textOf(input.source, 40);
      const clauses = [];
      const params = [];
      if (source) {
        clauses.push("lower(COALESCE(source, '')) = lower(?)");
        params.push(source);
      }
      if (input.pinnedOnly) clauses.push('pinned = 1');
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = all(
        `SELECT id, title, source, updated_at, created_at, message_count, input_tokens, output_tokens
           FROM sessions ${where}
          ORDER BY COALESCE(updated_at, created_at, '') DESC, id ASC
          LIMIT ?`,
        ...params,
        limit,
      );
      return {
        ok: true,
        shape: 'table',
        json: rows.map((row) => ({
          // 完整 id：detail / pin / export / remove 要靠它定位，截断会让人点了没反应。
          id: String(row.id),
          short: clipId(row.id),
          title: String(row.title || '(无标题)'),
          source: String(row.source || ''),
          updated_at: fmtLocal(row.updated_at || row.created_at),
          message_count: Number(row.message_count || 0),
          tokens: Number(row.input_tokens || 0) + Number(row.output_tokens || 0),
        })),
        rows: rows.length,
      };
    }),
  },

  'native.sessions.stats': {
    module: 'sessions',
    label: '库统计',
    kind: 'read',
    fields: [],
    run: safe(async () => {
      const count = (table) => Number(get(`SELECT COUNT(*) AS n FROM ${table}`)?.n || 0);
      const sessions = get(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                MIN(created_at) AS earliest,
                MAX(COALESCE(updated_at, created_at)) AS latest
           FROM sessions`,
      ) || {};
      const input = Number(sessions.input_tokens || 0);
      const output = Number(sessions.output_tokens || 0);
      const bySource = all(
        `SELECT COALESCE(NULLIF(source, ''), '未知') AS source, COUNT(*) AS n
           FROM sessions GROUP BY 1 ORDER BY n DESC, source ASC`,
      );
      return {
        ok: true,
        shape: 'json',
        json: {
          sessions: Number(sessions.n || 0),
          messages: count('messages'),
          tokens: { input, output, total: input + output },
          by_source: bySource.map((row) => ({ source: String(row.source), count: Number(row.n || 0) })),
          earliest: sessions.earliest || null,
          latest: sessions.latest || null,
        },
      };
    }),
  },

  'native.sessions.search': {
    module: 'sessions',
    label: '搜索消息',
    kind: 'read',
    fields: [
      { key: 'q', type: 'text', label: '关键词', required: true, placeholder: '中文也能搜' },
      { key: 'limit', type: 'number', label: '条数', min: 1, max: 200, placeholder: '20' },
    ],
    run: safe(async (input) => {
      const term = textOf(input.q, 120);
      if (!term) return { ok: false, error: '关键词不能为空' };
      const limit = intOf(input.limit, DEFAULT_SEARCH, 1, 200);
      const rows = all(
        `SELECT m.session_id AS session_id, m.role AS role, m.content AS content,
                m.created_at AS created_at, s.title AS title
           FROM messages m
           LEFT JOIN sessions s ON s.id = m.session_id
          WHERE m.content LIKE ? ESCAPE '\\'
          ORDER BY COALESCE(m.created_at, '') DESC, m.id DESC
          LIMIT ?`,
        likePattern(term),
        limit,
      );
      return {
        ok: true,
        shape: 'table',
        json: rows.map((row) => ({
          session_id: String(row.session_id || ''),
          title: String(row.title || '(无标题)'),
          role: String(row.role || ''),
          snippet: snippet(row.content, term),
          created_at: fmtLocal(row.created_at),
        })),
        rows: rows.length,
      };
    }),
  },

  'native.sessions.detail': {
    module: 'sessions',
    label: '会话详情',
    kind: 'read',
    fields: [
      { key: 'sessionId', type: 'text', label: '会话 ID', required: true, placeholder: 'hermes:...' },
      { key: 'limit', type: 'number', label: '消息条数', min: 1, max: 500, placeholder: '30' },
    ],
    run: safe(async (input) => {
      const sessionId = resolveSessionId(input.sessionId);
      if (!sessionId) return { ok: false, error: `没有这个会话：${textOf(input.sessionId, 200)}` };
      const row = sessionRow(sessionId);
      if (!row) return { ok: false, error: `没有这个会话：${sessionId}` };
      const limit = intOf(input.limit, DEFAULT_DETAIL, 1, MAX_MESSAGES);

      const rows = all(
        `SELECT role, content, created_at FROM messages
          WHERE session_id = ?
          ORDER BY COALESCE(created_at, '') DESC, id DESC
          LIMIT ?`,
        sessionId,
        limit,
      );
      rows.reverse();

      const input_tokens = Number(row.input_tokens || 0);
      const output_tokens = Number(row.output_tokens || 0);
      return {
        ok: true,
        shape: 'json',
        json: {
          session: {
            id: row.id,
            title: String(row.title || ''),
            source: String(row.source || ''),
            cwd: String(row.cwd || ''),
            model: String(row.model || ''),
            origin: String(row.origin || 'native'),
            created_at: row.created_at || null,
            updated_at: row.updated_at || null,
            message_count: Number(row.message_count || 0),
            tokens: { input: input_tokens, output: output_tokens, total: input_tokens + output_tokens },
            pinned: Boolean(Number(row.pinned || 0)),
            archived: Boolean(Number(row.archived || 0)),
            meta: parseMeta(row.meta),
          },
          messages: rows.map((message) => ({
            role: String(message.role || ''),
            content: clip(message.content, CONTENT_LIMIT),
            created_at: message.created_at || null,
          })),
        },
      };
    }),
  },

  'native.sessions.export': {
    module: 'sessions',
    label: '导出会话',
    kind: 'read',
    fields: [
      { key: 'sessionId', type: 'text', label: '会话 ID', required: true, placeholder: 'hermes:...' },
      {
        key: 'format',
        type: 'select',
        label: '格式',
        options: [
          { value: 'jsonl', label: 'JSONL' },
          { value: 'plain', label: '纯文本' },
        ],
        placeholder: 'jsonl',
      },
    ],
    run: safe(async (input) => {
      const sessionId = resolveSessionId(input.sessionId);
      if (!sessionId) return { ok: false, error: `没有这个会话：${textOf(input.sessionId, 200)}` };

      const format = textOf(input.format, 20).toLowerCase() === 'plain' ? 'plain' : 'jsonl';
      const rows = all(
        `SELECT role, content, created_at FROM messages
          WHERE session_id = ?
          ORDER BY COALESCE(created_at, '') ASC, id ASC
          LIMIT 2000`,
        sessionId,
      );

      const lines =
        format === 'jsonl'
          ? rows.map((row) =>
              JSON.stringify({
                session_id: sessionId,
                role: String(row.role || ''),
                content: String(row.content ?? ''),
                created_at: row.created_at || null,
              }),
            )
          : rows.map((row) => `${String(row.role || '')}: ${String(row.content ?? '').replace(/\s*\r?\n\s*/g, ' ').trim()}`);

      return { ok: true, shape: 'text', text: lines.join('\n'), rows: lines.length };
    }),
  },

  'native.sessions.pin': {
    module: 'sessions',
    label: '置顶 / 取消置顶',
    kind: 'write',
    fields: [
      { key: 'sessionId', type: 'text', label: '会话 ID', required: true, placeholder: 'hermes:...' },
      { key: 'pinned', type: 'bool', label: '置顶' },
    ],
    run: safe(async (input) => {
      const sessionId = textOf(input.sessionId, 200);
      if (!sessionId) return { ok: false, error: '会话 ID 不能为空' };
      if (!sessionRow(sessionId)) return { ok: false, error: `没有这个会话：${sessionId}` };
      const on = input.pinned === true || input.pinned === 1 || input.pinned === '1' || input.pinned === 'true';
      const pinned = on ? 1 : 0;
      run('UPDATE sessions SET pinned = ? WHERE id = ?', pinned, sessionId);
      return { ok: true, shape: 'json', json: { sessionId, pinned: Boolean(pinned) } };
    }),
  },

  'native.sessions.remove': {
    module: 'sessions',
    label: '删除会话',
    kind: 'danger',
    fields: [{ key: 'sessionId', type: 'text', label: '会话 ID', required: true, placeholder: 'hermes:...' }],
    run: safe(async (input) => {
      const sessionId = resolveSessionId(input.sessionId);
      if (!sessionId) return { ok: false, error: `没有这个会话：${textOf(input.sessionId, 200)}` };
      // Only our own copy is deleted; the Hermes database stays read-only.
      const removed = tx(() => {
        const messages = run('DELETE FROM messages WHERE session_id = ?', sessionId);
        const sessions = run('DELETE FROM sessions WHERE id = ?', sessionId);
        return {
          sessions: Number(sessions.changes || 0),
          messages: Number(messages.changes || 0),
        };
      });
      if (!removed.sessions && !removed.messages) return { ok: false, error: `没有这个会话：${sessionId}` };
      return { ok: true, shape: 'json', json: { sessionId, removed } };
    }),
  },

  'native.sessions.importInfo': {
    module: 'sessions',
    label: '导入状态',
    kind: 'read',
    fields: [],
    run: safe(async () => {
      const detail = importedAt('sessions');
      const sessions = Number(get('SELECT COUNT(*) AS n FROM sessions')?.n || 0);
      const messages = Number(get('SELECT COUNT(*) AS n FROM messages')?.n || 0);
      return {
        ok: true,
        shape: 'json',
        json: {
          importedAt: detail?.at || null,
          sessions,
          messages,
          detail: detail || null,
        },
      };
    }),
  },
};

/* ---------------------------------------------------------------- import */

const SESSION_COLUMNS = [
  'id',
  'source',
  'title',
  'model',
  'cwd',
  'started_at',
  'ended_at',
  'message_count',
  'input_tokens',
  'output_tokens',
  'pinned',
  'archived',
  'last_activity_at',
  'profile_name',
  'cache_read_tokens',
  'reasoning_tokens',
];

const MESSAGE_COLUMNS = ['id', 'session_id', 'role', 'content', 'tool_name', 'timestamp', 'token_count', 'active'];

function selectColumns(available, wanted) {
  const set = new Set(available);
  return wanted.map((name) => (set.has(name) ? `"${name}"` : `NULL AS "${name}"`)).join(', ');
}

/**
 * One-shot, idempotent import from `<hermesHome>/state.db`.
 *
 * Sessions keep a `hermes:` prefix so they can never collide with locally
 * created ones; messages are deduped on `external_id`. `pinned` is local
 * state, so a re-import only refreshes content and never un-pins a session.
 */
export async function importFromHermes({ limit = 500 } = {}) {
  const broken = requireSqlite();
  if (broken) return { ok: false, error: broken, imported: { sessions: 0, messages: 0 }, notes: [] };

  const file = hermesFile('state.db');
  if (!exists(file)) {
    return { ok: true, imported: { sessions: 0, messages: 0 }, notes: ['没有找到 Hermes 会话库'] };
  }

  const notes = [];
  let handle = null;
  try {
    handle = openReadOnly(file);
    if (!hasTable(handle, 'sessions')) {
      return { ok: true, imported: { sessions: 0, messages: 0 }, notes: ['Hermes 会话库里没有 sessions 表'] };
    }

    const sessionCols = columnsOf(handle, 'sessions');
    const messageCols = columnsOf(handle, 'messages');
    const hasMessages = hasTable(handle, 'messages') && messageCols.length > 0;
    const maxSessions = intOf(limit, 500, 1, 5000);

    const rows = q(
      handle,
      `SELECT ${selectColumns(sessionCols, SESSION_COLUMNS)}
         FROM sessions
        ORDER BY COALESCE("started_at", 0) DESC
        LIMIT ?`,
      maxSessions,
    );

    // Active-message counts per session, in one pass over the external table.
    const activeClause = messageCols.includes('active') ? '(active IS NULL OR active <> 0)' : '1 = 1';
    const messageOrder = `ORDER BY ${messageCols.includes('timestamp') ? 'COALESCE("timestamp", 0)' : '0'} ASC, ${
      messageCols.includes('id') ? '"id"' : 'rowid'
    } ASC`;
    const counts = new Map();
    if (hasMessages) {
      for (const row of q(handle, `SELECT session_id, COUNT(*) AS n FROM messages WHERE ${activeClause} GROUP BY session_id`)) {
        counts.set(String(row.session_id), Number(row.n || 0));
      }
    }

    let importedSessions = 0;
    let importedMessages = 0;
    let skippedSessions = 0;
    let skippedSystem = 0;
    let skippedInactive = 0;

    const upsertSession = `
      INSERT INTO sessions (id, title, source, cwd, model, created_at, updated_at, message_count,
                            input_tokens, output_tokens, pinned, archived, meta, origin)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'hermes')
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        source = excluded.source,
        cwd = excluded.cwd,
        model = excluded.model,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        message_count = excluded.message_count,
        input_tokens = excluded.input_tokens,
        output_tokens = excluded.output_tokens,
        meta = excluded.meta,
        origin = excluded.origin`;

    const insertMessage = `
      INSERT INTO messages (session_id, role, content, tool_name, tokens, created_at, external_id)
      SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM messages WHERE external_id = ?)`;

    tx(() => {
      for (const row of rows) {
        const externalSessionId = String(row.id ?? '');
        if (!externalSessionId) continue;

        const active = counts.get(externalSessionId) || 0;
        if (!(Number(row.message_count || 0) > 0) && active === 0) {
          skippedSessions += 1;
          continue;
        }

        const sessionId = `hermes:${externalSessionId}`;
        const startedAt = isoFromSeconds(row.started_at);
        const endedAt = isoFromSeconds(row.ended_at);
        const updatedAt = isoFromSeconds(row.last_activity_at) || endedAt || startedAt;

        let messages = [];
        if (hasMessages) {
          messages = q(
            handle,
            `SELECT ${selectColumns(messageCols, MESSAGE_COLUMNS)}
               FROM messages
              WHERE session_id = ? AND ${activeClause}
              ${messageOrder}`,
            externalSessionId,
          );
        }

        const kept = [];
        for (const message of messages) {
          const role = String(message.role ?? '').trim().toLowerCase();
          if (!role) {
            skippedInactive += 1;
            continue;
          }
          if (role === 'system') {
            skippedSystem += 1;
            continue;
          }
          kept.push({
            externalId: `hermes:${message.id}`,
            role,
            content: String(message.content ?? ''),
            toolName: String(message.tool_name ?? ''),
            tokens: Number(message.token_count || 0),
            createdAt: isoFromSeconds(message.timestamp),
          });
        }

        run(
          upsertSession,
          sessionId,
          String(row.title ?? ''),
          String(row.source ?? ''),
          String(row.cwd ?? ''),
          String(row.model ?? ''),
          startedAt,
          updatedAt,
          kept.length,
          Number(row.input_tokens || 0),
          Number(row.output_tokens || 0),
          Number(row.pinned || 0) ? 1 : 0,
          Number(row.archived || 0) ? 1 : 0,
          JSON.stringify({
            profile_name: row.profile_name ?? null,
            cache_read_tokens: Number(row.cache_read_tokens || 0),
            reasoning_tokens: Number(row.reasoning_tokens || 0),
            hermes_session_id: externalSessionId,
          }),
        );
        importedSessions += 1;

        for (const message of kept) {
          const result = run(
            insertMessage,
            sessionId,
            message.role,
            message.content,
            message.toolName,
            message.tokens,
            message.createdAt,
            message.externalId,
            message.externalId,
          );
          importedMessages += Number(result.changes || 0);
        }
      }
    });

    if (skippedSessions) notes.push(`跳过 ${skippedSessions} 个没有消息的会话`);
    if (skippedSystem) notes.push(`跳过 ${skippedSystem} 条 system 消息（只保留对话内容，省体积）`);
    if (skippedInactive) notes.push(`跳过 ${skippedInactive} 条字段缺失的消息`);
    notes.push(`共读取 ${rows.length} 个会话，写入 ${importedSessions} 个会话 / ${importedMessages} 条新消息`);
    if (!importedMessages) notes.push('没有新增消息（之前已经导入过，幂等去重生效）');

    markImported('sessions', { sessions: importedSessions, messages: importedMessages });
    return { ok: true, imported: { sessions: importedSessions, messages: importedMessages }, notes };
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message ?? error),
      imported: { sessions: 0, messages: 0 },
      notes,
    };
  } finally {
    closeQuietly(handle);
  }
}
