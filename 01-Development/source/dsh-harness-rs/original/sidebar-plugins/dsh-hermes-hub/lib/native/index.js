/**
 * dsh-hermes-hub — native module registry.
 *
 * These modules own their data (`~/.dsh/storages/dsh-hermes-hub/hub.db`) instead
 * of shelling out to hermes.exe. `importFromHermes()` is the only place that
 * reads Hermes' own files, and it runs once per module.
 *
 * The registry is deliberately tolerant: a module that fails to load is
 * reported in `errors` and the rest keep working, so a broken deploy never
 * takes the whole panel down.
 */
import { sqlite, stats, importedAt, getMeta } from './db.js';
import * as kanban from './kanban.js';
import * as cron from './cron.js';
import * as sessions from './sessions.js';
import * as skills from './skills.js';
import * as system from './system.js';
import * as codexDb from './codex-db.js';

const LOADERS = {
  kanban: () => kanban,
  cron: () => cron,
  sessions: () => sessions,
  skills: () => skills,
  system: () => system,
  'codex-db': () => codexDb,
};

const CACHE = new Map();
const errors = [];

function moduleOf(name) {
  if (CACHE.has(name)) return CACHE.get(name);
  try {
    const impl = LOADERS[name]?.();
    if (!impl) throw new Error(`未知模块：${name}`);
    CACHE.set(name, impl);
    return impl;
  } catch (error) {
    errors.push({ module: name, error: String(error?.message ?? error) });
    return null;
  }
}

export const MODULES = Object.keys(LOADERS);

/** Flat action catalog for the panel (same shape as the Hermes bridge one). */
export function catalog() {
  const actions = [];
  for (const name of MODULES) {
    const impl = moduleOf(name);
    if (!impl?.ACTIONS) continue;
    for (const [id, action] of Object.entries(impl.ACTIONS)) {
      actions.push({
        id,
        module: action.module || name,
        label: action.label,
        kind: action.kind || 'read',
        fields: action.fields || [],
        backend: 'native',
      });
    }
  }
  return { modules: MODULES, actions, errors };
}

/** Same required-field rule the bridge uses, so the UI behaves identically. */
function validate(action, input) {
  for (const field of action.fields || []) {
    if (!field.required) continue;
    const value = input?.[field.key];
    if (value === undefined || value === null || String(value).trim() === '') {
      return `「${field.label}」不能为空`;
    }
  }
  return '';
}

export async function runNative(actionId, input = {}) {
  const started = Date.now();
  for (const name of MODULES) {
    const impl = moduleOf(name);
    // hasOwn：别让 "constructor" 这类原型键命中并抛 TypeError
    if (!impl?.ACTIONS || !Object.hasOwn(impl.ACTIONS, actionId)) continue;
    const action = impl.ACTIONS[actionId];
    const problem = validate(action, input);
    if (problem) return { ok: false, action: actionId, backend: 'native', error: problem, ms: Date.now() - started };
    try {
      const result = (await action.run(input || {})) || {};
      return {
        ...result,
        ok: result.ok !== false,
        action: actionId,
        module: action.module || name,
        label: action.label,
        kind: action.kind || 'read',
        backend: 'native',
        ms: Date.now() - started,
        rows: result.rows ?? (Array.isArray(result.json) ? result.json.length : undefined),
      };
    } catch (error) {
      return { ok: false, action: actionId, module: name, backend: 'native', error: String(error?.message ?? error), ms: Date.now() - started };
    }
  }
  return { ok: false, action: actionId, backend: 'native', error: `未知的本地动作：${actionId}` };
}

/** One import run: `all`, or a single module name. */
export async function importNative(which = 'all') {
  const started = Date.now();
  const names = which === 'all' ? MODULES.filter((name) => name !== 'codex-db' && name !== 'system') : [which];
  const results = [];
  for (const name of names) {
    const impl = moduleOf(name);
    if (!impl?.importFromHermes) {
      results.push({ module: name, ok: false, error: '这个模块没有导入器' });
      continue;
    }
    try {
      const result = await impl.importFromHermes();
      // 各模块的计数字段命名不完全一致，统一成 imported 给面板显示。
      const imported = result.imported ?? {
        count: result.count ?? result.added ?? result.found ?? 0,
      };
      results.push({ module: name, ok: true, ...result, imported });
    } catch (error) {
      results.push({ module: name, ok: false, error: String(error?.message ?? error) });
    }
  }
  // system 的导入是白名单，单独跑一次也不贵；放到 all 里一起做。
  if (which === 'all') {
    try {
      const result = await system.importFromHermes();
      const imported = result.imported ?? { count: result.count ?? 0 };
      results.push({ module: 'system', ok: true, ...result, imported });
    } catch (error) {
      results.push({ module: 'system', ok: false, error: String(error?.message ?? error) });
    }
  }
  return { ok: true, which, ms: Date.now() - started, results };
}

export function nativeStats() {
  const base = stats();
  const imported = {};
  for (const name of MODULES) imported[name] = importedAt(name);
  return { ...base, imported, sqlite: { ok: sqlite.ok, error: sqlite.error }, modules: MODULES, errors };
}

/* ------------------------------------------------------------- scheduler */

let schedulerStarted = false;

/**
 * The cron scheduler only needs to exist while the host is alive; the panel
 * records due runs itself. `onFire` is where a future executor would hook in.
 */
export function startScheduler(options = {}) {
  if (schedulerStarted) return cron.schedulerState?.() ?? { running: true };
  const impl = moduleOf('cron');
  if (!impl?.startScheduler) return { running: false, reason: 'cron 模块不可用' };
  // 先确保没有上一轮遗留的 timer（热重载时模块级状态可能是新的）。
  try {
    impl.stopScheduler?.();
  } catch {
    /* nothing to stop */
  }
  const intervalMs = Number(getMeta('settings', {})?.schedulerIntervalMs) || options.intervalMs || 30000;
  impl.startScheduler({ intervalMs, ...options });
  schedulerStarted = true;
  return impl.schedulerState?.() ?? { running: true };
}

export function stopScheduler() {
  if (!schedulerStarted) return;
  try {
    cron.stopScheduler?.();
  } catch {
    /* already stopped */
  }
  schedulerStarted = false;
}
