/**
 * Talks to a running mihomo controller — the same API Clash Verge and FlClash
 * both drive, so one client serves either client's live state.
 *
 * Three things live here:
 *   - `call()`     one authenticated JSON request, always resolving
 *   - `sample()`   a 2 s ring of upload/download rates for the traffic chart
 *   - `logs()`     a chunked `/logs` stream folded into a bounded ring buffer
 *
 * Nothing writes to Clash Verge's files; that stays in lib/verge.js.
 */
import { readVergeState } from './verge.js';

const SAMPLE_MS = 2000;
const SAMPLE_KEEP = 150;
const LOG_KEEP = 400;
const CONN_KEEP = 300;
const RULE_KEEP = 800;
const CACHE_MS = 5000;

/**
 * Which controller to read. The plugin's own kernel wins when it is running —
 * that is the zero-external-dependency path. Clash Verge stays as a fallback for
 * people who already run it, and an env override exists for tests.
 */
let targetResolver = null;

export function setTargetResolver(fn) {
  targetResolver = typeof fn === 'function' ? fn : null;
  cache = { at: 0, value: null };
}

function config() {
  const state = readVergeState();
  const builtin = targetResolver ? targetResolver() : null;
  if (builtin) {
    return { host: builtin.host, secret: builtin.secret, source: 'builtin', verge: state };
  }
  const envHost = process.env.DSH_CLASHBOARD_CONTROLLER || '';
  const host = envHost || state.config.controller || '127.0.0.1:9097';
  const secret = process.env.DSH_CLASHBOARD_SECRET || state.config.secret || '';
  return {
    host,
    secret,
    source: envHost ? 'env' : state.config.controller ? 'verge' : 'default',
    verge: state,
  };
}

let cache = { at: 0, value: null };

function cached() {
  const now = Date.now();
  if (cache.value && now - cache.at < CACHE_MS) return cache.value;
  cache = { at: now, value: config() };
  return cache.value;
}

/** Force the next call to re-read Verge's files (after the user changes one). */
export function invalidate() {
  cache = { at: 0, value: null };
}

async function call(httpPath, options = {}) {
  const { host, secret } = cached();
  const url = `http://${host}${httpPath}`;
  const controller = new AbortController();
  const timeout = Number(options.timeoutMs) || 4000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const headers = { 'content-type': 'application/json' };
  if (secret) headers.authorization = `Bearer ${secret}`;
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text.slice(0, 400) };
      }
    }
    if (!response.ok) {
      return { ok: false, status: response.status, json, error: `${response.status} ${response.statusText || ''}`.trim() };
    }
    return { ok: true, status: response.status, json: json || {} };
  } catch (error) {
    const message = String((error && error.message) || error);
    const friendly = /abort/i.test(message) ? `${timeout} ms 内没有响应` : /ECONNREFUSED|fetch failed/i.test(message)
      ? '控制器未监听（Clash Verge 未运行，或未开启外部控制器）'
      : message;
    return { ok: false, status: 0, json: {}, error: friendly };
  } finally {
    clearTimeout(timer);
  }
}

const enc = (value) => encodeURIComponent(String(value == null ? '' : value));

export async function probe() {
  const started = Date.now();
  const result = await call('/version', { timeoutMs: 2500 });
  if (!result.ok) return { reachable: false, error: result.error, startedAt: started, target: cached().host };
  const json = result.json || {};
  return {
    reachable: true,
    version: String(json.version || ''),
    meta: Boolean(json.meta),
    target: cached().host,
    source: cached().source,
    ms: Date.now() - started,
    startedAt: started,
  };
}

/* ------------------------------------------------------------- collection */

const traffic = { samples: [], lastDown: null, lastUp: null, at: 0, timer: null, failures: 0 };

function startSampler() {
  if (traffic.timer) return;
  traffic.timer = setInterval(() => void tick(), SAMPLE_MS);
  if (typeof traffic.timer.unref === 'function') traffic.timer.unref();
}

async function tick() {
  const result = await call('/connections', { timeoutMs: 3000 });
  if (!result.ok) {
    traffic.failures += 1;
    if (traffic.failures >= 20) stopSampler();
    return;
  }
  traffic.failures = 0;
  const down = Number(result.json.downloadTotal) || 0;
  const up = Number(result.json.uploadTotal) || 0;
  const now = Date.now();
  const elapsed = traffic.at ? (now - traffic.at) / 1000 : 0;
  const downRate = traffic.lastDown == null || !elapsed ? 0 : Math.max(0, (down - traffic.lastDown) / elapsed);
  const upRate = traffic.lastUp == null || !elapsed ? 0 : Math.max(0, (up - traffic.lastUp) / elapsed);
  traffic.lastDown = down;
  traffic.lastUp = up;
  traffic.at = now;
  traffic.samples.push({ t: now, down: Math.round(downRate), up: Math.round(upRate), totalDown: down, totalUp: up });
  if (traffic.samples.length > SAMPLE_KEEP) traffic.samples.splice(0, traffic.samples.length - SAMPLE_KEEP);
}

function stopSampler() {
  if (!traffic.timer) return;
  clearInterval(traffic.timer);
  traffic.timer = null;
}

export function trafficState() {
  const last = traffic.samples[traffic.samples.length - 1];
  return {
    samples: traffic.samples.slice(-60),
    downRate: last ? last.down : 0,
    upRate: last ? last.up : 0,
    totalDown: last ? last.totalDown : 0,
    totalUp: last ? last.totalUp : 0,
  };
}

/* ------------------------------------------------------------------- logs */

const logRing = { seq: 0, lines: [], controller: null, timer: null, wanted: false, failures: 0 };

async function pump() {
  if (logRing.controller) return;
  const { host, secret } = cached();
  const controller = new AbortController();
  logRing.controller = controller;
  const headers = { accept: 'text/plain' };
  if (secret) headers.authorization = `Bearer ${secret}`;
  try {
    const response = await fetch(`http://${host}/logs?level=info`, { headers, signal: controller.signal });
    if (!response.ok || !response.body) throw new Error(`logs ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    logRing.failures = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n');
      buffer = parts.pop() || '';
      for (const part of parts) pushLog(part);
    }
  } catch {
    logRing.failures += 1;
  } finally {
    logRing.controller = null;
    if (logRing.wanted && logRing.failures < 10) {
      logRing.timer = setTimeout(() => void pump(), 3000);
      if (typeof logRing.timer.unref === 'function') logRing.timer.unref();
    }
  }
}

function pushLog(raw) {
  const text = String(raw || '').trim();
  if (!text) return;
  let entry = null;
  try {
    const json = JSON.parse(text);
    entry = { level: String(json.type || 'info'), msg: String(json.payload || '') };
  } catch {
    entry = { level: 'info', msg: text };
  }
  logRing.seq += 1;
  logRing.lines.push({ seq: logRing.seq, at: Date.now(), level: entry.level, msg: entry.msg });
  if (logRing.lines.length > LOG_KEEP) logRing.lines.splice(0, logRing.lines.length - LOG_KEEP);
}

/**
 * Start collecting kernel logs before anyone asks. The stream only carries
 * events that happen while it is open, so warming it at kernel start is what
 * makes the 日志 view show history instead of only future lines.
 */
export function warmLogs() {
  if (logRing.wanted) return;
  logRing.wanted = true;
  void pump();
}

export function logState(since) {
  const from = Number(since) || 0;
  if (!logRing.wanted) {
    logRing.wanted = true;
    void pump();
  }
  return {
    seq: logRing.seq,
    connected: Boolean(logRing.controller),
    failures: logRing.failures,
    lines: logRing.lines.filter((line) => line.seq > from),
  };
}

/* --------------------------------------------------------------- snapshot */

function shapeProxies(json) {
  const map = (json && json.proxies) || {};
  const nodes = {};
  const groups = [];
  for (const [name, raw] of Object.entries(map)) {
    const history = Array.isArray(raw.history) ? raw.history : [];
    const last = history[history.length - 1];
    const node = {
      name,
      type: String(raw.type || ''),
      udp: Boolean(raw.udp),
      alive: raw.alive !== false,
      delay: last && Number.isFinite(Number(last.delay)) ? Number(last.delay) : -1,
      at: last && last.time ? String(last.time) : '',
      hidden: Boolean(raw.hidden),
    };
    nodes[name] = node;
    if (Array.isArray(raw.all) && raw.all.length) {
      groups.push({ name, type: node.type, now: String(raw.now || ''), all: raw.all.map(String), icon: String(raw.icon || '') });
    }
  }
  return { groups, nodes };
}

function shapeConnections(json) {
  const list = Array.isArray(json.connections) ? json.connections : [];
  const rows = list.slice(0, CONN_KEEP).map((item) => {
    const meta = item.metadata || {};
    return {
      id: String(item.id || ''),
      host: String(meta.host || meta.destinationIP || ''),
      destination: `${meta.destinationIP || ''}${meta.destinationPort ? ':' + meta.destinationPort : ''}`,
      source: `${meta.sourceIP || ''}${meta.sourcePort ? ':' + meta.sourcePort : ''}`,
      network: String(meta.network || ''),
      type: String(meta.type || ''),
      process: String(meta.process || meta.processPath || ''),
      rule: String(item.rule || ''),
      rulePayload: String(item.rulePayload || ''),
      chains: Array.isArray(item.chains) ? item.chains.map(String) : [],
      upload: Number(item.upload) || 0,
      download: Number(item.download) || 0,
      start: String(item.start || ''),
    };
  });
  return {
    count: list.length,
    rows,
    downloadTotal: Number(json.downloadTotal) || 0,
    uploadTotal: Number(json.uploadTotal) || 0,
  };
}

function shapeRules(json) {
  const list = Array.isArray(json.rules) ? json.rules : [];
  return {
    count: list.length,
    rows: list.slice(0, RULE_KEEP).map((item) => ({
      type: String(item.type || ''),
      payload: String(item.payload || ''),
      proxy: String(item.proxy || ''),
    })),
  };
}

/** One call that gives the panel everything it draws outside of logs. */
export async function snapshot() {
  const state = readVergeState();
  startSampler();

  const engine = await probe();
  const out = {
    ok: true,
    at: Date.now(),
    target: engine.target,
    engine,
    verge: {
      home: state.home,
      files: state.files,
      present: state.present,
      config: state.config,
      flags: state.flags,
      profiles: state.profiles,
    },
    traffic: trafficState(),
    proxies: { groups: [], nodes: {} },
    connections: { count: 0, rows: [], downloadTotal: 0, uploadTotal: 0 },
    rules: { count: 0, rows: [] },
    mode: state.config.mode || '',
    errors: [],
  };

  if (!engine.reachable) {
    out.errors.push(engine.error);
    return out;
  }

  const [proxies, connections, rules, configs] = await Promise.all([
    call('/proxies'),
    call('/connections'),
    call('/rules'),
    call('/configs'),
  ]);

  if (proxies.ok) out.proxies = shapeProxies(proxies.json);
  else out.errors.push(`/proxies: ${proxies.error}`);

  if (connections.ok) {
    out.connections = shapeConnections(connections.json);
    const down = out.connections.downloadTotal;
    const up = out.connections.uploadTotal;
    out.traffic.totalDown = down || out.traffic.totalDown;
    out.traffic.totalUp = up || out.traffic.totalUp;
  } else out.errors.push(`/connections: ${connections.error}`);

  if (rules.ok) out.rules = shapeRules(rules.json);
  else out.errors.push(`/rules: ${rules.error}`);

  if (configs.ok) {
    const json = configs.json || {};
    out.mode = String(json.mode || out.mode);
    out.runtime = {
      mixedPort: Number(json['mixed-port']) || 0,
      socksPort: Number(json['socks-port']) || 0,
      httpPort: Number(json.port) || 0,
      tun: Boolean(json.tun && json.tun.enable),
      allowLan: Boolean(json['allow-lan']),
      ipv6: Boolean(json.ipv6),
      logLevel: String(json['log-level'] || ''),
    };
  }

  return out;
}

/* ---------------------------------------------------------------- actions */

export async function selectNode(group, name) {
  const result = await call(`/proxies/${enc(group)}`, { method: 'PUT', body: { name: String(name) } });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

export async function setMode(mode) {
  const value = String(mode || '');
  if (!['rule', 'global', 'direct'].includes(value)) return { ok: false, error: `未知模式：${value}` };
  const result = await call('/configs', { method: 'PATCH', body: { mode: value } });
  return result.ok ? { ok: true, mode: value } : { ok: false, error: result.error };
}

export async function nodeDelay(name) {
  const query = `?timeout=5000&url=${enc('http://www.gstatic.com/generate_204')}`;
  const result = await call(`/proxies/${enc(name)}/delay${query}`, { timeoutMs: 8000 });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, delay: Number(result.json.delay) || 0 };
}

export async function groupDelay(group) {
  const query = `?timeout=5000&url=${enc('http://www.gstatic.com/generate_204')}`;
  const result = await call(`/group/${enc(group)}/delay${query}`, { timeoutMs: 20000 });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, delays: result.json || {} };
}

export async function closeConnection(id) {
  const result = await call(`/connections/${enc(id)}`, { method: 'DELETE' });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

export async function closeAllConnections() {
  const result = await call('/connections', { method: 'DELETE' });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/** Drop the log stream and the sampler — used when the plugin unloads. */
export function shutdown() {
  logRing.wanted = false;
  if (logRing.timer) {
    clearTimeout(logRing.timer);
    logRing.timer = null;
  }
  if (logRing.controller) {
    try {
      logRing.controller.abort();
    } catch {
      /* already closed */
    }
    logRing.controller = null;
  }
  stopSampler();
}

export { call };
