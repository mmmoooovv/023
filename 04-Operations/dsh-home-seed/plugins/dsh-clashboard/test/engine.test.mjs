/**
 * End-to-end check of the self-contained path: everything below runs against a
 * plugin-owned kernel in a throwaway data directory. Clash Verge is never
 * started, never queried, and its external controller is never touched.
 *
 *   node test/engine.test.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const RUNTIME = path.join(HERE, '.engine-runtime');

const SUBSCRIPTION = `mixed-port: 1
mode: rule
proxies:
  - {name: "东京 01", type: ss, server: 127.0.0.1, port: 1, cipher: aes-128-gcm, password: x}
  - {name: "洛杉矶 02", type: ss, server: 127.0.0.1, port: 2, cipher: aes-128-gcm, password: x}
  - {name: "新加坡 03", type: ss, server: 127.0.0.1, port: 3, cipher: aes-128-gcm, password: x}
proxy-groups:
  - name: Proxy
    type: select
    proxies: ["东京 01", "洛杉矶 02", "新加坡 03", DIRECT]
  - name: Auto
    type: url-test
    url: http://www.gstatic.com/generate_204
    interval: 300
    proxies: ["东京 01", "洛杉矶 02"]
rules:
  - DOMAIN-SUFFIX,github.com,Proxy
  - DOMAIN-KEYWORD,google,Auto
  - MATCH,Proxy
`;

const failures = [];
function check(condition, message) {
  if (condition) console.log(`  ok  ${message}`);
  else {
    failures.push(message);
    console.log(`  FAIL ${message}`);
  }
}

function proxyOnce(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write(`GET http://${host}/ HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
    });
    socket.setTimeout(2000, () => socket.destroy());
    socket.on('error', () => resolve());
    socket.on('close', () => resolve());
    socket.on('data', () => {});
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.rmSync(RUNTIME, { recursive: true, force: true });
fs.mkdirSync(RUNTIME, { recursive: true });
process.env.DSH_CLASHBOARD_RUN = RUNTIME;
// The bundled copy shipped by install.mjs; proves no external install is needed.
delete process.env.DSH_CLASHBOARD_CORE;
delete process.env.DSH_CLASHBOARD_CONTROLLER;
delete process.env.DSH_CLASHBOARD_SECRET;

const plugin = await import('../index.js');
const routes = [];
plugin.apply({
  webServer: {
    register(entry) {
      routes.push(entry);
      return () => {};
    },
    getOrigin: () => 'http://127.0.0.1:4011',
  },
  effect(factory) {
    const cleanup = factory();
    if (typeof cleanup === 'function') routes.push({ kind: 'cleanup', handler: cleanup });
  },
});

const api = routes.find((entry) => entry.kind === 'prefix');
const server = http.createServer((request, response) => api.handler(request, response));
await new Promise((resolve) => server.listen(4011, '127.0.0.1', resolve));

const get = async (urlPath) => (await fetch(`http://127.0.0.1:4011${urlPath}`)).json();
const act = async (body) =>
  (
    await fetch('http://127.0.0.1:4011/dsh-clashboard/api/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json();

console.log('\n[初始状态]');
let snap = await get('/dsh-clashboard/api/snapshot');
check(snap.enginePanel.hasBinary === true, `内置内核可用：${snap.enginePanel.binary}（${snap.enginePanel.source}）`);
check(snap.enginePanel.source === 'bundled', '内核来自插件自带的 runtime/，不依赖 Clash Verge 安装');
check(snap.enginePanel.hasProfile === false, '还没有订阅');
check(snap.enginePanel.running === false, '内核未运行');
check(snap.engine.reachable === false, '控制器不可达（符合预期）');

console.log('\n[可选：一键复制 Clash Verge 的当前订阅]');
const adopt = await act({ action: 'profileFromVerge' });
if (adopt.ok) {
  snap = await get('/dsh-clashboard/api/snapshot');
  check(snap.profileList.length === 1, `复制成功：${adopt.note}`);
  await act({ action: 'profileRemove', id: snap.profileList[0].id });
} else {
  console.log(`  skip 本机没有可复制的 Verge 订阅（${adopt.error}）——不影响面板自己的订阅路径`);
}

console.log('\n[在面板内导入订阅]');
let result = await act({ action: 'profileImport', text: SUBSCRIPTION, name: '测试订阅' });
check(result.ok === true, `导入成功：${result.note || result.error}`);
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.profileList.length === 1, `订阅列表 ${snap.profileList.length} 份`);
check(snap.enginePanel.hasProfile === true, '内核已有可用配置');

console.log('\n[启动面板内置内核]');
result = await act({ action: 'engineStart' });
check(result.ok === true, `启动成功：${result.note || result.error}`);
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.enginePanel.running === true, `内核 PID ${snap.enginePanel.pid}`);
check(snap.enginePanel.version !== '', `mihomo ${snap.enginePanel.version}`);
check(snap.engine.source === 'builtin', `数据源为内置内核（${snap.engine.source}）`);
check(snap.proxies.groups.length >= 2, `代理组 ${snap.proxies.groups.length} 个`);
check(snap.rules.count === 3, `规则 ${snap.rules.count} 条`);
check(snap.mode === 'rule', `出站模式 ${snap.mode}`);

const configPath = path.join(RUNTIME, 'config.yaml');
const written = fs.readFileSync(configPath, 'utf8');
check(/mixed-port: \d+/.test(written), '生成的 config.yaml 写入了混合端口');
check(/external-controller: 127\.0\.0\.1:\d+/.test(written), '写入了本地控制器');
check(/tun:\s*\n\s*enable: false/.test(written), 'TUN 被强制关闭');
check(/dns:\s*\n\s*enable: false/.test(written), '内置 DNS 被强制关闭');
check(written.includes('东京 01'), '订阅里的节点原样保留');

console.log('\n[节点切换 / 模式 / 测速]');
result = await act({ action: 'select', group: 'Proxy', name: '新加坡 03' });
check(result.ok === true, `切换节点：${result.error || 'ok'}`);
snap = await get('/dsh-clashboard/api/snapshot');
const proxyGroup = snap.proxies.groups.find((group) => group.name === 'Proxy');
check(proxyGroup.now === '新加坡 03', `当前节点 ${proxyGroup.now}`);

result = await act({ action: 'mode', value: 'direct' });
check(result.ok === true, '切到直连模式');
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.mode === 'direct', `模式已变更为 ${snap.mode}`);
await act({ action: 'mode', value: 'rule' });

result = await act({ action: 'delayNode', name: 'DIRECT' });
check(result.ok === true && typeof result.delay === 'number', `直连测速 ${result.delay} ms`);

console.log('\n[流量与日志]');
const mixed = snap.enginePanel.ports.mixed;
await proxyOnce(mixed, 'example.com');
await proxyOnce(mixed, 'github.com');
await wait(600);
const logs = await get('/dsh-clashboard/api/logs?since=0');
check(logs.ok === true && logs.lines.length > 0, `日志 ${logs.lines.length} 行`);
check(logs.lines.some((line) => line.msg.includes('github.com')), '日志里能看到刚才的代理决策');

await wait(2200);
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.traffic.samples.length >= 1, `流量采样 ${snap.traffic.samples.length} 个点`);

console.log('\n[运行期改设置]');
result = await act({ action: 'engineSettings', logLevel: 'debug' });
check(result.ok === true, `改日志级别：${result.note}`);
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.enginePanel.settings.logLevel === 'debug', '日志级别已落盘');
check(snap.enginePanel.running === true, '改完设置内核仍在运行');

if (process.platform === 'win32') {
  console.log('\n[系统代理：写入 → 校验 → 还原]');
  const before = (await get('/dsh-clashboard/api/snapshot')).systemProxy;
  result = await act({ action: 'systemProxy', value: true });
  check(result.ok === true, `开启系统代理：${result.note || result.error}`);
  const during = (await get('/dsh-clashboard/api/snapshot')).systemProxy;
  check(during.enabled === true && during.server === '127.0.0.1:' + mixed, `注册表指向 ${during.server}`);
  check(during.ours === true, '记录了「本次写入」以便还原');
  result = await act({ action: 'systemProxy', value: false });
  check(result.ok === true, `关闭系统代理：${result.note || result.error}`);
  const after = (await get('/dsh-clashboard/api/snapshot')).systemProxy;
  check(after.enabled === before.enabled, `已还原到开启前状态（ProxyEnable=${after.enabled}）`);
  check(after.ours === false, '还原后清掉了写入记录');
} else {
  console.log('\n[系统代理] 非 Windows，跳过');
}

console.log('\n[停止内核]');
result = await act({ action: 'engineStop' });
check(result.ok === true, '停止成功');
await wait(300);
snap = await get('/dsh-clashboard/api/snapshot');
check(snap.enginePanel.running === false, '内核已停止');
check(snap.engine.reachable === false, '控制器随之不可达');

console.log('\n[清理]');
server.close();
await wait(200);
fs.rmSync(RUNTIME, { recursive: true, force: true });

if (failures.length) {
  console.error(`\n[engine] ${failures.length} 项失败`);
  for (const item of failures) console.error('  - ' + item);
  process.exitCode = 1;
} else {
  console.log('\n[engine] 全部通过：全流程未启动 Clash Verge');
}
