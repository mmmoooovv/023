import fs from "node:fs";
import path from "node:path";
import { findDshHome, log, readJson, writeJson, backupFile, readText } from "./util.js";

const CONSOLE_NAME = "dsh-forge-console";

function profileDir(home) {
  const desktop = path.join(home, "profiles", "desktop");
  if (fs.existsSync(desktop)) return desktop;
  try {
    for (const d of fs.readdirSync(path.join(home, "profiles"))) {
      const p = path.join(home, "profiles", d);
      if (fs.existsSync(path.join(p, "package.json"))) return p;
    }
  } catch { /* ignore */ }
  return null;
}

export function consoleInstallRoot(home = findDshHome()) {
  return path.join(home, "plugins", CONSOLE_NAME);
}

/** 面板插件是否已就位（目录里有 lib/client.js）。 */
export function consolePresent(home = findDshHome()) {
  return fs.existsSync(path.join(consoleInstallRoot(home), "lib", "client.js"));
}

/** 把面板注册进 profile：bundles 列表 + node_modules 链接。幂等。 */
export function linkConsole({ home = findDshHome(), write = true } = {}) {
  const dir = profileDir(home);
  const root = consoleInstallRoot(home);
  const result = { dir, root, changed: [], skipped: [], errors: [] };
  if (!dir) {
    result.errors.push("找不到 profile 目录");
    return result;
  }
  if (!fs.existsSync(path.join(root, "lib", "client.js"))) {
    result.errors.push(`面板插件未部署：${root}`);
    return result;
  }

  // package.json: bundles + 依赖
  try {
    const pkgPath = path.join(dir, "package.json");
    const pkg = readJson(pkgPath, null);
    if (!pkg) throw new Error("package.json 解析失败");
    let dirty = false;
    pkg.dsh = pkg.dsh || {};
    pkg.dsh.profile = pkg.dsh.profile || {};
    const bundles = (pkg.dsh.profile.bundles = pkg.dsh.profile.bundles || []);
    if (!bundles.includes(CONSOLE_NAME)) {
      const i = bundles.indexOf("dsh-forge");
      if (i >= 0) bundles.splice(i + 1, 0, CONSOLE_NAME);
      else bundles.push(CONSOLE_NAME);
      dirty = true;
    }
    pkg.dependencies = pkg.dependencies || {};
    const want = `link:${root.replace(/\\/g, "/")}`;
    if (String(pkg.dependencies[CONSOLE_NAME] || "").toLowerCase() !== want.toLowerCase()) {
      pkg.dependencies[CONSOLE_NAME] = want;
      dirty = true;
    }
    if (dirty) {
      if (write) { backupFile(pkgPath, "console"); writeJson(pkgPath, pkg); }
      result.changed.push("package.json");
    } else result.skipped.push("package.json");
  } catch (e) {
    result.errors.push(`package.json: ${e?.message || e}`);
  }

  // node_modules 链接
  try {
    const nm = path.join(dir, "node_modules");
    const link = path.join(nm, CONSOLE_NAME);
    let need = true;
    try {
      const real = fs.realpathSync(link);
      if (path.resolve(real).toLowerCase() === path.resolve(root).toLowerCase()) need = false;
    } catch { need = true; }
    if (need) {
      fs.mkdirSync(nm, { recursive: true });
      try { fs.rmSync(link, { recursive: true, force: true }); } catch { /* ignore */ }
      try { fs.symlinkSync(path.resolve(root), link, "junction"); }
      catch { fs.symlinkSync(path.resolve(root), link, "dir"); }
      result.changed.push("node_modules/dsh-forge-console");
    } else result.skipped.push("node_modules/dsh-forge-console");
  } catch (e) {
    result.errors.push(`node_modules: ${e?.message || e}`);
  }

  log("linkConsole", result);
  return result;
}

/** 体检：面板是否装好、client 声明是否干净（有 client.inject 就会白屏）。 */
export function consoleStatus(home = findDshHome()) {
  const root = consoleInstallRoot(home);
  const dir = profileDir(home);
  const pkg = readJson(path.join(root, "package.json"), null);
  const client = pkg?.dsh?.client || null;
  let bundled = false;
  if (dir) {
    const prof = readJson(path.join(dir, "package.json"), null);
    bundled = Boolean(prof?.dsh?.profile?.bundles?.includes(CONSOLE_NAME));
  }
  return {
    present: fs.existsSync(path.join(root, "lib", "client.js")),
    version: pkg?.version || "",
    bundled,
    clientDecl: client,
    // 关键防线：dsh.client.inject 列了客户端模块名就会让主 UI 加载卡死
    hasRiskyInject: Boolean(client && Array.isArray(client.inject) && client.inject.length > 0),
    linked: fs.existsSync(path.join(dir || "", "node_modules", CONSOLE_NAME)),
  };
}
