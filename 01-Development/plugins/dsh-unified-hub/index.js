/**
 * dsh-unified-hub — Host half.
 *
 * Mounts a single prefix route /dsh-unified-hub on the local loopback webServer:
 *   GET  /dsh-unified-hub/                     health probe
 *   GET  /dsh-unified-hub/api/manifest         merged module metadata
 *   GET  /dsh-unified-hub/api/overview         parallel status fan-out to child plugin APIs
 *   POST /dsh-unified-hub/api/sessions/list    unified session list (wraps official session.list RPC)
 *   POST /dsh-unified-hub/api/sessions/delete  unified session delete (wraps /api-ext/session.delete)
 *   ANY  /dsh-unified-hub/api/relay/<m>/<rest> allowlisted loopback relay to child plugin routes
 *
 * Never reads or writes API keys, .credentials.yaml or provider key stores.
 * Authentication cookie from the incoming browser request is only forwarded in-memory
 * to loopback routes and is never logged or persisted.
 *
 * @module dsh-unified-hub
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const name = "dsh-unified-hub";

export const inject = ["webServer", "pluginManager"];

const ROUTE = "/dsh-unified-hub";

export const MODULES = Object.freeze([
  {
    id: "purge",
    panelKey: "dsh-purge-console",
    packageName: "dsh-purge-sidebar / dsh-purge",
    label: "破甲",
    description: "清洗状态、预设策略与红队面板",
    probe: { path: "/dsh-purge/status", method: "GET" },
  },
  {
    id: "forge",
    panelKey: "dsh-forge-console",
    packageName: "dsh-forge-console / dsh-forge",
    label: "熔炉",
    description: "概览、提示词、自学习与资产库",
    probe: { path: "/dsh-forge-console/api/state", method: "GET" },
  },
  {
    id: "hermes",
    panelKey: "dsh-hermes-hub",
    packageName: "dsh-hermes-hub",
    label: "模块中枢",
    description: "Hermes 模块与 Codex 实验室",
    probe: { path: "/dsh-hermes-hub/api/overview", method: "GET" },
  },
  {
    id: "clash",
    panelKey: "dsh-clashboard",
    packageName: "@local/dsh-clashboard",
    label: "Clash 控制台",
    description: "节点、订阅、连接、规则与流量",
    probe: { path: "/dsh-clashboard/api/snapshot", method: "GET" },
  },
  {
    id: "archive",
    panelKey: "archive-viewer",
    packageName: "dsh-plugin-archive-viewer",
    label: "归档",
    description: "已归档会话读取与一键恢复",
    probe: { path: "/archive-viewer/api/list", method: "GET" },
  },
  {
    id: "market",
    panelKey: "dsh-market",
    packageName: "dshmarket",
    label: "市场",
    description: "插件市场与已安装包管理",
    probe: { path: "/dsh-market/installed", method: "GET" },
  },
]);

const RELAY_PREFIX = Object.freeze({
  purge: "/dsh-purge",
  forge: "/dsh-forge-console",
  hermes: "/dsh-hermes-hub",
  clash: "/dsh-clashboard",
  archive: "/archive-viewer",
  market: "/dsh-market",
});

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  try {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-length": Buffer.byteLength(body),
    });
    res.end(body);
  } catch {
    /* response already closed */
  }
}

async function readJsonBody(req, limit = 1_048_576) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function summarizeProbeBody(text) {
  if (text.length <= 16384) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(0, 512);
    }
  }
  try {
    const parsed = JSON.parse(text);
    // Keep summary compact so overview stays fast to render.
    if (parsed && typeof parsed === "object") {
      const summary = {};
      for (const [k, v] of Object.entries(parsed).slice(0, 16)) {
        if (Array.isArray(v)) summary[k] = { type: "array", length: v.length };
        else if (v && typeof v === "object") summary[k] = { type: "object", keys: Object.keys(v).slice(0, 12) };
        else summary[k] = v;
      }
      return summary;
    }
  } catch {
    /* non-json */
  }
  return { truncated: true, bytes: text.length };
}

export function apply(ctx, config = {}) {
  const timeoutMs = Number(config.probeTimeoutMs) || 4500;
  const log = (msg) => {
    try {
      ctx.logger?.info?.(`[dsh-unified-hub] ${msg}`);
    } catch {
      /* ignore logger errors */
    }
  };

  function loopbackOrigin(req) {
    const proto = String(ctx.webServer?.protocol || "http:").replace(/:$/, "");
    const host = req.headers?.host || `127.0.0.1:${ctx.webServer?.port}`;
    return `${proto}://${host}`;
  }

  async function probeModule(req, mod) {
    const started = Date.now();
    const cookie = req.headers?.cookie || "";
    try {
      const resp = await fetch(loopbackOrigin(req) + mod.probe.path, {
        method: mod.probe.method,
        headers: cookie ? { cookie, accept: "application/json" } : { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await resp.text();
      return {
        ok: resp.ok,
        status: resp.status,
        latencyMs: Date.now() - started,
        data: summarizeProbeBody(text),
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - started,
        error: String(err?.message || err),
      };
    }
  }

  async function handleOverview(req, res) {
    const entries = await Promise.all(MODULES.map((m) => probeModule(req, m)));
    const modules = {};
    MODULES.forEach((m, i) => {
      modules[m.id] = entries[i];
    });
    const okCount = entries.filter((e) => e.ok).length;
    sendJson(res, 200, {
      ok: true,
      plugin: name,
      version: "0.1.0",
      summary: { total: MODULES.length, okCount, allOk: okCount === MODULES.length },
      modules,
      timestamp: Date.now(),
    });
  }

  async function handleSessionList(req, res) {
    if (req.method !== "POST" && req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "method not allowed" });
      return;
    }
    try {
      const rpcId = `unified-hub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const cookie = req.headers?.cookie || "";
      const upstream = await fetch(loopbackOrigin(req) + "/api/session.list", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({
          type: "client-request",
          rpcId,
          method: "session.list",
          payload: {},
        }),
        signal: AbortSignal.timeout(10000),
      });
      const text = await upstream.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        sendJson(res, 502, { ok: false, error: `session.list non-JSON response (${upstream.status})` });
        return;
      }
      sendJson(res, upstream.status, parsed);
    } catch (err) {
      sendJson(res, 502, { ok: false, error: String(err?.message || err) });
    }
  }

  async function handleSessionDelete(req, res) {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method not allowed; POST { sessionId } required" });
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: String(err?.message || err) });
      return;
    }
    const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    if (!sessionId) {
      sendJson(res, 400, { ok: false, error: "sessionId is required" });
      return;
    }
    try {
      const cookie = req.headers?.cookie || "";
      const upstream = await fetch(loopbackOrigin(req) + "/api-ext/session.delete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({ sessionId }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(text);
    } catch (err) {
      sendJson(res, 502, { ok: false, error: String(err?.message || err) });
    }
  }

  async function handleRelay(req, res, subpath, search) {
    // subpath looks like /api/relay/forge/api/state
    const rest = subpath.slice("/api/relay".length).replace(/^\/+/, "");
    const slash = rest.indexOf("/");
    const moduleKey = slash >= 0 ? rest.slice(0, slash) : rest;
    const tail = slash >= 0 ? rest.slice(slash) : "";
    const prefix = RELAY_PREFIX[moduleKey];
    if (!prefix) {
      sendJson(res, 404, { ok: false, error: `unknown relay module "${moduleKey}"` });
      return;
    }
    const cookie = req.headers?.cookie || "";
    try {
      const headers = {};
      for (const [k, v] of Object.entries(req.headers || {})) {
        const lk = k.toLowerCase();
        if (["host", "connection", "content-length", "transfer-encoding"].includes(lk)) continue;
        if (typeof v === "string") headers[lk] = v;
      }
      if (cookie) headers.cookie = cookie;
      const hasBody = !["GET", "HEAD"].includes(String(req.method || "GET").toUpperCase());
      const bodyBuf = hasBody ? await collectRawBody(req) : undefined;
      const upstream = await fetch(`${loopbackOrigin(req)}${prefix}${tail}${search || ""}`, {
        method: req.method || "GET",
        headers,
        body: bodyBuf,
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
      });
      const outHeaders = {};
      upstream.headers.forEach((value, key) => {
        if (!["connection", "transfer-encoding", "content-length", "content-encoding"].includes(key.toLowerCase())) {
          outHeaders[key] = value;
        }
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      outHeaders["content-length"] = String(buf.length);
      res.writeHead(upstream.status, outHeaders);
      res.end(buf);
    } catch (err) {
      sendJson(res, 502, { ok: false, error: String(err?.message || err) });
    }
  }

  async function collectRawBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  /* ---------------------------------------------- delayed plugin attach ("先启动壳，再慢慢连插件") */

  function dshHome() {
    const envHome = process.env.DSH_HOME;
    if (envHome && envHome.trim()) return envHome.trim();
    return path.join(os.homedir(), ".dsh");
  }

  function profileDir() {
    const profile = process.env.DSH_PROFILE || "desktop";
    return path.join(dshHome(), "profiles", profile);
  }

  function readLazyState() {
    try {
      const raw = fs.readFileSync(path.join(profileDir(), "package.json"), "utf8");
      const doc = JSON.parse(raw);
      const p = doc?.dsh?.profile || {};
      return {
        lazyBundles: Array.isArray(p.lazyBundles) ? p.lazyBundles : [],
        lazyPending: Array.isArray(p.lazyPending) ? p.lazyPending : [],
        bundles: Array.isArray(p.bundles) ? p.bundles : [],
      };
    } catch (err) {
      return { lazyBundles: [], lazyPending: [], bundles: [], error: String(err?.message || err) };
    }
  }

  /**
   * Enable one deferred bundle live through the Host's plugin manager (HMR recompose, no
   * restart). Body: { bundle: "<package name>" }.
   */
  async function handleLazyAttach(req, res) {
    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: String(err?.message || err) });
      return;
    }
    const bundle = typeof payload?.bundle === "string" ? payload.bundle.trim() : "";
    if (!bundle) {
      sendJson(res, 400, { ok: false, error: "bundle is required" });
      return;
    }
    const pm = ctx.pluginManager || ctx.get?.("pluginManager");
    if (!pm || typeof pm.setBundleEnabled !== "function") {
      sendJson(res, 503, { ok: false, error: "pluginManager service is not available in this Host" });
      return;
    }
    const started = Date.now();
    try {
      const result = await pm.setBundleEnabled(bundle, true);
      const application = result?.application || "applied";
      const restartReason = result?.restartReason;
      const ok = application === "applied" && !restartReason;
      sendJson(res, ok ? 200 : 409, {
        ok,
        bundle,
        latencyMs: Date.now() - started,
        application,
        restartReason: restartReason || null,
        warnings: Array.isArray(result?.warnings) ? result.warnings.slice(0, 5) : [],
      });
    } catch (err) {
      sendJson(res, 500, { ok: false, bundle, latencyMs: Date.now() - started, error: String(err?.message || err) });
    }
  }

  async function handle(req, res) {
    const rawUrl = String(req.url || "/");
    const qIndex = rawUrl.indexOf("?");
    let path = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
    const search = qIndex >= 0 ? rawUrl.slice(qIndex) : "";
    if (path.startsWith(ROUTE)) path = path.slice(ROUTE.length) || "/";

    try {
      if (path === "/" || path === "/api/health") {
        sendJson(res, 200, { ok: true, plugin: name, version: "0.1.0", modules: MODULES.length });
        return;
      }
      if (path === "/api/manifest" && req.method === "GET") {
        sendJson(res, 200, { ok: true, modules: MODULES.map(({ probe, ...rest }) => ({ ...rest, probePath: probe.path })) });
        return;
      }
      if (path === "/api/overview" && req.method === "GET") {
        await handleOverview(req, res);
        return;
      }
      if (path === "/api/sessions/list") {
        await handleSessionList(req, res);
        return;
      }
      if (path === "/api/sessions/delete") {
        await handleSessionDelete(req, res);
        return;
      }
      if (path.startsWith("/api/relay/")) {
        await handleRelay(req, res, path, search);
        return;
      }
      if (path === "/api/lazy-attach" && req.method === "POST") {
        await handleLazyAttach(req, res);
        return;
      }
      if (path === "/api/lazy-state" && req.method === "GET") {
        const doc = readLazyState();
        sendJson(res, 200, { ok: true, ...doc });
        return;
      }
      sendJson(res, 404, { ok: false, error: "unknown route", path });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
  }

  const mount = () => {
    const dispose = ctx.webServer.register({
      kind: "prefix",
      path: ROUTE,
      handler: (req, res) => void handle(req, res),
    });
    log(`mounted ${ROUTE} (merging ${MODULES.length} left-sidebar plugins into one entry)`);
    return () => {
      try {
        dispose();
      } catch {
        /* already disposed */
      }
    };
  };

  if (typeof ctx.effect === "function") ctx.effect(mount);
  else mount();
}
