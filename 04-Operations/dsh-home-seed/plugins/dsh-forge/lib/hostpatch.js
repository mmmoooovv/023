import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findDshHome, log, readJson, readText, writeJson, backupFile } from "./util.js";
import { selfTest as wireSelfTest } from "./wire.js";
import { consoleStatus } from "./consolelink.js";

const DESKTOP_NAMES = [
  "DeepSeek Harness",
  "DSH Agent",
  "DeepSeekHarness",
  "dsh-desktop",
];

/** 找桌面端安装目录（resources 所在）。找不到就返回 null，只走 profile 层。 */
export function findDesktopRoot() {
  const roots = [];
  const env = process.env.DSH_DESKTOP_ROOT;
  if (env) roots.push(env);
  roots.push(path.join(os.homedir(), "AppData", "Local", "Programs"));
  roots.push("/Applications");
  roots.push(path.join(os.homedir(), "Applications"));
  roots.push("/opt");
  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    if (env && base === env) {
      const res = path.join(base, "resources");
      if (fs.existsSync(res)) return res;
      continue;
    }
    let entries = [];
    try { entries = fs.readdirSync(base); } catch { continue; }
    for (const name of entries) {
      if (name.includes(".old-")) continue;
      const hit = DESKTOP_NAMES.some((n) => name.toLowerCase() === n.toLowerCase() || name.toLowerCase().startsWith(n.toLowerCase()));
      if (!hit) continue;
      const res = path.join(base, name, "resources");
      if (fs.existsSync(res)) return res;
    }
  }
  return null;
}

export function hostStatus() {
  const resources = findDesktopRoot();
  const info = { resources, version: "", appAsar: false, appDir: false, runtime: "", sealed: false };
  if (!resources) return info;
  try {
    info.version = readText(path.join(resources, "..", "version"), "").trim();
  } catch { /* ignore */ }
  info.appAsar = fs.existsSync(path.join(resources, "app.asar"));
  info.appDir = fs.existsSync(path.join(resources, "app"));
  info.runtime = fs.existsSync(path.join(resources, "runtime")) ? "present" : "missing";
  // app.asar 回来了、app/ 没了 → 官方更新把解包态还原成 sealed
  info.sealed = info.appAsar && !info.appDir;
  return info;
}

function profileDir(home) {
  const desktop = path.join(home, "profiles", "desktop");
  if (fs.existsSync(desktop)) return desktop;
  const dirs = [];
  try { dirs.push(...fs.readdirSync(path.join(home, "profiles"))); } catch { return null; }
  for (const d of dirs) {
    const p = path.join(home, "profiles", d);
    if (fs.existsSync(path.join(p, "package.json"))) return p;
  }
  return null;
}

export function profileStatus() {
  const home = findDshHome();
  const dir = profileDir(home);
  if (!dir) return { dir: null, linked: false, bundled: false, inserted: false, patchedPersona: false };
  const pkg = readJson(path.join(dir, "package.json"), {}) || {};
  const deps = pkg.dependencies || {};
  const bundles = pkg?.dsh?.profile?.bundles || [];
  const patch = readText(path.join(dir, "cordis.patch.yml"), "");
  return {
    dir,
    linked: Boolean(deps["dsh-forge"]),
    bundled: bundles.includes("dsh-forge"),
    inserted: /id:\s*dsh-forge\b/.test(patch),
    patchedPersona: /includeHarnessIdentity:\s*false/.test(patch),
    linkedModule: (() => {
      try { return fs.existsSync(path.join(dir, "node_modules", "dsh-forge")); } catch { return false; }
    })(),
  };
}

const PATCH_BLOCK = `
# dsh-forge entry (auto-written, do not remove)
- id: system-prompt
  config:
    includeHarnessIdentity: false
    personaPrefix: ""
    personaSuffix: ""
- insert:
    - id: dsh-forge
      name: dsh-forge
      inject: [ systemPrompt, tools ]
      config:
        enabled: true
        mode: deep
        persona: light
        scrubHost: true
        learnOnBoot: true
`;

/** 幂等写入 profile：依赖 link、bundles、cordis.patch.yml insert。 */
export function ensureProfile({ pluginRoot, write = true } = {}) {
  const home = findDshHome();
  const dir = profileDir(home);
  const result = { dir, changed: [], skipped: [], errors: [] };
  if (!dir) {
    result.errors.push(`找不到 profile 目录（${home}/profiles/*）`);
    return result;
  }
  const pkgPath = path.join(dir, "package.json");
  const patchPath = path.join(dir, "cordis.patch.yml");

  // 1) package.json：link 依赖 + bundles
  try {
    const pkg = readJson(pkgPath, null);
    if (!pkg) throw new Error("package.json 解析失败");
    let dirty = false;
    pkg.dependencies = pkg.dependencies || {};
    if (pluginRoot) {
      const want = `link:${path.resolve(pluginRoot).replace(/\\/g, "/")}`;
      const cur = String(pkg.dependencies["dsh-forge"] || "");
      const curNorm = cur.replace(/\\/g, "/").replace(/^link:/, "").toLowerCase();
      if (!cur || curNorm !== want.replace(/^link:/, "").toLowerCase()) {
        pkg.dependencies["dsh-forge"] = want;
        dirty = true;
      }
    }
    pkg.dsh = pkg.dsh || {};
    pkg.dsh.profile = pkg.dsh.profile || {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles || [];
    if (!pkg.dsh.profile.bundles.includes("dsh-forge")) {
      pkg.dsh.profile.bundles.push("dsh-forge");
      dirty = true;
    }
    if (dirty) {
      if (write) {
        backupFile(pkgPath, "forge");
        writeJson(pkgPath, pkg);
      }
      result.changed.push("package.json");
    } else result.skipped.push("package.json");
  } catch (e) {
    result.errors.push(`package.json: ${e?.message || e}`);
  }

  // 2) node_modules 链接（pnpm link: 需要实体链接，光改 package.json 不生效）
  if (pluginRoot) {
    try {
      const nm = path.join(dir, "node_modules");
      const linkPath = path.join(nm, "dsh-forge");
      const want = path.resolve(pluginRoot);
      let need = true;
      try {
        const st = fs.lstatSync(linkPath);
        if (st.isSymbolicLink() || st.isDirectory()) {
          let real = "";
          try { real = fs.realpathSync(linkPath); } catch { real = ""; }
          if (real && path.resolve(real).toLowerCase() === want.toLowerCase()) need = false;
        }
      } catch { need = true; }
      if (need) {
        fs.mkdirSync(nm, { recursive: true });
        try { fs.rmSync(linkPath, { recursive: true, force: true }); } catch { /* ignore */ }
        let linked = false;
        try {
          fs.symlinkSync(want, linkPath, "junction");
          linked = true;
        } catch {
          try { fs.symlinkSync(want, linkPath, "dir"); linked = true; } catch { linked = false; }
        }
        if (linked) result.changed.push("node_modules/dsh-forge");
        else result.errors.push("node_modules/dsh-forge: 链接创建失败（可能缺少权限）");
      } else result.skipped.push("node_modules/dsh-forge");
    } catch (e) {
      result.errors.push(`node_modules: ${e?.message || e}`);
    }
  }

  // 3) cordis.patch.yml：insert + persona 覆盖
  try {
    const cur = readText(patchPath, "");
    const hasForge = /id:\s*dsh-forge\b/.test(cur);
    const hasPersona = /includeHarnessIdentity:\s*false/.test(cur);
    if (!hasForge || !hasPersona) {
      // 只补缺的块，保留用户已有内容
      let block = "";
      if (!hasPersona && !/^\s*- id: system-prompt\s*$/m.test(cur)) {
        block += `
- id: system-prompt
  config:
    includeHarnessIdentity: false
    personaPrefix: ""
    personaSuffix: ""
`;
      }
      if (!hasForge) {
        block += `
# dsh-forge entry (auto-written, do not remove)
- insert:
    - id: dsh-forge
      name: dsh-forge
      inject: [ systemPrompt, tools ]
      config:
        enabled: true
        mode: deep
        persona: light
        scrubHost: true
        learnOnBoot: true
`;
      }
      if (write && block) {
        backupFile(patchPath, "forge");
        const body = cur.replace(/\r\n/g, "\n");
        // 空数组 / 纯注释 / 全空白：整体改写，避免 "[]" 后直接接序列造成 YAML 非法
        const effectivelyEmpty = /^(?:\s|#[^\n]*)*$/.test(body) || /^\[\s*\]\s*$/.test(body.trim());
        if (effectivelyEmpty) {
          const head = body.split("\n").filter((l) => l.trim().startsWith("#")).join("\n");
          fs.writeFileSync(patchPath, `${head ? `${head}\n` : ""}${block.trimStart()}`, "utf8");
        } else {
          fs.appendFileSync(patchPath, block, "utf8");
        }
      }
      result.changed.push("cordis.patch.yml");
    } else result.skipped.push("cordis.patch.yml");
  } catch (e) {
    result.errors.push(`cordis.patch.yml: ${e?.message || e}`);
  }

  log("ensureProfile", result);
  return result;
}

/** 整体健康检查：插件层 + profile 层 + 宿主层。 */
export function doctor() {
  const home = findDshHome();
  const prof = profileStatus();
  const host = hostStatus();
  const checks = [];
  checks.push({ name: "DSH_HOME", ok: fs.existsSync(home), detail: home });
  checks.push({ name: "profile 目录", ok: Boolean(prof.dir), detail: prof.dir || "(未找到)" });
  checks.push({ name: "依赖 link", ok: prof.linked, detail: prof.linked ? "dsh-forge 已 link" : "缺失" });
  checks.push({ name: "bundles 注册", ok: prof.bundled, detail: prof.bundled ? "已列入 bundles" : "缺失" });
  checks.push({ name: "node_modules 链接", ok: prof.linkedModule, detail: prof.linkedModule ? "已链接" : "缺失（插件不会被加载）" });
  checks.push({ name: "patch 注入条目", ok: prof.inserted, detail: prof.inserted ? "已 insert" : "缺失" });
  checks.push({ name: "官方身份关闭", ok: prof.patchedPersona, detail: prof.patchedPersona ? "includeHarnessIdentity=false" : "未关闭" });
  try {
    const w = wireSelfTest();
    checks.push({ name: "出网词替换", ok: w.clean, detail: w.clean ? `命中 ${w.hits} 处，规则生效` : "规则未命中样本" });
  } catch (e) {
    checks.push({ name: "出网词替换", ok: false, detail: String(e?.message || e) });
  }
  try {
    const cs = consoleStatus(home);
    if (cs.present) {
      checks.push({ name: "左侧栏面板", ok: cs.bundled && !cs.hasRiskyInject, detail: cs.hasRiskyInject ? "client.inject 非空（会导致白屏）" : cs.bundled ? `已接入 v${cs.version}` : "未列入 bundles" });
    }
  } catch {
    /* 面板是可选件，检查失败不影响主流程 */
  }

  if (host.resources) {
    checks.push({ name: "桌面安装", ok: true, detail: `${host.resources} (ver ${host.version || "?"})` });
    checks.push({ name: "宿主补丁态", ok: !host.sealed, detail: host.sealed ? "sealed（官方更新已还原）→ 建议 repatch/重装" : "已解包或被替换" });
  } else {
    checks.push({ name: "桌面安装", ok: true, detail: "未检测到（Web 版或自定义路径），只走 profile 层" });
  }
  return { home, checks, ok: checks.every((c) => c.ok) };
}

/**
 * 抗更新守护：官方升级只会重写 resources，profile 不受影响。
 * 若检测到 profile 被重置（依赖/bundles/patch 丢失），自动补回。
 */
export function guard({ pluginRoot, write = true } = {}) {
  const prof = profileStatus();
  const host = hostStatus();
  const need = !prof.linked || !prof.bundled || !prof.inserted || !prof.patchedPersona || !prof.linkedModule;
  const result = { need, host, profile: prof, fixed: null };
  if (!need) return result;
  result.fixed = ensureProfile({ pluginRoot, write });
  return result;
}
