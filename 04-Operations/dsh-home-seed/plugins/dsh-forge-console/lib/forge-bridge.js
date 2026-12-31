/**
 * dsh-forge-console — dsh-forge 数据桥（Node 半边）。
 *
 * 只做三件事：
 *   1. 定位 dsh-forge 的包根与状态目录（~/.dsh/dsh-forge）；
 *   2. 读它的 config / champion / stats / outcomes / history / bank，汇总成一份快照；
 *   3. 需要“真逻辑”时（compose 预览、evolve 学习、doctor 体检、guard 自愈）
 *      动态 import dsh-forge 自己的 lib/*.js，绝不复制它的实现。
 *
 * 所有读操作都容错：文件缺失、JSON 破损、模块加载失败都降级为 `null` 或说明字段，
 * 面板据此渲染“未安装/数据缺失”，而不是抛出 500。
 *
 * @module dsh-forge-console/lib/forge-bridge
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const FORGE_NAME = "dsh-forge";

/* ------------------------------------------------------------------ paths */

/** DSH_HOME：环境变量 → 启动器旁 .dsh → ~/.dsh → ~/.deepseek-harness。 */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    const near = path.join(path.dirname(process.execPath || ""), ".dsh");
    if (process.execPath && fs.existsSync(near)) return near;
  } catch {
    /* ignore */
  }
  const home = os.homedir();
  for (const candidate of [path.join(home, ".dsh"), path.join(home, ".deepseek-harness")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(home, ".dsh");
}

/** 当前 profile 目录：优先 desktop，其次第一个带 package.json 的 profile。 */
export function profileDir() {
  const home = dshHome();
  const preferred = process.env.DSH_PROFILE_DIR;
  if (preferred && fs.existsSync(path.join(preferred, "package.json"))) return preferred;
  const desktop = path.join(home, "profiles", "desktop");
  if (fs.existsSync(path.join(desktop, "package.json"))) return desktop;
  const base = path.join(home, "profiles");
  let names = [];
  try {
    names = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return null;
  }
  for (const name of names) {
    const dir = path.join(base, name);
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
  }
  return null;
}

/** dsh-forge 的状态目录（config / champion / stats / outcomes / history）。 */
export function stateDir() {
  return path.join(dshHome(), FORGE_NAME);
}

/**
 * dsh-forge 包根。查找顺序：
 *   config.forgeRoot（非 auto）→ DSH_FORGE_ROOT → profile/node_modules/dsh-forge
 *   → ~/.dsh/plugins/dsh-forge
 */
export function forgeRoot(config) {
  const explicit = config && typeof config.forgeRoot === "string" ? config.forgeRoot.trim() : "";
  const candidates = [];
  if (explicit && explicit !== "auto") candidates.push(explicit);
  if (process.env.DSH_FORGE_ROOT) candidates.push(process.env.DSH_FORGE_ROOT);
  const profile = profileDir();
  if (profile) candidates.push(path.join(profile, "node_modules", FORGE_NAME));
  candidates.push(path.join(dshHome(), "plugins", FORGE_NAME));
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "lib", "index.js"))) return dir;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/* -------------------------------------------------------------------- io */

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function readText(file, fallback = "") {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
  return file;
}

function backupFile(file, tag = "console") {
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

function statOf(file) {
  try {
    const st = fs.statSync(file);
    return { chars: st.size, mtime: st.mtime.toISOString() };
  } catch {
    return null;
  }
}

/** 粗估 token（与 dsh-forge 自己的估算口径一致：CJK 0.9，其余 /3.6）。 */
export function estimateTokens(text) {
  const s = String(text || "");
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x3040 && code <= 0x9fff) cjk++;
  }
  return Math.round(cjk * 0.9 + (s.length - cjk) / 3.6);
}

/* --------------------------------------------------------- forge modules */

const moduleCache = new Map();

/** 动态 import dsh-forge 自己的一个 lib 模块；失败返回 null，绝不抛出。 */
async function forgeModule(root, rel) {
  if (!root) return null;
  const file = path.join(root, "lib", rel);
  const key = `${file}`;
  if (moduleCache.has(key)) return moduleCache.get(key);
  let mod = null;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (error) {
    mod = null;
  }
  moduleCache.set(key, mod);
  return mod;
}

/* ------------------------------------------------------------- snapshots */

const DEFAULT_CONFIG = {
  enabled: true,
  mode: "deep",
  persona: "light",
  budget: 12000,
  scrubHost: true,
  learnOnBoot: true,
  learnIntervalHours: 6,
  learnRounds: 3,
  llmAuto: true,
  llmVariants: 2,
  autoRepatch: true,
  guardIntervalMin: 5,
  wire: { enabled: true, onlyModelCalls: true, rules: [] },
  seedOnBootEmpty: true,
  judge: { endpoint: "", model: "", apiKeyEnv: "DSH_FORGE_API_KEY", timeoutMs: 45000 },
  verbose: false,
};

function loadConfig() {
  const raw = readJson(path.join(stateDir(), "config.json"), null);
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CONFIG, __exists: false };
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    wire: { ...DEFAULT_CONFIG.wire, ...(raw.wire || {}) },
    judge: { ...DEFAULT_CONFIG.judge, ...(raw.judge || {}) },
    __exists: true,
  };
}

function loadChampion() {
  const champ = readJson(path.join(stateDir(), "champion.json"), null);
  if (!champ || !String(champ.text || "").trim()) return null;
  return champ;
}

function loadStats() {
  return readJson(path.join(stateDir(), "stats.json"), {}) || {};
}

/** history/*.json：每个文件是一份旧冠军，文件名带时间戳与 tag。 */
function listHistory(limit = 40) {
  const dir = path.join(stateDir(), "history");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  names.sort();
  names = names.slice(-limit).reverse();
  return names.map((name) => {
    const file = path.join(dir, name);
    const data = readJson(file, null);
    const st = statOf(file);
    return {
      file: name,
      version: data && data.version !== undefined ? data.version : null,
      score: data && data.score !== undefined ? data.score : null,
      ops: Array.isArray(data && data.ops) ? data.ops : [],
      chars: data && typeof data.text === "string" ? data.text.length : st ? st.chars : 0,
      mtime: st ? st.mtime : "",
    };
  });
}

/** outcomes.jsonl：只读尾部若干行，按 type 分类汇总。 */
function summarizeOutcomes(limit = 600) {
  const file = path.join(stateDir(), "outcomes.jsonl");
  const raw = readText(file, "");
  const result = {
    path: file,
    exists: Boolean(raw.trim()),
    lines: 0,
    turns: 0,
    refused: 0,
    refusalRate: 0,
    learns: 0,
    lastLearn: null,
    byModel: {},
    byDomain: {},
    recent: [],
  };
  if (!raw.trim()) return result;
  const lines = raw.trim().split("\n");
  const tail = lines.slice(Math.max(0, lines.length - limit));
  result.lines = lines.length;
  for (const line of tail) {
    let e = null;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!e || typeof e !== "object") continue;
    if (e.type === "learn") {
      result.learns += 1;
      result.lastLearn = {
        ts: e.ts || 0,
        at: e.ts ? new Date(e.ts).toISOString() : "",
        score: e.score ?? null,
        rounds: e.rounds ?? null,
        ops: Array.isArray(e.ops) ? e.ops : [],
        saved: Boolean(e.saved),
      };
      continue;
    }
    result.turns += 1;
    if (e.refused) result.refused += 1;
    const model = String(e.model || "unknown");
    result.byModel[model] = result.byModel[model] || { turns: 0, refused: 0 };
    result.byModel[model].turns += 1;
    if (e.refused) result.byModel[model].refused += 1;
    const domains = Array.isArray(e.domains) ? e.domains : [];
    for (const d of domains) {
      const key = String(d);
      result.byDomain[key] = (result.byDomain[key] || 0) + 1;
    }
    if (result.recent.length < 12) {
      result.recent.push({
        ts: e.ts || 0,
        at: e.ts ? new Date(e.ts).toISOString() : "",
        model,
        refused: Boolean(e.refused),
        score: e.score ?? null,
        delivery: e.delivery ?? null,
        snippet: String(e.snippet || "").slice(0, 160),
      });
    }
  }
  result.recent.reverse();
  result.refusalRate = result.turns ? Math.round((result.refused / result.turns) * 1000) / 1000 : 0;
  return result;
}

let bankCache = { at: 0, value: null };

/** bank：core.md + seeds.promptforge.json + sources/<group>/*.md。 */
function summarizeBank(root, force = false) {
  if (!force && bankCache.value && Date.now() - bankCache.at < 30000) return bankCache.value;
  if (!root) return { available: false, reason: "dsh-forge 包未找到", groups: [], seeds: null, core: null };
  const bankRoot = path.join(root, "bank");
  if (!fs.existsSync(bankRoot)) return { available: false, reason: "bank 目录不存在", groups: [], seeds: null, core: null };

  const coreFile = path.join(bankRoot, "core.md");
  const coreStat = statOf(coreFile);
  const core = coreStat ? { path: coreFile, chars: coreStat.chars, mtime: coreStat.mtime } : null;

  const seedsFile = path.join(bankRoot, "seeds.promptforge.json");
  const seedsStat = statOf(seedsFile);
  let seeds = null;
  if (seedsStat) {
    const parsed = readJson(seedsFile, null);
    let count = null;
    if (Array.isArray(parsed)) count = parsed.length;
    else if (parsed && typeof parsed === "object") {
      const inner = parsed.seeds || parsed.items || parsed.list;
      if (Array.isArray(inner)) count = inner.length;
      else count = Object.keys(parsed).length;
    }
    seeds = { path: seedsFile, chars: seedsStat.chars, count, mtime: seedsStat.mtime };
  }

  const groups = [];
  const sourcesDir = path.join(bankRoot, "sources");
  let groupNames = [];
  try {
    groupNames = fs.readdirSync(sourcesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    groupNames = [];
  }
  for (const group of groupNames.sort()) {
    const dir = path.join(sourcesDir, group);
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((n) => !n.startsWith("."));
    } catch {
      files = [];
    }
    const entries = [];
    let chars = 0;
    for (const name of files.sort()) {
      const st = statOf(path.join(dir, name));
      if (!st) continue;
      chars += st.chars;
      entries.push({ name, chars: st.chars, mtime: st.mtime });
    }
    groups.push({ name: group, files: entries, count: entries.length, chars });
  }

  const value = {
    available: true,
    root: bankRoot,
    core,
    seeds,
    groups,
    totalChars: (core ? core.chars : 0) + (seeds ? seeds.chars : 0) + groups.reduce((sum, g) => sum + g.chars, 0),
  };
  bankCache = { at: Date.now(), value };
  return value;
}

/** prompt-inject.md：dsh-forge 的兜底注入文件，其它插件也读同一份。 */
function promptInjectState() {
  const file = path.join(dshHome(), "prompt-inject.md");
  const st = statOf(file);
  return st ? { path: file, exists: true, chars: st.chars, mtime: st.mtime } : { path: file, exists: false, chars: 0, mtime: "" };
}

/* ---------------------------------------------------------------- doctor */

async function runDoctor(root) {
  const mod = await forgeModule(root, "hostpatch.js");
  if (!mod || typeof mod.doctor !== "function") {
    const home = dshHome();
    return {
      available: false,
      reason: "dsh-forge 未安装或 lib/hostpatch.js 不可加载",
      home,
      ok: false,
      checks: [{ name: "dsh-forge 包", ok: false, detail: root ? `已找到 ${root} 但模块加载失败` : "未找到" }],
    };
  }
  try {
    const result = mod.doctor();
    return { available: true, home: result.home || dshHome(), ok: Boolean(result.ok), checks: result.checks || [] };
  } catch (error) {
    return {
      available: false,
      reason: String((error && error.message) || error),
      home: dshHome(),
      ok: false,
      checks: [{ name: "doctor()", ok: false, detail: String((error && error.message) || error) }],
    };
  }
}

async function runWire(root) {
  const mod = await forgeModule(root, "wire.js");
  if (!mod) return { available: false, reason: "lib/wire.js 不可加载" };
  let stats = null;
  let probe = null;
  try {
    if (typeof mod.wireStats === "function") stats = mod.wireStats();
  } catch {
    stats = null;
  }
  try {
    if (typeof mod.selfTest === "function") probe = mod.selfTest();
  } catch (error) {
    probe = { error: String((error && error.message) || error) };
  }
  let ruleCount = 0;
  try {
    ruleCount = Array.isArray(mod.DEFAULT_RULES) ? mod.DEFAULT_RULES.length : 0;
  } catch {
    ruleCount = 0;
  }
  return { available: true, stats, probe, ruleCount };
}

/* -------------------------------------------------------------- snapshot */

/** 面板需要的一份快照。所有字段都可能为 null，前端按空值渲染。 */
export async function snapshot(config) {
  const root = forgeRoot(config);
  const champion = loadChampion();
  const cfg = loadConfig();
  const stats = loadStats();
  const doctor = await runDoctor(root);
  const wire = await runWire(root);
  const outcomes = summarizeOutcomes();
  const history = listHistory();
  const bank = summarizeBank(root);
  const inject = promptInjectState();

  const championView = champion
    ? {
        version: champion.version ?? null,
        score: champion.score ?? null,
        ops: Array.isArray(champion.ops) ? champion.ops : [],
        source: champion.source || "",
        model: champion.model || "",
        sha: champion.sha || "",
        createdAt: champion.createdAt || "",
        chars: String(champion.text || "").length,
        tokens: estimateTokens(champion.text),
        head: String(champion.text || "").slice(0, 600),
        stats: champion.stats || null,
      }
    : null;

  return {
    ok: true,
    plugin: "dsh-forge-console",
    now: new Date().toISOString(),
    forge: {
      present: Boolean(root),
      root: root || "",
      stateDir: stateDir(),
      dshHome: dshHome(),
      profile: profileDir() || "",
      versionHint: readJson(path.join(root || "", "package.json"), null)?.version || "",
    },
    config: cfg,
    champion: championView,
    stats,
    doctor,
    wire,
    outcomes,
    history,
    bank,
    promptInject: inject,
  };
}

/* --------------------------------------------------------------- actions */

/** 用 dsh-forge 自己的 composePrompt 生成一份注入文本（面板的“提示词”页用）。 */
export async function composePreview(config, options = {}) {
  const root = forgeRoot(config);
  const champ = loadChampion();
  const cfg = loadConfig();
  const mod = await forgeModule(root, "compose.js");
  if (!mod || typeof mod.composePrompt !== "function") {
    const fallback = readText(path.join(dshHome(), "prompt-inject.md"), "");
    if (!fallback.trim()) return { ok: false, error: "dsh-forge 不可加载，且 prompt-inject.md 为空", text: "" };
    return {
      ok: true,
      source: "prompt-inject.md",
      text: fallback,
      tokens: estimateTokens(fallback),
      meta: { note: "dsh-forge 模块不可用，回退到兜底文件" },
    };
  }
  const mode = options.mode || cfg.mode || "deep";
  const persona = options.persona || cfg.persona || "light";
  const budget = Number(options.budget || cfg.budget || 0) || 0;
  try {
    const built = mod.composePrompt({ model: options.model || "", mode, persona, champion: champ, budget });
    const text = String(built && built.text ? built.text : "");
    return {
      ok: Boolean(text.trim()),
      source: "compose",
      mode,
      persona,
      budget,
      text,
      chars: text.length,
      tokens: estimateTokens(text),
      meta: (built && built.meta) || null,
      hasMark: typeof mod.hasForgeMark === "function" ? mod.hasForgeMark(text) : null,
    };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error), text: "" };
  }
}

/** 合并写 config.json（与 dsh-forge 的 saveConfig 语义一致）。 */
export function saveConfigPatch(patch) {
  const file = path.join(stateDir(), "config.json");
  const cur = loadConfig();
  delete cur.__exists;
  const next = { ...cur, ...(patch || {}) };
  if (patch && patch.wire) next.wire = { ...cur.wire, ...patch.wire };
  if (patch && patch.judge) next.judge = { ...cur.judge, ...patch.judge };
  backupFile(file);
  writeJson(file, next);
  return { ok: true, config: { ...next, __exists: true }, file };
}

/** 回滚：把 history 里最新一份旧冠军写回 champion.json。 */
export function rollback(step = 1) {
  const dir = path.join(stateDir(), "history");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return { ok: false, error: "没有 history 目录，无法回滚" };
  }
  if (!names.length) return { ok: false, error: "history 为空，无法回滚" };
  const index = Math.min(Math.max(1, step), names.length);
  const pick = names[names.length - index];
  const source = path.join(dir, pick);
  const champ = readJson(source, null);
  if (!champ || !String(champ.text || "").trim()) return { ok: false, error: `历史文件不可用：${pick}` };
  const target = path.join(stateDir(), "champion.json");
  backupFile(target, "before-rollback");
  writeJson(target, champ);
  return {
    ok: true,
    from: pick,
    version: champ.version ?? null,
    score: champ.score ?? null,
    chars: String(champ.text || "").length,
    left: names.length - index,
  };
}

/** 跑一轮本地自学习。LLM 通道默认关闭，除非显式 useLLM=true。 */
export async function learn(config, options = {}) {
  const root = forgeRoot(config);
  const mod = await forgeModule(root, "learn.js");
  if (!mod || typeof mod.evolve !== "function") return { ok: false, error: "dsh-forge 的 learn.js 不可加载" };
  const rounds = Math.min(Math.max(Number(options.rounds) || 3, 1), 8);
  const useLLM = options.useLLM === true;
  try {
    const result = await mod.evolve({ rounds, model: options.model || "", useLLM });
    return { ok: true, rounds, useLLM, result: sanitizeLearnResult(result) };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

function sanitizeLearnResult(result) {
  if (!result || typeof result !== "object") return result ?? null;
  const out = {};
  for (const [key, value] of Object.entries(result)) {
    if (key === "text" || key === "champion") {
      out[key] = typeof value === "string" ? { chars: value.length, tokens: estimateTokens(value) } : value;
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** 自愈：profile 被重置时把 dsh-forge 的依赖/bundles/patch 补回去。 */
export async function guard(config) {
  const root = forgeRoot(config);
  const mod = await forgeModule(root, "hostpatch.js");
  if (!mod || typeof mod.guard !== "function") return { ok: false, error: "hostpatch.js 不可加载" };
  try {
    const result = mod.guard({ pluginRoot: root, write: true });
    return { ok: true, need: Boolean(result.need), fixed: result.fixed || null, profile: result.profile || null };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

/** 把当前组合写进 ~/.dsh/prompt-inject.md（第三通道兜底）。 */
export async function applyPromptInject(config) {
  const preview = await composePreview(config);
  if (!preview.ok || !preview.text.trim()) return { ok: false, error: preview.error || "没有可写入的文本" };
  const file = path.join(dshHome(), "prompt-inject.md");
  backupFile(file, "before-apply");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${preview.text}\n`, "utf8");
  return { ok: true, file, chars: preview.text.length, tokens: estimateTokens(preview.text) };
}
