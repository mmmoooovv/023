/**
 * Native sessions module test.
 *
 * Builds a fake `<hermesHome>/state.db` with node:sqlite, points DSH at a
 * throwaway data dir, and exercises every native.sessions.* action. Never
 * touches the real ~/.hermes.
 *
 * Run:  node test/native-sessions.mjs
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

/* --------------------------------------------------------------- fixture */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-sessions-'));
const hermesHome = path.join(tmp, 'hermes');
fs.mkdirSync(hermesHome, { recursive: true });
process.env.DSH_HUB_DATA = path.join(tmp, 'hub');
process.env.DSH_HERMES_HOME = hermesHome;

const BASE = 1761600000;
const LONG_ID = 'sess-a-2026-10-27-long-identifier';
const A = `hermes:${LONG_ID}`;
const B = 'hermes:sess-b';
const C = 'hermes:sess-c';

function buildFixture(file) {
  const external = new DatabaseSync(file);
  external.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      source TEXT,
      title TEXT,
      model TEXT,
      cwd TEXT,
      started_at REAL,
      ended_at REAL,
      message_count INTEGER DEFAULT 0,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      cache_read_tokens INTEGER DEFAULT 0,
      cache_write_tokens INTEGER DEFAULT 0,
      reasoning_tokens INTEGER DEFAULT 0,
      pinned INTEGER DEFAULT 0,
      archived INTEGER DEFAULT 0,
      last_activity_at REAL,
      profile_name TEXT
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT,
      content TEXT,
      tool_name TEXT,
      timestamp REAL,
      token_count INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1
    );
  `);

  const insertSession = external.prepare(`
    INSERT INTO sessions (id, source, title, model, cwd, started_at, ended_at, message_count,
                          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                          reasoning_tokens, pinned, archived, last_activity_at, profile_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertMessage = external.prepare(`
    INSERT INTO messages (id, session_id, role, content, tool_name, timestamp, token_count, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

  insertSession.run(LONG_ID, 'cli', '整理本周待办', 'deepseek-v4', 'C:/work', BASE + 300, BASE + 600, 2, 1200, 340, 800, 10, 50, 0, 0, BASE + 600, 'default');
  insertSession.run('sess-b', 'telegram', 'SQLite 中文检索方案', 'deepseek-v4', 'C:/work/hub', BASE + 200, BASE + 250, 3, 0, 0, 0, 0, 0, 0, 0, BASE + 250, 'default');
  insertSession.run('sess-c', 'cli', '部署脚本排查', 'deepseek-v4', '/srv/app', BASE + 100, BASE + 150, 2, 0, 0, 0, 0, 0, 0, 0, BASE + 150, 'work');
  // Decoy: no messages at all -> must be skipped by the import.
  insertSession.run('sess-empty', 'cli', '空会话', 'deepseek-v4', '', BASE + 50, null, 0, 0, 0, 0, 0, 0, 0, 0, null, 'default');

  insertMessage.run(1, LONG_ID, 'user', '帮我把这周的待办整理成一份清单', '', BASE + 310, 12, 1);
  insertMessage.run(2, LONG_ID, 'system', 'You are Hermes, a helpful assistant.', '', BASE + 305, 5, 1);
  insertMessage.run(3, LONG_ID, 'assistant', '好的，本周共有 5 条待办：写周报、评审方案、修复登录问题。', '', BASE + 330, 40, 1);
  insertMessage.run(4, LONG_ID, 'assistant', '这是一条旧回复，应该被过滤掉', '', BASE + 320, 7, 0);

  insertMessage.run(5, 'sess-b', 'user', 'SQLite 里怎么做中文全文检索？', '', BASE + 210, 0, 1);
  insertMessage.run(6, 'sess-b', 'assistant', '可以直接用 LIKE 匹配中文，不依赖分词器，量级不大时够用。', '', BASE + 220, 0, 1);
  insertMessage.run(7, 'sess-b', 'user', '那性能如何？', '', BASE + 240, 0, 1);

  insertMessage.run(8, 'sess-c', 'user', '部署脚本又挂了，日志里只有 ENOENT', '', BASE + 110, 0, 1);
  insertMessage.run(9, 'sess-c', 'assistant', '检查一下当前工作目录，脚本里用了相对路径。', '', BASE + 140, 0, null);

  external.close();
}

buildFixture(path.join(hermesHome, 'state.db'));

/* ------------------------------------------------------------- load module */

const { ACTIONS, importFromHermes } = await import('../lib/native/sessions.js');
const { get, resetForTests } = await import('../lib/native/db.js');

const call = (name, input = {}) => {
  const action = ACTIONS[`native.sessions.${name}`];
  if (!action) throw new Error(`缺少动作 native.sessions.${name}`);
  return action.run(input);
};
const countSessions = () => Number(get('SELECT COUNT(*) AS n FROM sessions')?.n || 0);
const countMessages = () => Number(get('SELECT COUNT(*) AS n FROM messages')?.n || 0);

/* ------------------------------------------------------------------ tests */

console.log('\n[1] 导入');
{
  const result = await importFromHermes();
  check('导入 ok', result.ok === true, JSON.stringify(result.notes));
  check('导入会话 3 个（空会话被跳过）', result.imported?.sessions === 3, String(result.imported?.sessions));
  check('导入消息 7 条（system/停用被跳过）', result.imported?.messages === 7, String(result.imported?.messages));
  check('notes 提到跳过 system 消息', (result.notes || []).some((note) => note.includes('system')), JSON.stringify(result.notes));
  check('自己的库会话数 3', countSessions() === 3, String(countSessions()));
  check('自己的库消息数 7', countMessages() === 7, String(countMessages()));
  const longRow = get('SELECT * FROM sessions WHERE id = ?', A);
  check('会话 id 带 hermes: 前缀', Boolean(longRow));
  check('origin=hermes', longRow?.origin === 'hermes', longRow?.origin);
  check('meta 保留 cache_read_tokens', JSON.parse(longRow?.meta || '{}').cache_read_tokens === 800, longRow?.meta);
  check('时间戳转成 ISO', /^\d{4}-\d{2}-\d{2}T/.test(longRow?.updated_at || ''), longRow?.updated_at);
  check('message_count 与导入条数一致', Number(longRow?.message_count) === 2, String(longRow?.message_count));
  check('没有导入 system 消息', Number(get('SELECT COUNT(*) AS n FROM messages WHERE role = ?', 'system')?.n || 0) === 0);
  check('没有导入停用消息', Number(get("SELECT COUNT(*) AS n FROM messages WHERE content LIKE '%旧回复%'")?.n || 0) === 0);
}

console.log('\n[2] 幂等：连导两次不重复');
{
  const before = { sessions: countSessions(), messages: countMessages() };
  const again = await importFromHermes();
  check('第二次导入 ok', again.ok === true, again.error);
  check('第二次没有新消息', again.imported?.messages === 0, String(again.imported?.messages));
  check('会话行数不变', countSessions() === before.sessions, `${before.sessions} → ${countSessions()}`);
  check('消息行数不变', countMessages() === before.messages, `${before.messages} → ${countMessages()}`);
  check('external_id 唯一无重复', Number(get('SELECT COUNT(DISTINCT external_id) AS n FROM messages')?.n || 0) === countMessages());
}

console.log('\n[3] list');
{
  const result = await call('list');
  check('shape=table', result.shape === 'table', result.shape);
  check('3 行', result.rows === 3, String(result.rows));
  check('按 updated_at 倒序（最新在前）', result.json[0]?.title === '整理本周待办', JSON.stringify(result.json[0]));
  // id 必须是完整值（detail/pin/export 靠它定位），另给 short 供表格显示
  check('id 返回完整值', result.json.every((row) => row.id.startsWith('hermes:') && !row.id.endsWith('…')), JSON.stringify(result.json.map((row) => row.id)));
  check('short 是截断视图', result.json.every((row) => [...row.short].length <= 20), JSON.stringify(result.json.map((row) => row.short)));
  check('updated_at 格式 yyyy-mm-dd hh:mm', result.json.every((row) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row.updated_at)), JSON.stringify(result.json.map((row) => row.updated_at)));
  check('tokens 列有值', result.json.some((row) => row.tokens === 1540), JSON.stringify(result.json.map((row) => row.tokens)));

  const limited = await call('list', { limit: 2 });
  check('limit 生效', limited.rows === 2, String(limited.rows));

  const filtered = await call('list', { source: 'telegram' });
  check('source 过滤', filtered.rows === 1 && filtered.json[0].title === 'SQLite 中文检索方案', JSON.stringify(filtered.json));
}

console.log('\n[4] stats');
{
  const result = await call('stats');
  check('shape=json', result.shape === 'json', result.shape);
  const stats = result.json || {};
  check('sessions=3', stats.sessions === 3, String(stats.sessions));
  check('messages=7', stats.messages === 7, String(stats.messages));
  check('tokens 汇总', stats.tokens?.input === 1200 && stats.tokens?.output === 340 && stats.tokens?.total === 1540, JSON.stringify(stats.tokens));
  check('by_source 两项', (stats.by_source || []).length === 2, JSON.stringify(stats.by_source));
  check('by_source cli=2', (stats.by_source || []).find((row) => row.source === 'cli')?.count === 2, JSON.stringify(stats.by_source));
  check('earliest/latest 有值', Boolean(stats.earliest) && Boolean(stats.latest), `${stats.earliest} / ${stats.latest}`);
}

console.log('\n[5] search（中文）');
{
  const result = await call('search', { q: '中文' });
  check('shape=table', result.shape === 'table', result.shape);
  check('中文命中 2 条', result.rows === 2, String(result.rows));
  check('snippet 高亮命中词', result.json.some((row) => row.snippet.includes('[中文]')), JSON.stringify(result.json.map((row) => row.snippet)));
  check('snippet 带标题', result.json.every((row) => row.title === 'SQLite 中文检索方案'), JSON.stringify(result.json.map((row) => row.title)));
  check('created_at 格式化', result.json.every((row) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row.created_at)), JSON.stringify(result.json.map((row) => row.created_at)));

  const other = await call('search', { q: '待办' });
  check('另一个中文关键词也能搜到', other.rows === 2, String(other.rows));
  check('命中会话 A', other.json.every((row) => row.session_id === A), JSON.stringify(other.json.map((row) => row.session_id)));
  check('高亮 待办', other.json.some((row) => row.snippet.includes('[待办]')), JSON.stringify(other.json.map((row) => row.snippet)));

  const empty = await call('search', { q: '  ' });
  check('空关键词被拒', empty.ok === false && /不能为空/.test(empty.error || ''), empty.error);
}

console.log('\n[6] detail');
{
  const result = await call('detail', { sessionId: B });
  check('shape=json', result.shape === 'json', result.shape);
  const messages = result.json?.messages || [];
  check('3 条消息', messages.length === 3, String(messages.length));
  check('按时间正序', messages[0]?.role === 'user' && /中文全文检索/.test(messages[0]?.content || ''), JSON.stringify(messages[0]));
  check('会话信息完整', result.json?.session?.id === B && result.json?.session?.source === 'telegram', JSON.stringify(result.json?.session));

  const small = await call('detail', { sessionId: B, limit: 1 });
  check('limit 取最后一条', small.json?.messages?.length === 1 && /性能/.test(small.json.messages[0].content), JSON.stringify(small.json?.messages));

  const missing = await call('detail', { sessionId: 'hermes:nope' });
  check('不存在的会话报错', missing.ok === false, missing.error);
}

console.log('\n[7] export');
{
  const jsonl = await call('export', { sessionId: B });
  check('shape=text', jsonl.shape === 'text', jsonl.shape);
  const lines = String(jsonl.text || '').split('\n').filter(Boolean);
  check('JSONL 3 行', lines.length === 3, String(lines.length));
  const parsed = lines.map((line) => JSON.parse(line));
  check('每行字段齐全', parsed.every((row) => row.session_id === B && row.role && 'content' in row && row.created_at), JSON.stringify(parsed[0]));
  check('内容未丢', parsed[0].content.includes('中文'), parsed[0].content);

  const plain = await call('export', { sessionId: B, format: 'plain' });
  check('plain 每行一条', String(plain.text || '').split('\n').filter(Boolean).length === 3);
  check('plain 前缀 role:', String(plain.text || '').startsWith('user: '), String(plain.text).slice(0, 60));

  const missing = await call('export', { sessionId: 'hermes:nope' });
  check('导出不存在会话报错', missing.ok === false, missing.error);
}

console.log('\n[8] pin / importInfo');
{
  const pinned = await call('pin', { sessionId: B, pinned: true });
  check('pin ok', pinned.ok === true && pinned.json?.pinned === true, JSON.stringify(pinned));
  const pinnedList = await call('list', { pinnedOnly: true });
  check('只看置顶', pinnedList.rows === 1 && pinnedList.json[0].title === 'SQLite 中文检索方案', JSON.stringify(pinnedList.json));

  const reimport = await importFromHermes();
  check('重新导入不清本地置顶', reimport.ok === true && Number(get('SELECT pinned FROM sessions WHERE id = ?', B)?.pinned) === 1);

  const unpinned = await call('pin', { sessionId: B, pinned: false });
  check('取消置顶', unpinned.ok === true && (await call('list', { pinnedOnly: true })).rows === 0);

  const info = await call('importInfo');
  check('importInfo shape=json', info.shape === 'json', info.shape);
  check('importInfo 有导入时间', Boolean(info.json?.importedAt), JSON.stringify(info.json));
  check('importInfo 行数', info.json?.sessions === 3 && info.json?.messages === 7, JSON.stringify(info.json));
}

console.log('\n[9] remove');
{
  const removed = await call('remove', { sessionId: C });
  check('remove ok', removed.ok === true, removed.error);
  check('会话少了 1 个', countSessions() === 2, String(countSessions()));
  check('消息只剩 5 条', countMessages() === 5, String(countMessages()));
  check('该会话消息清空', Number(get('SELECT COUNT(*) AS n FROM messages WHERE session_id = ?', C)?.n || 0) === 0);
  check('其余会话不受影响', Number(get('SELECT COUNT(*) AS n FROM messages WHERE session_id = ?', B)?.n || 0) === 3);

  const again = await call('remove', { sessionId: C });
  check('重复删除报错', again.ok === false, again.error);
}

console.log('\n[10] 缺库时优雅退出');
{
  fs.rmSync(path.join(hermesHome, 'state.db'), { force: true });
  const missing = await importFromHermes();
  check('没有 Hermes 库返回 ok', missing.ok === true && missing.imported?.sessions === 0, JSON.stringify(missing));
  check('notes 说明原因', (missing.notes || []).some((note) => note.includes('没有找到')), JSON.stringify(missing.notes));
}

resetForTests();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
