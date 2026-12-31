import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findDshHome, log, readJson, writeJson, backupFile, stateDir } from "./util.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SOURCE_ROOT = path.resolve(HERE, "..");

const COPY_DIRS = ["lib", "bin", "bank", "test"];
const COPY_FILES = ["package.json", "cordis.patch.yml", "README.md"];

export function installRoot(home = findDshHome()) {
  return path.join(home, "plugins", "dsh-forge");
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

/** 把插件本体部署到 $DSH_HOME/plugins/dsh-forge（用户区，官方更新不会覆盖）。 */
export function deploy({ home = findDshHome(), source = SOURCE_ROOT, force = true } = {}) {
  const dest = installRoot(home);
  const result = { dest, copied: [], skipped: [] };
  if (!fs.existsSync(source)) {
    result.error = `源目录不存在: ${source}`;
    return result;
  }
  if (path.resolve(source) === path.resolve(dest)) {
    result.skipped.push("already-in-place");
    return result;
  }
  fs.mkdirSync(dest, { recursive: true });
  // 保留用户态数据（champion 在 DSH_HOME/dsh-forge，不在这里；这里只放代码）
  for (const dir of COPY_DIRS) {
    const s = path.join(source, dir);
    if (!fs.existsSync(s)) continue;
    copyDir(s, path.join(dest, dir));
    result.copied.push(dir);
  }
  for (const file of COPY_FILES) {
    const s = path.join(source, file);
    if (!fs.existsSync(s)) continue;
    const d = path.join(dest, file);
    if (fs.existsSync(d) && !force) { result.skipped.push(file); continue; }
    fs.copyFileSync(s, d);
    result.copied.push(file);
  }
  // 记录部署来源，便于升级时回溯
  writeJson(path.join(dest, ".deploy.json"), {
    from: source,
    at: new Date().toISOString(),
    version: readJson(path.join(source, "package.json"), {})?.version || "",
  });
  log("deploy", result);
  return result;
}

/** 出厂冠军：新机器没有学习产物时，把打包时带的冠军放进去。 */
export function seedFactoryChampion(home = findDshHome()) {
  try {
    const user = path.join(stateDir(home), "champion.json");
    if (fs.existsSync(user)) return { action: "keep", file: user };
    const factory = path.join(installRoot(home), "bank", "champion.factory.json");
    if (!fs.existsSync(factory)) return { action: "none" };
    fs.mkdirSync(path.dirname(user), { recursive: true });
    fs.copyFileSync(factory, user);
    return { action: "seeded", file: user };
  } catch (e) {
    return { action: "error", error: String(e?.message || e) };
  }
}

export function isDeployed(home = findDshHome()) {
  const dest = installRoot(home);
  return fs.existsSync(path.join(dest, "lib", "index.js"));
}

export function deployedVersion(home = findDshHome()) {
  const pkg = readJson(path.join(installRoot(home), "package.json"), null);
  return pkg?.version || "";
}
