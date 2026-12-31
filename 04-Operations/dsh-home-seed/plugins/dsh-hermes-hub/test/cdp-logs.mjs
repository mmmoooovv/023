/**
 * Dump renderer diagnostics over CDP: console messages, uncaught errors, failed
 * network requests and the plugin-loader state. Used when the window is stuck on
 * "Loading plugins…".
 *
 * Usage: node test/cdp-logs.mjs [port] [seconds]
 */
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/11/.dsh/profiles/desktop/node_modules/');
const WebSocket = require('ws');

const port = Number(process.argv[2]) || 9222;
const seconds = Number(process.argv[3]) || 20;

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((item) => item.type === 'page');
if (!page) throw new Error('没有页面目标');

const socket = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
let nextId = 1;
const pending = new Map();
const events = [];

socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
    return;
  }
  if (message.method) events.push(message);
});

const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });

await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});

await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });

console.log(`已重载页面，收集 ${seconds}s 的诊断…`);
await new Promise((resolve) => setTimeout(resolve, seconds * 1000));

const text = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (value.description) return value.description;
  if (value.value !== undefined) return String(value.value);
  return JSON.stringify(value);
};

for (const event of events) {
  if (event.method === 'Runtime.consoleAPICalled') {
    const body = (event.params.args || []).map(text).join(' ');
    if (!body) continue;
    console.log(`[console.${event.params.type}] ${body.slice(0, 400)}`);
  }
  if (event.method === 'Runtime.exceptionThrown') {
    const detail = event.params.exceptionDetails;
    console.log(`[exception] ${(detail.exception?.description || detail.text || '').slice(0, 600)}`);
  }
  if (event.method === 'Log.entryAdded') {
    const entry = event.params.entry;
    console.log(`[log.${entry.level}] ${entry.text.slice(0, 400)} ${entry.url ? `(${entry.url})` : ''}`);
  }
  if (event.method === 'Network.loadingFailed') {
    console.log(`[net.fail] ${event.params.errorText} ${event.params.type} ${event.params.requestId}`);
  }
  if (event.method === 'Network.responseReceived') {
    const response = event.params.response;
    if (response.status >= 400 || /hermes-hub|client\.js/.test(response.url)) {
      console.log(`[net.${response.status}] ${response.url.slice(0, 160)}`);
    }
  }
}

const state = await send('Runtime.evaluate', {
  expression: `(() => {
    const text = document.body.innerText || '';
    return {
      text: text.split('\\n').filter(Boolean).slice(0, 25),
      hasSidebar: text.includes('模块中枢'),
      loader: Boolean(window.__ModuleLoader__),
    };
  })()`,
  returnByValue: true,
});
console.log('页面状态:', JSON.stringify(state.result?.result?.value, null, 2));

socket.close();
process.exit(0);
