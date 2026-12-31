/**
 * Tests for lib/native/codex-db.js.
 *
 * Two Codex homes are used: one with hand-built fixture databases (minimal
 * copies of the real schemas) and one empty directory standing in for a
 * machine without ~/.codex. The real home is never touched — CODEX_HOME is
 * redirected before the module is imported.
 *
 * Run:  node test/native-codex.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-codex-db-'));
const filled = path.join(root, 'filled');
const empty = path.join(root, 'empty');
fs.mkdirSync(filled, { recursive: true });
fs.mkdirSync(empty, { recursive: true });

/** Run one action and never let a throw escape the harness. */
async function call(action, input = {}) {
  try {
    return await action.run(input);
  } catch (error) {
    return { ok: false, error: `THREW: ${error?.message ?? error}` };
  }
}

/* -------------------------------------------------------------- fixtures */

function buildStateDb() {
  const db = new DatabaseSync(path.join(filled, 'state_5.sqlite'));
  db.exec(`
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      title TEXT,
      updated_at INTEGER,
      source TEXT,
      status TEXT
    );
    CREATE TABLE thread_sections (id TEXT PRIMARY KEY, thread_id TEXT, kind TEXT);
    CREATE TABLE thread_spawn_edges (parent_id TEXT, child_id TEXT);
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT);
  `);
  const insert = db.prepare('INSERT INTO threads(id, title, updated_at, source, status) VALUES(?, ?, ?, ?, ?)');
  insert.run('019a0c3f-1111-7aaa-8bbb-000000000001', '重构日志解析', 1767225600000, 'cli', 'active');
  insert.run('019a0c3f-2222-7aaa-8bbb-000000000002', '整理 DB 直读模块', 1767139200000, 'vscode', 'idle');
  db.prepare('INSERT INTO thread_sections(id, thread_id, kind) VALUES(?, ?, ?)').run('s1', '019a0c3f-1111-7aaa-8bbb-000000000001', 'summary');
  db.prepare('INSERT INTO thread_spawn_edges(parent_id, child_id) VALUES(?, ?)').run('019a0c3f-1111-7aaa-8bbb-000000000001', '019a0c3f-2222-7aaa-8bbb-000000000002');
  db.prepare('INSERT INTO projects(id, name) VALUES(?, ?)').run('p1', 'dsh-hermes-hub');
  db.close();
}

function buildHistoryDb() {
  const db = new DatabaseSync(path.join(filled, 'thread_history_1.sqlite'));
  db.exec(`
    CREATE TABLE thread_items (
      thread_id TEXT,
      turn_id TEXT,
      item_id TEXT PRIMARY KEY,
      rollout_ordinal INTEGER,
      created_at_ms INTEGER,
      item_json TEXT,
      item_type TEXT
    );
    CREATE TABLE thread_turns (
      thread_id TEXT,
      turn_id TEXT PRIMARY KEY,
      status TEXT,
      started_at INTEGER,
      completed_at INTEGER,
      duration_ms INTEGER
    );
  `);
  const threadId = '019a0c3f-1111-7aaa-8bbb-000000000001';
  const other = '019a0c3f-2222-7aaa-8bbb-000000000002';
  const item = db.prepare('INSERT INTO thread_items(thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type) VALUES(?, ?, ?, ?, ?, ?, ?)');
  item.run(
    threadId,
    'turn-1',
    'item-1',
    1,
    1767225600000,
    JSON.stringify({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '帮我看下 state_5.sqlite 的表结构' }] }),
    'message'
  );
  item.run(
    threadId,
    'turn-1',
    'item-2',
    2,
    1767225601000,
    JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '四张表：threads / thread_sections / thread_spawn_edges / projects' }] }),
    'message'
  );
  item.run(threadId, 'turn-1', 'item-3', 3, 1767225602000, 'not-json-{{{', 'function_call');
  item.run(other, 'turn-9', 'item-4', 1, 1767139200000, JSON.stringify({ role: 'user', text: '另一个会话' }), 'message');

  const turn = db.prepare('INSERT INTO thread_turns(thread_id, turn_id, status, started_at, completed_at, duration_ms) VALUES(?, ?, ?, ?, ?, ?)');
  turn.run(threadId, 'turn-1', 'completed', 1767225600000, 1767225605000, 4321);
  turn.run(threadId, 'turn-2', 'running', 1767225610000, null, null);
  turn.run(other, 'turn-9', 'failed', 1767139200000, 1767139203000, 999);
  db.close();
}

function buildGoalsDb() {
  const db = new DatabaseSync(path.join(filled, 'goals_1.sqlite'));
  db.exec(`
    CREATE TABLE thread_goals (
      thread_id TEXT,
      goal_id TEXT PRIMARY KEY,
      objective TEXT,
      status TEXT,
      token_budget INTEGER,
      tokens_used INTEGER,
      time_used_seconds INTEGER,
      created_at_ms INTEGER,
      updated_at_ms INTEGER
    );
  `);
  db.prepare('INSERT INTO thread_goals VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    '019a0c3f-1111-7aaa-8bbb-000000000001',
    'goal-1',
    '把 Codex 面板从调二进制改成直接读 sqlite，读不到就优雅降级，绝不写用户的库',
    'active',
    200000,
    34567,
    600,
    1767225600000,
    1767225700000
  );
  db.close();
}

function buildLogsDb() {
  const db = new DatabaseSync(path.join(filled, 'logs_2.sqlite'));
  db.exec(`
    CREATE TABLE logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER,
      level TEXT,
      target TEXT,
      module_path TEXT,
      file TEXT,
      line INTEGER,
      thread_id TEXT,
      feedback_log_body TEXT
    );
  `);
  const insert = db.prepare('INSERT INTO logs(ts, level, target, module_path, file, line, thread_id, feedback_log_body) VALUES(?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run(1767225600, 'ERROR', 'codex_core::client', 'codex_core::client', 'client.rs', 412, '019a0c3f-1111-7aaa-8bbb-000000000001', 'stream 断开：connection reset by peer，正在重试');
  insert.run(1767225500, 'INFO', 'codex_tui::app', 'codex_tui::app', 'app.rs', 88, '', '会话已载入');
  insert.run(1767225400, 'WARN', 'codex_core::sqlite', 'codex_core::sqlite', 'sqlite.rs', 27, '', 'WAL 文件较大，建议重启');
  db.close();
}

/** A file with a .sqlite name but no database header; dbInfo must report it. */
fs.writeFileSync(path.join(filled, 'broken.sqlite'), 'this is not a database', 'utf8');

buildStateDb();
buildHistoryDb();
buildGoalsDb();
buildLogsDb();

process.env.CODEX_HOME = filled;
const { ACTIONS } = await import('../lib/native/codex-db.js');

const FIELDS = ['native.codex.threads', 'native.codex.history', 'native.codex.turns', 'native.codex.goals', 'native.codex.logs', 'native.codex.dbInfo'];
const THREAD = '019a0c3f-1111-7aaa-8bbb-000000000001';
const TIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const isTable = (result) => result.ok === true && result.shape === 'table' && Array.isArray(result.json);

/* ------------------------------------------------------------------ 目录 */

console.log('\n[1] 动作目录');
{
  check('六个动作齐全', FIELDS.every((name) => ACTIONS[name]), Object.keys(ACTIONS).join(','));
  check('module 都是 codex-db', FIELDS.every((name) => ACTIONS[name].module === 'codex-db'));
  check('全部只读', FIELDS.every((name) => ACTIONS[name].kind === 'read'));
  check('history 必填 threadId', ACTIONS['native.codex.history'].fields.find((field) => field.key === 'threadId')?.required === true);
  check('logs 有级别下拉', ACTIONS['native.codex.logs'].fields.find((field) => field.key === 'level')?.type === 'select');
}

/* ------------------------------------------------------------ 有库场景 */

console.log('\n[2] threads');
{
  const result = await call(ACTIONS['native.codex.threads'], { limit: 5 });
  check('返回表格', isTable(result), JSON.stringify(result)?.slice(0, 160));
  check('两行', result.rows === 2, String(result.rows));
  const [first] = result.json || [];
  check('id 截断 12', typeof first?.id === 'string' && first.id.length === 12, first?.id);
  check('按 updated_at 倒序', first?.title === '重构日志解析', first?.title);
  check('updated_at 可读', TIME_RE.test(first?.updated_at || ''), first?.updated_at);
  check('source/status 取到', first?.source === 'cli' && first?.status === 'active', JSON.stringify(first));
  const capped = await call(ACTIONS['native.codex.threads'], { limit: 1 });
  check('limit 生效', capped.rows === 1, String(capped.rows));
}

console.log('\n[3] history');
{
  const result = await call(ACTIONS['native.codex.history'], { threadId: THREAD, limit: 10 });
  check('返回表格', isTable(result), JSON.stringify(result)?.slice(0, 160));
  check('三条消息', result.rows === 3, String(result.rows));
  const rows = result.json || [];
  check('seq 升序', rows.map((row) => row.seq).join(',') === '1,2,3', rows.map((row) => row.seq).join(','));
  check('解析出 user/role', rows[0]?.role === 'user', JSON.stringify(rows[0]));
  check('解析出正文', /state_5\.sqlite/.test(rows[0]?.preview || ''), rows[0]?.preview);
  check('assistant 正文截断字段', rows[1]?.role === 'assistant' && /四张表/.test(rows[1]?.preview || ''), rows[1]?.preview);
  check('坏 JSON 原样截断', /not-json/.test(rows[2]?.preview || ''), rows[2]?.preview);
  check('preview 不超过 160', rows.every((row) => String(row.preview).length <= 160));

  const prefix = await call(ACTIONS['native.codex.history'], { threadId: THREAD.slice(0, 12) });
  check('截断 id 也能查', isTable(prefix) && prefix.rows === 3, String(prefix.rows));
  const other = await call(ACTIONS['native.codex.history'], { threadId: '019a0c3f-2222' });
  check('只取本会话', other.rows === 1 && other.json[0].preview === '另一个会话', JSON.stringify(other.json));
  const missing = await call(ACTIONS['native.codex.history'], {});
  check('缺 threadId 报错', missing.ok === false && /threadId/.test(missing.error || ''), missing.error);
}

console.log('\n[4] turns');
{
  const result = await call(ACTIONS['native.codex.turns'], { threadId: THREAD });
  check('返回表格', isTable(result), JSON.stringify(result)?.slice(0, 160));
  check('两个回合', result.rows === 2, String(result.rows));
  const done = (result.json || []).find((row) => row.turn_id === 'turn-1');
  check('duration_ms 还原', done?.duration_ms === 4321, JSON.stringify(done));
  check('status/started_at', done?.status === 'completed' && TIME_RE.test(done?.started_at || ''), JSON.stringify(done));
  const missing = await call(ACTIONS['native.codex.turns'], {});
  check('缺 threadId 报错', missing.ok === false, JSON.stringify(missing));
}

console.log('\n[5] goals');
{
  const result = await call(ACTIONS['native.codex.goals'], {});
  check('返回表格', isTable(result), JSON.stringify(result)?.slice(0, 160));
  check('一行目标', result.rows === 1, String(result.rows));
  const [goal] = result.json || [];
  check('objective 截断 80', String(goal?.objective || '').length <= 80 && /Codex 面板/.test(goal?.objective || ''), goal?.objective);
  check('token 数字', goal?.tokens_used === 34567 && goal?.token_budget === 200000, JSON.stringify(goal));
  check('status/updated_at', goal?.status === 'active' && TIME_RE.test(goal?.updated_at || ''), JSON.stringify(goal));
}

console.log('\n[6] logs');
{
  const all = await call(ACTIONS['native.codex.logs'], {});
  check('返回表格', isTable(all), JSON.stringify(all)?.slice(0, 160));
  check('三条日志', all.rows === 3, String(all.rows));
  check('按 ts 倒序', all.json[0]?.level === 'ERROR', JSON.stringify(all.json[0]));
  check('message 取 feedback_log_body', /connection reset/.test(all.json[0]?.message || ''), all.json[0]?.message);
  check('target 截断 40', String(all.json[0]?.target || '').length <= 40);
  check('ts 可读', TIME_RE.test(all.json[0]?.ts || ''), all.json[0]?.ts);

  const errors = await call(ACTIONS['native.codex.logs'], { level: 'ERROR' });
  check('按级别过滤', errors.rows === 1 && errors.json[0].level === 'ERROR', JSON.stringify(errors.json));
  const emptyLevel = await call(ACTIONS['native.codex.logs'], { level: '' });
  check('空级别=全部', emptyLevel.rows === 3, String(emptyLevel.rows));
  const byTarget = await call(ACTIONS['native.codex.logs'], { q: 'codex_core' });
  check('按 target 过滤', byTarget.rows === 2, String(byTarget.rows));
  const limited = await call(ACTIONS['native.codex.logs'], { limit: 1 });
  check('limit 生效', limited.rows === 1, String(limited.rows));
}

console.log('\n[7] dbInfo');
{
  const result = await call(ACTIONS['native.codex.dbInfo'], {});
  check('返回 json', result.ok === true && result.shape === 'json', JSON.stringify(result)?.slice(0, 160));
  const dbs = result.json?.dbs || [];
  const names = dbs.map((item) => item.name);
  check('列出四个假库', ['goals_1.sqlite', 'logs_2.sqlite', 'state_5.sqlite', 'thread_history_1.sqlite'].every((name) => names.includes(name)), names.join(','));
  const state = dbs.find((item) => item.name === 'state_5.sqlite');
  check('size_kb 是数字', typeof state?.size_kb === 'number' && state.size_kb > 0, String(state?.size_kb));
  check('列出表名', ['projects', 'thread_sections', 'thread_spawn_edges', 'threads'].every((table) => (state?.tables || []).includes(table)), (state?.tables || []).join(','));
  check('行数统计', state?.rows?.threads === 2 && state?.rows?.projects === 1, JSON.stringify(state?.rows));
  const broken = dbs.find((item) => item.name === 'broken.sqlite');
  check('坏库记 error', Boolean(broken?.error), JSON.stringify(broken));
  const tableCap = Object.keys(state?.rows || {}).length <= 8;
  check('最多统计 8 张表', tableCap, String(Object.keys(state?.rows || {}).length));
}

/* -------------------------------------------------------------- 降级场景 */

console.log('\n[8] 无 ~/.codex 时全部优雅降级');
{
  process.env.CODEX_HOME = empty;
  for (const name of FIELDS) {
    const result = await call(ACTIONS[name], { threadId: THREAD });
    const graceful =
      result.ok === false ||
      (isTable(result) && result.rows === 0) ||
      (result.shape === 'text' && /没有找到 Codex 数据/.test(result.text || '')) ||
      (result.shape === 'json' && Array.isArray(result.json?.dbs));
    check(`${name} 不抛异常`, !/THREW/.test(result.error || ''), result.error);
    check(`${name} 优雅降级`, graceful, JSON.stringify(result)?.slice(0, 140));
  }
  const threads = await call(ACTIONS['native.codex.threads'], {});
  check('threads 返回提示文本', threads.ok === true && threads.shape === 'text' && /没有找到 Codex 数据/.test(threads.text || ''), threads.text);
  const info = await call(ACTIONS['native.codex.dbInfo'], {});
  check('dbInfo 空列表', info.ok === true && info.json.dbs.length === 0, JSON.stringify(info.json));
}

console.log('\n[9] 目录不存在时也不抛');
{
  process.env.CODEX_HOME = path.join(root, 'nope');
  for (const name of FIELDS) {
    const result = await call(ACTIONS[name], { threadId: THREAD });
    check(`${name} ok=false 或 text`, result.ok === false || result.shape === 'text' || (result.shape === 'json' && Array.isArray(result.json?.dbs)), JSON.stringify(result)?.slice(0, 120));
  }
  process.env.CODEX_HOME = filled;
}

/* --------------------------------------------------------------- cleanup */

fs.rmSync(root, { recursive: true, force: true });
console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
