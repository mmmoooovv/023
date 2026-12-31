/**
 * The panel's own mihomo kernel.
 *
 * This is what removes the "go open Clash Verge first" requirement: the plugin
 * spawns a kernel it owns, in its own `run/` directory, on its own ports, from
 * its own config built out of the subscription the user imported in the panel.
 * Nothing else has to be installed or running.
 *
 * Deliberate safety choices, so a panel-embedded kernel cannot fight the user's
 * real proxy setup:
 *   - `tun` forced off (never touches the routing table)
 *   - `dns` forced off (no separate resolver listener)
 *   - system proxy never written (that stays a client-side decision)
 *   - separate `-d` dir, separate ports, only ever kills the pid it recorded
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const STATE = 'engine.json';
const CONFIG = 'config.yaml';
const LOG = 'core.log';
const LOG_LIMIT = 2 * 1024 * 1024;
const RING = 400;
const DEFAULT_MIXED = 7899;
const DEFAULT_CONTROL = 9099;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function exists(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

function freePort(preferred, span = 12) {
  return new Promise((resolve) => {
    let port = Number(preferred) || DEFAULT_MIXED;
    let attempts = 0;
    const attempt = () => {
      const server = net.createServer();
      server.unref();
      server.on('error', () => {
        attempts += 1;
        if (attempts >= span) {
          // Give up on the preferred range and let the OS pick anything free.
          const any = net.createServer();
          any.unref();
          any.listen(0, '127.0.0.1', () => {
            const picked = any.address().port;
            any.close(() => resolve(picked));
          });
          return;
        }
        port += 1;
        attempt();
      });
      server.listen(port, '127.0.0.1', () => {
        server.close(() => resolve(port));
      });
    };
    attempt();
  });
}

/** Top-level keys the manager owns; anything else in the subscription survives. */
const OWNED = /^(tun|dns|external-controller-pipe|external-controller|mixed-port|socks-port|port|secret|log-level|allow-lan|ipv6|profile)\s*:/;
const TOP_LEVEL = /^[A-Za-z0-9_."'-]+\s*:/;

function buildConfig(text, opts) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let droppingBlock = false;
  for (const line of lines) {
    const isTop = TOP_LEVEL.test(line);
    if (droppingBlock && !isTop) continue;
    droppingBlock = false;
    if (OWNED.test(line)) {
      // `tun:` and `dns:` are blocks — drop their indented bodies too.
      droppingBlock = /^(tun|dns)\s*:/.test(line);
      continue;
    }
    out.push(line);
  }
  if (!/(^|\n)\s*mode\s*:/.test(out.join('\n'))) out.push('mode: rule');
  out.push(
    '',
    `mixed-port: ${opts.mixedPort}`,
    'allow-lan: false',
    `ipv6: ${opts.ipv6 ? 'true' : 'false'}`,
    `log-level: ${opts.logLevel}`,
    `external-controller: 127.0.0.1:${opts.controllerPort}`,
    `secret: ${opts.secret}`,
    'profile:',
    '  store-selected: true',
    'tun:',
    '  enable: false',
    'dns:',
    '  enable: false'
  );
  return out.join('\n');
}

export function createEngine({ dir, profiles, root }) {
  // `root` is the plugin directory (where runtime/ lives); `dir` is the data dir.
  const pluginRoot = root || path.join(dir, '..');
  const statePath = path.join(dir, STATE);
  const configPath = path.join(dir, CONFIG);
  const logPath = path.join(dir, LOG);

  const ring = [];
  let child = null;
  let startedAt = 0;
  let lastExit = null;
  let version = '';

  const state = () =>
    readJson(statePath, {
      mixedPort: DEFAULT_MIXED,
      controllerPort: DEFAULT_CONTROL,
      secret: '',
      logLevel: 'info',
      ipv6: false,
    });

  const saveState = (patch) => {
    const next = { ...state(), ...patch };
    fs.mkdirSync(dir, { recursive: true });
    writeJson(statePath, next);
    return next;
  };

  function pushLog(stream, chunk) {
    const text = String(chunk || '');
    if (!text) return;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      ring.push({ at: Date.now(), stream, line });
      if (ring.length > RING) ring.splice(0, ring.length - RING);
    }
    try {
      fs.appendFileSync(logPath, text, 'utf8');
      const size = fs.statSync(logPath).size;
      if (size > LOG_LIMIT) {
        const keep = fs.readFileSync(logPath, 'utf8').slice(-Math.floor(LOG_LIMIT / 2));
        fs.writeFileSync(logPath, keep, 'utf8');
      }
    } catch {
      /* a log write must never break the kernel */
    }
  }

  /** Binary search: explicit env → bundled copy → Clash Verge install → PATH. */
  function binary() {
    const candidates = [];
    if (process.env.DSH_CLASHBOARD_CORE) candidates.push([process.env.DSH_CLASHBOARD_CORE, 'env']);
    candidates.push([path.join(pluginRoot, 'runtime', process.platform === 'win32' ? 'mihomo.exe' : 'mihomo'), 'bundled']);
    if (process.platform === 'win32') {
      candidates.push(['C:\\Program Files\\Clash Verge\\verge-mihomo.exe', 'clash-verge']);
      candidates.push(['C:\\Program Files (x86)\\Clash Verge\\verge-mihomo.exe', 'clash-verge']);
      const local = process.env.LOCALAPPDATA;
      if (local) candidates.push([path.join(local, 'Programs', 'Clash Verge', 'verge-mihomo.exe'), 'clash-verge']);
    } else {
      candidates.push(['/usr/local/bin/mihomo', 'path']);
      candidates.push(['/opt/homebrew/bin/mihomo', 'path']);
      candidates.push(['/usr/bin/mihomo', 'path']);
    }
    for (const [target, source] of candidates) {
      if (target && exists(target)) return { path: target, source };
    }
    return { path: '', source: 'missing' };
  }

  function alive() {
    if (!child) return false;
    try {
      process.kill(child.pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  function status() {
    const found = binary();
    const current = state();
    const configured = Boolean(profiles.activeText());
    return {
      available: Boolean(found.path) && configured,
      binary: found.path,
      source: found.source,
      hasBinary: Boolean(found.path),
      hasProfile: configured,
      running: alive(),
      pid: child && alive() ? child.pid : 0,
      version,
      ports: { mixed: current.mixedPort, controller: current.controllerPort },
      settings: { logLevel: current.logLevel, ipv6: Boolean(current.ipv6) },
      uptimeMs: startedAt && alive() ? Date.now() - startedAt : 0,
      error: lastExit ? lastExit.error : '',
      wasRunning: Boolean(state().wasRunning),
      logTail: ring.slice(-40).map((entry) => entry.line),
    };
  }

  function target() {
    if (!alive()) return null;
    const current = state();
    return { host: `127.0.0.1:${current.controllerPort}`, secret: current.secret, source: 'builtin' };
  }

  async function ready(deadlineMs = 25000) {
    const current = state();
    const until = Date.now() + deadlineMs;
    while (Date.now() < until) {
      if (!alive()) return false;
      try {
        const response = await fetch(`http://127.0.0.1:${current.controllerPort}/version`, {
          headers: current.secret ? { authorization: `Bearer ${current.secret}` } : {},
        });
        if (response.ok) {
          const json = await response.json().catch(() => ({}));
          version = String(json.version || '');
          return true;
        }
      } catch {
        /* not listening yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return false;
  }

  async function stop() {
    if (!child) return { ok: true, stopped: false };
    const victim = child;
    child = null;
    startedAt = 0;
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve({ ok, stopped: true });
      };
      victim.once('exit', () => {
        saveState({ wasRunning: false });
        done(true);
      });
      try {
        victim.kill();
      } catch {
        done(true);
        return;
      }
      setTimeout(() => {
        try {
          if (process.platform === 'win32') {
            spawn('taskkill', ['/pid', String(victim.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          } else {
            process.kill(victim.pid, 'SIGKILL');
          }
        } catch {
          /* already gone */
        }
        done(true);
      }, 4000);
    });
  }

  async function start() {
    if (alive()) return { ok: true, already: true, status: status() };
    const found = binary();
    if (!found.path) return { ok: false, error: '找不到内核二进制（verge-mihomo / mihomo）' };

    const text = profiles.activeText();
    if (!text) return { ok: false, error: '还没有可用订阅：先在「订阅」页导入一份 Clash 配置' };

    const current = state();
    const mixedPort = await freePort(current.mixedPort, 12);
    const controllerPort = await freePort(current.controllerPort, 12);
    const secret = current.secret || (await import('node:crypto')).randomBytes(16).toString('hex');
    const next = saveState({ mixedPort, controllerPort, secret });

    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      configPath,
      buildConfig(text, {
        mixedPort: next.mixedPort,
        controllerPort: next.controllerPort,
        secret: next.secret,
        logLevel: next.logLevel || 'info',
        ipv6: Boolean(next.ipv6),
      }),
      'utf8'
    );

    lastExit = null;
    version = '';
    const proc = spawn(found.path, ['-d', dir, '-f', configPath], {
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child = proc;
    startedAt = Date.now();
    proc.stdout.on('data', (chunk) => pushLog('stdout', chunk));
    proc.stderr.on('data', (chunk) => pushLog('stderr', chunk));
    proc.on('exit', (code, signal) => {
      const wasCurrent = child === proc;
      if (wasCurrent) {
        child = null;
        startedAt = 0;
      }
      lastExit = { at: Date.now(), code, signal, error: `内核退出（code ${code}${signal ? ', ' + signal : ''}）` };
    });
    proc.on('error', (error) => {
      lastExit = { at: Date.now(), error: String((error && error.message) || error) };
      if (child === proc) {
        child = null;
        startedAt = 0;
      }
    });

    const ok = await ready();
    if (!ok) {
      const tail = ring.slice(-12).map((entry) => entry.line).join('\n');
      await stop();
      return { ok: false, error: `内核 25 秒内没有就绪${tail ? '\n' + tail : ''}` };
    }
    saveState({ wasRunning: true });
    return { ok: true, status: status() };
  }

  async function restart() {
    await stop();
    return start();
  }

  function settings(patch) {
    const allowed = {};
    if (patch.logLevel && /^(debug|info|warning|error|silent)$/.test(patch.logLevel)) allowed.logLevel = patch.logLevel;
    if (typeof patch.ipv6 === 'boolean') allowed.ipv6 = patch.ipv6;
    if (Number.isFinite(Number(patch.mixedPort))) allowed.mixedPort = Number(patch.mixedPort);
    if (Number.isFinite(Number(patch.controllerPort))) allowed.controllerPort = Number(patch.controllerPort);
    return saveState(allowed);
  }

  return { status, start, stop, restart, target, settings, binary, buildConfig, paths: { dir, configPath, logPath, statePath } };
}
