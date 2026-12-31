/**
 * dsh-hermes-hub — Host half.
 *
 * Serves one JSON API on `/dsh-hermes-hub`, and nothing else: no DSH internal is
 * imported, no model tool is registered. The browser half is a normal slot
 * contribution, so this keeps working across harness upgrades.
 *
 *   GET  /api/modules                matrix + module cards + action catalog
 *   GET  /api/overview               fast snapshot (hermes version, codex config)
 *   GET  /api/hermes/stats           slower counts (kanban / cron / sessions / skills)
 *   POST /api/hermes/run             { action, input } → whitelisted CLI call
 *   GET  /api/codex/sessions         session index from ~/.codex/sessions
 *   GET  /api/codex/session          ?id= → transcript + token usage
 *   GET  /api/codex/config           parsed config.toml
 *   POST /api/codex/config           { key, value } → top-level write
 *   POST /api/codex/mcp              { op: toggle|add|remove, ... }
 *   GET  /api/codex/agents           ?cwd= → AGENTS.md chain
 *   GET  /api/codex/usage            ?days= → token aggregation
 *   GET  /api/codex/slash            slash catalog
 *   POST /api/codex/slash            { cmd, args, cwd }
 *   POST /api/codex/patch            { patch, cwd, dryRun }
 *   POST /api/codex/exec             { command, cwd, timeoutMs }
 *
 * Every read route is side-effect free. Every write route either writes inside
 * ~/.codex (with a timestamped backup first) or runs a command the user typed
 * into the panel, in a directory the user picked.
 */
import { readJsonBody, sendJson } from './lib/cli.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  actionCatalog,
  hermesBin,
  overview as hermesOverview,
  probe,
  runAction,
} from './lib/hermes.js';
import { CODEX_MODULES, HERMES_MODULES, MATRIX, SUMMARY } from './lib/matrix.js';
import {
  catalog as nativeCatalog,
  importNative,
  nativeStats,
  runNative,
  startScheduler,
  stopScheduler,
} from './lib/native/index.js';
import {
  APPROVAL_POLICIES,
  SANDBOX_MODES,
  SLASH_COMMANDS,
  addMcpServer,
  codexExec,
  codexHome,
  codexInfo,
  discoverAgents,
  rememberCodexBin,
  execCommand,
  listSessions,
  overview as codexOverview,
  readConfig,
  removeMcpServer,
  runPatch,
  sessionDetail,
  setConfigKey,
  setMcpEnabled,
  slashRun,
  usage,
  writeRawConfig,
} from './lib/codex.js';

export const name = 'dsh-hermes-hub';

/** The panel only needs the web server; without it there is nothing to serve. */
export const inject = ['webServer'];

const ROUTE = '/dsh-hermes-hub';

/**
 * One line per mount, written next to the harness logs. It is how you tell
 * "the bundle never loaded" apart from "the panel is empty": no line, no apply.
 */
function note(message) {
  try {
    const dir = path.join(os.homedir(), '.dsh', 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'dsh-hermes-hub.log'), `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch {
    /* logging must never break the plugin */
  }
}

export function apply(ctx) {
  const server = ctx?.webServer;
  if (!server || typeof server.register !== 'function') {
    note('apply skipped: webServer 不可用');
    ctx?.logger?.warn?.('[dsh-hermes-hub] webServer 不可用，面板 API 未挂载');
    return;
  }

  let probeCache = { at: 0, value: null };
  const getProbe = async () => {
    if (probeCache.value && Date.now() - probeCache.at < 60000) return probeCache.value;
    const value = await probe();
    probeCache = { at: Date.now(), value };
    return value;
  };

  const handle = async (request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    const route = url.pathname.startsWith(ROUTE) ? url.pathname.slice(ROUTE.length) || '/' : url.pathname;
    const method = (request.method || 'GET').toUpperCase();
    note(`${method} ${route}`);

    try {
      if (method === 'GET' && (route === '/' || route === '/api/modules')) {
        sendJson(response, 200, {
          ok: true,
          plugin: name,
          summary: SUMMARY,
          matrix: MATRIX,
          hermesModules: HERMES_MODULES,
          codexModules: CODEX_MODULES,
          actions: actionCatalog(),
          approvals: APPROVAL_POLICIES,
          sandboxes: SANDBOX_MODES,
        });
        return;
      }

      if (method === 'GET' && route === '/api/overview') {
        const [hermes, codex] = await Promise.all([getProbe(), codexOverview().catch((error) => ({ error: String(error?.message ?? error) }))]);
        sendJson(response, 200, {
          ok: true,
          hermes: { ...hermes, bin: hermesBin() },
          codex,
          home: codexHome(),
          summary: SUMMARY,
          now: new Date().toISOString(),
        });
        return;
      }

      if (method === 'GET' && route === '/api/hermes/stats') {
        const stats = await hermesOverview();
        sendJson(response, 200, { ok: true, ...stats });
        return;
      }

      /* ---- 独立存储（原生模块）：不经过 hermes.exe ---- */

      if (method === 'GET' && route === '/api/native') {
        sendJson(response, 200, { ok: true, ...nativeCatalog(), stats: nativeStats() });
        return;
      }

      if (method === 'GET' && route === '/api/native/stats') {
        sendJson(response, 200, { ok: true, ...nativeStats() });
        return;
      }

      if (method === 'POST' && route === '/api/native/run') {
        const body = await readJsonBody(request);
        if (!body?.action) {
          sendJson(response, 400, { ok: false, error: '缺少 action' });
          return;
        }
        sendJson(response, 200, await runNative(String(body.action), body.input || {}));
        return;
      }

      if (method === 'POST' && route === '/api/native/import') {
        const body = await readJsonBody(request);
        const result = await importNative(String(body?.module || 'all'));
        sendJson(response, 200, result);
        return;
      }

      if (method === 'POST' && route === '/api/hermes/run') {
        const body = await readJsonBody(request);
        if (!body) {
          sendJson(response, 400, { ok: false, error: '请求体不是合法 JSON' });
          return;
        }
        const result = await runAction(String(body.action || ''), body.input || {});
        sendJson(response, 200, result);
        return;
      }

      if (method === 'GET' && route === '/api/codex/sessions') {
        const limit = Number(url.searchParams.get('limit')) || 30;
        sendJson(response, 200, { ok: true, ...listSessions({ limit }) });
        return;
      }

      if (method === 'GET' && route === '/api/codex/session') {
        const id = url.searchParams.get('id') || '';
        sendJson(response, 200, { ok: true, ...sessionDetail(id) });
        return;
      }

      if (method === 'GET' && route === '/api/codex/config') {
        const config = await readConfig();
        sendJson(response, 200, { ok: true, ...config });
        return;
      }

      if (method === 'POST' && route === '/api/codex/config') {
        const body = await readJsonBody(request);
        if (typeof body?.raw === 'string') {
          const result = await writeRawConfig(body.raw);
          sendJson(response, 200, { ok: true, ...result });
          return;
        }
        if (!body?.key) {
          sendJson(response, 400, { ok: false, error: '缺少 key 或 raw' });
          return;
        }
        const result = await setConfigKey(String(body.key), body.value ?? '');
        sendJson(response, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && route === '/api/codex/mcp') {
        const body = await readJsonBody(request);
        const op = String(body?.op || '');
        if (op === 'toggle') {
          const result = await setMcpEnabled(String(body.name || ''), Boolean(body.enabled));
          sendJson(response, 200, { ok: true, ...result });
          return;
        }
        if (op === 'add') {
          const result = await addMcpServer({
            name: String(body.name || ''),
            command: String(body.command || ''),
            args: String(body.args || ''),
          });
          sendJson(response, 200, { ok: true, ...result });
          return;
        }
        if (op === 'remove') {
          const result = await removeMcpServer(String(body.name || ''));
          sendJson(response, 200, { ok: true, ...result });
          return;
        }
        sendJson(response, 400, { ok: false, error: `未知操作：${op}` });
        return;
      }

      if (method === 'GET' && route === '/api/codex/agents') {
        const cwd = url.searchParams.get('cwd') || '';
        sendJson(response, 200, { ok: true, ...discoverAgents(cwd) });
        return;
      }

      if (method === 'GET' && route === '/api/codex/usage') {
        const days = Number(url.searchParams.get('days')) || 30;
        sendJson(response, 200, { ok: true, ...usage({ days }) });
        return;
      }

      if (method === 'GET' && route === '/api/codex/slash') {
        sendJson(response, 200, { ok: true, commands: SLASH_COMMANDS });
        return;
      }

      if (method === 'GET' && route === '/api/codex/run-info') {
        const info = await codexInfo();
        sendJson(response, 200, { ok: true, ...info });
        return;
      }

      if (method === 'POST' && route === '/api/codex/run-info') {
        const body = await readJsonBody(request);
        const saved = rememberCodexBin(body?.bin || '');
        const info = await codexInfo();
        sendJson(response, 200, { ok: true, saved, ...info });
        return;
      }

      if (method === 'POST' && route === '/api/codex/run') {
        const body = await readJsonBody(request);
        const result = await codexExec({
          prompt: body?.prompt || '',
          cwd: body?.cwd || '',
          model: body?.model || '',
          sandbox: body?.sandbox || '',
        });
        sendJson(response, 200, result);
        return;
      }

      if (method === 'POST' && route === '/api/codex/slash') {
        const body = await readJsonBody(request);
        const result = await slashRun({
          cmd: String(body?.cmd || ''),
          args: String(body?.args || ''),
          cwd: body?.cwd ? String(body.cwd) : undefined,
        });
        sendJson(response, 200, { ok: result.ok !== false, ...result });
        return;
      }

      if (method === 'POST' && route === '/api/codex/patch') {
        const body = await readJsonBody(request);
        const result = runPatch({
          patch: body?.patch || '',
          cwd: body?.cwd || '',
          dryRun: Boolean(body?.dryRun),
        });
        sendJson(response, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && route === '/api/codex/exec') {
        const body = await readJsonBody(request);
        const result = await execCommand({
          command: body?.command || '',
          cwd: body?.cwd || '',
          timeoutMs: body?.timeoutMs,
        });
        sendJson(response, 200, { ok: result.ok !== false, ...result });
        return;
      }

      sendJson(response, 404, { ok: false, error: `未知路由：${method} ${route}` });
    } catch (error) {
      sendJson(response, 500, { ok: false, error: String(error?.message ?? error) });
    }
  };

  ctx.effect(() => {
    const dispose = server.register({ kind: 'prefix', path: ROUTE, handler: (request, response) => void handle(request, response) });
    note(`mounted ${ROUTE} (hermes=${hermesBin()}, node=${process.version})`);
    // 原生定时器的生命周期跟宿主一致：插件重载/退出就停，不会留下野进程。
    try {
      const state = startScheduler({});
      note(`scheduler ${state?.running === false ? 'idle' : 'started'}`);
    } catch (error) {
      note(`scheduler failed: ${String(error?.message ?? error)}`);
    }
    return () => {
      try {
        dispose();
      } catch {
        /* already gone */
      }
      try {
        stopScheduler();
      } catch {
        /* already stopped */
      }
      note(`unmounted ${ROUTE}`);
    };
  });

  ctx?.logger?.info?.(`[dsh-hermes-hub] API 已挂载：${ROUTE}（hermes = ${hermesBin()}）`);
}
