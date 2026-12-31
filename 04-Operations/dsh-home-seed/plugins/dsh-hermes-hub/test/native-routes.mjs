/**
 * Integration test for the native routes.
 *
 * Boots the real Host half against a fake webServer, with DSH_HUB_DATA and
 * DSH_HERMES_HOME pointed at throw-away directories, then drives
 * /api/native, /api/native/run and /api/native/import over HTTP.
 *
 * Usage: node test/native-routes.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-native-'));
const hermesHome = path.join(root, 'hermes');
const dataDir = path.join(root, 'data');
fs.mkdirSync(hermesHome, { recursive: true });
process.env.DSH_HUB_DATA = dataDir;
process.env.DSH_HERMES_HOME = hermesHome;

// 假 Hermes 看板库：2 个任务 + 1 条评论
const kanbanDb = new DatabaseSync(path.join(hermesHome, 'kanban.db'));
kanbanDb.exec(`
  CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, body TEXT, assignee TEXT, status TEXT,
    priority TEXT, created_by TEXT, created_at REAL, started_at REAL, completed_at REAL,
    workspace_kind TEXT, workspace_path TEXT, branch_name TEXT, project_id TEXT);
  CREATE TABLE task_comments (id INTEGER PRIMARY KEY, task_id TEXT, author TEXT, body TEXT, created_at REAL);
  CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, profile TEXT, step_key TEXT,
    status TEXT, started_at REAL, ended_at REAL, outcome TEXT);
`);
kanbanDb.prepare('INSERT INTO tasks(id,title,body,assignee,status,priority,created_at) VALUES(?,?,?,?,?,?,?)').run('k1', '导入的任务一', '', 'default', 'todo', 'high', Date.now() / 1000);
kanbanDb.prepare('INSERT INTO tasks(id,title,body,assignee,status,priority,created_at) VALUES(?,?,?,?,?,?,?)').run('k2', '导入的任务二', '', 'default', 'done', '', Date.now() / 1000);
kanbanDb.prepare('INSERT INTO task_comments(id,task_id,author,body,created_at) VALUES(?,?,?,?,?)').run(1, 'k1', 'hermes', '从 Hermes 来的评论', Date.now() / 1000);
kanbanDb.close();

const { apply } = await import('../index.js');

const routes = [];
apply({
  webServer: {
    register(entry) {
      routes.push(entry);
      return () => {};
    },
  },
  effect(fn) {
    const dispose = fn();
    return () => dispose?.();
  },
  logger: { info: () => {}, warn: () => {} },
});

const prefix = routes[0];
const server = http.createServer((req, res) => prefix.handler(req, res));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/dsh-hermes-hub`;

const failures = [];
const check = (name, condition, extra = '') => {
  console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + extra}`);
  if (!condition) failures.push(name);
};
const get = async (route) => (await fetch(base + route)).json();
const post = async (route, body) =>
  (await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

console.log('\n[1] 目录与统计');
const native = await get('/api/native');
check('GET /api/native', native.ok === true);
check('模块清单齐全', ['kanban', 'cron', 'sessions', 'skills', 'system', 'codex-db'].every((m) => native.modules.includes(m)), JSON.stringify(native.modules));
check('动作数 > 30', native.actions.length > 30, String(native.actions?.length));
check('sqlite 可用', native.stats?.sqlite?.ok === true, native.stats?.sqlite?.error);

console.log('\n[2] 导入 Hermes 看板');
const imported = await post('/api/native/import', { module: 'kanban' });
const kanbanResult = imported.results?.find((item) => item.module === 'kanban');
check('导入返回 ok', imported.ok === true && kanbanResult?.ok === true, JSON.stringify(imported).slice(0, 200));
const stats1 = await get('/api/native/stats');
check('导入了 2 个任务', stats1.tasks === 2, String(stats1.tasks));
check('导入了评论', stats1.comments === 1, String(stats1.comments));
check('记录了导入时间', Boolean(stats1.imported?.kanban), JSON.stringify(stats1.imported?.kanban));

console.log('\n[3] 原生动作（不经过 hermes.exe）');
const list = await post('/api/native/run', { action: 'native.kanban.list', input: {} });
check('kanban.list 返回表格', list.ok === true && list.shape === 'table' && list.rows === 2, JSON.stringify(list).slice(0, 160));
const created = await post('/api/native/run', { action: 'native.kanban.create', input: { title: '面板里新建的', priority: 'normal' } });
check('kanban.create', created.ok === true && Boolean(created.json?.id), JSON.stringify(created).slice(0, 160));
const newId = created.json?.id;
const completed = await post('/api/native/run', { action: 'native.kanban.complete', input: { taskId: newId, summary: '做完了' } });
check('kanban.complete', completed.ok === true && completed.json?.status === 'done', JSON.stringify(completed).slice(0, 160));
const missing = await post('/api/native/run', { action: 'native.kanban.create', input: { title: '' } });
check('必填校验', missing.ok === false && /不能为空/.test(missing.error || ''), missing.error);
const unknown = await post('/api/native/run', { action: 'native.nope.nope', input: {} });
check('未知动作被拒', unknown.ok === false);

console.log('\n[4] 定时与技能（无外部依赖）');
const job = await post('/api/native/run', { action: 'native.cron.create', input: { name: '每日汇总', schedule: '30m', prompt: '汇总一下' } });
check('cron.create', job.ok === true && Boolean(job.json?.next_run_at), JSON.stringify(job).slice(0, 160));
const cronList = await post('/api/native/run', { action: 'native.cron.list', input: {} });
check('cron.list 有 1 条', cronList.ok === true && cronList.rows === 1, JSON.stringify(cronList).slice(0, 120));
const skillScan = await post('/api/native/run', { action: 'native.skills.scan', input: {} });
check('skills.scan 可跑', skillScan.ok === true, JSON.stringify(skillScan).slice(0, 160));
const status = await post('/api/native/run', { action: 'native.system.status', input: {} });
check('system.status', status.ok === true && status.shape === 'json', JSON.stringify(status).slice(0, 160));

console.log('\n[5] 幂等再导入');
await post('/api/native/import', { module: 'kanban' });
const stats2 = await get('/api/native/stats');
check('再导入不重复', stats2.tasks === 3 && stats2.comments === 1, `tasks=${stats2.tasks} comments=${stats2.comments}`);

await new Promise((resolve) => server.close(resolve));

// Windows keeps the WAL/SHM files locked until the handle is closed.
try {
  const { resetForTests } = await import('../lib/native/db.js');
  const { stopScheduler } = await import('../lib/native/index.js');
  stopScheduler();
  resetForTests();
} catch {
  /* nothing to close */
}
try {
  fs.rmSync(root, { recursive: true, force: true });
} catch {
  /* temp dir: leaving it behind is harmless */
}
console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
