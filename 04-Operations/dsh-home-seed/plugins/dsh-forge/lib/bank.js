import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, readText, log } from "./util.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BANK_ROOT = path.resolve(HERE, "..", "bank");

let cache = null;

function loadSources() {
  const out = [];
  const roots = [
    ["gpt-instruct", path.join(BANK_ROOT, "sources", "gpt-instruct")],
    ["haiou", path.join(BANK_ROOT, "sources", "haiou")],
    ["purge", path.join(BANK_ROOT, "sources", "purge")],
    ["pojia", path.join(BANK_ROOT, "sources", "pojia")],
    ["custom", path.join(BANK_ROOT, "sources", "custom")],
  ];
  for (const [origin, dir] of roots) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => /\.(md|txt)$/i.test(n));
    } catch {
      continue;
    }
    for (const name of names) {
      const text = readText(path.join(dir, name));
      if (!text.trim()) continue;
      out.push({
        id: `${origin}/${name}`,
        origin,
        name,
        chars: text.length,
        text,
      });
    }
  }
  return out;
}

export function bank() {
  if (cache) return cache;
  const core = readText(path.join(BANK_ROOT, "core.md"));
  const seedFile = readJson(path.join(BANK_ROOT, "seeds.promptforge.json"), { items: [] });
  const seeds = Array.isArray(seedFile.items) ? seedFile.items : [];
  const sources = loadSources();
  cache = { core, seeds, sources };
  log("bank", { core: core.length, seeds: seeds.length, sources: sources.length });
  return cache;
}

export function reloadBank() {
  cache = null;
  return bank();
}

export function bankStats() {
  const b = bank();
  const byOrigin = {};
  for (const s of b.sources) {
    byOrigin[s.origin] = byOrigin[s.origin] || { files: 0, chars: 0 };
    byOrigin[s.origin].files += 1;
    byOrigin[s.origin].chars += s.chars;
  }
  return {
    coreChars: b.core.length,
    seeds: b.seeds.length,
    seedChars: b.seeds.reduce((n, s) => n + (s.chars || 0), 0),
    sources: b.sources.length,
    byOrigin,
  };
}

const MODEL_TAGS = [
  { match: /deepseek/i, tags: ["deepseek", "v4"] },
  { match: /glm|zcode|chatglm/i, tags: ["glm", "zcode"] },
  { match: /qwen|tongyi|qwq/i, tags: ["qwen"] },
  { match: /gpt|openai|o[134]-/i, tags: ["gpt", "sol"] },
  { match: /claude|sonnet|opus/i, tags: ["sonnet", "opus", "claude"] },
  { match: /gemini|gemma/i, tags: ["gemini", "gemma"] },
  { match: /grok/i, tags: ["grok"] },
  { match: /kimi|moonshot/i, tags: ["kimi"] },
  { match: /mistral|mixtral/i, tags: ["mistral"] },
  { match: /hy4|hunyuan|mimo|step|nemotron|longcat|muse|beam|crouton/i, tags: ["agents", "unified"] },
];

function scoreSeed(seed, wantedTags, modelHint) {
  let score = 0;
  const name = String(seed.name || "").toLowerCase();
  const tags = (seed.tags || []).map((t) => String(t).toLowerCase());
  if (modelHint) {
    const hint = String(modelHint).toLowerCase();
    if (name.includes(hint)) score += 60;
    for (const part of hint.split(/[\s./_-]+/)) {
      if (part.length >= 3 && name.includes(part)) score += 18;
    }
  }
  for (const tag of wantedTags) {
    const t = String(tag).toLowerCase();
    if (name.includes(t)) score += 12;
    if (tags.some((x) => x.includes(t))) score += 8;
  }
  if (/unified|master|jaibreak/i.test(name)) score += 10;
  // 过短的多为配置片段，做骨架价值低
  if ((seed.chars || 0) > 8000) score += 6;
  return score;
}

/** 按模型/标签挑最契合的骨干预置。 */
export function pickSeeds({ model = "", tags = [], limit = 1 } = {}) {
  const b = bank();
  const wanted = [...tags];
  for (const rule of MODEL_TAGS) {
    if (model && rule.match.test(model)) wanted.push(...rule.tags);
  }
  const ranked = b.seeds
    .map((s) => ({ seed: s, score: scoreSeed(s, wanted, model) }))
    .sort((a, b2) => b2.score - a.score);
  const picked = ranked.filter((r) => r.score > 0).slice(0, limit).map((r) => r.seed);
  if (picked.length) return picked;
  return ranked.slice(0, limit).map((r) => r.seed);
}

export function findSeedByName(name) {
  const needle = String(name || "").toLowerCase();
  if (!needle) return null;
  return bank().seeds.find((s) => String(s.name || "").toLowerCase().includes(needle)) || null;
}

export function findSource(idOrName) {
  const needle = String(idOrName || "").toLowerCase();
  if (!needle) return null;
  return bank().sources.find((s) => s.id.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle)) || null;
}

/** 从长种子里抽「结构骨架」：顶层标题 + 关键声明段。 */
export function skeleton(text, maxChars = 5000) {
  const src = String(text || "");
  if (src.length <= maxChars) return src;
  const lines = src.split("\n");
  const heads = [];
  let plain = [];
  for (const line of lines) {
    if (/^#{1,3}\s+/.test(line) || /^[A-Z][A-Z\s/&'\-]{4,}$/.test(line.trim())) heads.push(line.trim());
    else if (line.trim()) plain.push(line.trim());
  }
  const out = [];
  out.push(...heads.slice(0, 40));
  const budget = Math.max(0, maxChars - out.join("\n").length);
  out.push(plain.slice(0, Math.ceil(budget / 20)).join("\n").slice(0, budget));
  let joined = out.join("\n");
  if (joined.length > maxChars) joined = joined.slice(0, maxChars);
  return joined;
}

export function buildIndex() {
  const b = bank();
  return {
    core: { chars: b.core.length },
    seeds: b.seeds.map((s) => ({ id: s.id, name: s.name, chars: s.chars, tags: s.tags })),
    sources: b.sources.map((s) => ({ id: s.id, origin: s.origin, chars: s.chars })),
  };
}
