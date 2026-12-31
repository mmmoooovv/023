/**
 * dsh-hermes-hub — native kanban.
 *
 * Reads and writes the plugin's own `tasks` / `task_comments` / `task_runs`
 * tables, so the board keeps working without hermes.exe on PATH. Hermes'
 * `kanban.db` is only touched once, read-only, by `importFromHermes()`.
 *
 * Every action returns the envelope the client knows:
 *   { ok:true, shape:'table'|'json'|'text', json, rows? }  /  { ok:false, error }
 * Nothing is thrown out of `run()`.
 */
import {
  all,
  get,
  run,
  tx,
  sqlite,
  openReadOnly,
  q,
  hasTable,
  closeQuietly,
  markImported,
} from './db.js';
import { exists, hermesFile, id as newId, now } from './paths.js';

export const id = 'kanban';

const STATUSES = ['todo', 'doing', 'blocked', 'done'];
const PRIORITIES = ['', 'low', 'normal', 'high', 'urgent'];

/* ------------------------------------------------------------------ inputs */

function text(value, max = 400) {
  const str = String(value ?? '').replace(/\u0000/g, '').trim();
  return str.length > max ? str.slice(0, max) : str;
}

function num(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function pickStatus(value) {
  return STATUSES.includes(value) ? value : '';
}

function pickPriority(value) {
  return PRIORITIES.includes(value) ? value : '';
}

/* --------------------------------------------------------------- envelopes */

const okJson = (json) => ({ ok: true, shape: 'json', json });

const okTable = (rows) => ({ ok: true, shape: 'table', json: rows, rows: rows.length });

const failed = (error) => ({ ok: false, error: String(error?.message || error || '未知错误') });

/** Wrap a synchronous body so no action ever throws into the host. */
function guard(fn) {
  return (input) => {
    try {
      return fn(input || {});
    } catch (error) {
      return failed(error);
    }
  };
}

function safeJson(raw, fallback = {}) {
  if (raw && typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw ?? ''));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/* ----------------------------------------------------------------- actions */

export const ACTIONS = {
  'native.kanban.list': {
    module: 'kanban',
    label: '任务列表',
    kind: 'read',
    fields: [
      {
        key: 'status',
        type: 'select',
        label: '状态过滤',
        options: [
          { value: '', label: '全部' },
          { value: 'todo', label: '待办' },
          { value: 'doing', label: '进行中' },
          { value: 'blocked', label: '阻塞' },
          { value: 'done', label: '已完成' },
        ],
      },
      { key: 'limit', type: 'number', label: '条数（默认 50）', min: 1, max: 500 },
      { key: 'assignee', type: 'text', label: '指派给（可空）', placeholder: 'default' },
    ],
    run: guard((input) => {
      const status = pickStatus(text(input.status, 20));
      const assignee = text(input.assignee, 60);
      const limit = num(input.limit, 50, 1, 500);

      const where = [];
      const params = [];
      if (status) {
        where.push('t.status = ?');
        params.push(status);
      }
      if (assignee) {
        where.push('t.assignee = ?');
        params.push(assignee);
      }
      params.push(limit);

      const rows = all(
        `SELECT t.id, t.title, t.status, t.assignee, t.priority, t.created_at,
                (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comments
           FROM tasks t
           ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY CASE t.status
                     WHEN 'doing' THEN 0
                     WHEN 'todo' THEN 1
                     WHEN 'blocked' THEN 2
                     WHEN 'done' THEN 3
                     ELSE 4
                   END,
                   t.created_at DESC,
                   t.id DESC
          LIMIT ?`,
        ...params,
      ).map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        assignee: row.assignee || '',
        priority: row.priority || '',
        created_at: row.created_at,
        comments: Number(row.comments || 0),
      }));

      return okTable(rows);
    }),
  },

  'native.kanban.stats': {
    module: 'kanban',
    label: '看板统计',
    kind: 'read',
    fields: [],
    run: guard(() => {
      const total = Number(get('SELECT COUNT(*) AS n FROM tasks')?.n || 0);
      const by_status = { todo: 0, doing: 0, blocked: 0, done: 0 };
      for (const row of all('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status')) {
        by_status[row.status || 'todo'] = Number(row.n || 0);
      }
      const by_assignee = all(
        `SELECT COALESCE(NULLIF(assignee, ''), '未指派') AS assignee, COUNT(*) AS count
           FROM tasks
          GROUP BY 1
          ORDER BY count DESC, assignee ASC`,
      ).map((row) => ({ assignee: row.assignee, count: Number(row.count || 0) }));

      const today = new Date().toISOString().slice(0, 10);
      const done_today = Number(
        get(
          "SELECT COUNT(*) AS n FROM tasks WHERE status = 'done' AND completed_at IS NOT NULL AND substr(completed_at, 1, 10) = ?",
          today,
        )?.n || 0,
      );

      return okJson({
        total,
        by_status,
        by_assignee,
        open: total - Number(by_status.done || 0),
        done_today,
      });
    }),
  },

  'native.kanban.create': {
    module: 'kanban',
    label: '建任务',
    kind: 'write',
    fields: [
      { key: 'title', type: 'text', label: '标题', required: true, placeholder: '把 Hermes 模块接进面板' },
      { key: 'body', type: 'long', label: '正文（可空）' },
      { key: 'assignee', type: 'text', label: '指派给（可空）', placeholder: 'default' },
      {
        key: 'priority',
        type: 'select',
        label: '优先级',
        options: [
          { value: '', label: '未设置' },
          { value: 'low', label: '低' },
          { value: 'normal', label: '普通' },
          { value: 'high', label: '高' },
          { value: 'urgent', label: '紧急' },
        ],
      },
      { key: 'project', type: 'text', label: '项目（可空）' },
    ],
    run: guard((input) => {
      const title = text(input.title, 200);
      if (!title) return { ok: false, error: '「标题」不能为空' };

      const taskId = newId('task');
      const stamp = now();
      run(
        `INSERT INTO tasks(id, title, body, assignee, status, priority, project, created_by, created_at, meta, source)
         VALUES(?, ?, ?, ?, 'todo', ?, ?, 'dsh', ?, '{}', 'native')`,
        taskId,
        title,
        text(input.body, 4000),
        text(input.assignee, 60),
        pickPriority(text(input.priority, 20)),
        text(input.project, 80),
        stamp,
      );

      const row = get('SELECT * FROM tasks WHERE id = ?', taskId);
      return okJson({ ...row, meta: safeJson(row?.meta) });
    }),
  },

  'native.kanban.complete': {
    module: 'kanban',
    label: '完成任务',
    kind: 'write',
    fields: [
      { key: 'taskId', type: 'text', label: '任务 ID', required: true },
      { key: 'summary', type: 'text', label: '完成摘要（可空）', placeholder: '已经接进面板并跑通' },
    ],
    run: guard((input) => {
      const taskId = text(input.taskId, 80);
      if (!taskId) return { ok: false, error: '「任务 ID」不能为空' };

      const task = get('SELECT id, created_at, started_at FROM tasks WHERE id = ?', taskId);
      if (!task) return { ok: false, error: `找不到任务 ${taskId}` };

      const stamp = now();
      tx(() => {
        run("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?", stamp, taskId);
        run(
          "INSERT INTO task_runs(task_id, status, outcome, started_at, ended_at) VALUES(?, 'done', ?, ?, ?)",
          taskId,
          text(input.summary, 500),
          task.started_at || task.created_at || stamp,
          stamp,
        );
      });

      return okJson({ id: taskId, status: 'done', completed_at: stamp });
    }),
  },

  'native.kanban.comment': {
    module: 'kanban',
    label: '评论',
    kind: 'write',
    fields: [
      { key: 'taskId', type: 'text', label: '任务 ID', required: true },
      { key: 'body', type: 'long', label: '评论内容', required: true },
      { key: 'author', type: 'text', label: '作者（可空，默认 dsh）' },
    ],
    run: guard((input) => {
      const taskId = text(input.taskId, 80);
      const body = text(input.body, 2000);
      if (!taskId) return { ok: false, error: '「任务 ID」不能为空' };
      if (!body) return { ok: false, error: '「评论内容」不能为空' };
      if (!get('SELECT id FROM tasks WHERE id = ?', taskId)) return { ok: false, error: `找不到任务 ${taskId}` };

      const stamp = now();
      const result = run(
        'INSERT INTO task_comments(task_id, author, body, created_at) VALUES(?, ?, ?, ?)',
        taskId,
        text(input.author, 60) || 'dsh',
        body,
        stamp,
      );

      return okJson({ id: Number(result.lastInsertRowid), task_id: taskId, created_at: stamp });
    }),
  },

  'native.kanban.show': {
    module: 'kanban',
    label: '任务详情',
    kind: 'read',
    fields: [{ key: 'taskId', type: 'text', label: '任务 ID', required: true }],
    run: guard((input) => {
      const taskId = text(input.taskId, 80);
      if (!taskId) return { ok: false, error: '「任务 ID」不能为空' };

      const task = get('SELECT * FROM tasks WHERE id = ?', taskId);
      if (!task) return { ok: false, error: `找不到任务 ${taskId}` };

      const comments = all(
        'SELECT id, task_id, author, body, created_at FROM task_comments WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 20',
        taskId,
      );
      const runs = all(
        'SELECT id, task_id, status, outcome, note, started_at, ended_at FROM task_runs WHERE task_id = ? ORDER BY COALESCE(ended_at, started_at) DESC, id DESC LIMIT 10',
        taskId,
      );

      return okJson({
        task: { ...task, meta: safeJson(task.meta) },
        comments,
        runs,
      });
    }),
  },

  'native.kanban.reopen': {
    module: 'kanban',
    label: '重新打开',
    kind: 'write',
    fields: [{ key: 'taskId', type: 'text', label: '任务 ID', required: true }],
    run: guard((input) => {
      const taskId = text(input.taskId, 80);
      if (!taskId) return { ok: false, error: '「任务 ID」不能为空' };
      if (!get('SELECT id FROM tasks WHERE id = ?', taskId)) return { ok: false, error: `找不到任务 ${taskId}` };

      run("UPDATE tasks SET status = 'todo', completed_at = NULL WHERE id = ?", taskId);
      const row = get('SELECT id, status, completed_at FROM tasks WHERE id = ?', taskId);
      return okJson({ id: row.id, status: row.status, completed_at: row.completed_at ?? null });
    }),
  },
};

/* --------------------------------------------------------------- hermes import */

/** Hermes stores `created_at` as REAL unix seconds *or* as TEXT; normalise both. */
function hermesTime(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(String(value).trim())) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    const ms = parsed < 1e12 ? parsed * 1000 : parsed;
    const stamp = new Date(ms);
    return Number.isNaN(stamp.getTime()) ? null : stamp.toISOString();
  }
  const str = String(value).trim();
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : str;
}

function hermesMeta(row, originalStatus) {
  const meta = {};
  if (row.workspace_path) meta.workspace_path = String(row.workspace_path);
  if (row.branch_name) meta.branch_name = String(row.branch_name);
  if (row.workspace_kind) meta.workspace_kind = String(row.workspace_kind);
  if (originalStatus) meta.hermes_status = originalStatus;
  return JSON.stringify(meta);
}

/**
 * One-time (and repeatable) import from `<hermesHome>/kanban.db`.
 * The external database is opened read-only; de-duplication is by external_id
 * so importing the same file twice never grows the tables.
 */
export async function importFromHermes() {
  if (!sqlite.ok) return { ok: false, error: `node:sqlite 不可用：${sqlite.error || '未知原因'}` };

  const file = hermesFile('kanban.db');
  if (!exists(file)) {
    return { ok: true, imported: { tasks: 0, comments: 0, runs: 0 }, notes: ['没有找到 Hermes 看板库'] };
  }

  let external = null;
  try {
    external = openReadOnly(file);
    const notes = [];

    if (!hasTable(external, 'tasks')) {
      return { ok: true, imported: { tasks: 0, comments: 0, runs: 0 }, notes: [`${file} 里没有 tasks 表`] };
    }

    const taskRows = q(external, 'SELECT * FROM tasks');
    let commentRows = [];
    if (hasTable(external, 'task_comments')) commentRows = q(external, 'SELECT * FROM task_comments');
    else notes.push('Hermes 看板库没有 task_comments 表，跳过评论');

    let runRows = [];
    if (hasTable(external, 'task_runs')) runRows = q(external, 'SELECT * FROM task_runs');
    else notes.push('Hermes 看板库没有 task_runs 表，跳过执行记录');

    const tasks = taskRows.map((row) => {
      const originalStatus = String(row.status ?? '').trim();
      const status = STATUSES.includes(originalStatus) ? originalStatus : 'todo';
      return {
        id: `hermes:${row.id}`,
        title: String(row.title ?? '') || '(无标题任务)',
        body: String(row.body ?? ''),
        assignee: String(row.assignee ?? ''),
        status,
        priority: pickPriority(String(row.priority ?? '').trim()),
        project: String(row.project_id ?? ''),
        created_by: String(row.created_by ?? 'hermes'),
        created_at: hermesTime(row.created_at) || now(),
        started_at: hermesTime(row.started_at),
        completed_at: hermesTime(row.completed_at),
        meta: hermesMeta(row, STATUSES.includes(originalStatus) ? '' : originalStatus),
        external_id: String(row.id),
      };
    });

    const comments = commentRows.map((row) => ({
      task_id: `hermes:${row.task_id}`,
      author: String(row.author ?? '') || 'hermes',
      body: String(row.body ?? ''),
      created_at: hermesTime(row.created_at) || now(),
      external_id: String(row.id),
    }));

    const runs = runRows.map((row) => {
      const note = [row.profile, row.step_key].filter(Boolean).join('/');
      return {
        task_id: `hermes:${row.task_id}`,
        status: String(row.status ?? '') || 'done',
        outcome: String(row.outcome ?? ''),
        note: String(note),
        started_at: hermesTime(row.started_at),
        ended_at: hermesTime(row.ended_at),
        external_id: String(row.id),
      };
    });

    tx(() => {
      for (const task of tasks) {
        run(
          `INSERT INTO tasks(id, title, body, assignee, status, priority, project, created_by, created_at, started_at, completed_at, meta, source, external_id)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'hermes', ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             body = excluded.body,
             assignee = excluded.assignee,
             priority = excluded.priority,
             project = excluded.project,
             created_by = excluded.created_by,
             created_at = excluded.created_at,
             meta = excluded.meta,
             source = 'hermes',
             external_id = excluded.external_id`,
          // status / started_at / completed_at are deliberately NOT updated here:
          // once a task is imported the panel owns its progress, and a second
          // import (e.g. after the user completed it locally) must not drag it
          // back to Hermes' older status. 移出 SET 是刻意的，别加回去。
          task.id,
          task.title,
          task.body,
          task.assignee,
          task.status,
          task.priority,
          task.project,
          task.created_by,
          task.created_at,
          task.started_at,
          task.completed_at,
          task.meta,
          task.external_id,
        );
      }

      for (const comment of comments) {
        run(
          `INSERT INTO task_comments(task_id, author, body, created_at, external_id)
           SELECT ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM task_comments WHERE external_id = ?)`,
          comment.task_id,
          comment.author,
          comment.body,
          comment.created_at,
          comment.external_id,
          comment.external_id,
        );
      }

      for (const entry of runs) {
        run(
          `INSERT INTO task_runs(task_id, status, outcome, note, started_at, ended_at, external_id)
           SELECT ?, ?, ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM task_runs WHERE external_id = ?)`,
          entry.task_id,
          entry.status,
          entry.outcome,
          entry.note,
          entry.started_at,
          entry.ended_at,
          entry.external_id,
          entry.external_id,
        );
      }
    });

    const imported = { tasks: tasks.length, comments: comments.length, runs: runs.length };
    markImported('kanban', imported);
    return { ok: true, imported, notes };
  } catch (error) {
    return { ok: false, error: `导入 Hermes 看板失败：${error?.message || error}` };
  } finally {
    closeQuietly(external);
  }
}
