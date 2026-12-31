/**
 * Native cron module test — no hermes.exe, no real ~/.hermes.
 *
 * Sets a throwaway DSH_HUB_DATA / DSH_HERMES_HOME before importing db.js, then
 * exercises schedule math, every action, the idempotent import and one manual
 * scheduler tick.
 *
 * Run: node test/native-cron.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-cron-'));
const dataDir = path.join(tmpRoot, 'data');
const hermesDir = path.join(tmpRoot, 'hermes');
const emptyHermes = path.join(tmpRoot, 'hermes-empty');
for (const dir of [dataDir, hermesDir, emptyHermes, path.join(hermesDir, 'cron')]) {
  fs.mkdirSync(dir, { recursive: true });
}
process.env.DSH_HUB_DATA = dataDir;
process.env.DSH_HERMES_HOME = hermesDir;

const db = await import('../lib/native/db.js');
const cron = await import('../lib/native/cron.js');
const { all, get, run: dbRun } = db;

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

/** Fixed clock so assertions never depend on when the suite runs. */
const FROM = new Date(2026, 9, 28, 8, 0, 0); // 2026-10-28 08:00 local, a Wednesday
const localIso = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0).toISOString();

console.log('\n[1] 排期解析');
{
  check('30m → 08:30', cron.nextRun('30m', FROM) === localIso(2026, 10, 28, 8, 30), cron.nextRun('30m', FROM));
  check('every 2h → 10:00', cron.nextRun('every 2h', FROM) === localIso(2026, 10, 28, 10, 0), cron.nextRun('every 2h', FROM));
  check('90s 解析', cron.parseSchedule('90s').ok && cron.parseSchedule('90s').ms === 90_000);
  check('every 30m 解析', cron.parseSchedule('every 30m').ms === 30 * 60_000);

  check('daily 09:00 今天', cron.nextRun('daily 09:00', FROM) === localIso(2026, 10, 28, 9, 0));
  check('每天 09:00 跨天', cron.nextRun('每天 09:00', new Date(2026, 9, 28, 10, 0)) === localIso(2026, 10, 29, 9, 0));

  check('0 9 * * * → 09:00', cron.nextRun('0 9 * * *', FROM) === localIso(2026, 10, 28, 9, 0));
  check('*/15 * * * * → 08:15', cron.nextRun('*/15 * * * *', new Date(2026, 9, 28, 8, 7)) === localIso(2026, 10, 28, 8, 15));
  check('0 9 * * 1-5 工作日', cron.nextRun('0 9 * * 1-5', FROM) === localIso(2026, 10, 28, 9, 0));
  check('0 9 * * 0 周日', cron.nextRun('0 9 * * 0', FROM) === localIso(2026, 11, 1, 9, 0), cron.nextRun('0 9 * * 0', FROM));
  check('逗号列表 0 9,18 * * *', cron.nextRun('0 9,18 * * *', FROM) === localIso(2026, 10, 28, 9, 0));

  const once = cron.parseSchedule('2026-11-01T09:00');
  check('ISO 时间解析', once.ok && once.kind === 'once');
  check('ISO 未来时间', cron.nextRun('2026-11-01T09:00', FROM) === localIso(2026, 11, 1, 9, 0));
  check('ISO 过去时间 → null', cron.nextRun('2026-11-01T09:00', new Date(2026, 10, 2)) === null);

  const bad = cron.parseSchedule('每天早上');
  check('非法排期 ok:false', bad.ok === false);
  check('非法排期提示中文', /看不懂这个排期/.test(bad.error || ''), bad.error);
  check('非法 cron 字段被拒', cron.parseSchedule('0 25 * * *').ok === false);
  check('空排期被拒', cron.parseSchedule('   ').ok === false);
  check('nextRun 非法返回 null', cron.nextRun('nonsense') === null);
}

console.log('\n[2] 动作：create / list / run / toggle / runs / status / remove');
let jobId = '';
{
  const created = await cron.ACTIONS['native.cron.create'].run({
    name: '测试任务',
    schedule: '30m',
    prompt: '汇总未完成的看板任务',
    deliver: 'telegram',
  });
  check('create ok + shape json', created.ok === true && created.shape === 'json', JSON.stringify(created).slice(0, 160));
  jobId = created.json?.id || '';
  check('id 用 job_ 前缀', /^job_/.test(jobId), jobId);
  check('create 算好 next_run_at', Boolean(created.json?.next_run_at));
  check('create 字段落库', get('SELECT prompt FROM cron_jobs WHERE id = ?', jobId)?.prompt === '汇总未完成的看板任务');

  const badSchedule = await cron.ACTIONS['native.cron.create'].run({ schedule: '乱写', prompt: 'x' });
  check('create 非法排期被拒', badSchedule.ok === false && /看不懂这个排期/.test(badSchedule.error || ''), badSchedule.error);
  const noPrompt = await cron.ACTIONS['native.cron.create'].run({ schedule: '30m', prompt: '  ' });
  check('create 缺提示词被拒', noPrompt.ok === false && /提示词/.test(noPrompt.error || ''), noPrompt.error);

  const list = await cron.ACTIONS['native.cron.list'].run({});
  check('list shape table', list.ok === true && list.shape === 'table', JSON.stringify(list).slice(0, 160));
  const listed = list.json.find((row) => row.id === jobId);
  check('list 含新任务', Boolean(listed), JSON.stringify(list.json).slice(0, 200));
  check('list 行字段齐全', listed
    && ['id', 'name', 'schedule', 'enabled', 'next_run_at', 'last_run_at', 'run_count', 'last_status']
      .every((key) => key in listed));
  check('list enabled 为布尔', listed?.enabled === true);

  // list must compute and write back a missing next_run_at.
  dbRun('UPDATE cron_jobs SET next_run_at = NULL WHERE id = ?', jobId);
  const relisted = await cron.ACTIONS['native.cron.list'].run({});
  const relistedRow = relisted.json.find((row) => row.id === jobId);
  const stored = get('SELECT next_run_at FROM cron_jobs WHERE id = ?', jobId)?.next_run_at || '';
  check('list 现算并回写 next_run_at', Boolean(relistedRow?.next_run_at) && stored === relistedRow.next_run_at, stored);

  const ran = await cron.ACTIONS['native.cron.run'].run({ jobId });
  check('run ok + shape json', ran.ok === true && ran.shape === 'json', JSON.stringify(ran).slice(0, 160));
  const afterRun = get('SELECT * FROM cron_jobs WHERE id = ?', jobId);
  check('run 更新 last_run_at', Boolean(afterRun?.last_run_at));
  check('run 累加 run_count', Number(afterRun?.run_count) === 1, String(afterRun?.run_count));
  check('run 写 last_status', afterRun?.last_status === 'manual');

  const missing = await cron.ACTIONS['native.cron.run'].run({ jobId: 'job_nope' });
  check('run 不存在的任务报错', missing.ok === false && /没有这个任务/.test(missing.error || ''));

  // A long output must be clipped to 120 chars in the table.
  dbRun(
    "INSERT INTO cron_runs(job_id, started_at, ended_at, status, output) VALUES(?, datetime('now'), datetime('now'), 'done', ?)",
    jobId,
    'x'.repeat(300),
  );

  const runs = await cron.ACTIONS['native.cron.runs'].run({ jobId });
  check('runs shape table', runs.ok === true && runs.shape === 'table');
  check('runs 行数 2', runs.rows === 2, String(runs.rows));
  const manual = runs.json.find((row) => row.status === 'manual');
  check('runs 有手动触发记录', Boolean(manual) && /手动触发/.test(manual.output), manual?.output);
  const clipped = runs.json.find((row) => row.status === 'done');
  check('output 截断到 120 字', (clipped?.output || '').length <= 121, String((clipped?.output || '').length));

  const limited = await cron.ACTIONS['native.cron.runs'].run({ limit: 1 });
  check('runs limit 生效', limited.rows === 1, String(limited.rows));

  const off = await cron.ACTIONS['native.cron.toggle'].run({ jobId, enabled: false });
  check('toggle 关 ok', off.ok === true && off.json?.enabled === false);
  check('toggle 关掉清空 next_run_at', off.json?.next_run_at === '', off.json?.next_run_at);
  const on = await cron.ACTIONS['native.cron.toggle'].run({ jobId, enabled: true });
  check('toggle 开恢复 next_run_at', on.json?.enabled === true && Boolean(on.json?.next_run_at));

  const status = await cron.ACTIONS['native.cron.status'].run({});
  check('status shape json', status.ok === true && status.shape === 'json');
  check('status 字段齐全', ['jobs', 'enabled', 'due', 'next', 'scheduler'].every((key) => key in (status.json || {})));
  check('status 计数正确', status.json.jobs >= 1 && status.json.enabled >= 1, JSON.stringify(status.json));
  check('status scheduler idle', status.json.scheduler === 'idle');

  const removed = await cron.ACTIONS['native.cron.remove'].run({ jobId });
  check('remove ok', removed.ok === true && removed.shape === 'json', JSON.stringify(removed));
  check('remove 连带删除 runs', removed.json?.runs === 2, String(removed.json?.runs));
  check('remove 后任务不存在', !get('SELECT id FROM cron_jobs WHERE id = ?', jobId));
  check('remove 后 runs 清空', Number(get('SELECT COUNT(*) AS n FROM cron_runs WHERE job_id = ?', jobId)?.n) === 0);

  const metadata = cron.ACTIONS['native.cron.remove'];
  check('动作元数据 module/kind', metadata.module === 'cron' && metadata.kind === 'danger');
  check('动作 id 前缀 native.cron.', Object.keys(cron.ACTIONS).every((key) => key.startsWith('native.cron.')));
  check('每个动作都有 run', Object.values(cron.ACTIONS).every((action) => typeof action.run === 'function'));
}

console.log('\n[3] 从 Hermes 导入（幂等）');
{
  fs.writeFileSync(
    path.join(hermesDir, 'cron', 'jobs.json'),
    JSON.stringify(
      {
        jobs: [
          {
            id: 'abc123',
            name: '晨报',
            schedule_expr: 'daily 09:00',
            prompt: '汇总昨天的记录',
            deliver_to: 'telegram',
            enabled: true,
            created_at: '2026-10-01T08:00:00Z',
          },
          {
            job_id: 'def456',
            cron: '0 9 * * 1-5',
            message: '工作日提醒',
            deliver: 'cli',
          },
          { id: 'ghi789', name: '没有排期' },
        ],
      },
      null,
      2,
    ),
    'utf8',
  );

  const execFile = path.join(hermesDir, 'cron', 'executions.db');
  const ext = new DatabaseSync(execFile);
  ext.exec(`CREATE TABLE executions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL,
    status TEXT,
    started_at REAL,
    finished_at REAL,
    error TEXT,
    delivery_outcome TEXT
  )`);
  const insert = ext.prepare('INSERT INTO executions(job_id, status, started_at, finished_at, error, delivery_outcome) VALUES(?, ?, ?, ?, ?, ?)');
  insert.run('abc123', 'ok', 1_790_000_000.5, 1_790_000_012.5, null, 'delivered');
  insert.run('def456', 'error', '2026-10-27T09:00:00Z', '2026-10-27T09:00:05Z', 'gateway down', 'failed');
  ext.close();

  const first = await cron.importFromHermes();
  check('导入 ok', first.ok === true, JSON.stringify(first).slice(0, 200));
  check('导入 2 个任务', first.imported.jobs === 2, String(first.imported.jobs));
  check('导入 2 条执行', first.imported.runs === 2, String(first.imported.runs));
  check('缺少排期的任务有备注', (first.notes || []).some((note) => /ghi789|没有排期/.test(note)), JSON.stringify(first.notes));

  const imported = get('SELECT * FROM cron_jobs WHERE id = ?', 'hermes:abc123');
  check('id 映射 hermes:<原id>', Boolean(imported), JSON.stringify(imported));
  check('schedule 取 schedule_expr', imported?.schedule === 'daily 09:00', imported?.schedule);
  check('prompt 映射', imported?.prompt === '汇总昨天的记录', imported?.prompt);
  check('deliver 取 deliver_to', imported?.deliver === 'telegram', imported?.deliver);
  check('source=hermes', imported?.source === 'hermes');
  check('external_id 记原 id', imported?.external_id === 'hermes:abc123');
  check('导入任务算好 next_run_at', Boolean(imported?.next_run_at) && Boolean(cron.nextRun(imported.schedule)));

  const cronJob = get('SELECT * FROM cron_jobs WHERE id = ?', 'hermes:def456');
  check('cron 字段映射', cronJob?.schedule === '0 9 * * 1-5' && cronJob?.prompt === '工作日提醒', JSON.stringify(cronJob));

  const run1 = get("SELECT * FROM cron_runs WHERE external_id = 'hermes:1'");
  check('REAL 秒时间戳转 ISO', /^\d{4}-\d{2}-\d{2}T/.test(run1?.started_at || ''), run1?.started_at);
  check('REAL 秒时间戳合理（2026-09）', String(run1?.started_at || '').startsWith('2026-09'), run1?.started_at);
  check('delivery_outcome 进 output', /delivered/.test(run1?.output || ''), run1?.output);
  const run2 = get("SELECT * FROM cron_runs WHERE external_id = 'hermes:2'");
  check('ISO 时间戳原样保留', run2?.started_at === '2026-10-27T09:00:00.000Z', run2?.started_at);
  check('error 进 output', /gateway down/.test(run2?.output || ''), run2?.output);
  check('执行记录挂到 hermes: 任务', run2?.job_id === 'hermes:def456', run2?.job_id);

  const jobsAfterFirst = Number(get('SELECT COUNT(*) AS n FROM cron_jobs')?.n);
  const runsAfterFirst = Number(get('SELECT COUNT(*) AS n FROM cron_runs')?.n);

  const second = await cron.importFromHermes();
  check('二次导入 ok', second.ok === true);
  check('二次导入不新增任务', second.imported.jobs === 0, String(second.imported.jobs));
  check('二次导入不新增执行', second.imported.runs === 0, String(second.imported.runs));
  check('二次导入行数不变', Number(get('SELECT COUNT(*) AS n FROM cron_jobs')?.n) === jobsAfterFirst
    && Number(get('SELECT COUNT(*) AS n FROM cron_runs')?.n) === runsAfterFirst,
  `${get('SELECT COUNT(*) AS n FROM cron_jobs')?.n}/${get('SELECT COUNT(*) AS n FROM cron_runs')?.n}`);
  check('导入打了标记', Boolean(db.importedAt('cron')), JSON.stringify(db.importedAt('cron')));
}

console.log('\n[4] 空数据导入不报错');
{
  process.env.DSH_HERMES_HOME = emptyHermes;
  const empty = await cron.importFromHermes();
  check('空数据 ok:true', empty.ok === true, JSON.stringify(empty).slice(0, 200));
  check('空数据 imported 全 0', empty.imported.jobs === 0 && empty.imported.runs === 0);
  check('空数据有 notes', Array.isArray(empty.notes) && empty.notes.length > 0, JSON.stringify(empty.notes));
  process.env.DSH_HERMES_HOME = hermesDir;
}

console.log('\n[5] 调度器');
{
  const created = await cron.ACTIONS['native.cron.create'].run({ name: '到点任务', schedule: '30m', prompt: 'p' });
  const tickJob = created.json.id;
  dbRun("UPDATE cron_jobs SET next_run_at = '2020-01-01T00:00:00.000Z', last_run_at = NULL WHERE id = ?", tickJob);

  const fired = cron.__tickOnce(new Date());
  check('tick 至少触发本次任务', fired.some((row) => row.id === tickJob), JSON.stringify(fired.map((row) => row.id)));
  const dueRows = all("SELECT * FROM cron_runs WHERE job_id = ? AND status = 'due'", tickJob);
  check('只产生一条 due 记录', dueRows.length === 1, String(dueRows.length));
  check('due 记录文案', /到点/.test(dueRows[0]?.output || ''), dueRows[0]?.output);

  const advanced = get('SELECT * FROM cron_jobs WHERE id = ?', tickJob);
  check('tick 推进 next_run_at', String(advanced?.next_run_at || '') > new Date().toISOString(), advanced?.next_run_at);
  check('tick 记 last_run_at', Boolean(advanced?.last_run_at));
  check('tick 累加 run_count', Number(advanced?.run_count) === 1, String(advanced?.run_count));

  cron.__tickOnce(new Date());
  check('第二次 tick 不重复记账', all("SELECT * FROM cron_runs WHERE job_id = ? AND status = 'due'", tickJob).length === 1);

  const seen = [];
  const handleA = cron.startScheduler({ intervalMs: 60_000, onFire: (job) => seen.push(job.id) });
  const handleB = cron.startScheduler({ intervalMs: 1000 });
  check('startScheduler 只有一个实例', handleA === handleB);
  check('运行中状态', (await cron.ACTIONS['native.cron.status'].run({})).json.scheduler === 'running');

  dbRun("UPDATE cron_jobs SET next_run_at = '2020-01-01T00:00:00.000Z', last_run_at = NULL WHERE id = ?", tickJob);
  cron.__tickOnce(new Date());
  check('onFire 被调用', seen.length === 1 && seen[0] === tickJob, JSON.stringify(seen));
  check('onFire 后仍只有一条新 due', all("SELECT * FROM cron_runs WHERE job_id = ? AND status = 'due'", tickJob).length === 2);

  cron.stopScheduler();
  check('stopScheduler 后 idle', (await cron.ACTIONS['native.cron.status'].run({})).json.scheduler === 'idle');
  check('重复 stop 返回 false', cron.stopScheduler() === false);
}

cron.stopScheduler();
db.resetForTests();
try {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
} catch (error) {
  console.log(`  warn 临时目录清理失败：${error.message}`);
}

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
