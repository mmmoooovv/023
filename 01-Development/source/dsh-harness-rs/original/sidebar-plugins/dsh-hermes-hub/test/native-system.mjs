/**
 * Tests for the native "system" module.
 *
 * Everything runs inside two throw-away directories: DSH_HUB_DATA for the
 * plugin's own store and DSH_HERMES_HOME for a fake Hermes profile. The real
 * ~/.hermes/config.yaml is never read or written.
 *
 * Run:  node test/native-system.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `hub-system-${stamp}-`));
const dataRoot = path.join(tmp, 'data');
const hermesRoot = path.join(tmp, 'hermes');

fs.mkdirSync(dataRoot, { recursive: true });
fs.mkdirSync(hermesRoot, { recursive: true });
process.env.DSH_HUB_DATA = dataRoot;
process.env.DSH_HERMES_HOME = hermesRoot;

const { ACTIONS, importFromHermes } = await import('../lib/native/system.js');
const { all, resetForTests } = await import('../lib/native/db.js');

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

const call = (name, input) => ACTIONS[name].run(input);

/* ------------------------------------------------------------- 1. status */

console.log('\n[1] status');
{
  const out = await call('native.system.status');
  check('ok / shape json', out.ok === true && out.shape === 'json', JSON.stringify(out).slice(0, 160));
  check('db.file 指向数据目录', String(out.json?.db?.file).startsWith(dataRoot), out.json?.db?.file);
  check('db.size_kb 是数字', typeof out.json?.db?.size_kb === 'number', String(out.json?.db?.size_kb));
  check('tables 计数可读', out.json?.db?.tables?.ok === true && typeof out.json.db.tables.approvals === 'number');
  check('dataDir 生效', out.json?.dataDir === path.resolve(dataRoot), out.json?.dataDir);
  check('hermes.home 生效', out.json?.hermes?.home === path.resolve(hermesRoot), out.json?.hermes?.home);
  check('hermes.exists 为真', out.json?.hermes?.exists === true);
  check('缺库时 kanban/state 为 false', out.json?.hermes?.kanban === false && out.json?.hermes?.state === false);
  check('codex 探测有布尔值', typeof out.json?.codex?.threads === 'boolean' && typeof out.json?.codex?.exists === 'boolean');
  check('node 版本', out.json?.node === process.version, out.json?.node);
  check('sqlite 能力', typeof out.json?.sqlite === 'boolean');
  check('scheduler 缺省 unknown', out.json?.scheduler === 'unknown', String(out.json?.scheduler));
}

/* ----------------------------------------------------------- 2. settings */

console.log('\n[2] settings / setSetting');
{
  const initial = await call('native.system.settings');
  check('settings ok / json', initial.ok === true && initial.shape === 'json');
  check('初始为空对象', JSON.stringify(initial.json?.settings) === '{}', JSON.stringify(initial.json));

  const good = await call('native.system.setSetting', { key: 'theme', value: 'dark' });
  check('合法 key 写入', good.ok === true && good.json?.settings?.theme === 'dark', JSON.stringify(good).slice(0, 160));

  const second = await call('native.system.setSetting', { key: 'codexBin', value: 'C:/bin/codex.exe' });
  check('合并而非覆盖', second.json?.settings?.theme === 'dark' && second.json?.settings?.codexBin === 'C:/bin/codex.exe');

  const interval = await call('native.system.setSetting', { key: 'schedulerIntervalMs', value: '60000' });
  check('间隔存成数字', interval.json?.settings?.schedulerIntervalMs === 60000, JSON.stringify(interval.json?.settings));

  const readBack = await call('native.system.settings');
  check('重读设置一致', readBack.json?.settings?.theme === 'dark' && readBack.json?.settings?.codexBin === 'C:/bin/codex.exe');

  const bad = await call('native.system.setSetting', { key: 'nopeKey', value: 'x' });
  check('非法 key 被拒', bad.ok === false && typeof bad.error === 'string', bad.error);
  check('非法 key 未落库', (await call('native.system.settings')).json?.settings?.nopeKey === undefined);

  const emptyValue = await call('native.system.setSetting', { key: 'theme', value: '' });
  check('空值被拒', emptyValue.ok === false);
}

/* ---------------------------------------------------------- 3. approvals */

console.log('\n[3] approvals / addApproval / removeApproval / checkApproval');
{
  const empty = await call('native.system.approvals');
  check('approvals shape table', empty.ok === true && empty.shape === 'table' && Array.isArray(empty.json));
  check('初始 0 行', empty.rows === 0, String(empty.rows));

  const added = await call('native.system.addApproval', { pattern: 'git status', note: '看状态' });
  check('addApproval ok', added.ok === true, JSON.stringify(added).slice(0, 120));

  const rows = await call('native.system.approvals');
  check('落库 1 行', rows.rows === 1, String(rows.rows));
  const row = rows.json[0] || {};
  check('行字段齐全', row.pattern === 'git status' && row.note === '看状态' && Boolean(row.added_at) && row.source === 'manual', JSON.stringify(row));

  await call('native.system.addApproval', { pattern: 'git status', note: '改过的备注' });
  const again = await call('native.system.approvals');
  check('重复添加仍 1 行', again.rows === 1, String(again.rows));
  check('备注被更新', again.json[0]?.note === '改过的备注', again.json[0]?.note);

  const hit = await call('native.system.checkApproval', { command: 'git status --short' });
  check('前缀命中', hit.ok === true && hit.json?.allowed === true && hit.json?.matched === 'git status', JSON.stringify(hit.json));
  check('回显命令', hit.json?.command === 'git status --short');

  const upper = await call('native.system.checkApproval', { command: '  GIT   STATUS  ' });
  check('大小写不敏感', upper.json?.allowed === true, JSON.stringify(upper.json));

  const miss = await call('native.system.checkApproval', { command: 'git push origin main' });
  check('不命中', miss.ok === true && miss.json?.allowed === false && miss.json?.matched === '', JSON.stringify(miss.json));

  const partial = await call('native.system.checkApproval', { command: 'git stat' });
  check('不按字符前缀误判', partial.json?.allowed === false);

  const noCommand = await call('native.system.checkApproval', { command: '  ' });
  check('空命令被拒', noCommand.ok === false);

  const removed = await call('native.system.removeApproval', { pattern: 'git status' });
  check('removeApproval 删除成功', removed.ok === true && removed.json?.removed === true);
  check('删除后 0 行', (await call('native.system.approvals')).rows === 0);

  const ghost = await call('native.system.removeApproval', { pattern: 'git status' });
  check('删不存在的返回 removed:false', ghost.ok === true && ghost.json?.removed === false);

  check('removeApproval 是 danger', ACTIONS['native.system.removeApproval'].kind === 'danger');
}

/* ------------------------------------------------------------- 4. backup */

console.log('\n[4] backup');
{
  fs.writeFileSync(path.join(dataRoot, 'note.txt'), 'hello backup\n', 'utf8');
  fs.mkdirSync(path.join(dataRoot, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, 'sub', 'deep.txt'), 'deep\n', 'utf8');

  const out = await call('native.system.backup');
  check('backup ok / json', out.ok === true && out.shape === 'json', JSON.stringify(out).slice(0, 160));
  const dir = out.json?.dir || '';
  check('目标在 exports 下', dir.includes(`${path.sep}exports${path.sep}backup-`), dir);
  check('目标目录存在', fs.existsSync(dir));
  check('文件数 >= 3', out.json?.files >= 3, String(out.json?.files));
  check('字节数 > 0', out.json?.bytes > 0, String(out.json?.bytes));
  check('note.txt 已复制', fs.existsSync(path.join(dir, 'note.txt')));
  check('子目录保留', fs.readFileSync(path.join(dir, 'sub', 'deep.txt'), 'utf8') === 'deep\n');
  check('数据库已复制', fs.existsSync(path.join(dir, 'hub.db')));
  check('没有把 exports 套进备份', !fs.existsSync(path.join(dir, 'exports')));

  const twice = await call('native.system.backup');
  check('二次备份目录不同', twice.json?.dir !== dir, `${dir} vs ${twice.json?.dir}`);
}

/* -------------------------------------------------------- 5. diagnostics */

console.log('\n[5] diagnostics');
{
  const out = await call('native.system.diagnostics');
  check('diagnostics shape text', out.ok === true && out.shape === 'text' && typeof out.text === 'string');
  check('报告含数据目录', out.text.includes(dataRoot), out.text.slice(0, 120));
  check('报告含表行数', /表行数/.test(out.text) && /approvals/.test(out.text));
  check('报告含 hermes 探测', out.text.includes(hermesRoot));
  check('报告含导入记录', /导入记录/.test(out.text) && /kanban/.test(out.text));
  check('报告含 sqlite 能力', /node:sqlite/.test(out.text) && out.text.includes(process.version));
}

/* ------------------------------------------------------------- 6. import */

console.log('\n[6] importFromHermes 白名单');
{
  const config = path.join(hermesRoot, 'config.yaml');
  fs.writeFileSync(config, 'command_allowlist:\n  - git status\n', 'utf8');
  const before = fs.readFileSync(config, 'utf8');

  const first = await importFromHermes();
  check('首次导入 ok', first.ok === true, JSON.stringify(first).slice(0, 160));
  check('导入 1 条', first.imported?.approvals === 1, String(first.imported?.approvals));

  const rows = await call('native.system.approvals');
  check('表里 1 行', rows.rows === 1, String(rows.rows));
  check('来源标记 hermes', rows.json[0]?.source === 'hermes', rows.json[0]?.source);
  check('pattern 正确', rows.json[0]?.pattern === 'git status', rows.json[0]?.pattern);

  const second = await importFromHermes();
  check('重复导入 0 新增', second.ok === true && second.imported?.approvals === 0, JSON.stringify(second).slice(0, 160));
  check('重复导入不重复', (await call('native.system.approvals')).rows === 1);
  check('config.yaml 未被改写', fs.readFileSync(config, 'utf8') === before);

  fs.writeFileSync(config, 'model: hermes\nother: 1\n', 'utf8');
  const none = await importFromHermes();
  check('无白名单时返回提示', none.ok === true && none.imported?.approvals === 0 && /没找到可解析的白名单/.test(none.notes?.[0] || ''), JSON.stringify(none));

  const rows2 = all('SELECT pattern FROM approvals WHERE source = ?', 'hermes');
  check('库内 hermes 行未被清掉', rows2.length === 1, String(rows2.length));
}

/* --------------------------------------------------------------- cleanup */

resetForTests(); // Windows keeps hub.db locked until the handle is closed
fs.rmSync(tmp, { recursive: true, force: true });
check('临时目录已清理', !fs.existsSync(tmp));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
