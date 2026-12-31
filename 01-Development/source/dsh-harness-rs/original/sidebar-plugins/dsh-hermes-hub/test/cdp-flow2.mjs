/**
 * Second CDP pass: checks the matrix does not overflow horizontally, and drives
 * the apply_patch card end-to-end (type a workspace + a patch, click 预演).
 *
 * Usage: node test/cdp-flow2.mjs [port]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/11/.dsh/profiles/desktop/node_modules/');
const WebSocket = require('ws');

const port = Number(process.argv[2]) || 9222;
const outDir = path.join(process.cwd(), 'test', 'shots');
fs.mkdirSync(outDir, { recursive: true });
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-ui-'));

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((item) => item.type === 'page');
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
    if (!target) return { ok: false };
    target.click();
    return { ok: true };
  })()`);
const typeInto = (selector, value, tag = 'input') =>
  evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { ok: false };
    const proto = ${tag === 'textarea' ? 'HTMLTextAreaElement' : 'HTMLInputElement'}.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: true, value: el.value.slice(0, 40) };
  })()`);

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});
await send('Runtime.enable');
await send('Page.enable');

const failures = [];
const check = (name, condition, extra = '') => {
  console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' ' + extra}`);
  if (!condition) failures.push(name);
};

// 等界面加载完成（插件多，冷启动 10~20s）
for (let index = 0; index < 15; index += 1) {
  const ready = await evaluate(`(document.body.innerText || '').includes('模块中枢')`);
  if (ready) break;
  await wait(3000);
}

console.log('\n[1] 能力矩阵不横向溢出');
await clickText('模块中枢');
await wait(1500);
await clickText('能力矩阵');
await wait(1200);
const overflow = await evaluate(`(() => {
  const wrap = document.querySelector('.hub-matrixWrap');
  if (!wrap) return null;
  return { scroll: wrap.scrollWidth, client: wrap.clientWidth, over: wrap.scrollWidth - wrap.clientWidth };
})()`);
check('矩阵宽度自适应', overflow && overflow.over <= 4, JSON.stringify(overflow));
console.log('    截图:', await shot('07-matrix-fit.png'));

console.log('\n[2] apply_patch 预演（真实补丁引擎）');
await clickText('Codex 实验室');
await wait(1500);
const rail = await evaluate(`(() => {
  const items = [...document.querySelectorAll('.hub-railItem')];
  const target = items.find((node) => (node.innerText || '').trim() === 'apply_patch');
  if (!target) return { ok: false, labels: items.map((n) => (n.innerText || '').trim()) };
  target.click();
  return { ok: true };
})()`);
check('进入 apply_patch', rail?.ok, JSON.stringify(rail));
await wait(1200);

const typedCwd = await typeInto('.hub-cwd input', workspace);
check('填写工作目录', typedCwd?.ok, JSON.stringify(typedCwd));
await wait(400);

const patch = ['*** Begin Patch', '*** Add File: from-hub.txt', '+模块中枢写入的一行', '*** End Patch'].join('\n');
const typedPatch = await typeInto('.hub-area', patch, 'textarea');
check('填写补丁', typedPatch?.ok, JSON.stringify(typedPatch));
await wait(400);

await clickText('预演（不落盘）');
await wait(3000);
const preview = await evaluate(`(() => {
  const pane = document.querySelector('.hub-pane');
  const text = pane ? pane.innerText : '';
  return { hit: text.includes('预演通过') || text.includes('失败'), snippet: text.split('\\n').filter(Boolean).slice(-8) };
})()`);
check('预演返回结果', preview?.hit, JSON.stringify(preview)?.slice(0, 200));
check('预演没有落盘', !fs.existsSync(path.join(workspace, 'from-hub.txt')));
console.log('    结果片段:', (preview?.snippet || []).join(' | '));
console.log('    截图:', await shot('08-patch-preview.png'));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
fs.rmSync(workspace, { recursive: true, force: true });
socket.close();
process.exit(failures.length ? 1 : 0);
