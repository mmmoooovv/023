/**
 * dsh-shenghao-console — host half.
 *
 * Ports the standalone 生蚝破甲 desktop console (shenghao-pojia) into the DSH
 * sidebar. The original UI (ui_app.html) is served unmodified with a small
 * shim, and its actions are forwarded to a loopback Python sidecar that
 * wraps the app's own bridge (ui_bridge.WebApi):
 *
 *   GET  /dsh-shenghao-console/                 desktop UI page (with shim)
 *   GET  /dsh-shenghao-console/assets/shim.js   PyWebView -> HTTP shim
 *   GET  /dsh-shenghao-console/api/health       plugin + sidecar status
 *   GET  /dsh-shenghao-console/api/overview     installed / injected summary
 *   POST /dsh-shenghao-console/api/call         {"method","args"} -> WebApi call
 *   GET  /dsh-shenghao-console/api/events       SSE stream of emitted JS
 *
 * The sidecar listens on 127.0.0.1 only and is stopped with the plugin.
 *
 * @module dsh-shenghao-console
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const name = "dsh-shenghao-console";

export const inject = ["webServer"];

const ROUTE = "/dsh-shenghao-console";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_APP_ROOT = path.resolve(HERE, "..", "..", "..", "shenghao-pojia");
const DEFAULT_APP_ROOT = fs.existsSync(BUNDLED_APP_ROOT) ? BUNDLED_APP_ROOT : "C:/Users/h2/Desktop/shenghao-pojia";

let pluginConfig = {};

function appRoot() {
  return pluginConfig.appRoot || process.env.SHENGHAO_APP_ROOT || DEFAULT_APP_ROOT;
}

function pythonCandidates() {
  const list = [
    pluginConfig.python,
    process.env.SHENGHAO_PYTHON,
    "python",
    "python3",
    "C:/Users/h2/.local/bin/python.exe",
    "C:/Users/h2/AppData/Local/Programs/Python/Python313/python.exe",
  ];
  return [...new Set(list.filter(Boolean))];
}

const sidecar = { child: null, port: 0, starting: null, error: "" };

function startSidecar() {
  if (sidecar.child && sidecar.port && sidecar.child.exitCode === null) {
    return Promise.resolve(sidecar.port);
  }
  if (sidecar.starting) return sidecar.starting;

  const script = path.join(HERE, "bridge", "bridge_server.py");
  const candidates = pythonCandidates();

  const tryCandidate = (index) => {
    if (index >= candidates.length) {
      sidecar.error = "python not found (tried: " + candidates.join(", ") + ")";
      return Promise.reject(new Error(sidecar.error));
    }
    const bin = candidates[index];
    return new Promise((resolve, reject) => {
      let settled = false;
      let stderr = "";
      let stdoutBuf = "";
      const child = spawn(bin, [script, "--port", "0"], {
        env: { ...process.env, SHENGHAO_APP_ROOT: appRoot(), PYTHONIOENCODING: "utf-8" },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      sidecar.child = child;
      sidecar.port = 0;
      sidecar.error = "";

      const fail = (why) => {
        if (settled) return;
        settled = true;
        try {
          child.kill();
        } catch {
          /* already gone */
        }
        sidecar.child = null;
        sidecar.port = 0;
        if (index + 1 < candidates.length) resolve(tryCandidate(index + 1));
        else {
          sidecar.error = why + (stderr ? " :: " + stderr.trim().split("\n").slice(-3).join(" | ") : "");
          reject(new Error(sidecar.error));
        }
      };

      const timer = setTimeout(() => fail("sidecar start timeout"), 25000);

      child.stdout.on("data", (chunk) => {
        stdoutBuf += chunk.toString("utf8");
        let nl;
        while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          const m = /^SHX_BRIDGE_PORT=(\d+)$/.exec(line);
          if (m && !settled) {
            settled = true;
            clearTimeout(timer);
            sidecar.port = Number(m[1]);
            resolve(sidecar.port);
          }
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-4000);
      });
      child.on("error", (err) => fail("spawn " + bin + ": " + err.message));
      child.on("exit", (code) => {
        if (sidecar.child === child) {
          sidecar.child = null;
          sidecar.port = 0;
        }
        if (!settled) fail("sidecar exited early (" + code + ")");
      });
    });
  };

  sidecar.starting = tryCandidate(0).finally(() => {
    sidecar.starting = null;
  });
  return sidecar.starting;
}

function httpJson(port, method, urlPath, payload) {
  return new Promise((resolve, reject) => {
    const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload), "utf8");
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers: body
          ? { "content-type": "application/json; charset=utf-8", "content-length": body.length }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode, json: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode, json: { ok: false, error: text.slice(0, 500) } });
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function callSidecar(method, args) {
  const port = await startSidecar();
  const res = await httpJson(port, "POST", "/call", { method, args: args || [] });
  return res.json;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function readBody(req, limit = 1_048_576) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function serveUi(res) {
  const uiPath = path.join(appRoot(), "ui_app.html");
  let html;
  try {
    html = fs.readFileSync(uiPath, "utf8");
  } catch (err) {
    sendJson(res, 503, {
      ok: false,
      error: "ui_app.html not found under " + appRoot(),
      detail: String(err?.message || err),
    });
    return;
  }
  const tag = '<script src="' + ROUTE + '/assets/shim.js"></script>';
  if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, tag + "\n</head>");
  else html = tag + "\n" + html;
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

function proxyEvents(req, res) {
  startSidecar()
    .then((port) => {
      const upstream = http.request(
        { host: "127.0.0.1", port, path: "/events", method: "GET", headers: { accept: "text/event-stream" } },
        (up) => {
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache, no-transform",
            connection: "close",
          });
          up.on("data", (chunk) => res.write(chunk));
          up.on("end", () => {
            try {
              res.end();
            } catch {
              /* closed */
            }
          });
        },
      );
      upstream.on("error", () => {
        try {
          sendJson(res, 502, { ok: false, error: "sidecar events unavailable" });
        } catch {
          /* headers already sent */
        }
      });
      req.on("close", () => upstream.destroy());
      upstream.end();
    })
    .catch((err) => sendJson(res, 503, { ok: false, error: String(err?.message || err) }));
}

async function handle(req, res) {
  const rawUrl = String(req.url || "/");
  const qIndex = rawUrl.indexOf("?");
  let pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  if (pathname.startsWith(ROUTE)) pathname = pathname.slice(ROUTE.length) || "/";
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

  try {
    if ((pathname === "/" || pathname === "/app") && req.method === "GET") {
      serveUi(res);
      return;
    }
    if (pathname === "/assets/shim.js" && req.method === "GET") {
      const shim = fs.readFileSync(path.join(HERE, "assets", "shim.js"));
      res.writeHead(200, {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(shim);
      return;
    }
    if (pathname === "/api/health" && req.method === "GET") {
      const root = appRoot();
      let sidecarStatus = { running: Boolean(sidecar.port), port: sidecar.port || null, error: sidecar.error || "" };
      try {
        const port = await startSidecar();
        const h = await httpJson(port, "GET", "/health");
        sidecarStatus = { ...sidecarStatus, running: true, port, appVersion: h.json?.version || "" };
      } catch (err) {
        sidecarStatus.error = String(err?.message || err);
      }
      sendJson(res, 200, {
        ok: true,
        plugin: name,
        appRoot: root,
        appPresent: fs.existsSync(path.join(root, "ui_app.html")),
        sidecar: sidecarStatus,
      });
      return;
    }
    if (pathname === "/api/overview" && req.method === "GET") {
      const result = await callSidecar("get_init_state", []);
      if (!result.ok) {
        sendJson(res, 502, result);
        return;
      }
      const state = result.result || {};
      const installedMap = state.installed || {};
      const injectedMap = state.injected || {};
      const installedKeys = Object.keys(installedMap).filter((k) => installedMap[k]);
      const injectedKeys = installedKeys.filter((k) => injectedMap[k]);
      sendJson(res, 200, {
        ok: true,
        version: state.version || "",
        isAdmin: Boolean(state.is_admin),
        targetsTotal: Array.isArray(state.targets) ? state.targets.length : 0,
        installed: installedKeys.length,
        injected: injectedKeys.length,
        installedKeys,
        injectedKeys,
        lastTarget: state.last_target || null,
      });
      return;
    }
    if (pathname === "/api/call" && req.method === "POST") {
      const text = await readBody(req);
      let payload = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid JSON body" });
        return;
      }
      if (!payload.method || typeof payload.method !== "string") {
        sendJson(res, 400, { ok: false, error: "method is required" });
        return;
      }
      try {
        const result = await callSidecar(payload.method, Array.isArray(payload.args) ? payload.args : []);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 502, { ok: false, error: String(err?.message || err) });
      }
      return;
    }
    if (pathname === "/api/events" && req.method === "GET") {
      proxyEvents(req, res);
      return;
    }
    sendJson(res, 404, { ok: false, error: "unknown route", path: pathname });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err?.message || err) });
  }
}

export function apply(ctx, config) {
  pluginConfig = config || {};

  const mount = () => {
    const dispose = ctx.webServer.register({
      kind: "prefix",
      path: ROUTE,
      handler: (req, res) => handle(req, res),
    });
    return () => {
      try {
        dispose();
      } catch {
        /* already disposed */
      }
      if (sidecar.child) {
        try {
          sidecar.child.kill();
        } catch {
          /* already gone */
        }
        sidecar.child = null;
        sidecar.port = 0;
      }
    };
  };

  if (typeof ctx.effect === "function") ctx.effect(mount);
  else mount();
}
