/**
 * dsh-hermes-hub — native cron module.
 *
 * Schedules, jobs and run history live entirely in our own SQLite store, so the
 * panel keeps working with hermes.exe deleted. Three pieces:
 *
 *   parseSchedule / nextRun   pure schedule math (interval, daily, 5-field cron, ISO)
 *   ACTIONS                   the panel's buttons (list/create/run/toggle/remove/runs/status)
 *   startScheduler            a ticker that only keeps books — the Host may pass
 *                             `onFire` to forward a due job to a real gateway.
 *
 * Native mode never executes a prompt by itself: a fire writes one `cron_runs`
 * row and advances `next_run_at`. That keeps the panel honest about what ran.
 */
import fs from 'node:fs';
import {
  all,
  get,
  run as dbRun,
  tx,
  sqlite,
  openReadOnly,
  q,
  hasTable,
  closeQuietly,
  markImported,
} from './db.js';
import { hermesFile, hermesHome, exists, now, id as newId } from './paths.js';

export const id = 'cron';

/* --------------------------------------------------------------- envelopes */

const okTable = (rows) => ({ ok: true, shape: 'table', json: rows, rows: rows.length });
const okJson = (value) => ({ ok: true, shape: 'json', json: value });
const fail = (error) => ({ ok: false, error });

function msg(error) {
  return String(error?.message || error || '未知错误');
}

function text(value, max = 400) {
  const str = String(value ?? '').replace(/\u0000/g, '').trim();
  return str.length > max ? str.slice(0, max) : str;
}

function clampInt(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function wrap(fn) {
  return async (input) => {
    try {
      if (!sqlite.ok) return fail(`node:sqlite 不可用：${sqlite.error || '未知原因'}`);
      return await fn(input || {});
    } catch (error) {
      return fail(msg(error));
    }
  };
}

/* --------------------------------------------------------------- schedules */

const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

const CRON_FIELDS = [
  { key: 'minute', min: 0, max: 59 },
  { key: 'hour', min: 0, max: 23 },
  { key: 'dom', min: 1, max: 31 },
  { key: 'month', min: 1, max: 12 },
  { key: 'dow', min: 0, max: 7 },
];

const MAX_CRON_DAYS = 366 * 8;

function cannotRead(raw) {
  return { ok: false, error: `看不懂这个排期：${raw || '（空）'}` };
}

// Cron field tokens: star, star/n, a, a-b, a-b/n and comma lists → sorted numbers, or null.
function parseCronField(token, min, max) {
  const parts = String(token ?? '').split(',');
  if (!parts.length) return null;
  const values = new Set();
  for (const part of parts) {
    if (!part) return null;
    let body = part;
    let step = 1;
    const slash = part.indexOf('/');
    if (slash >= 0) {
      body = part.slice(0, slash);
      step = Number(part.slice(slash + 1));
      if (!Number.isInteger(step) || step <= 0) return null;
    }
    let low;
    let high;
    if (body === '*') {
      low = min;
      high = max;
    } else {
      const dash = body.indexOf('-');
      if (dash > 0) {
        low = Number(body.slice(0, dash));
        high = Number(body.slice(dash + 1));
      } else {
        const single = Number(body);
        if (!Number.isInteger(single)) return null;
        low = single;
        high = slash >= 0 ? max : single;
      }
    }
    if (!Number.isInteger(low) || !Number.isInteger(high)) return null;
    if (low < min || high > max || low > high) return null;
    for (let value = low; value <= high; value += step) values.add(value);
  }
  if (!values.size) return null;
  return [...values].sort((a, b) => a - b);
}

/** `2026-11-01T09:00` / `2026-11-01 09:00[:ss]` → ISO string in local time. */
function parseOnce(raw) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]) - 1;
  const day = Number(matched[3]);
  const hour = Number(matched[4]);
  const minute = Number(matched[5]);
  const second = Number(matched[6] || 0);
  const date = new Date(year, month, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date.toISOString();
}

/**
 * parseSchedule('30m' | 'every 2h' | 'daily 09:00' | '0 9 * * *' | '2026-11-01T09:00')
 * → { ok:true, kind, ... } | { ok:false, error:'看不懂这个排期：...' }
 */
export function parseSchedule(text) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return cannotRead('');
  const lower = raw.toLowerCase();

  const once = parseOnce(raw);
  if (once) return { ok: true, kind: 'once', text: raw, at: once };

  const daily = /^(?:daily|每天)\s*(\d{1,2})[:：](\d{2})$/.exec(lower);
  if (daily) {
    const hour = Number(daily[1]);
    const minute = Number(daily[2]);
    if (hour > 23 || minute > 59) return cannotRead(raw);
    return { ok: true, kind: 'daily', text: raw, hour, minute };
  }

  const every = /^(?:every\s+)?(\d+)\s*(s|m|h|d)$/.exec(lower);
  if (every) {
    const amount = Number(every[1]);
    const ms = amount * UNIT_MS[every[2]];
    if (!Number.isFinite(ms) || ms <= 0) return cannotRead(raw);
    return { ok: true, kind: 'interval', text: raw, ms };
  }

  const parts = raw.split(' ');
  if (parts.length === 5) {
    const fields = {};
    for (let index = 0; index < 5; index += 1) {
      const parsed = parseCronField(parts[index], CRON_FIELDS[index].min, CRON_FIELDS[index].max);
      if (!parsed) return cannotRead(raw);
      fields[CRON_FIELDS[index].key] = parsed;
    }
    // 7 and 0 both mean Sunday.
    const dow = [...new Set(fields.dow.map((value) => (value === 7 ? 0 : value)))].sort((a, b) => a - b);
    return {
      ok: true,
      kind: 'cron',
      text: raw,
      minute: fields.minute,
      hour: fields.hour,
      dom: fields.dom,
      month: fields.month,
      dow,
      domRestricted: parts[2] !== '*',
      dowRestricted: parts[4] !== '*',
    };
  }

  return cannotRead(raw);
}

function nextDaily(hour, minute, from) {
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, minute, 0, 0);
  if (today.getTime() > from.getTime()) return today;
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1, hour, minute, 0, 0);
}

function nextCron(spec, from) {
  // Cron has minute resolution: the first candidate is the next whole minute.
  const floorMs = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  for (let offset = 0; offset < MAX_CRON_DAYS; offset += 1) {
    const anchor = new Date(floorMs);
    const day = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + offset);
    if (!spec.month.includes(day.getMonth() + 1)) continue;
    const domMatch = spec.dom.includes(day.getDate());
    const dowMatch = spec.dow.includes(day.getDay());
    // Classic crontab rule: when both DOM and DOW are restricted, either may match.
    const dayOk =
      spec.domRestricted && spec.dowRestricted
        ? domMatch || dowMatch
        : domMatch && dowMatch;
    if (!dayOk) continue;
    for (const hour of spec.hour) {
      for (const minute of spec.minute) {
        const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
        if (candidate.getTime() >= floorMs) return candidate;
      }
    }
  }
  return null;
}

function computeNext(spec, from) {
  switch (spec.kind) {
    case 'interval':
      return new Date(from.getTime() + spec.ms);
    case 'daily':
      return nextDaily(spec.hour, spec.minute, from);
    case 'cron':
      return nextCron(spec, from);
    case 'once': {
      const at = new Date(spec.at);
      return at.getTime() > from.getTime() ? at : null;
    }
    default:
      return null;
  }
}

/** ISO string of the next run, or null when it cannot be computed. */
export function nextRun(schedule, from = new Date()) {
  const spec = typeof schedule === 'string' ? parseSchedule(schedule) : schedule;
  if (!spec || !spec.ok) return null;
  const base = from instanceof Date ? from : new Date(from);
  if (Number.isNaN(base.getTime())) return null;
  try {
    const upcoming = computeNext(spec, base);
    return upcoming ? upcoming.toISOString() : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ rows */

function toRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    schedule: row.schedule || '',
    enabled: Number(row.enabled) === 1,
    next_run_at: row.next_run_at || '',
    last_run_at: row.last_run_at || '',
    run_count: Number(row.run_count || 0),
    last_status: row.last_status || '',
  };
}

function findJob(jobId) {
  const key = text(jobId, 120);
  if (!key) return null;
  return get('SELECT * FROM cron_jobs WHERE id = ?', key) || null;
}

function clip(value, max) {
  const str = String(value ?? '');
  return str.length > max ? `${str.slice(0, max)}…` : str;
}

/* --------------------------------------------------------------- scheduler */

let scheduler = null;

function dueJobs(atIso) {
  return all(
    `SELECT * FROM cron_jobs
      WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <> '' AND next_run_at <= ?
      ORDER BY next_run_at ASC`,
    atIso,
  );
}

function tickOnce(at, onFire) {
  const atDate = at instanceof Date ? at : new Date(at);
  const atIso = atDate.toISOString();
  const fired = [];

  for (const job of dueJobs(atIso)) {
    const spec = parseSchedule(job.schedule);
    const next = spec.ok ? nextRun(spec, atDate) : null;

    // Idempotency: this occurrence was already booked (a manual run or an
    // earlier tick moved time forward) — only realign the schedule.
    if (job.last_run_at && job.next_run_at && String(job.last_run_at) >= String(job.next_run_at)) {
      if (next && next !== job.next_run_at) {
        dbRun('UPDATE cron_jobs SET next_run_at = ? WHERE id = ?', next, job.id);
      }
      continue;
    }

    tx(() => {
      dbRun(
        `INSERT INTO cron_runs(job_id, started_at, ended_at, status, output)
         VALUES(?, ?, ?, 'due', ?)`,
        job.id,
        atIso,
        atIso,
        '到点：原生模式只记账，不执行',
      );
      dbRun(
        `UPDATE cron_jobs
            SET last_run_at = ?, next_run_at = ?, run_count = run_count + 1,
                last_status = 'due', last_error = ?
          WHERE id = ?`,
        atIso,
        next,
        spec.ok ? '' : spec.error || '排期解析失败',
        job.id,
      );
    });

    const row = toRow(job);
    fired.push({ ...row, next_run_at: next || '' });
    if (typeof onFire === 'function') {
      try {
        onFire(row);
      } catch {
        /* the host callback must never break the ticker */
      }
    }
  }

  return fired;
}

/**
 * One ticker per process. Repeated calls hand back the same handle so a Host
 * reload cannot leave two timers doubling every run.
 */
export function startScheduler({ intervalMs = 30_000, onFire } = {}) {
  if (scheduler) return scheduler;
  // 宿主热重载可能重新 import 本模块，模块作用域里的 handle 就丢了；
  // 用一个进程级槽位先收掉旧 timer，避免两个 tick 同时记账。
  const previous = globalThis.__dshHermesHubCron;
  if (previous && previous.timer) {
    try {
      clearInterval(previous.timer);
    } catch {
      /* already gone */
    }
  }
  const handle = {
    intervalMs: Math.max(1000, Number(intervalMs) || 30_000),
    onFire: typeof onFire === 'function' ? onFire : null,
    startedAt: now(),
    ticks: 0,
    fired: 0,
    timer: null,
    stopped: false,
  };
  handle.timer = setInterval(() => {
    handle.ticks += 1;
    try {
      handle.fired += tickOnce(new Date(), handle.onFire).length;
    } catch {
      /* a broken tick must not kill the interval */
    }
  }, handle.intervalMs);
  if (handle.timer && typeof handle.timer.unref === 'function') handle.timer.unref();
  scheduler = handle;
  globalThis.__dshHermesHubCron = handle;
  return handle;
}

export function stopScheduler() {
  const current = scheduler || globalThis.__dshHermesHubCron;
  if (!current) return false;
  try {
    clearInterval(current.timer);
  } catch {
    /* already gone */
  }
  current.stopped = true;
  if (scheduler === current) scheduler = null;
  if (globalThis.__dshHermesHubCron === current) globalThis.__dshHermesHubCron = null;
  return true;
}

export function schedulerState() {
  return scheduler ? 'running' : 'idle';
}

/** Test seam: run a single tick synchronously. */
export function __tickOnce(at = new Date(), onFire) {
  const callback = typeof onFire === 'function' ? onFire : scheduler?.onFire;
  return tickOnce(at, callback);
}

/* ------------------------------------------------------------------ imports */

/** REAL seconds / REAL ms / ISO text → ISO string (or null). */
function toIso(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(String(value).trim());
  if (numeric) {
    let number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return null;
    if (number > 1e15) number /= 1000; // microseconds
    const ms = number > 1e11 ? number : number * 1000; // ms vs seconds
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const raw = String(value).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function pick(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value === undefined || value === null) continue;
    const str = String(value).trim();
    if (str) return str;
  }
  return '';
}

function readJobsJson(file, notes) {
  if (!exists(file)) {
    notes.push(`没有找到 ${file}`);
    return [];
  }
  let payload = null;
  try {
    payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    notes.push(`jobs.json 解析失败：${msg(error)}`);
    return [];
  }
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.jobs) ? payload.jobs : [];
  if (!list.length) notes.push('jobs.json 里没有任务');
  return list;
}

/**
 * One-time import from <hermesHome>/cron. Read-only on Hermes' files; idempotent
 * through `id = external_id = hermes:<原 id>`, so running it twice is a no-op.
 */
export async function importFromHermes() {
  if (!sqlite.ok) return { ok: false, error: `node:sqlite 不可用：${sqlite.error || '未知原因'}` };

  const notes = [];
  const imported = { jobs: 0, runs: 0 };
  const home = hermesHome();

  try {
    /* --- jobs.json ------------------------------------------------- */
    const jobsFile = hermesFile('cron', 'jobs.json');
    let skipped = 0;
    for (const raw of readJobsJson(jobsFile, notes)) {
      const original = pick(raw, ['id', 'job_id', 'jobId', 'key', 'name']);
      if (!original) {
        skipped += 1;
        continue;
      }
      const schedule = pick(raw, ['schedule', 'cron', 'schedule_expr', 'scheduleExpr']);
      if (!schedule) {
        notes.push(`跳过任务 ${original}：没有排期字段`);
        skipped += 1;
        continue;
      }
      const parsed = parseSchedule(schedule);
      if (!parsed.ok) notes.push(`任务 ${original} 的排期看不懂：${schedule}`);

      const jobId = `hermes:${original}`;
      if (get('SELECT id FROM cron_jobs WHERE id = ? OR external_id = ?', jobId, jobId)) continue;

      const prompt = pick(raw, ['prompt', 'message', 'task']);
      const deliver = pick(raw, ['deliver', 'deliver_to', 'deliverTo']);
      const name = pick(raw, ['name', 'title']) || original;
      const disabled =
        raw.enabled === false ||
        raw.enabled === 0 ||
        raw.enabled === '0' ||
        raw.enabled === 'false' ||
        raw.paused === true;
      const enabled = disabled ? 0 : 1;
      const createdAt = toIso(raw.created_at ?? raw.createdAt) || now();
      const nextAt = enabled ? toIso(raw.next_run_at ?? raw.nextRunAt) || nextRun(schedule) : null;

      dbRun(
        `INSERT INTO cron_jobs(id, name, schedule, prompt, deliver, enabled, created_at, last_run_at, next_run_at, run_count, last_status, last_error, source, external_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', 'hermes', ?)
         ON CONFLICT(id) DO NOTHING`,
        jobId,
        name,
        schedule,
        prompt,
        deliver,
        enabled,
        createdAt,
        toIso(raw.last_run_at ?? raw.lastRunAt),
        nextAt,
        jobId,
      );
      imported.jobs += 1;
    }
    if (skipped) notes.push(`有 ${skipped} 个任务缺少 id 或排期，已跳过`);

    /* --- executions.db -------------------------------------------- */
    const execDb = hermesFile('cron', 'executions.db');
    if (!exists(execDb)) {
      notes.push(`没有找到 ${execDb}`);
    } else {
      let handle = null;
      try {
        handle = openReadOnly(execDb);
        if (!hasTable(handle, 'executions')) {
          notes.push('executions.db 里没有 executions 表');
        } else {
          const rows = q(handle, 'SELECT * FROM executions');
          let orphan = 0;
          for (const row of rows) {
            const rawJob = pick(row, ['job_id', 'jobId', 'job']);
            if (!rawJob) continue;
            const jobId = `hermes:${rawJob}`;
            if (!get('SELECT id FROM cron_jobs WHERE id = ? OR external_id = ?', jobId, jobId)) {
              orphan += 1;
              continue;
            }
            const started = toIso(row.started_at ?? row.startedAt ?? row.started) || now();
            const ended = toIso(row.finished_at ?? row.endedAt ?? row.finished ?? row.ended_at);
            const externalId = `hermes:${row.id !== undefined && row.id !== null ? String(row.id) : `${rawJob}:${started}`}`;
            if (get('SELECT id FROM cron_runs WHERE external_id = ?', externalId)) continue;
            const output = [
              row.error ? `错误：${row.error}` : '',
              row.delivery_outcome ? `投递：${row.delivery_outcome}` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            dbRun(
              `INSERT INTO cron_runs(job_id, started_at, ended_at, status, output, external_id)
               VALUES(?, ?, ?, ?, ?, ?)`,
              jobId,
              started,
              ended,
              String(row.status ?? row.state ?? 'done'),
              clip(output, 400),
              externalId,
            );
            imported.runs += 1;
          }
          if (orphan) notes.push(`有 ${orphan} 条执行记录对应的任务不在库里，已跳过`);
        }
      } catch (error) {
        notes.push(`读取 executions.db 失败：${msg(error)}`);
      } finally {
        closeQuietly(handle);
      }
    }

    markImported('cron', { jobs: imported.jobs, runs: imported.runs, notes, home });
    return { ok: true, imported, notes };
  } catch (error) {
    return { ok: false, error: msg(error), imported, notes };
  }
}

/* ------------------------------------------------------------------ actions */

export const ACTIONS = {
  'native.cron.list': {
    module: 'cron',
    label: '定时任务',
    kind: 'read',
    fields: [],
    run: wrap(async () => {
      const rows = all('SELECT * FROM cron_jobs ORDER BY created_at DESC');
      const out = rows.map((row) => {
        const shaped = toRow(row);
        if (!shaped.next_run_at && shaped.enabled) {
          const computed = nextRun(row.schedule);
          if (computed) {
            dbRun('UPDATE cron_jobs SET next_run_at = ? WHERE id = ?', computed, row.id);
            shaped.next_run_at = computed;
          }
        }
        return shaped;
      });
      return okTable(out);
    }),
  },

  'native.cron.create': {
    module: 'cron',
    label: '新建定时任务',
    kind: 'write',
    fields: [
      { key: 'name', type: 'text', label: '名称', placeholder: '每日晨报' },
      { key: 'schedule', type: 'text', label: '排期', required: true, placeholder: '30m / daily 09:00 / 0 9 * * 1-5' },
      { key: 'prompt', type: 'long', label: '提示词', required: true, placeholder: '汇总昨天未完成的看板任务' },
      { key: 'deliver', type: 'text', label: '投递目标（可空）', placeholder: 'telegram' },
    ],
    run: wrap(async (input) => {
      const schedule = text(input.schedule, 80);
      if (!schedule) return fail('排期不能为空（例如 30m / daily 09:00 / 0 9 * * *）');
      const prompt = text(input.prompt, 4000);
      if (!prompt) return fail('提示词不能为空');
      const parsed = parseSchedule(schedule);
      if (!parsed.ok) return fail(parsed.error);

      const jobId = newId('job');
      const createdAt = now();
      const nextAt = nextRun(parsed, new Date(createdAt));
      dbRun(
        `INSERT INTO cron_jobs(id, name, schedule, prompt, deliver, enabled, created_at, last_run_at, next_run_at, run_count, last_status, last_error, source, external_id)
         VALUES(?, ?, ?, ?, ?, 1, ?, NULL, ?, 0, '', '', 'native', NULL)`,
        jobId,
        text(input.name, 120),
        schedule,
        prompt,
        text(input.deliver, 120),
        createdAt,
        nextAt,
      );
      return okJson(toRow(findJob(jobId)));
    }),
  },

  'native.cron.run': {
    module: 'cron',
    label: '立即运行',
    kind: 'write',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    run: wrap(async (input) => {
      const job = findJob(input.jobId);
      if (!job) return fail(`没有这个任务：${text(input.jobId, 120) || '（空）'}`);
      const at = now();
      let runId = 0;
      tx(() => {
        const result = dbRun(
          `INSERT INTO cron_runs(job_id, started_at, ended_at, status, output)
           VALUES(?, ?, ?, 'manual', ?)`,
          job.id,
          at,
          at,
          '面板手动触发；原生模式不执行提示词',
        );
        runId = Number(result.lastInsertRowid || 0);
        dbRun(
          `UPDATE cron_jobs SET last_run_at = ?, run_count = run_count + 1, last_status = 'manual' WHERE id = ?`,
          at,
          job.id,
        );
      });
      return okJson({
        job: toRow(findJob(job.id)),
        run: { id: runId, job_id: job.id, started_at: at, status: 'manual' },
      });
    }),
  },

  'native.cron.toggle': {
    module: 'cron',
    label: '启用 / 暂停',
    kind: 'write',
    fields: [
      { key: 'jobId', type: 'text', label: '任务 ID', required: true },
      { key: 'enabled', type: 'bool', label: '启用', required: true },
    ],
    run: wrap(async (input) => {
      const job = findJob(input.jobId);
      if (!job) return fail(`没有这个任务：${text(input.jobId, 120) || '（空）'}`);
      const wanted =
        input.enabled === true || input.enabled === 1 || input.enabled === '1' || input.enabled === 'true';
      if (wanted) {
        const nextAt = nextRun(job.schedule);
        dbRun('UPDATE cron_jobs SET enabled = 1, next_run_at = ? WHERE id = ?', nextAt, job.id);
      } else {
        dbRun("UPDATE cron_jobs SET enabled = 0, next_run_at = NULL WHERE id = ?", job.id);
      }
      return okJson(toRow(findJob(job.id)));
    }),
  },

  'native.cron.remove': {
    module: 'cron',
    label: '删除任务',
    kind: 'danger',
    fields: [{ key: 'jobId', type: 'text', label: '任务 ID', required: true }],
    run: wrap(async (input) => {
      const job = findJob(input.jobId);
      if (!job) return fail(`没有这个任务：${text(input.jobId, 120) || '（空）'}`);
      let runs = 0;
      tx(() => {
        const result = dbRun('DELETE FROM cron_runs WHERE job_id = ?', job.id);
        runs = Number(result.changes || 0);
        dbRun('DELETE FROM cron_jobs WHERE id = ?', job.id);
      });
      return okJson({ removed: 1, runs, id: job.id });
    }),
  },

  'native.cron.runs': {
    module: 'cron',
    label: '运行记录',
    kind: 'read',
    fields: [
      { key: 'jobId', type: 'text', label: '任务 ID（可空=全部）' },
      { key: 'limit', type: 'number', label: '条数（1-500）', min: 1, max: 500 },
    ],
    run: wrap(async (input) => {
      const limit = clampInt(input.limit, 1, 500, 20);
      const jobId = text(input.jobId, 120);
      const rows = jobId
        ? all('SELECT * FROM cron_runs WHERE job_id = ? ORDER BY id DESC LIMIT ?', jobId, limit)
        : all('SELECT * FROM cron_runs ORDER BY id DESC LIMIT ?', limit);
      return okTable(
        rows.map((row) => ({
          id: Number(row.id),
          job_id: row.job_id,
          started_at: row.started_at || '',
          status: row.status || '',
          output: clip(row.output || '', 120),
        })),
      );
    }),
  },

  'native.cron.status': {
    module: 'cron',
    label: '调度概览',
    kind: 'read',
    fields: [],
    run: wrap(async () => {
      const at = now();
      const count = (where = '', ...params) =>
        Number(get(`SELECT COUNT(*) AS n FROM cron_jobs ${where}`, ...params)?.n || 0);
      const next = get(
        `SELECT id, next_run_at FROM cron_jobs
          WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <> ''
          ORDER BY next_run_at ASC LIMIT 1`,
      );
      return okJson({
        jobs: count(),
        enabled: count('WHERE enabled = 1'),
        due: count(
          "WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <> '' AND next_run_at <= ?",
          at,
        ),
        next: next ? { id: next.id, at: next.next_run_at } : null,
        scheduler: schedulerState(),
      });
    }),
  },
};
