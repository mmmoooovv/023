/**
 * @local/dsh-clashboard — Host half.
 *
 * Serves one small JSON API on its own route prefix; the browser half draws the
 * whole console from it. Everything the panel needs lives behind this module:
 * its own kernel, its own subscription store, and (optionally) Clash Verge's
 * files when the user prefers to attach to an already-running client.
 *
 *   GET  /dsh-clashboard/api/snapshot          everything but logs
 *   GET  /dsh-clashboard/api/logs?since=<seq>  incremental kernel log lines
 *   POST /dsh-clashboard/api/action            whitelisted actions only
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  closeAllConnections,
  closeConnection,
  groupDelay,
  invalidate,
  logState,
  nodeDelay,
  selectNode,
  setMode,
  setTargetResolver,
  shutdown,
  snapshot,
  warmLogs,
} from './lib/controller.js';
import { currentProfileText, enableExternalController, readVergeState, setCurrentProfile } from './lib/verge.js';
import { createProfiles } from './lib/profiles.js';
import { createEngine } from './lib/engine.js';
import { createSystem } from './lib/system.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTE = '/dsh-clashboard';
/** Everything the panel owns on disk: config, subscriptions, kernel logs. */
const RUN_DIR = process.env.DSH_CLASHBOARD_RUN || path.join(HERE, 'run');

const profiles = createProfiles({ dir: RUN_DIR });
const engine = createEngine({ dir: RUN_DIR, profiles, root: HERE });
const system = createSystem({ dir: RUN_DIR });

// The panel's own kernel wins over anything external while it is up.
setTargetResolver(() => engine.target());

function sendJson(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  });
  response.end(text);
}

function readBody(request) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        request.destroy();
        resolve({});
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve({});
      }
    });
    request.on('error', () => resolve({}));
  });
}

function openPath(target) {
  if (!target) return { ok: false, error: '路径不存在' };
  if (!fs.existsSync(target)) return { ok: false, error: `路径不存在：${target}` };
  const platform = process.platform;
  try {
    const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(command, [target], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { ok: true, target };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

/** Restart the kernel after a config change, but only if it was already up. */
async function applyConfigChange() {
  if (!engine.status().running) return { restarted: false };
  const result = await engine.restart();
  invalidate();
  return { restarted: Boolean(result.ok), error: result.error };
}

const ACTIONS = {
  async select(payload) {
    if (!payload.group || !payload.name) return { ok: false, error: '缺少 group / name' };
    return selectNode(payload.group, payload.name);
  },
  async delayNode(payload) {
    if (!payload.name) return { ok: false, error: '缺少 name' };
    return nodeDelay(payload.name);
  },
  async delayGroup(payload) {
    if (!payload.group) return { ok: false, error: '缺少 group' };
    return groupDelay(payload.group);
  },
  async mode(payload) {
    return setMode(payload.value);
  },
  async closeConnection(payload) {
    if (!payload.id) return { ok: false, error: '缺少连接 id' };
    return closeConnection(payload.id);
  },
  async closeAll() {
    return closeAllConnections();
  },

  /* ---- the panel's own kernel ---- */

  async engineStart() {
    const result = await engine.start();
    invalidate();
    if (result.ok) warmLogs();
    return result.ok
      ? { ok: true, note: `内核已启动，混合端口 ${result.status.ports.mixed}、控制器 ${result.status.ports.controller}` }
      : result;
  },
  async engineStop() {
    // Restore the OS proxy first: leaving it pointed at a dead port reads as
    // "no internet" to every app on the machine.
    await system.releaseIfOurs();
    const result = await engine.stop();
    invalidate();
    return result.ok ? { ok: true, note: '内核已停止' } : result;
  },
  async engineRestart() {
    const result = await engine.restart();
    invalidate();
    if (result.ok) warmLogs();
    return result.ok ? { ok: true, note: '内核已重启' } : result;
  },
  async systemProxy(payload) {
    const state = engine.status();
    if (payload.value) {
      if (!state.running) return { ok: false, error: '内核没在运行，开系统代理没有意义' };
      const result = await system.apply(state.ports.mixed);
      return result.ok
        ? { ok: true, note: `系统代理已指向 127.0.0.1:${state.ports.mixed}（停止内核时会自动还原）` }
        : result;
    }
    const result = await system.clear();
    return result.ok ? { ok: true, note: result.changed ? '系统代理已还原' : '系统代理本来就没被面板改过' } : result;
  },
  async engineSettings(payload) {
    engine.settings(payload || {});
    const applied = await applyConfigChange();
    return { ok: true, note: applied.restarted ? '设置已保存，内核已重启' : '设置已保存' };
  },

  /* ---- subscriptions, owned by the panel ---- */

  async profileAdd(payload) {
    const result = await profiles.addRemote(String(payload.url || '').trim(), payload.name);
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: `已导入「${result.name}」` + (applied.restarted ? '，内核已重启' : ''), id: result.id };
  },
  async profileImport(payload) {
    const result = profiles.addText(String(payload.text || ''), payload.name);
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: `已导入「${result.name}」` + (applied.restarted ? '，内核已重启' : ''), id: result.id };
  },
  async profileActivate(payload) {
    const result = profiles.activate(String(payload.id || ''));
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: `已切换到「${result.name}」` + (applied.restarted ? '，内核已重启' : '') };
  },
  async profileFromVerge() {
    const found = currentProfileText();
    if (!found.ok) return found;
    const result = profiles.addText(found.text, `${found.name}（来自 Verge）`);
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: `已复制「${found.name}」到面板订阅` + (applied.restarted ? '，内核已重启' : '') };
  },
  async profileRefresh(payload) {
    const result = await profiles.refresh(String(payload.id || ''));
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: '订阅已更新' + (applied.restarted ? '，内核已重启' : '') };
  },
  async profileRemove(payload) {
    const result = profiles.remove(String(payload.id || ''));
    if (!result.ok) return result;
    const applied = await applyConfigChange();
    return { ok: true, note: '订阅已删除' + (applied.restarted ? '，内核已重启' : '') };
  },

  /* ---- Clash Verge, still available as a second source ---- */

  async setCurrent(payload) {
    const result = setCurrentProfile(payload.uid);
    invalidate();
    return result.ok
      ? { ok: true, note: '已写 profiles.yaml。Clash Verge 运行中会在退出时覆盖该文件，建议重启 Verge 生效。' }
      : result;
  },
  async enableController() {
    const result = enableExternalController();
    invalidate();
    return result.ok
      ? { ok: true, note: '已开启 enable_external_controller。需要重启 Clash Verge 才会监听 HTTP 控制器。', backup: result.backup }
      : result;
  },
  async open(payload) {
    const state = readVergeState();
    const table = {
      run: RUN_DIR,
      home: state.home,
      profiles: state.files.profilesDir,
      logs: state.files.logsDir,
      app: state.files.appExe,
      core: state.files.coreExe,
    };
    return openPath(table[String(payload.which || '')] || '');
  },
};

async function handle(request, response) {
  const url = new URL(request.url || '/', 'http://127.0.0.1');
  const rest = url.pathname.slice(ROUTE.length) || '/';
  try {
    if (rest === '/api/snapshot') {
      const snap = await snapshot();
      snap.enginePanel = engine.status();
      snap.systemProxy = await system.status();
      snap.runDir = RUN_DIR;
      snap.profileList = profiles.list();
      snap.activeProfile = profiles.activeId();
      sendJson(response, 200, snap);
      return;
    }
    if (rest === '/api/logs') {
      sendJson(response, 200, { ok: true, ...logState(url.searchParams.get('since')) });
      return;
    }
    if (rest === '/api/refresh') {
      invalidate();
      sendJson(response, 200, { ok: true });
      return;
    }
    if (rest === '/api/action' && request.method === 'POST') {
      const payload = await readBody(request);
      const handler = ACTIONS[String(payload.action || '')];
      if (!handler) {
        sendJson(response, 400, { ok: false, error: `未知动作：${payload.action}` });
        return;
      }
      const result = await handler(payload);
      // Any accepted action can change what the next snapshot should say.
      invalidate();
      sendJson(response, 200, result);
      return;
    }
    sendJson(response, 404, { ok: false, error: `unknown route: ${rest}` });
  } catch (error) {
    sendJson(response, 500, { ok: false, error: String((error && error.message) || error) });
  }
}

export const inject = ['webServer'];

export function apply(ctx) {
  const server = ctx.webServer;
  if (!server || typeof server.register !== 'function') {
    console.warn('[dsh-clashboard] webServer unavailable; panel API not served');
    return;
  }

  // Bring the kernel back if the user had it running in a previous session.
  ctx.effect(() => {
    const state = engine.status();
    if (!state.running && system.ours()) void system.releaseIfOurs();
    if (state.wasRunning && state.hasProfile && state.hasBinary) {
      void engine.start().then((result) => {
        invalidate();
        if (result.ok) warmLogs();
      });
    }
    return () => {};
  });

  ctx.effect(() => {
    const disposeRoute = server.register({
      kind: 'prefix',
      path: ROUTE,
      handler: (request, response) => void handle(request, response),
    });
    return () => {
      disposeRoute();
      // A reloaded or removed plugin must not leave a kernel nobody owns, nor
      // the OS pointing at a port that just closed.
      void (async () => {
        await engine.stop();
        await system.releaseIfOurs();
      })();
      shutdown();
    };
  });
}
