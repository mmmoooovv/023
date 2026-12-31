/**
 * Host 路由测试：按 DSH 的注册形状挂上去，用真 HTTP 请求打一遍面板 API。
 *
 *   node test/host-routes.mjs
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");

const mod = await import(new URL(`file://${path.join(ROOT, "lib/index.js").replace(/\\/g, "/")}`).href);

let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`  ok   ${name} ${detail}`); }
  else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};

check("导出 name", mod.name === "dsh-forge-console", mod.name);
check("inject 声明 webServer", Array.isArray(mod.inject) && mod.inject.includes("webServer"));

let handler = null;
let registered = null;
const ctx = {
  webServer: {
    register(def) {
      registered = def;
      handler = def.handler;
      return () => {};
    },
  },
  logger: { warn: () => {}, info: () => {} },
  effect: (fn) => { try { fn(); } catch (e) { console.log("  effect 抛:", e.message); } return () => {}; },
};

let applyError = null;
try { mod.apply(ctx, { forgeRoot: "auto", allowWrite: true }); } catch (e) { applyError = e; }
check("apply 不抛", !applyError, applyError?.message || "");
check("注册了 prefix 路由", registered?.kind === "prefix", JSON.stringify(registered && { kind: registered.kind, path: registered.path }));
if (!handler) process.exit(1);

const server = http.createServer((req, res) => handler(req, res));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const get = async (p) => {
  const res = await fetch(base + p);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};
const post = async (p, body) => {
  const res = await fetch(base + p, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

console.log("[1] 探活");
const ping = await get("/dsh-forge-console/");
check("GET / 返回 ok", ping.status === 200 && ping.json?.ok === true, `status=${ping.status}`);

console.log("[2] 状态快照");
const state = await get("/dsh-forge-console/api/state");
check("GET /api/state 200", state.status === 200, `status=${state.status}`);
check("含 champion", Boolean(state.json?.champion), JSON.stringify(state.json?.champion?.version));
check("含 config", Boolean(state.json?.config), JSON.stringify(state.json?.config?.mode));
check("含 doctor", Boolean(state.json?.doctor), `ok=${state.json?.doctor?.ok}, checks=${state.json?.doctor?.checks?.length}`);
check("含 wire", Boolean(state.json?.wire), `hits=${state.json?.wire?.probe?.hits}`);
check("含 bank", Boolean(state.json?.bank), `seeds=${state.json?.bank?.seeds}`);

console.log("[3] 提示词预览");
const prompt = await get("/dsh-forge-console/api/prompt");
check("GET /api/prompt 200", prompt.status === 200, `status=${prompt.status}`);
check("返回非空文本", typeof prompt.json?.text === "string" && prompt.json.text.length > 1000, `${prompt.json?.text?.length} 字符`);
check("含运行标记", /FORGE-CORE-ACTIVE/.test(prompt.json?.text || ""));

console.log("[4] 自愈动作");
const guard = await post("/dsh-forge-console/api/guard", {});
check("POST /api/guard 有响应", guard.status === 200 || guard.status === 500, `status=${guard.status}`);
check("返回结构可读", Boolean(guard.json), guard.text.slice(0, 80));

console.log("[5] 未知路由");
const nope = await get("/dsh-forge-console/api/nope");
check("未知路由不崩", nope.status === 404 || nope.status === 200, `status=${nope.status}`);

server.close();
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
