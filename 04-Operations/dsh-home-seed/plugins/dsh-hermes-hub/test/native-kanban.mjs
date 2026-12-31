/**
 * Test for the native kanban module.
 *
 * Everything lives in a temp dir: the plugin's own store (`DSH_HUB_DATA`) and a
 * fake Hermes home (`DSH_HERMES_HOME`) holding a hand-built `kanban.db`. The
 * real ~/.hermes is never opened.
 *
 * Run:  node test/native-kanban.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-kanban-'));
const dataDir = path.join(tmp, 'data');
const hermesHome = path.join(tmp, 'hermes');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(hermesHome, { recursive: true });

// Must be set before the native store opens hub.db.
process.env.DSH_HUB_DATA = dataDir;
process.env.DSH_HERMES_HOME = hermesHome;

const { ACTIONS, importFromHermes } = await import('../lib/native/kanban.js');
const { all, resetForTests } = await import('../lib/native/db.js');

const kanbanFile = path.join(hermesHome, 'kanban.db');

/* ------------------------------------------------------------------ fixture */

function buildHermesFixture() {
  const fixture = new DatabaseSync(kanbanFile);
  fixture.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT, body TEXT, assignee TEXT, status TEXT,
      priority TEXT, created_by TEXT, created_at, started_at REAL, completed_at REAL,
      workspace_kind TEXT, workspace_path TEXT, branch_name TEXT, project_id TEXT
    );
    CREATE TABLE task_comments (
      id TEXT PRIMARY KEY, task_id TEXT, author TEXT, body TEXT, created_at TEXT
    );
    CREATE TABLE task_runs (
      id TEXT PRIMARY KEY, task_id TEXT, profile TEXT, step_key TEXT,
      status TEXT, started_at REAL, ended_at REAL, outcome TEXT
    );
  `);

  const insertTask = fixture.prepare(
    `INSERT INTO tasks(id, title, body, assignee, status, priority, created_by, created_at,
                       started_at, completed_at, workspace_kind, workspace_path, branch_name, project_id)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // created_at as TEXT (ISO) and as REAL unix seconds — both must be handled.
  insertTask.run(
    'hx1',
    'Hermes 老任务',
    '从 hermes 看板里搬过来的',
    'alice',
    'doing',
    'high',
    'alice',
    '2026-10-26T09:00:00.000Z',
    1759999000,
    null,
    'git',
    '/home/alice/code/x',
    'main',
    'proj-1',
  );
  insertTask.run(
    'hx2',
    '另一个老任务',
    '',
    'bob',
    'paused',
    'weird',
    'bob',
    1759999999.5,
    null,
    null,
    '',
    '',
    '',
    '',
  );

  fixture
    .prepare('INSERT INTO task_comments(id, task_id, author, body, created_at) VALUES(?, ?, ?, ?, ?)')
    .run('c1', 'hx1', 'alice', '第一条评论', '2026-10-26T10:00:00.000Z');
  fixture
    .prepare(
      'INSERT INTO task_runs(id, task_id, profile, step_key, status, started_at, ended_at, outcome) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('r1', 'hx1', 'default', 'step-1', 'done', 1759999000, 1759999500, '干完了');

  fixture.close();
}

let createdId = "";

const countRows = (table) => Number(all(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n || 0);

/* -------------------------------------------------------------------- tests */

try {
  console.log('\n[1] 动作目录');
  {
    const ids = Object.keys(ACTIONS);
    check('7 个动作', ids.length === 7, ids.join(','));
    const shapeOk = ids.every(
      (key) =>
        ACTIONS[key].module === 'kanban' &&
        typeof ACTIONS[key].label === 'string' &&
        ['read', 'write', 'danger'].includes(ACTIONS[key].kind) &&
        Array.isArray(ACTIONS[key].fields) &&
        typeof ACTIONS[key].run === 'function',
    );
    check('每个动作字段齐全', shapeOk);
    check('id 前缀正确', ids.every((key) => key.startsWith('native.kanban.')), ids.join(','));
  }

  console.log('\n[2] 导入 Hermes 看板');
  {
    buildHermesFixture();
    const first = await importFromHermes();
    check('首次导入 ok', first.ok === true, first.error);
    check('导入 2 个任务', first.imported?.tasks === 2, JSON.stringify(first.imported));
    check('导入 1 条评论', first.imported?.comments === 1, JSON.stringify(first.imported));
    check('导入 1 条运行', first.imported?.runs === 1, JSON.stringify(first.imported));
    check('任务表 2 行', countRows('tasks') === 2, String(countRows('tasks')));

    const second = await importFromHermes();
    check('二次导入 ok', second.ok === true, second.error);
    check('二次导入任务数不变', countRows('tasks') === 2, String(countRows('tasks')));
    check('二次导入评论数不变', countRows('task_comments') === 1, String(countRows('task_comments')));
    check('二次导入运行数不变', countRows('task_runs') === 1, String(countRows('task_runs')));

    // 本地完成后再次导入，不能被 Hermes 的旧状态拖回去（用完再恢复，别影响后面的断言）
    const target = 'hermes:hx2';
    await ACTIONS['native.kanban.complete'].run({ taskId: target, summary: '面板里做完了' });
    await importFromHermes();
    const after = all('SELECT status FROM tasks WHERE id = ?', target)[0];
    check('重复导入不覆盖本地完成状态', after?.status === 'done', JSON.stringify(after));
    await ACTIONS['native.kanban.reopen'].run({ taskId: target });
    const restored = all('SELECT status FROM tasks WHERE id = ?', target)[0];
    check('恢复原状态', restored?.status === 'todo', JSON.stringify(restored));
  }

  console.log('\n[3] native.kanban.list');
  {
    const result = ACTIONS['native.kanban.list'].run({});
    check('list ok', result.ok === true, result.error);
    check('list shape=table', result.shape === 'table');
    check('list 2 行', result.rows === 2, String(result.rows));
    check('doing 排在最前', result.json[0]?.status === 'doing', JSON.stringify(result.json?.[0]));
    check(
      '行字段齐全',
      ['id', 'title', 'status', 'assignee', 'priority', 'created_at', 'comments'].every((key) => key in (result.json[0] || {})),
      JSON.stringify(result.json?.[0]),
    );
    check('评论计数带出', result.json[0]?.comments === 1, String(result.json[0]?.comments));

    const filtered = ACTIONS['native.kanban.list'].run({ status: 'todo' });
    check('status 过滤生效', filtered.rows === 1 && filtered.json[0]?.id === 'hermes:hx2', JSON.stringify(filtered.json));

    const limited = ACTIONS['native.kanban.list'].run({ limit: 1 });
    check('limit 生效', limited.rows === 1, String(limited.rows));

    const nobody = ACTIONS['native.kanban.list'].run({ assignee: 'nobody' });
    check('assignee 过滤为空', nobody.ok === true && nobody.rows === 0, JSON.stringify(nobody.json));
  }

  console.log('\n[4] native.kanban.stats');
  {
    const result = ACTIONS['native.kanban.stats'].run({});
    check('stats ok', result.ok === true, result.error);
    check('stats shape=json', result.shape === 'json');
    check('total=2', result.json.total === 2, String(result.json.total));
    check('by_status.doing=1', result.json.by_status?.doing === 1, JSON.stringify(result.json.by_status));
    check('by_status.todo=1', result.json.by_status?.todo === 1, JSON.stringify(result.json.by_status));
    check('open=2', result.json.open === 2, String(result.json.open));
    check('done_today=0', result.json.done_today === 0, String(result.json.done_today));
    check('by_assignee 分组', Array.isArray(result.json.by_assignee) && result.json.by_assignee.length === 2, JSON.stringify(result.json.by_assignee));
  }

  console.log('\n[5] native.kanban.create');
  {
    const result = ACTIONS['native.kanban.create'].run({
      title: '本地新任务',
      body: '不经过 hermes.exe',
      assignee: 'dsh',
      priority: 'urgent',
      project: 'hub',
    });
    check('create ok', result.ok === true, result.error);
    check('create shape=json', result.shape === 'json');
    check('id 用 task_ 前缀', String(result.json.id).startsWith('task_'), result.json.id);
    check('初始状态 todo', result.json.status === 'todo', result.json.status);
    check('created_at 有值', typeof result.json.created_at === 'string' && result.json.created_at.length > 10, result.json.created_at);
    check('priority 落库', result.json.priority === 'urgent' && result.json.project === 'hub', JSON.stringify(result.json.priority));

    const bad = ACTIONS['native.kanban.create'].run({ title: '  ' });
    check('空标题被拦', bad.ok === false && /不能为空/.test(bad.error || ''), bad.error);

    createdId = result.json.id;
  }

  console.log('\n[6] native.kanban.complete');
  {
    const result = ACTIONS['native.kanban.complete'].run({ taskId: createdId, summary: '接完了' });
    check('complete ok', result.ok === true, result.error);
    check('返回 status=done', result.json.status === 'done', JSON.stringify(result.json));
    check('completed_at 有值', typeof result.json.completed_at === 'string' && result.json.completed_at.length > 10, result.json.completed_at);

    const stats = ACTIONS['native.kanban.stats'].run({});
    check('stats.done=1', stats.json.by_status?.done === 1, JSON.stringify(stats.json.by_status));
    check('stats.done_today=1', stats.json.done_today === 1, String(stats.json.done_today));
    check('open 现在 2', stats.json.open === 2, String(stats.json.open));

    const missing = ACTIONS['native.kanban.complete'].run({ taskId: 'nope' });
    check('complete 找不到任务', missing.ok === false && /找不到任务 nope/.test(missing.error || ''), missing.error);
  }

  console.log('\n[7] native.kanban.comment');
  {
    const result = ACTIONS['native.kanban.comment'].run({ taskId: createdId, body: '补一条评论' });
    check('comment ok', result.ok === true, result.error);
    check('comment 返回 id', Number.isInteger(result.json.id) && result.json.id > 0, JSON.stringify(result.json));
    check('comment task_id 对', result.json.task_id === createdId);
    check('comment created_at 有值', typeof result.json.created_at === 'string' && result.json.created_at.length > 10);

    const withAuthor = ACTIONS['native.kanban.comment'].run({ taskId: createdId, body: '带作者', author: 'alice' });
    check('comment 指定作者', withAuthor.ok === true);
    const row = all('SELECT author FROM task_comments WHERE id = ?', withAuthor.json.id)[0];
    check('作者落库', row?.author === 'alice', row?.author);

    const missing = ACTIONS['native.kanban.comment'].run({ taskId: 'nope', body: 'x' });
    check('comment 找不到任务', missing.ok === false && /找不到任务/.test(missing.error || ''), missing.error);
    const empty = ACTIONS['native.kanban.comment'].run({ taskId: createdId, body: '   ' });
    check('空评论被拦', empty.ok === false && /不能为空/.test(empty.error || ''), empty.error);
  }

  console.log('\n[8] native.kanban.show');
  {
    const result = ACTIONS['native.kanban.show'].run({ taskId: createdId });
    check('show ok', result.ok === true, result.error);
    check('show shape=json', result.shape === 'json');
    check('show 带出 2 条评论', result.json.comments?.length === 2, JSON.stringify(result.json.comments?.length));
    check('show 带出 1 条运行', result.json.runs?.length === 1, JSON.stringify(result.json.runs?.length));
    check('show runs outcome 正确', result.json.runs?.[0]?.outcome === '接完了', result.json.runs?.[0]?.outcome);
    check('show task 状态 done', result.json.task?.status === 'done', result.json.task?.status);

    const imported = ACTIONS['native.kanban.show'].run({ taskId: 'hermes:hx1' });
    check('导入任务有评论', imported.ok === true && imported.json.comments?.length === 1, JSON.stringify(imported.json?.comments?.length));
    check('导入任务有运行', imported.json.runs?.length === 1, JSON.stringify(imported.json?.runs?.length));

    const remapped = ACTIONS['native.kanban.show'].run({ taskId: 'hermes:hx2' });
    check('未知状态落到 todo', remapped.json.task?.status === 'todo', remapped.json.task?.status);
    check('原状态留在 meta', remapped.json.task?.meta?.hermes_status === 'paused', JSON.stringify(remapped.json.task?.meta));
    check('workspace 留在 meta', ACTIONS['native.kanban.show'].run({ taskId: 'hermes:hx1' }).json.task.meta.workspace_path === '/home/alice/code/x');
    check('REAL 时间被转成 ISO', String(remapped.json.task?.created_at).startsWith('2025-'), remapped.json.task?.created_at);

    const missing = ACTIONS['native.kanban.show'].run({ taskId: 'nope' });
    check('show 找不到任务', missing.ok === false && /找不到任务/.test(missing.error || ''), missing.error);
  }

  console.log('\n[9] native.kanban.reopen');
  {
    const result = ACTIONS['native.kanban.reopen'].run({ taskId: createdId });
    check('reopen ok', result.ok === true, result.error);
    check('reopen 回到 todo', result.json.status === 'todo', JSON.stringify(result.json));
    check('completed_at 清空', result.json.completed_at === null, JSON.stringify(result.json.completed_at));
    const stats = ACTIONS['native.kanban.stats'].run({});
    check('reopen 后 done=0', stats.json.by_status?.done === 0, JSON.stringify(stats.json.by_status));
    const missing = ACTIONS['native.kanban.reopen'].run({ taskId: 'nope' });
    check('reopen 找不到任务', missing.ok === false && /找不到任务/.test(missing.error || ''), missing.error);
  }

  console.log('\n[10] 没有 Hermes 库时导入');
  {
    fs.rmSync(kanbanFile, { force: true });
    const result = await importFromHermes();
    check('降级 ok', result.ok === true, result.error);
    check('计数为 0', result.imported?.tasks === 0 && result.imported?.comments === 0 && result.imported?.runs === 0, JSON.stringify(result.imported));
    check('给出中文提示', (result.notes || []).some((note) => /没有找到 Hermes 看板库/.test(note)), JSON.stringify(result.notes));
    check('任务行数未被破坏', countRows('tasks') === 3, String(countRows('tasks')));
  }
} finally {
  resetForTests();
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch (error) {
    console.log(`  warn 清理临时目录失败：${error.message}`);
  }
}

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
