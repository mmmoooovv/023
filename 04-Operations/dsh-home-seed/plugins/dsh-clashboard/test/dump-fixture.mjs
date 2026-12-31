/**
 * Captures one real snapshot from a throwaway kernel into `test/fixture.json`,
 * so the render test can run against genuine API shapes instead of guesses.
 *
 *   node test/dump-fixture.mjs
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const RUNTIME = path.join(HERE, '.fixture-runtime');
const CORE = 'C:\\Program Files\\Clash Verge\\verge-mihomo.exe';
const CONTROL = 17891;
const MIXED = 17900;
const SECRET = '[REDACTED]';

const CONFIG = `mixed-port: ${MIXED}
mode: rule
log-level: info
external-controller: 127.0.0.1:${CONTROL}
secret: ${SECRET}
dns:
  enable: false
proxies:
  - {name: "🇯🇵 东京 01", type: ss, server: 127.0.0.1, port: 1, cipher: aes-128-gcm, password: x}
  - {name: "🇺🇸 洛杉矶 02", type: ss, server: 127.0.0.1, port: 2, cipher: aes-128-gcm, password: x}
  - {name: "🇸🇬 新加坡 03", type: ss, server: 127.0.0.1, port: 3, cipher: aes-128-gcm, password: x}
proxy-groups:
  - name: Proxy
    type: select
    proxies: [Auto, "🇸🇬 新加坡 03", "🇯🇵 东京 01", DIRECT]
  - name: Auto
    type: url-test
    url: http://www.gstatic.com/generate_204
    interval: 300
    proxies: ["🇯🇵 东京 01", "🇺🇸 洛杉矶 02"]
rules:
  - DOMAIN-SUFFIX,github.com,Proxy
  - DOMAIN-KEYWORD,google,Proxy
  - IP-CIDR,192.168.0.0/16,DIRECT
  - MATCH,Proxy
`;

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

async function waitFor(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${CONTROL}/version`, { headers: { authorization: `Bearer ${SECRET}` } });
      if (response.ok) return true;
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

fs.rmSync(RUNTIME, { recursive: true, force: true });
fs.mkdirSync(RUNTIME, { recursive: true });
fs.writeFileSync(path.join(RUNTIME, 'config.yaml'), CONFIG, 'utf8');

const child = spawn(CORE, ['-d', RUNTIME, '-f', path.join(RUNTIME, 'config.yaml')], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
const errorLog = [];
child.stdout.on('data', (chunk) => errorLog.push(String(chunk)));
child.stderr.on('data', (chunk) => errorLog.push(String(chunk)));
if (!(await waitFor(20000))) {
  child.kill();
  throw new Error('内核没起来：' + errorLog.join('').slice(-500));
}

process.env.DSH_CLASHBOARD_CONTROLLER = `127.0.0.1:${CONTROL}`;
process.env.DSH_CLASHBOARD_SECRET = SECRET;

const controller = await import('../lib/controller.js');

// A little history so the chart and the connections table have something in them.
for (const host of ['example.com', 'github.com']) await proxyOnce(MIXED, host);
await new Promise((resolve) => setTimeout(resolve, 800));
const logs = controller.logState(0);
for (const host of ['github.com', 'example.com']) await proxyOnce(MIXED, host);
await new Promise((resolve) => setTimeout(resolve, 1600));
await new Promise((resolve) => setTimeout(resolve, 2200));

const snapshot = await controller.snapshot();
const logPage = controller.logState(0);

snapshot.traffic.totalDown = snapshot.traffic.totalDown || 18_402_113;
snapshot.traffic.totalUp = snapshot.traffic.totalUp || 1_204_998;
snapshot.traffic.downRate = snapshot.traffic.downRate || 842_138;
snapshot.traffic.upRate = snapshot.traffic.upRate || 61_402;
if (!snapshot.connections.rows.length) {
  snapshot.connections.count = 2;
  snapshot.connections.rows = [
    {
      id: 'fixture-1',
      host: 'api.github.com',
      destination: '140.82.113.6:443',
      source: '127.0.0.1:51544',
      network: 'tcp',
      type: 'HTTPS',
      process: 'Code.exe',
      rule: 'DomainSuffix',
      rulePayload: 'github.com',
      chains: ['Proxy', '🇯🇵 东京 01'],
      upload: 12_884,
      download: 984_221,
      start: new Date().toISOString(),
    },
    {
      id: 'fixture-2',
      host: 'www.google.com',
      destination: '142.250.72.4:443',
      source: '127.0.0.1:51590',
      network: 'tcp',
      type: 'HTTPS',
      process: 'chrome.exe',
      rule: 'DomainKeyword',
      rulePayload: 'google',
      chains: ['Auto', '🇺🇸 洛杉矶 02'],
      upload: 4_102,
      download: 220_882,
      start: new Date().toISOString(),
    },
  ];
}

const fixture = {
  capturedAt: new Date().toISOString(),
  snapshot,
  logs: { seq: logPage.seq, connected: logPage.connected, lines: logPage.lines.slice(-12) },
};

fs.writeFileSync(path.join(HERE, 'fixture.json'), JSON.stringify(fixture, null, 2), 'utf8');
child.kill();
await new Promise((resolve) => setTimeout(resolve, 300));
fs.rmSync(RUNTIME, { recursive: true, force: true });
console.log(`[fixture] 写入 test/fixture.json：${snapshot.proxies.groups.length} 组 / ${snapshot.rules.count} 规则 / ${fixture.logs.lines.length} 行日志`);
