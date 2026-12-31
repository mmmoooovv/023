# -*- coding: utf-8 -*-
"""HTTP sidecar for dsh-shenghao-console.

Wraps the standalone 生蚝破甲 desktop app's bridge (ui_bridge.WebApi) so the DSH
sidebar plugin can drive it without opening a PyWebView window:

  GET  /health    sidecar + app status
  POST /call      {"method": "<WebApi method>", "args": [...]} -> {"ok": true, "result": ...}
  GET  /events    SSE stream of JS snippets emitted by WebApi._emit()

The sidecar only listens on 127.0.0.1 and talks to the app code already present
in SHENGHAO_APP_ROOT (default C:/Users/h2/Desktop/shenghao-pojia).
"""
import argparse
import json
import os
import queue
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def _app_root():
    root = os.environ.get("SHENGHAO_APP_ROOT") or "C:/Users/h2/Desktop/shenghao-pojia"
    return os.path.abspath(root)


APP_ROOT = _app_root()
if APP_ROOT not in sys.path:
    sys.path.insert(0, APP_ROOT)

import ui_bridge  # noqa: E402


class _Emitter:
    """Stands in for the PyWebView window: broadcasts evaluate_js() to SSE clients."""

    def __init__(self):
        self._subs = set()
        self._lock = threading.Lock()

    def add(self, q):
        with self._lock:
            self._subs.add(q)

    def remove(self, q):
        with self._lock:
            self._subs.discard(q)

    def evaluate_js(self, code):
        with self._lock:
            subs = list(self._subs)
        for q in subs:
            try:
                q.put_nowait(code)
            except queue.Full:
                pass


emitter = _Emitter()


def _dsh_home():
    """023 DSH runtime home. The 生蚝破甲 scripts default to ~/.dsh (Electron DSH);
    023's DSH-Rust keeps its data under %%APPDATA%%\DeepSeekHarnessRust\dsh-home."""
    cand = (
        os.environ.get("SHENGHAO_DSH_HOME")
        or os.environ.get("DSH_HOME")
        or os.path.join(os.environ.get("APPDATA", ""), "DeepSeekHarnessRust", "dsh-home")
    )
    return os.path.abspath(cand) if cand and os.path.isdir(cand) else ""


DSH_HOME = _dsh_home()
if DSH_HOME:
    os.environ["DSH_HOME"] = DSH_HOME

api = ui_bridge.WebApi()
api.attach_window(emitter)
if DSH_HOME:
    api._manual_dirs["dsh"] = DSH_HOME
ALLOWED = sorted(n for n in dir(api) if not n.startswith("_") and callable(getattr(api, n, None)))


def _pick_manual_dir(key):
    """Folder picker fallback when no PyWebView window is attached."""
    if key not in api._meta_by_key:
        return False
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        folder = filedialog.askdirectory(title="选择配置目录")
        root.destroy()
        if folder and os.path.isdir(folder):
            api._manual_dirs[key] = folder
            api._log("[目录] 已为 %s 指定配置目录：%s" % (api._name_map.get(key, key), folder))
            api.scan_env(silent=True)
            api._toast("已指定目录", "ok")
            return True
    except Exception as e:  # pragma: no cover - depends on desktop session
        api._toast("选择目录失败：%s" % e, "err")
    return False


def call_method(method, args):
    if method not in ALLOWED:
        raise ValueError("unknown method: %s" % (method,))
    if not isinstance(args, list):
        args = []
    if method == "pick_manual_dir":
        return _pick_manual_dir(*args)
    return getattr(api, method)(*args)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, fmt, *args):  # keep stderr quiet; index.js captures it
        pass

    def _send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send_json(200, {
                "ok": True,
                "appRoot": APP_ROOT,
                "version": getattr(api.core, "APP_VER", ""),
                "methods": len(ALLOWED),
            })
            return
        if path == "/events":
            self.send_response(200)
            self.send_header("content-type", "text/event-stream; charset=utf-8")
            self.send_header("cache-control", "no-cache")
            self.end_headers()
            q = queue.Queue(maxsize=200)
            emitter.add(q)
            try:
                self.wfile.write(b": connected\n\n")
                self.wfile.flush()
                while True:
                    try:
                        code = q.get(timeout=15)
                        self.wfile.write(("data: " + json.dumps(code, ensure_ascii=False) + "\n\n").encode("utf-8"))
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
            except Exception:
                pass
            finally:
                emitter.remove(q)
            return
        self._send_json(404, {"ok": False, "error": "unknown route"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path != "/call":
            self._send_json(404, {"ok": False, "error": "unknown route"})
            return
        try:
            length = int(self.headers.get("content-length") or 0)
            payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            result = call_method(payload.get("method"), payload.get("args"))
            self._send_json(200, {"ok": True, "result": result})
        except Exception as e:
            sys.stderr.write("[bridge] call failed: %s\n%s" % (e, traceback.format_exc()))
            sys.stderr.flush()
            self._send_json(200, {"ok": False, "error": str(e)})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0)
    ns = ap.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", ns.port), Handler)
    print("SHX_BRIDGE_PORT=%d" % server.server_address[1], flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
