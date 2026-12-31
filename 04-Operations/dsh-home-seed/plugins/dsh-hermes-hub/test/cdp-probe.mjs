/**
 * CDP probe for the running DSH window.
 *
 * Connects to the Electron renderer over the DevTools protocol, reports whether
 * the 模块中枢 sidebar row exists, clicks it, then saves a screenshot so the
 * panel can be inspected without guessing.
 *
 * Usage: node test/cdp-probe.mjs [port] [outDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/11/.dsh/profiles/desktop/node_modules/');
const WebSocket = require('ws');

const port = Number(process.argv[2]) || 9222;
const outDir = process.argv[3] || path.join(process.cwd(), 'test', 'shots');
fs.mkdirSync(outDir, { recursive: true });

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((item) => item.type === 'page');
if (!page) throw new Error('没有找到页面目标');

const socket = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
let nextId = 1;
const pending = new Map();

socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.id && pending.has(message.id)) {
    const { resolve } = pending.get(message.id);
    pending.delete(message.id);
    resolve(message);
  }
});

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`${method} 超时`));
      }
    }, 20000);
  });

const evaluate = async (expression) => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (reply.result?.exceptionDetails) return { error: reply.result.exceptionDetails.text };
  return reply.result?.result?.value;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const shot = async (name) => {
  const reply = await send('Page.captureScreenshot', { format: 'png' });
  const data = reply.result?.data;
  if (!data) return '';
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
};

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});

await send('Runtime.enable');
await send('Page.enable');
await wait(2500);

console.log('页面标题:', await evaluate('document.title'));
console.log('URL:', await evaluate('location.href'));

const sidebar = await evaluate(`(() => {
  const text = document.body.innerText || '';
  const hit = ['模块中枢', 'Hermes 模块', 'Codex 实验室'].filter((label) => text.includes(label));
  return { has: hit, sample: text.split('\\n').filter(Boolean).slice(0, 40) };
})()`);
console.log('侧栏/文案命中:', JSON.stringify(sidebar?.has));
if (sidebar?.sample) console.log('可见文本前 40 行:\n' + sidebar.sample.join('\n'));

console.log('首屏截图:', await shot('01-app.png'));

const clicked = await evaluate(`(() => {
  const nodes = [...document.querySelectorAll('button, a, [role="button"], li, div')];
  const target = nodes.find((node) => (node.innerText || '').trim() === '模块中枢');
  if (!target) return { ok: false };
  target.click();
  return { ok: true, tag: target.tagName, text: (target.innerText || '').trim() };
})()`);
console.log('点击侧栏入口:', JSON.stringify(clicked));

await wait(3500);
const panel = await evaluate(`(() => {
  const text = document.body.innerText || '';
  return {
    hasTitle: text.includes('模块中枢'),
    hasKpi: text.includes('DSH 缺口'),
    hasTabs: ['概览', 'Hermes 模块', 'Codex 实验室', '能力矩阵'].filter((label) => text.includes(label)),
    head: text.split('\\n').filter(Boolean).slice(0, 30),
  };
})()`);
console.log('面板检测:', JSON.stringify({ hasTitle: panel?.hasTitle, hasKpi: panel?.hasKpi, tabs: panel?.hasTabs }));
if (panel?.head) console.log('面板可见文本:\n' + panel.head.join('\n'));
console.log('面板截图:', await shot('02-panel.png'));

socket.close();
process.exit(0);
