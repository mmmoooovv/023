/**
 * CDP flow 4 — 独立存储端到端：
 *   1. 概览 → 一键导入 Hermes 数据 → 断言各模块导入计数
 *   2. Hermes 模块 → 会话存档（独立存储）→ 会话列表有行
 *   3. Codex 实验室 → Codex 数据库 → threads 有行
 *
 * Usage: node test/cdp-flow4.mjs [port]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/11/.dsh/profiles/desktop/node_modules/');
const WebSocket = require('ws');

const port = Number(process.argv[2]) || 9222;
const outDir = path.join(process.cwd(), 'test', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((item) => item.type === 'page');
if (!page) throw new Error('没有页面目标');

const socket = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
let nextId = 1;
const pending = new Map();
socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ timeout: true });
      }
    }, 40000);
  });
const evaluate = async (expression) => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (reply.result?.exceptionDetails) return { error: reply.result.exceptionDetails.text };
  return reply.result?.result?.value;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shot = async (name) => {
  const reply = await send('Page.captureScreenshot', { format: 'png' });
  if (!reply.result?.data) return '';
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(reply.result.data, 'base64'));
  return file;
};
const clickText = (label) =>
  evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button, a, [role="button"]')];
    const target = nodes.find((node) => (node.innerText || '').trim() === ${JSON.stringify(label)});
    if (!target) return { ok: false };
    target.click();
    return { ok: true };
  })()`);
const clickRail = (label) =>
  evaluate(`(() => {
    const items = [...document.querySelectorAll('.hub-railItem')];
    const target = items.find((node) => (node.innerText || '').trim() === ${JSON.stringify(label)});
    if (!target) return { ok: false, have: items.map((n) => (n.innerText || '').trim()) };
    target.click();
    return { ok: true };
  })()`);
const paneText = () =>
  evaluate(`(() => {
    const pane = document.querySelector('.hub-pane');
    return pane ? pane.innerText.split('\\n').filter(Boolean) : null;
  })()`);
const rows = () => evaluate(`document.querySelectorAll('.hub-pane table tbody tr').length`);

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});
await send('Runtime.enable');
await send('Page.enable');

for (let index = 0; index < 20; index += 1) {
  if (await evaluate(`(document.body.innerText || '').includes('模块中枢')`)) break;
  await wait(3000);
}

const failures = [];
const check = (name, condition, extra = '') => {
  console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + extra}`);
  if (!condition) failures.push(name);
};

console.log('\n[1] 概览 → 一键导入');
await clickText('模块中枢');
await wait(800);
// 面板会记住上次停留的页签，先切回概览再断言
await evaluate(`(() => {
  const tab = [...document.querySelectorAll('.hub-tab')].find((node) => (node.innerText || '').trim() === '概览');
  if (tab) tab.click();
  return Boolean(tab);
})()`);
// /api/overview 要先跑一次 hermes --version（几秒到二十秒），等它落定再断言
for (let index = 0; index < 20; index += 1) {
  await wait(2500);
  const ready = await evaluate(`(() => {
    const pane = document.querySelector('.hub-pane');
    return Boolean(pane && (pane.innerText || '').includes('独立存储'));
  })()`);
  if (ready) break;
}
let text = await paneText();
check('有独立存储横幅', (text || []).some((line) => line.includes('独立存储')), JSON.stringify(text?.slice(0, 8)));
console.log('    截图:', await shot('17-native-overview.png'));

const importClick = await clickText('一键导入 Hermes 数据');
check('找到导入按钮', importClick?.ok === true, JSON.stringify(importClick));
for (let index = 0; index < 24; index += 1) {
  await wait(2500);
  const chips = await evaluate(`[...document.querySelectorAll('.hub-chip')].map(n=>n.innerText.trim()).filter(t=>t.includes('：'))`);
  if (chips && chips.length) {
    console.log('    导入结果:', chips.join(' | ').slice(0, 300));
    break;
  }
}
const importChips = await evaluate(`[...document.querySelectorAll('.hub-chip')].map(n=>n.innerText.trim()).filter(t=>t.includes('：'))`);
check('导入返回计数', Array.isArray(importChips) && importChips.length >= 2, JSON.stringify(importChips));
console.log('    截图:', await shot('18-native-import.png'));

console.log('\n[2] 会话存档（独立存储）');
await clickText('Hermes 模块');
await wait(1200);
await clickText('独立存储');
await wait(500);
await clickRail('会话存档');
await wait(800);
await clickText('会话列表');
for (let index = 0; index < 12; index += 1) {
  await wait(2000);
  if ((await rows()) > 0) break;
}
text = await paneText();
const sessionRows = await rows();
check('原生会话列表有数据', sessionRows > 0, 'rows=' + sessionRows);
console.log('    前几行:', (text || []).slice(0, 6).join(' | ').slice(0, 240));
console.log('    截图:', await shot('19-native-sessions.png'));

console.log('\n[3] Codex 数据库');
await clickText('Codex 实验室');
await wait(1500);
const railClick = await clickRail('Codex 数据库');
check('有 Codex 数据库条目', railClick?.ok === true, JSON.stringify(railClick));
await wait(800);
await clickText('Codex 会话列表');
for (let index = 0; index < 12; index += 1) {
  await wait(2000);
  if ((await rows()) > 0) break;
}
const threadRows = await rows();
check('线程列表有数据', threadRows > 0, 'rows=' + threadRows);
text = await paneText();
console.log('    输出:', (text || []).slice(0, 5).join(' | ').slice(0, 240));
console.log('    截图:', await shot('20-codex-db.png'));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
socket.close();
process.exit(failures.length ? 1 : 0);
