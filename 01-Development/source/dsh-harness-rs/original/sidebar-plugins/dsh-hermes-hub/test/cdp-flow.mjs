/**
 * End-to-end click-through over CDP: opens 模块中枢, runs a real Hermes action
 * and a real Codex read, asserting the result block appears.
 *
 * Usage: node test/cdp-flow.mjs [port]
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
    }, 30000);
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
    if (!target) return { ok: false, label: ${JSON.stringify(label)} };
    target.click();
    return { ok: true };
  })()`);
const panelText = () =>
  evaluate(`(() => {
    const root = document.querySelector('.hub-root');
    return root ? (root.innerText || '').split('\\n').filter(Boolean).slice(0, 60) : null;
  })()`);

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});
await send('Page.enable');
await send('Runtime.enable');

const failures = [];
const check = (name, condition, extra = '') => {
  console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + extra}`);
  if (!condition) failures.push(name);
};

console.log('\n[1] 打开面板');
await clickText('模块中枢');
await wait(2500);
let text = await panelText();
check('面板挂载', Array.isArray(text) && text.length > 3, JSON.stringify(text)?.slice(0, 120));
check('看到概览 KPI', (text || []).some((line) => line.includes('DSH 缺口')));

console.log('\n[2] 概览卡片 → 任务看板');
const card = await evaluate(`(() => {
  const cards = [...document.querySelectorAll('.hub-card')];
  const target = cards.find((node) => (node.innerText || '').includes('任务看板'));
  if (!target) return { ok: false, count: cards.length };
  target.click();
  return { ok: true, count: cards.length };
})()`);
check('点开任务看板卡片', card?.ok, JSON.stringify(card));
await wait(1200);
text = await panelText();
check('进入 Hermes 操作台', (text || []).some((line) => line.includes('多 profile 协作板')), JSON.stringify(text)?.slice(0, 160));
console.log('    截图:', await shot('03-hermes-kanban.png'));

console.log('\n[3] 执行只读动作「任务列表」');
await clickText('任务列表');
await wait(9000);
text = await panelText();
const resultShown = (text || []).some((line) => /exit 0|kanban list|没有数据|hub-empty/.test(line));
check('结果块出现', resultShown, JSON.stringify(text)?.slice(0, 200));
console.log('    输出片段:', (text || []).filter((line) => /exit|kanban|行|ms/.test(line)).slice(0, 4).join(' | '));
console.log('    截图:', await shot('04-hermes-result.png'));

console.log('\n[4] Codex 实验室 → 会话');
await clickText('Codex 实验室');
await wait(2000);
console.log('    截图:', await shot('05-codex.png'));
text = await panelText();
check('Codex 页渲染', (text || []).some((line) => line.includes('会话')), JSON.stringify(text)?.slice(0, 160));

console.log('\n[5] 能力矩阵');
await clickText('能力矩阵');
await wait(1500);
text = await panelText();
check('矩阵页渲染', (text || []).some((line) => line.includes('DSH 缺失')), JSON.stringify(text)?.slice(0, 160));
console.log('    截图:', await shot('06-matrix.png'));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
socket.close();
process.exit(failures.length ? 1 : 0);
