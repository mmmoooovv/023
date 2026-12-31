/**
 * Client smoke test: loads client.js the way the DSH module loader does, then
 * server-renders the panel and each tab with fixture data. Catches undefined
 * components, bad hook usage and crashes in the render path (effects do not run
 * under renderToString, so data-loading states are what gets exercised here).
 *
 * Needs react + react-dom; run with NODE_PATH pointing at a workspace that has
 * them installed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');

let definition = null;
const fakeWindow = { __ModuleLoader__: { load: (value) => { definition = value; } } };
// eslint-disable-next-line no-new-func
new Function('window', source)(fakeWindow);

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

check('loader 收到定义', Boolean(definition) && definition.id === 'dsh-hermes-hub');
const exportsObject = definition.factory((name) => (name === 'react' ? React : undefined));
check('apply 是函数', typeof exportsObject.apply === 'function');
check('inject 声明 slots/layout', Array.isArray(exportsObject.inject) && exportsObject.inject.includes('slots'));

const test = exportsObject.__test;
check('导出测试组件', Boolean(test && test.HubPanel));

const catalog = {
  summary: { total: 26, gap: 12, partial: 11, parity: 2, dsh: 1, closable: 9 },
  matrix: [
    {
      area: '消息网关',
      hermes: { status: 'full', note: '六平台' },
      dsh: { status: 'none', note: '无' },
      verdict: 'gap',
      module: 'gateway',
    },
    {
      area: '子代理',
      hermes: { status: 'full', note: '隔离子代理' },
      dsh: { status: 'full', note: 'subagent' },
      verdict: 'parity',
      module: null,
    },
  ],
  hermesModules: [
    {
      id: 'gateway',
      title: '消息网关',
      subtitle: 'Telegram / Discord',
      accent: '#2f9e6f',
      why: 'DSH 没有对外通道',
      icon: 'send',
      actions: ['gateway.status'],
    },
    {
      id: 'kanban',
      title: '任务看板',
      subtitle: '多 profile 协作板',
      accent: '#3f7bf0',
      why: 'DSH 只有会话内 todo',
      icon: 'board',
      actions: ['kanban.list'],
    },
  ],
  codexModules: [
    { id: 'codex-sessions', title: '会话 / 恢复', subtitle: 'rollout', accent: '#10b981', source: 'codex-rs', icon: 'archive' },
  ],
  actions: [{ id: 'gateway.status', module: 'gateway', label: '网关状态', kind: 'read', fields: [] }],
};

const overview = {
  hermes: { exists: true, version: 'v0.22.5', bin: 'C:\\hermes.exe' },
  codex: { sessions: 1, model: 'deepseek-flash', tokens30d: 123456, mcp: 0, providers: 1 },
};

const tryRender = (label, element) => {
  try {
    const html = renderToString(element);
    check(label, html.length > 50, `html=${html.length}`);
    return html;
  } catch (error) {
    check(label, false, error.message);
    return '';
  }
};

console.log('\n[1] 面板骨架');
tryRender('HubPanel 渲染', React.createElement(test.HubPanel, { onBack: () => {} }));

console.log('\n[2] 各页签');
const htmlOverview = tryRender(
  '概览页（有数据）',
  React.createElement(test.Overview, { catalog, overview, refreshing: false, onRefresh: () => {}, onOpen: () => {} })
);
check('概览画出模块卡片', (htmlOverview.match(/hub-card/g) || []).length >= 2);
check('概览显示缺口数', htmlOverview.includes('12 项'));

tryRender('概览页（加载中）', React.createElement(test.Overview, { catalog: null, overview: null }));
tryRender(
  'Hermes 操作台（桥接模式）',
  React.createElement(test.HermesTab, { catalog, activeId: 'gateway', onSelect: () => {}, onRun: () => Promise.resolve({}), result: null, backend: 'bridge' })
);
tryRender(
  'Hermes 操作台（独立存储）',
  React.createElement(test.HermesTab, {
    catalog,
    activeId: 'kanban',
    onSelect: () => {},
    onRun: () => Promise.resolve({}),
    result: null,
    backend: 'native',
    nativeActions: [
      { id: 'native.kanban.list', module: 'kanban', label: '任务列表', kind: 'read', fields: [] },
      { id: 'native.kanban.create', module: 'kanban', label: '建任务', kind: 'write', fields: [{ key: 'title', type: 'text', label: '标题', required: true }] },
    ],
    onNativeRun: () => Promise.resolve({}),
    onBackend: () => {},
    onImport: () => Promise.resolve({}),
  })
);
tryRender(
  'Hermes 结果块（表格）',
  React.createElement(test.OutBlock, {
    result: { action: 'kanban.list', module: 'gateway', argv: ['hermes', 'kanban', 'list', '--json'], ok: true, code: 0, ms: 120, shape: 'table', json: [{ id: 't1', title: '任务' }], rows: 1 },
  })
);
tryRender(
  'Hermes 结果块（文本报错）',
  React.createElement(test.OutBlock, { result: { action: 'x', ok: false, code: 2, error: '炸了' } })
);
tryRender(
  'Codex 页（会话）',
  React.createElement(test.CodexTab, { catalog, activeId: 'codex-sessions', onSelect: () => {}, cwd: '', onCwd: () => {} })
);
tryRender(
  'Codex 页（补丁）',
  React.createElement(test.CodexTab, { catalog, activeId: 'codex-patch', onSelect: () => {}, cwd: '', onCwd: () => {} })
);
tryRender('矩阵页', React.createElement(test.MatrixTab, { catalog, onOpen: () => {} }));

console.log('\n[3] 样式');
check('CSS 有变量回退', test.CSS.includes('var(--dsw-alias-label-primary'));
check('CSS 有面板根类', test.CSS.includes('.hub-root'));
check('CSS 覆盖深色可读性', test.CSS.includes('--dsw-alias-bg-layer-1'));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
