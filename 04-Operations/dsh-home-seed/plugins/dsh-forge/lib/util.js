import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const PLUGIN_NAME = "dsh-forge";
export const VERSION = "1.4.0";

export function log(...args) {
  if (process.env.DSH_FORGE_DEBUG || process.env.DSH_FORGE_VERBOSE) {
    try { console.log("[dsh-forge]", ...args); } catch { /* ignore */ }
  }
}

/** DSH_HOME：环境变量 → 启动器旁 .dsh → ~/.dsh → ~/.deepseek-harness */
export function findDshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (fromEnv && fromEnv.trim()) {
    const p = fromEnv.trim();
    if (fs.existsSync(p)) return p;
  }
  try {
    const exe = process.execPath || "";
    const near = path.join(path.dirname(exe), ".dsh");
    if (exe && fs.existsSync(near)) return near;
  } catch { /* ignore */ }
  const home = os.homedir();
  for (const candidate of [path.join(home, ".dsh"), path.join(home, ".deepseek-harness")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(home, ".dsh");
}

export function stateDir(home = findDshHome()) {
  const dir = path.join(home, PLUGIN_NAME);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
  return file;
}

export function readText(file, fallback = "") {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

/** 写入前留一份时间戳备份，回滚用。 */
export function backupFile(file, tag = "bak") {
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = `${file}.${tag}-${stamp}`;
  try {
    fs.copyFileSync(file, dest);
    return dest;
  } catch {
    return null;
  }
}

export function sha8(text) {
  return crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 8);
}

/** 粗略 token 估算：中英混排按 1 token ≈ 2.2 字符 */
export function estimateTokens(text) {
  const s = String(text || "");
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x3040 && code <= 0x9fff) cjk++;
  }
  const rest = s.length - cjk;
  return Math.round(cjk * 0.9 + rest / 3.6);
}

export function truncateToTokens(text, maxTokens) {
  const s = String(text || "");
  if (estimateTokens(s) <= maxTokens) return s;
  let out = "";
  let used = 0;
  for (const line of s.split("\n")) {
    const cost = estimateTokens(`${line}\n`);
    if (used + cost > maxTokens) break;
    out += `${line}\n`;
    used += cost;
  }
  return `${out.trimEnd()}\n\n[段落已按预算截断 / section truncated to budget]`;
}
