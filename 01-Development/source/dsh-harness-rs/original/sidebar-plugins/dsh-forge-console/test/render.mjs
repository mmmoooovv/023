/**
 * 决定性渲染测试：按 DSH 模块加载器的真实形状加载 client.js，
 * 拿到它注册进插槽的组件，用 React SSR 渲染一遍。
 *
 * SSR 不执行 useEffect，所以只覆盖「渲染路径」——恰好是白屏的那条路径。
 * 只要这里不抛，浏览器里就不会因为渲染而整屏崩掉。
 *
 *   node test/render.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "..", "lib", "client.js");

// react 从工作区解析（DSH 的 react 在 web-app 包里，不一定能直接 require）
const candidates = [
  "C:/Users/11/.workbuddy/binaries/node/workspace/node_modules/",
  "C:/Users/11/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/node_modules/",
];
let React = null;
let renderToString = null;
for (const c of candidates) {
  try {
    const req = createRequire(`${c.replace(/\/$/, "")}/package.json`);
    React = req("react");
    renderToString = req("react-dom/server").renderToString;
    if (React && renderToString) break;
  } catch { /* next */ }
}
if (!React) {
  console.error("找不到 react，无法渲染测试");
  process.exit(2);
}
console.log(`react ${React.version}`);

const source = fs.readFileSync(SRC, "utf8");
let definition = null;
const fakeWindow = { __ModuleLoader__: { load: (v) => { definition = v; } } };
new Function("window", source)(fakeWindow);

let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok   ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};

check("loader 收到定义", Boolean(definition));
check("factory id 正确", definition?.id === "dsh-forge-console", definition?.id);

let exportsObject = null;
let factoryError = null;
try {
  exportsObject = definition.factory((name) => (name === "react" ? React : undefined));
} catch (e) {
  factoryError = e;
}
check("factory 不抛", !factoryError, factoryError?.message || "");
if (factoryError) process.exit(1);

check("apply 是函数", typeof exportsObject.apply === "function");
check("inject 声明 slots/layout", Array.isArray(exportsObject.inject) && exportsObject.inject.includes("slots"), JSON.stringify(exportsObject.inject));

// 用假 ctx 捕获注册
const registered = [];
const ctx = {
  effect: (fn) => { try { fn(); } catch { /* ignore */ } return () => {}; },
  slots: {
    inject: (name, fn) => { try { return fn(); } catch (e) { console.log(`  inject(${name}) 抛: ${e.message}`); } },
    register: (def, Component) => { registered.push({ def, Component }); return () => {}; },
  },
  layout: { selectPanel: () => {} },
};

let applyError = null;
try { exportsObject.apply(ctx); } catch (e) { applyError = e; }
check("apply 不抛", !applyError, applyError?.message || "");
check("注册了两个插槽", registered.length === 2, `${registered.length}`);

const main = registered.find((r) => r.def.name === "main");
const side = registered.find((r) => r.def.name === "sidebar.panellist");
check("main 注册", Boolean(main), JSON.stringify(main?.def));
check("sidebar 注册", Boolean(side), JSON.stringify(side?.def));
check("main 与 sidebar 的 key 一致", main?.def.key === side?.def.id, `${main?.def.key} / ${side?.def.id}`);

// 真渲染
for (const item of registered) {
  const label = item.def.name;
  let html = "";
  let err = null;
  try {
    const props = typeof item.def.inject === "function" ? item.def.inject() : {};
    html = renderToString(React.createElement(item.Component, props));
  } catch (e) {
    err = e;
  }
  check(`渲染 ${label} 不抛`, !err, err?.message || "");
  if (!err) check(`渲染 ${label} 有输出`, html.length > 20, `${html.length} 字节`);
  if (!err && label === "main") {
    check("面板有容器类名", /dfc-/.test(html), html.slice(0, 80));
  }
}

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
