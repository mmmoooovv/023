/**
 * Self-contained check for the whole Host half.
 *
 * Spawns a throwaway mihomo on an unused port with a minimal config, points the
 * plugin at it through env overrides, then exercises every path the panel uses:
 * snapshot, node switching, mode switching, delay probes, connection listing,
 * the log stream and the HTTP routes (including the action whitelist).
 *
 *   node test/probe.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const RUNTIME = path.join(ROOT, 'test', '.runtime');
const CORE = 'C:\\Program Files\\Clash Verge\\verge-mihomo.exe';

const MIXED = 17899;
const CONTROL = 17890;
const SECRET = 'test-secret';

const CONFIG = `mixed-port: ${MIXED}
allow-lan: false
mode: rule
log-level: info
ipv6: false
external-controller: 127.0.0.1:${CONTROL}
secret: ${SECRET}
dns:
  enable: false
proxies:
  - name: alpha
    type: ss
    server: 127.0.0.1
    port: 1
    cipher: aes-128-gcm
    password: x
  - name: beta
    type: ss
    server: 127.0.0.1
    port: 2
    cipher: aes-128-gcm
    password: x
proxy-groups:
  - name: Select
    type: select
    proxies:
      - alpha
      - beta
      - DIRECT
  - name: Auto
    type: url-test
    url: http://www.gstatic.com/generate_204
    interval: 300
    proxies:
      - alpha
      - beta
rules:
  - DOMAIN-SUFFIX,example.com,DIRECT
  - DOMAIN-KEYWORD,github,Select
  - MATCH,Select
`;

function log(step, detail) {
  const tail = detail === undefined ? '' : ' ' + JSON.stringify(detail);
  console.log(`[probe] ${step}${tail}`);
}

function fail(message) {
  console.error(`[probe] FAIL — ${message}`);
  process.exitCode = 1;
}

function assert(condition, message) {
  if (!condition) fail(message);
}

/**
 * Driving the kernel's /logs requires real proxied traffic: mihomo logs one
 * line per connection decision (and nothing for internal admin calls). Speak a
 * minimal HTTP-proxy request straight at the mixed port.
 */
function proxyOnce(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write(`GET http://${host}/ HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    });
    socket.setTimeout(2500, () => socket.destroy());
    socket.on('error', () => resolve(''));
    socket.on('close', () => resolve(''));
    socket.on('data', () => {});
  });
}

async function waitFor(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${CONTROL}/version`, {
        headers: { authorization: `Bearer ${SECRET}` },
      });
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function main() {
  fs.rmSync(RUNTIME, { recursive: true, force: true });
  fs.mkdirSync(RUNTIME, { recursive: true });
  fs.writeFileSync(path.join(RUNTIME, 'config.yaml'), CONFIG, 'utf8');

  if (!fs.existsSync(CORE)) {
    fail(`找不到内核：${CORE}`);
    return;
  }

  const child = spawn(CORE, ['-d', RUNTIME, '-f', path.join(RUNTIME, 'config.yaml')], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const coreLog = [];
  child.stdout.on('data', (chunk) => coreLog.push(String(chunk)));
  child.stderr.on('data', (chunk) => coreLog.push(String(chunk)));

  const ready = await waitFor(20000);
  if (!ready) {
    fail(`内核 20 s 内没起来：${coreLog.join('').slice(-600)}`);
    child.kill();
    return;
  }
  log('内核已就绪', { control: CONTROL, mixed: MIXED });

  process.env.DSH_CLASHBOARD_CONTROLLER = `127.0.0.1:${CONTROL}`;
  process.env.DSH_CLASHBOARD_SECRET = SECRET;

  const controller = await import('../lib/controller.js');
  const verge = await import('../lib/verge.js');

  const snap = await controller.snapshot();
  assert(snap.engine.reachable, `控制器不可达：${snap.engine.error}`);
  log('snapshot.engine', { version: snap.engine.version, ms: snap.engine.ms });
  assert(snap.proxies.groups.length >= 2, '没有读到代理组');
  assert(snap.rules.count === 3, `规则条数应为 3，实际 ${snap.rules.count}`);
  assert(snap.mode === 'rule', `模式应为 rule，实际 ${snap.mode}`);
  log('snapshot.proxies', snap.proxies.groups.map((group) => `${group.name}(${group.type})->${group.now}`));
  log('snapshot.rules', snap.rules.rows.map((rule) => `${rule.type},${rule.payload}=>${rule.proxy}`));
  log('snapshot.runtime', snap.runtime);

  const select = await controller.selectNode('Select', 'beta');
  assert(select.ok, `切节点失败：${select.error}`);
  const afterSelect = await controller.snapshot();
  const group = afterSelect.proxies.groups.find((item) => item.name === 'Select');
  assert(group.now === 'beta', `切换后当前节点应为 beta，实际 ${group.now}`);
  log('selectNode', { now: group.now });

  const badMode = await controller.setMode('nonsense');
  assert(!badMode.ok, '未知模式应被拒绝');
  const mode = await controller.setMode('global');
  assert(mode.ok, `切模式失败：${mode.error}`);
  const afterMode = await controller.snapshot();
  assert(afterMode.mode === 'global', `模式应为 global，实际 ${afterMode.mode}`);
  await controller.setMode('rule');
  log('setMode', { ok: mode.ok, mode: afterMode.mode });

  // The fake ss nodes cannot connect, so their probe must fail cleanly...
  const fake = await controller.nodeDelay('alpha');
  assert(fake.ok === false || fake.delay === 0, '假节点测速应当报错或判超时');
  log('nodeDelay(alpha) 预期失败', fake);
  // ...while a real outbound (DIRECT) must answer with a number.
  const delay = await controller.nodeDelay('DIRECT');
  assert(delay.ok && typeof delay.delay === 'number', `DIRECT 测速异常：${JSON.stringify(delay)}`);
  log('nodeDelay(DIRECT)', delay);

  const groupDelays = await controller.groupDelay('Select');
  assert(groupDelays.ok, `组测速失败：${groupDelays.error}`);
  log('groupDelay(Select)', Object.keys(groupDelays.delays || {}));

  const closed = await controller.closeAllConnections();
  assert(closed.ok, `清空连接失败：${closed.error}`);
  log('closeAllConnections', closed);

  const firstLogs = controller.logState(0);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await proxyOnce(MIXED, 'example.com');
  await proxyOnce(MIXED, 'github.com');
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const secondLogs = controller.logState(firstLogs.seq);
  log('logs', { seq: secondLogs.seq, connected: secondLogs.connected, sample: (secondLogs.lines[0] || {}).msg?.slice(0, 60) });
  assert(secondLogs.connected, '日志流没有建立');
  assert(secondLogs.seq > 0, '切换模式后仍没有日志行');

  const state = verge.readVergeState();
  assert(state.home.includes('clash-verge'), `Verge 目录识别异常：${state.home}`);
  assert(state.profiles.items.length > 0, '没有读到订阅项');
  log('verge.state', {
    home: state.home,
    externalController: state.flags.externalController,
    profiles: state.profiles.items.length,
    current: state.profiles.current,
  });

  const quoted = await controller.call(`/proxies/${encodeURIComponent('Select')}`);
  assert(quoted.ok, 'URL 编码路径失败');
  log('urlEncodedPath', { status: quoted.status });

  const routes = [];
  const fakeCtx = {
    webServer: {
      register(entry) {
        routes.push(entry);
        return () => {};
      },
      getOrigin: () => 'http://127.0.0.1:4010',
    },
    effect(factory) {
      const cleanup = factory();
      if (typeof cleanup === 'function') routes.push({ kind: 'cleanup', handler: cleanup });
    },
  };
  const plugin = await import('../index.js');
  plugin.apply(fakeCtx);
  const api = routes.find((entry) => entry.kind === 'prefix');
  assert(api && api.path === '/dsh-clashboard', '没有注册 /dsh-clashboard 路由');

  const server = http.createServer((request, response) => api.handler(request, response));
  await new Promise((resolve) => server.listen(4010, '127.0.0.1', resolve));

  const ask = async (urlPath, init) => {
    const response = await fetch(`http://127.0.0.1:4010${urlPath}`, init);
    return response.json();
  };

  const viaRoute = await ask('/dsh-clashboard/api/snapshot');
  assert(viaRoute.ok === true, '路由快照失败');
  assert(viaRoute.engine.reachable === true, '路由层拿不到内核');
  log('route /snapshot', { groups: viaRoute.proxies.groups.length, rules: viaRoute.rules.count });

  const action = await ask('/dsh-clashboard/api/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'select', group: 'Select', name: 'alpha' }),
  });
  assert(action.ok === true, `路由动作失败：${action.error}`);
  log('route /action select', action);

  const rejected = await ask('/dsh-clashboard/api/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'rm -rf' }),
  });
  assert(rejected.ok === false, '未知动作应被拒绝');
  log('route /action rejected', rejected);

  const logs = await ask('/dsh-clashboard/api/logs?since=0');
  assert(logs.ok === true && typeof logs.seq === 'number', '日志路由失败');
  log('route /logs', { seq: logs.seq, lines: logs.lines.length });

  server.close();
  child.kill();
  await new Promise((resolve) => setTimeout(resolve, 400));
  fs.rmSync(RUNTIME, { recursive: true, force: true });

  if (!process.exitCode) console.log('\n[probe] 全部通过');
}

main().catch((error) => {
  fail(String((error && error.stack) || error));
});
