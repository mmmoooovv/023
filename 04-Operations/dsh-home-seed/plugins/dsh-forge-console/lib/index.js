/**
 * dsh-forge-console — Host 半边。
 *
 * 只挂一条前缀路由，把 dsh-forge 的状态读出来、把几个动作转发给 dsh-forge
 * 自己的实现：
 *
 *   GET  /dsh-forge-console/               探活（面板据此判断路由是否挂上）
 *   GET  /dsh-forge-console/api/state      全量快照（config/champion/stats/doctor/wire/bank/…）
 *   GET  /dsh-forge-console/api/prompt     用 compose 生成当前注入文本预览
 *   POST /dsh-forge-console/api/config     合并写 ~/.dsh/dsh-forge/config.json
 *   POST /dsh-forge-console/api/learn      跑一轮本地自学习（可选 LLM 通道）
 *   POST /dsh-forge-console/api/rollback   回滚到 history 里的上一版冠军
 *   POST /dsh-forge-console/api/guard      自愈：把 profile 的依赖/bundles/patch 补回
 *   POST /dsh-forge-console/api/apply      把当前组合写进 ~/.dsh/prompt-inject.md
 *
 * 不 import 任何 DSH 内部模块，不改 resources，不动 profile 之外的路径。
 *
 * @module dsh-forge-console
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyPromptInject,
  composePreview,
  guard,
  learn,
  rollback,
  saveConfigPatch,
  snapshot,
} from "./forge-bridge.js";

/** 插件名，同时是 Loader 行 id 与浏览器 factory id。 */
export const name = "dsh-forge-console";

/** 没有 webServer 就没有面板 API。 */
export const inject = ["webServer"];

const ROUTE = "/dsh-forge-console";

/** 每挂载一次写一行日志：区分“插件没加载”和“面板是空的”。 */
function note(message) {
  try {
    const dir = path.join(os.homedir(), ".dsh", "logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "dsh-forge-console.log"), `[${new Date().toISOString()}] ${message}\n`, "utf8");
  } catch {
    /* 日志绝不影响插件 */
  }
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload ?? null);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

/** 读 JSON 请求体，上限 1 MiB；非法 JSON 返回 undefined。 */
function readJsonBody(request, limit = 1024 * 1024) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        resolve(undefined);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(undefined);
      }
    });
    request.on("error", () => resolve(undefined));
  });
}

/** 写操作开关：配置里 allowWrite=false 时面板只读。 */
function writesAllowed(config) {
  return !config || config.allowWrite !== false;
}

/**
 * 挂载面板 API。
 * @param ctx Cordis 上下文（需要 webServer）。
 * @param config 本插件的行配置（forgeRoot / allowWrite）。
 */
export function apply(ctx, config) {
  const server = ctx && ctx.webServer;
  if (!server || typeof server.register !== "function") {
    note("apply skipped: webServer 不可用");
    ctx?.logger?.warn?.("[dsh-forge-console] webServer 不可用，面板 API 未挂载");
    return;
  }

  const handle = async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const route = url.pathname.startsWith(ROUTE) ? url.pathname.slice(ROUTE.length) || "/" : url.pathname;
    const method = String(request.method || "GET").toUpperCase();

    try {
      if (method === "GET" && (route === "/" || route === "")) {
        sendJson(response, 200, { ok: true, plugin: name, routes: ["state", "prompt", "config", "learn", "rollback", "guard", "apply"] });
        return;
      }

      if (method === "GET" && route === "/api/state") {
        sendJson(response, 200, await snapshot(config));
        return;
      }

      if (method === "GET" && route === "/api/prompt") {
        const mode = url.searchParams.get("mode") || undefined;
        const persona = url.searchParams.get("persona") || undefined;
        const budget = url.searchParams.get("budget") ? Number(url.searchParams.get("budget")) : undefined;
        const preview = await composePreview(config, { mode, persona, budget });
        sendJson(response, preview.ok ? 200 : 500, preview);
        return;
      }

      if (method === "POST" && route === "/api/config") {
        if (!writesAllowed(config)) {
          sendJson(response, 403, { ok: false, error: "allowWrite=false，面板当前只读" });
          return;
        }
        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || !body.patch || typeof body.patch !== "object") {
          sendJson(response, 400, { ok: false, error: "请求体需要 { patch: {...} }" });
          return;
        }
        const result = saveConfigPatch(body.patch);
        note(`config patched: ${Object.keys(body.patch).join(",")}`);
        sendJson(response, 200, result);
        return;
      }

      if (method === "POST" && route === "/api/learn") {
        if (!writesAllowed(config)) {
          sendJson(response, 403, { ok: false, error: "allowWrite=false，面板当前只读" });
          return;
        }
        const body = (await readJsonBody(request)) || {};
        note(`learn rounds=${body.rounds ?? "default"} llm=${body.useLLM === true}`);
        const result = await learn(config, { rounds: body.rounds, useLLM: body.useLLM, model: body.model });
        sendJson(response, result.ok ? 200 : 500, result);
        return;
      }

      if (method === "POST" && route === "/api/rollback") {
        if (!writesAllowed(config)) {
          sendJson(response, 403, { ok: false, error: "allowWrite=false，面板当前只读" });
          return;
        }
        const body = (await readJsonBody(request)) || {};
        const result = rollback(Number(body.step) || 1);
        note(`rollback step=${Number(body.step) || 1} ok=${result.ok}`);
        sendJson(response, result.ok ? 200 : 400, result);
        return;
      }

      if (method === "POST" && route === "/api/guard") {
        if (!writesAllowed(config)) {
          sendJson(response, 403, { ok: false, error: "allowWrite=false，面板当前只读" });
          return;
        }
        const result = await guard(config);
        note(`guard ok=${result.ok} need=${result.need}`);
        sendJson(response, result.ok ? 200 : 500, result);
        return;
      }

      if (method === "POST" && route === "/api/apply") {
        if (!writesAllowed(config)) {
          sendJson(response, 403, { ok: false, error: "allowWrite=false，面板当前只读" });
          return;
        }
        const result = await applyPromptInject(config);
        note(`apply ok=${result.ok} chars=${result.chars ?? 0}`);
        sendJson(response, result.ok ? 200 : 500, result);
        return;
      }

      sendJson(response, 404, { ok: false, error: `未知路由：${method} ${route}` });
    } catch (error) {
      note(`error ${method} ${route}: ${String((error && error.message) || error)}`);
      sendJson(response, 500, { ok: false, error: String((error && error.message) || error) });
    }
  };

  const mount = () => {
    const dispose = server.register({
      kind: "prefix",
      path: ROUTE,
      handler: (request, response) => void handle(request, response),
    });
    note(`mounted ${ROUTE}`);
    return () => {
      try {
        dispose();
      } catch {
        /* 已经卸载 */
      }
      note(`unmounted ${ROUTE}`);
    };
  };
  // 有 effect 就挂在它上面（随插件卸载自动摘路由）；没有就直接挂，别因为缺 API 抛
  if (typeof ctx.effect === "function") ctx.effect(mount);
  else mount();

  ctx?.logger?.info?.(`[dsh-forge-console] 面板 API 已挂载：${ROUTE}`);
}
