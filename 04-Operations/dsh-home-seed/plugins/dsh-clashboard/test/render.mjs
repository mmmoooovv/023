/**
 * Mounts the real browser half in jsdom with real React and clicks through every
 * view, using the shapes captured in test/fixture.json.
 *
 * Needs react/react-dom/jsdom visible on NODE_PATH (they are installed in the
 * managed node workspace, not in the user's profile).
 *
 *   NODE_PATH=<workspace>/node_modules node test/render.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { loadFixture } from './fixture-view.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(path.join(ROOT, 'noop.js'));

const { JSDOM } = require('jsdom');
const React = require('react');
const ReactDOMClient = require('react-dom/client');
const { Simulate } = require('react-dom/test-utils');

const fixture = loadFixture();

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:4010/',
  pretendToBeVisual: true,
});

globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Node = dom.window.Node;
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const calls = [];
globalThis.fetch = (input, init) => {
  const url = String(input);
  const method = (init && init.method) || 'GET';
  calls.push({ url, method, body: init && init.body ? String(init.body) : '' });
  let payload = { ok: true };
  if (url.includes('/api/snapshot')) payload = fixture.snapshot;
  else if (url.includes('/api/logs')) payload = Object.assign({ ok: true }, fixture.logs);
  else if (url.includes('/api/action')) payload = { ok: true };
  return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(payload)) });
};
dom.window.fetch = globalThis.fetch;

const failures = [];
function check(condition, message) {
  if (condition) {
    console.log(`  ok  ${message}`);
  } else {
    failures.push(message);
    console.log(`  FAIL ${message}`);
  }
}

const registered = { main: null, sidebar: null, panelId: null, order: null, label: null };
const code = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8');

const fakeWindow = {
  __ModuleLoader__: {
    load(def) {
      registered.plugin = def;
    },
  },
};

const fakeRequire = (name) => {
  if (name === 'react') return React;
  throw new Error(`unexpected module: ${name}`);
};

// The bundle is a plain script that hands its factory to the host loader.
new Function('window', 'require', code)(fakeWindow, fakeRequire);
check(Boolean(registered.plugin && registered.plugin.factory), '模块通过 __ModuleLoader__.load 注册');
check(registered.plugin.id === '@local/dsh-clashboard', 'id 为 @local/dsh-clashboard');

const mod = registered.plugin.factory(fakeRequire);
check(typeof mod.apply === 'function', '导出 apply');
check(Array.isArray(mod.inject) && mod.inject.includes('slots'), 'inject 声明 slots');

const panelReg = {};
const sidebarReg = {};
const fakeCtx = {
  effect(factory) {
    const cleanup = factory();
    if (typeof cleanup === 'function') panelReg.cleanup = cleanup;
  },
  layout: { selectPanel() {} },
  slots: {
    inject(name, factory) {
      return factory();
    },
    register(config, component) {
      if (config.name === 'main') {
        panelReg.config = config;
        panelReg.component = component;
      }
      if (config.name === 'sidebar.panellist') {
        sidebarReg.config = config;
        sidebarReg.component = component;
      }
      return component;
    },
  },
};

mod.apply(fakeCtx);
check(Boolean(panelReg.component), '注册了 main 面板');
check(Boolean(sidebarReg.component), '注册了 sidebar.panellist 图标');
check(sidebarReg.config.id === panelReg.config.key, '侧栏 id 与面板 key 一致');
check(sidebarReg.config.label === 'Clash 控制台', `侧栏标签为「Clash 控制台」，实际「${sidebarReg.config.label}」`);
check(typeof sidebarReg.config.order === 'number', `侧栏 order 为数字：${sidebarReg.config.order}`);
check(document.querySelector('style[data-plugin-css="dsh-clashboard/panel.css"]') !== null, '样式已注入');

const root = ReactDOMClient.createRoot(document.getElementById('root'));
root.render(React.createElement(panelReg.component, { onBack() {} }));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await wait(200);

const text = () => document.getElementById('root').textContent || '';
const railButton = (label) =>
  Array.from(document.querySelectorAll('.cb-railBtn')).find((node) => node.textContent.includes(label));

console.log('\n[概览]');
check(text().includes('Clash 控制台'), '标题渲染');
check(text().includes('下行速率') && text().includes('上行速率'), '速率卡片渲染');
check(text().includes('活跃连接'), '连接数卡片渲染');
check(text().includes('当前出口'), '「当前出口」卡渲染');
check(text().includes('3 条规则指向'), '标出有几条规则指向该组');
check(text().includes('→'), '渲染出代理链（A → B → 节点）');
check(text().includes('手动选择') && text().includes('自动测速'), '组类型用中文标注');
check(text().includes('换节点改的是「Proxy」'), '说明换节点改的是哪个组');
check(text().includes('Proxy'), '读到代理组名');
check(document.querySelectorAll('.cb-spark').length >= 2, `两条流量折线：${document.querySelectorAll('.cb-spark').length}`);
check(text().includes('控制器') && text().includes('内核版本'), '运行环境事实表');
check(!text().includes('控制器没有应答'), '内核可达时不显示引导卡');
check(text().includes('数据源：面板内置内核'), '内核卡标出数据源为内置内核');
check(text().includes('停止内核') && text().includes('重启内核'), '内核卡提供启停按钮');
check(text().includes('已运行 2 分') || text().includes('已运行 2 分 8 秒'), '显示内核运行时长');
check(text().includes('7899'), '显示内置内核端口');
check(text().includes('系统代理') && text().includes('指向127.0.0.1:7899'), '内核卡显示系统代理指向');
check(text().includes('停内核时自动还原'), '标明写入来源与还原行为');

console.log('\n[交互 · 切节点]');
const swap = Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '换节点');
check(Boolean(swap), '当前节点卡有「换节点」按钮');
swap.click();
await wait(120);
const nodeButtons = Array.from(document.querySelectorAll('.cb-node'));
check(nodeButtons.length > 0, `换节点列表：${nodeButtons.length} 个`);
check(
  Array.from(document.querySelectorAll('.cb-node')).some((node) => node.textContent.includes('组 · 自动测速')),
  '嵌套组在换节点列表里标成「组 · 自动测速」'
);
const before = calls.length;
const target = nodeButtons.find((node) => node.textContent.includes('新加坡'));
if (target) {
  target.click();
  await wait(120);
  const posted = calls.slice(before).find((call) => call.url.includes('/api/action'));
  check(Boolean(posted), '点击节点发出 action 请求');
  check(posted && posted.body.includes('"action":"select"'), '动作为 select');
  check(posted && posted.body.includes('新加坡'), 'payload 带上被选的节点');
} else {
  check(false, '没找到「新加坡」节点按钮');
}

console.log('\n[代理页]');
railButton('代理').click();
await wait(120);
check(text().includes('代理组与节点'), '进入代理页');
check(text().includes('规则入口：Proxy'), '页头标出规则入口组');
check(text().includes('规则入口'), '入口组带标签');
check(text().includes('自动组：内核按延迟'), '自动组有只读说明');
check(document.querySelectorAll('.cb-group').length >= 3, `分组数量：${document.querySelectorAll('.cb-group').length}`);
const autoRows = Array.from(document.querySelectorAll('.cb-node')).filter((node) => node.disabled);
check(autoRows.length > 0, `自动组里的条目不可点：${autoRows.length} 条`);
check(
  Array.from(document.querySelectorAll('.cb-group')).some((group) => group.querySelector('.cb-entryTag')),
  '入口组被标出来'
);
check(text().includes('测速'), '每组带测速按钮');
check(document.querySelector('input.cb-input') !== null, '有搜索框');
const again = calls.length;
railButton('代理').click();
await wait(50);
check(calls.length >= again, '重渲染不抛错');

console.log('\n[订阅页]');
railButton('订阅').click();
await wait(150);
check(text().includes('添加订阅'), '有添加订阅表单');
check(text().includes('面板的订阅'), '有面板订阅列表');
check(text().includes('测试订阅'), '列出手动导入的订阅');
check(text().includes('内核正在使用'), '标出内核正在使用的订阅');
check(text().includes('Clash Verge 的订阅'), '保留 Verge 订阅区');
const subButtons = Array.from(document.querySelectorAll('.cb-btn')).map((node) => node.textContent);
check(subButtons.includes('更新') && subButtons.includes('删除'), '每份订阅可更新/删除');
const urlInput = Array.from(document.querySelectorAll('input.cb-input')).find((node) => (node.placeholder || '').includes('订阅链接'));
check(Boolean(urlInput), '有订阅链接输入框');
Simulate.change(urlInput, { target: { value: 'https://example.com/new.yaml' } });
await wait(80);
const addBtn = Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '添加');
check(Boolean(addBtn) && !addBtn.disabled, '填入链接后「添加」可用');
const markSub = calls.length;
addBtn.click();
await wait(150);
const addCall = calls.slice(markSub).find((call) => call.url.includes('/api/action'));
check(addCall && addCall.body.includes('"action":"profileAdd"'), '添加发出 profileAdd');
check(addCall && addCall.body.includes('new.yaml'), 'payload 带上订阅链接');

console.log('\n[连接页]');
railButton('连接').click();
await wait(120);
check(text().includes('api.github.com'), '连接表渲染主机');
check(text().includes('chrome.exe'), '连接表渲染进程');
check(document.querySelectorAll('.cb-table tbody tr').length >= 2, `连接行数：${document.querySelectorAll('.cb-table tbody tr').length}`);
const closeBtn = Array.from(document.querySelectorAll('.cb-table .cb-btn')).find((node) => node.textContent === '关闭');
const mark = calls.length;
closeBtn.click();
await wait(120);
const closeCall = calls.slice(mark).find((call) => call.url.includes('/api/action'));
check(closeCall && closeCall.body.includes('"action":"closeConnection"'), '关闭按钮发出 closeConnection');

console.log('\n[规则页]');
railButton('规则').click();
await wait(120);
check(text().includes('DomainSuffix'), '规则表渲染类型');
check(text().includes('github.com'), '规则表渲染匹配内容');
check(document.querySelectorAll('.cb-table tbody tr').length === fixture.snapshot.rules.count, `规则行数 ${document.querySelectorAll('.cb-table tbody tr').length} / ${fixture.snapshot.rules.count}`);
const ruleSearch = document.querySelector('input.cb-input');
// Dispatching a raw DOM event does not reach React's synthetic onChange in
// jsdom; Simulate builds the event through React's own plugin pipeline.
Simulate.change(ruleSearch, { target: { value: 'google' } });
await wait(150);
check(document.querySelectorAll('.cb-table tbody tr').length === 1, '规则搜索按关键字过滤');

console.log('\n[日志页]');
railButton('日志').click();
await wait(300);
check(text().includes('已连到 /logs') || text().includes('未连接'), '日志页渲染连接态');
check(document.querySelectorAll('.cb-logRow').length > 0, `日志行：${document.querySelectorAll('.cb-logRow').length}`);
const pauseBtn = Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '暂停');
pauseBtn.click();
await wait(80);
check(Boolean(Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '继续')), '暂停后按钮变为继续');

console.log('\n[设置页]');
railButton('设置').click();
await wait(120);
check(text().includes('Verge 侧开关'), '设置页渲染开关区');
check(text().includes('面板内核'), '设置页有面板内核区');
check(text().includes('C:/plugin/runtime/mihomo.exe'), '显示内置内核二进制路径');
check(document.querySelectorAll('select.cb-input').length >= 1, '有日志级别下拉');
check(text().includes('TUN 与内置 DNS'), '说明 TUN/DNS 被强制关闭');
check(text().includes('自动还原原值'), '说明系统代理会自动还原');
check(text().includes('enable_external_controller') === false, '不把内部键名直接怼给用户');
check(text().includes('外部控制器'), '显示外部控制器状态');
const openBtn = Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '打开配置目录');
const mark2 = calls.length;
openBtn.click();
await wait(120);
const openCall = calls.slice(mark2).find((call) => call.url.includes('/api/action'));
check(openCall && openCall.body.includes('"which":"home"'), '打开目录按钮发出 open 动作');

console.log('\n[降级路径]');
const unreachable = JSON.parse(JSON.stringify(fixture.snapshot));
unreachable.engine = { reachable: false, error: '控制器未监听（Clash Verge 未运行，或未开启外部控制器）', target: '127.0.0.1:9097' };
unreachable.proxies = { groups: [], nodes: {} };
unreachable.connections = { count: 0, rows: [], downloadTotal: 0, uploadTotal: 0 };
unreachable.rules = { count: 0, rows: [] };
globalThis.fetch = (input, init) => {
  const url = String(input);
  calls.push({ url, method: (init && init.method) || 'GET', body: init && init.body ? String(init.body) : '' });
  const payload = url.includes('/api/snapshot') ? unreachable : { ok: true };
  return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify(payload)) });
};
root.unmount();
const root2 = ReactDOMClient.createRoot(document.getElementById('root'));
root2.render(React.createElement(panelReg.component, { onBack() {} }));
await wait(220);
check(text().includes('内核还没跑起来'), '不可达时显示引导卡');
check(text().includes('不需要 Clash Verge'), '说明面板自带内核');
check(text().includes('▶ 启动内核'), '引导卡提供启动内核按钮');
check(text().includes('或接到 Clash Verge'), '同时保留接 Verge 的入口');
const enableBtn = Array.from(document.querySelectorAll('.cb-btn')).find((node) => node.textContent === '或接到 Clash Verge');
const mark3 = calls.length;
enableBtn.click();
await wait(120);
const enableCall = calls.slice(mark3).find((call) => call.url.includes('/api/action'));
check(enableCall && enableCall.body.includes('enableController'), '接 Verge 按钮发出 enableController');

root2.unmount();
await wait(50);

console.log('');
if (failures.length) {
  console.error(`[render] ${failures.length} 项失败`);
  for (const item of failures) console.error('  - ' + item);
  process.exitCode = 1;
} else {
  console.log('[render] 全部通过');
}
