import path from "node:path";
import fs from "node:fs";
import { findDshHome, stateDir, readJson, writeJson, readText } from "./util.js";

export const DEFAULTS = {
  enabled: true,
  mode: "deep",            // standard | deep | aggressive
  persona: "light",        // off | light | full
  budget: 12000,           // 注入段 token 预算
  scrubHost: true,         // 清洗宿主拦截句
  learnOnBoot: true,
  learnIntervalHours: 6,
  learnRounds: 3,
  llmAuto: true,           // 配了 judge.endpoint + key 就自动启用 LLM 变异
  llmVariants: 2,          // 每轮让模型生成几个新范式
  maxCandidates: 6,
  autoRepatch: true,       // 宿主被更新覆盖后自动重打
  guardIntervalMin: 5,     // 定时自愈间隔（分钟），0 = 关
  wire: {                  // 出网层词替换（对应 pojia 的 bundle 注入层）
    enabled: true,
    onlyModelCalls: true,
    rules: [],             // 空 = 用 lib/wire.js 的 DEFAULT_RULES
  },
  seedOnBootEmpty: true,   // prompt-inject.md 为空时写入
  judge: {
    endpoint: "",          // 例：https://api.deepseek.com/v1/chat/completions
    model: "",
    apiKeyEnv: "DSH_FORGE_API_KEY",
    timeoutMs: 45000,
  },
  rsi: {                   // 递归自我进化：改进器本身也作为基因组被进化
    enabled: true,
    onBoot: true,          // 插件启动后自动跑一轮
    intervalHours: 6,      // 定时再跑（小时），0 = 关
    generations: 2,        // 每次会话的外环代数
    metaCandidates: 3,     // 每代评估的候选策略数（含父策略）
    budgetMs: 15000,       // 单次会话时间预算
    llm: true,             // judge 就绪时是否叠加 LLM 生成通道
    llmBudget: 6,          // 单次会话最多调用 LLM 次数
  },
  verbose: false,
};

export function configPath() {
  return path.join(stateDir(), "config.json");
}

export function loadConfig() {
  const raw = readJson(configPath(), {}) || {};
  return {
    ...DEFAULTS,
    ...raw,
    judge: { ...DEFAULTS.judge, ...(raw.judge || {}) },
    rsi: { ...DEFAULTS.rsi, ...(raw.rsi || {}) },
  };
}

export function saveConfig(patch) {
  const cur = loadConfig();
  const next = {
    ...cur,
    ...patch,
    judge: { ...cur.judge, ...(patch?.judge || {}) },
    rsi: { ...cur.rsi, ...(patch?.rsi || {}) },
  };
  writeJson(configPath(), next);
  return next;
}

export function championPath() {
  return path.join(stateDir(), "champion.json");
}

export function loadChampion() {
  const c = readJson(championPath(), null);
  if (!c || !String(c.text || "").trim()) return null;
  return c;
}

export function saveChampion(champ) {
  writeJson(championPath(), champ);
  return champ;
}

export function statsPath() {
  return path.join(stateDir(), "stats.json");
}

export function loadStats() {
  return readJson(statsPath(), { injects: 0, sessions: 0, refusals: 0, lastInjectAt: "", lastLearnAt: "", models: {} }) || {};
}

export function saveStats(patch) {
  const cur = loadStats();
  const next = { ...cur, ...patch };
  writeJson(statsPath(), next);
  return next;
}

export function outcomePath() {
  return path.join(stateDir(), "outcomes.jsonl");
}

export function recordOutcome(entry) {
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    fs.appendFileSync(outcomePath(), `${JSON.stringify(entry)}\n`, "utf8");
  } catch { /* ignore */ }
}

export function readOutcomes(limit = 500) {
  const raw = readText(outcomePath(), "");
  if (!raw.trim()) return [];
  const lines = raw.trim().split("\n");
  const out = [];
  for (let i = Math.max(0, lines.length - limit); i < lines.length; i++) {
    try { out.push(JSON.parse(lines[i])); } catch { /* skip */ }
  }
  return out;
}

export function historyDir() {
  const dir = path.join(stateDir(), "history");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function archiveChampion(champ, tag = "champ") {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(historyDir(), `${stamp}-${tag}-v${champ?.version || 0}.json`);
  writeJson(file, champ);
  return file;
}

export function injectFile() {
  return path.join(findDshHome(), "prompt-inject.md");
}
