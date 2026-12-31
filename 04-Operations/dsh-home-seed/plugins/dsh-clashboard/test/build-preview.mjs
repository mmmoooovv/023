/**
 * Builds `preview.html`: the very same client.js, mounted against a captured
 * snapshot instead of the live DSH host. Lets the panel be inspected (and every
 * view clicked) without loading it into the app.
 *
 * React is inlined from the managed node workspace, so the file works offline.
 *
 *   node test/build-preview.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFixture } from './fixture-view.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NM = process.env.PREVIEW_NODE_MODULES || 'C:/Users/11/.workbuddy/binaries/node/workspace/node_modules';

const react = fs.readFileSync(path.join(NM, 'react/umd/react.production.min.js'), 'utf8');
const reactDom = fs.readFileSync(path.join(NM, 'react-dom/umd/react-dom.production.min.js'), 'utf8');
const client = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');
/**
 * `PREVIEW_PORT=<dsh port>` renders a preview of the *live* panel state instead
 * of the committed fixture — handy for checking the display against real data.
 * `--out=<path>` keeps that live preview out of the repo.
 */
const livePort = process.env.PREVIEW_PORT || '';
const outArg = process.argv.find((arg) => arg.startsWith('--out='));
let fixture;
if (livePort) {
  const snap = await (await fetch(`http://127.0.0.1:${livePort}/dsh-clashboard/api/snapshot`)).json();
  const logs = await (await fetch(`http://127.0.0.1:${livePort}/dsh-clashboard/api/logs?since=0`)).json();
  fixture = JSON.stringify({ capturedAt: new Date().toISOString(), snapshot: snap, logs }, null, 2);
} else {
  fixture = JSON.stringify(loadFixture(), null, 2);
}

const HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Clash 控制台 · 面板预览</title>
<style>
  :root {
    --dsw-alias-bg-base: #f5f6f8;
    --dsw-alias-bg-layer-1: #ffffff;
    --dsw-alias-bg-layer-2: rgba(15, 23, 42, 0.05);
    --dsw-alias-label-primary: #1f2329;
    --dsw-alias-label-secondary: #5a606b;
    --dsw-alias-label-tertiary: #8a8f99;
    --dsw-alias-border-l1: rgba(15, 23, 42, 0.12);
    --dsw-alias-border-l2: rgba(15, 23, 42, 0.28);
    --dsw-alias-brand-primary: #4d6bfe;
    --dsw-alias-state-success-primary: #20a660;
    --dsw-alias-state-warn-primary: #d69600;
    --dsw-alias-state-error-primary: #d64444;
  }
  html, body { margin: 0; height: 100%; background: #f5f6f8; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  #root { height: 100%; }
  .pv-banner { position: sticky; top: 0; z-index: 9; display: flex; gap: 10px; align-items: center;
    padding: 8px 24px; font-size: 12px; line-height: 18px; color: #5a606b;
    background: #fffbe8; border-bottom: 1px solid rgba(15, 23, 42, 0.08); }
  .pv-banner b { color: #1f2329; font-weight: 600; }
</style>
</head>
<body>
<div class="pv-banner">
  <b>静态预览</b>
  <span>用的是同一份 client.js，数据来自真实内核抓取的 test/fixture.json；点击节点只会弹出提示，不会真的切换。</span>
</div>
<div id="root"></div>

<script>${react}</script>
<script>${reactDom}</script>
<script>
  window.__FIXTURE__ = ${fixture};
  window.__ModuleLoader__ = {
    load: function (definition) { window.__PLUGIN__ = definition; }
  };
  window.require = function (name) {
    if (name === 'react') return window.React;
    throw new Error('unexpected module: ' + name);
  };
  window.fetch = function (input) {
    var url = String(input);
    var body = { ok: true };
    if (url.indexOf('/api/snapshot') >= 0) body = window.__FIXTURE__.snapshot;
    else if (url.indexOf('/api/logs') >= 0) body = Object.assign({ ok: true }, window.__FIXTURE__.logs);
    else if (url.indexOf('/api/action') >= 0) body = { ok: true, note: '预览模式：该动作没有真的发出' };
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve(JSON.stringify(body)); } });
  };
</script>
<script>${client}</script>
<script>
  (function () {
    var plugin = window.__PLUGIN__.factory(window.require);
    var captured = {};
    plugin.apply({
      effect: function (factory) { var cleanup = factory(); return typeof cleanup === 'function' ? cleanup : function () {}; },
      layout: { selectPanel: function () {} },
      slots: {
        inject: function (name, factory) { return factory(); },
        register: function (config, component) {
          if (config.name === 'main') captured.panel = component;
          return component;
        }
      }
    });
    var root = ReactDOM.createRoot(document.getElementById('root'));
    root.render(React.createElement(captured.panel, { onBack: function () {} }));
  })();
</script>
</body>
</html>
`;

const target = outArg ? path.resolve(outArg.slice('--out='.length)) : path.join(ROOT, 'preview.html');
fs.writeFileSync(target, HTML, 'utf8');
console.log(`[preview] ${target} · ${(HTML.length / 1024).toFixed(0)} KB`);
