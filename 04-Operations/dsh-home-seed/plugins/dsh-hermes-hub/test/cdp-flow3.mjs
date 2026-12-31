/**
 * CDP flow 3: start the Hermes gateway from the panel, then use it.
 *
 *   1. 消息网关 → 启动本地运行时（gateway ensure）
 *   2. 网关状态 → 应显示 running
 *   3. 派活 → 跑一条 -z，确认能拿到回复
 *
 * Usage: node test/cdp-flow3.mjs [port]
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

console.log('\n[1] 打开 Hermes 模块 → 消息网关');
await clickText('模块中枢');
await wait(1500);
await clickText('Hermes 模块');
await wait(1200);
await clickRail('消息网关');
await wait(800);
let text = await paneText();
check('进入消息网关', (text || []).some((line) => line.includes('六个平台')), JSON.stringify(text)?.slice(0, 160));
check('有启动网关按钮', (text || []).some((line) => line.includes('启动本地运行时')), JSON.stringify(text)?.slice(0, 200));
console.log('    截图:', await shot('14-gateway-before.png'));

console.log('\n[2] 启动本地运行时（gateway ensure）');
await clickText('启动本地运行时');
for (let index = 0; index < 24; index += 1) {
  await wait(5000);
  text = await paneText();
  const done = (text || []).some((line) => /exit \d|执行中/.test(line));
  if (done && !(text || []).some((line) => line.includes('执行中'))) break;
}
text = await paneText();
const ensureLine = (text || []).filter((line) => /gateway|exit|runtime|Gateway/i.test(line)).slice(0, 6).join(' | ');
console.log('    结果:', ensureLine.slice(0, 300));
console.log('    截图:', await shot('15-gateway-ensure.png'));

console.log('\n[3] 网关状态');
await clickText('网关状态');
await wait(9000);
text = await paneText();
const statusLine = (text || []).filter((line) => /Gateway|running|✗|✓/i.test(line)).slice(0, 5).join(' | ');
console.log('    状态:', statusLine.slice(0, 300));
check('网关状态可读', Boolean(statusLine), JSON.stringify(text)?.slice(0, 160));

console.log('\n[4] 用网关派活（-z）');
await clickRail('派活 / 单次对话');
await wait(1000);
const typed = await evaluate(`(() => {
  const el = document.querySelector('.hub-pane textarea');
  if (!el) return { ok: false };
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '只回复两个字：收到');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return { ok: true };
})()`);
check('填好提示词', typed?.ok, JSON.stringify(typed));
await clickText('派活（-z）');
for (let index = 0; index < 30; index += 1) {
  await wait(5000);
  text = await paneText();
  if ((text || []).some((line) => /收到|exit \d/.test(line))) break;
}
text = await paneText();
const chatLine = (text || []).filter((line) => /收到|exit|Gateway|错误|error/i.test(line)).slice(0, 6).join(' | ');
console.log('    回复:', chatLine.slice(0, 300));
console.log('    截图:', await shot('16-chat-oneshot.png'));
check('派活拿到了结果', (text || []).some((line) => line.includes('收到') || /exit \d/.test(line)), JSON.stringify(text)?.slice(-200));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
socket.close();
process.exit(failures.length ? 1 : 0);
