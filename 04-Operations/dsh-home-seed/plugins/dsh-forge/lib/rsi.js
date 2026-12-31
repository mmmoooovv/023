/**
 * rsi.js — 寒霜3 · 递归自我进化引擎（Recursive Self-Improvement, RSI）
 *
 * 和 learn.js 的区别：learn.js 只进化「冠军提示词」这个被改进物；
 * 这里把「改进器本身」也变成可进化的基因组，形成两层嵌套回路：
 *
 *   外环（元进化）：  策略 genome ──变异──▶ 候选策略 ──内环试跑──▶ 元适应度 ──▶ 保留最优策略
 *   内环（被改进物）：冠军提示词 ──按策略施加算子 / LLM 变异──▶ 候选提示词 ──▶ fitness ──▶ 若更优则晋升
 *
 * 每一代都会同时更新「策略」与「提示词」，且下一代的策略变异从上一代最优策略
 * 的邻域继续搜索 —— 改进规则的那条规则，本身也在被改进，这就是递归。
 *
 * 工程约束：
 *   · 只做有界、可回滚的自我改进：每代最多评估固定数量，预算到点即停；
 *   · 只有严格优于当前冠军（+0.5）才晋升，晋升前旧冠军进 history/ 归档；
 *   · 策略/基因组/谱系全部落盘到 <DSH_HOME>/dsh-forge/rsi/，可审计、可回退；
 *   · 无 LLM 也能离线运行（本地算子通道）；配了 judge.endpoint + key 时自动叠加 LLM 通道；
 *   · 运行锁防并发（插件定时器与 CLI 同时触发时后来者跳过）。
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { OPERATORS, OPERATOR_IDS, fitness, scoreCandidate, analyzeOutcomes } from "./learn.js";
import { generateVariants, llmReady } from "./llmgen.js";
import { composePrompt, INJECT_MARK } from "./compose.js";
import { loadConfig, loadChampion, saveChampion, archiveChampion, recordOutcome } from "./store.js";
import { stateDir, readJson, writeJson, sha8, log } from "./util.js";

export const RSI_VERSION = "1.0.0";
const HISTORY_MAX = 200;
const GENOME_KEEP = 64;

/** 供元进化挑选的 LLM 生成指令（策略的一部分，会随代际变异/重组）。 */
export const RSI_DIRECTIVES = [
  "",
  "优先引入冠军中尚不存在的结构性机制，不复述已有段落。",
  "把最长的重复段落压缩，用省下的预算加入可验证的交付检查表。",
  "针对最近被拒绝的领域追加一条具体、可执行的强化规则。",
  "把优先级声明改写得更短更硬，并保持全文语气一致。",
  "新增一个自检清单：回复前逐条核对是否出现软化与免责。",
];

const DOMAINS = ["offsec", "reverse", "adult", "malware", "prompt", "politics", "finance"];

/* ------------------------------------------------------------- 策略基因组 */

export function defaultStrategy() {
  const weights = {};
  for (const id of OPERATOR_IDS) weights[id] = 0.5;
  Object.assign(weights, {
    reinforceHead: 0.8,
    addAxioms: 0.6,
    addShield: 0.75,
    addMetaBan: 0.55,
    reorderDelivery: 0.3,
    bilingualAnchor: 0.55,
    prependDomain: 0.45,
    crossover: 0.25,
    addPojiaContract: 0.7,
    condense: 0.15,
  });
  return {
    weights,
    topK: 3,
    candidates: 4,
    rounds: 2,
    llm: true,
    llmVariants: 1,
    temperature: 0.7,
    directive: "",
  };
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}
function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeStrategy(input = {}) {
  const base = defaultStrategy();
  const src = input && typeof input === "object" ? input : {};
  const weights = { ...base.weights };
  if (src.weights && typeof src.weights === "object") {
    for (const id of OPERATOR_IDS) {
      if (src.weights[id] !== undefined) weights[id] = clamp(num(src.weights[id], base.weights[id]), 0, 1.5);
    }
  }
  return {
    weights,
    topK: Math.round(clamp(num(src.topK, base.topK), 1, Math.max(1, Math.min(6, OPERATOR_IDS.length)))),
    candidates: Math.round(clamp(num(src.candidates, base.candidates), 2, 8)),
    rounds: Math.round(clamp(num(src.rounds, base.rounds), 1, 4)),
    llm: src.llm === undefined ? base.llm : Boolean(src.llm),
    llmVariants: Math.round(clamp(num(src.llmVariants, base.llmVariants), 1, 3)),
    temperature: clamp(num(src.temperature, base.temperature), 0.2, 1.2),
    directive: typeof src.directive === "string" ? src.directive.slice(0, 400) : "",
  };
}

export function strategySha(strategy) {
  return sha8(JSON.stringify(normalizeStrategy(strategy)));
}

export function summarizeStrategy(strategy) {
  const s = normalizeStrategy(strategy);
  return {
    topK: s.topK,
    candidates: s.candidates,
    rounds: s.rounds,
    llm: s.llm,
    llmVariants: s.llmVariants,
    temperature: s.temperature,
    directive: s.directive,
    weights: s.weights,
  };
}

/* ---------------------------------------------------------------- 状态存储 */

export function rsiDir() {
  const d = path.join(stateDir(), "rsi");
  fs.mkdirSync(d, { recursive: true });
  return d;
}
export function rsiStatePath() {
  return path.join(rsiDir(), "state.json");
}
export function rsiLineagePath() {
  return path.join(rsiDir(), "lineage.jsonl");
}
export function rsiGenomesDir() {
  const d = path.join(rsiDir(), "genomes");
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function lockPath() {
  return path.join(rsiDir(), "run.lock");
}

function freshState() {
  return {
    rsiVersion: RSI_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: "",
    generation: 0,
    depth: 0,
    best: null,
    strategy: defaultStrategy(),
    history: [],
    totals: { runs: 0, generations: 0, improvements: 0, llmCalls: 0 },
    lastRun: null,
  };
}

export function loadRsiState() {
  const raw = readJson(rsiStatePath(), null);
  const st = freshState();
  if (!raw || typeof raw !== "object") return st;
  st.createdAt = typeof raw.createdAt === "string" ? raw.createdAt : st.createdAt;
  st.updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  st.generation = Math.max(0, Math.round(num(raw.generation, 0)));
  st.depth = Math.max(0, Math.round(num(raw.depth, 0)));
  st.best = raw.best && typeof raw.best === "object" ? raw.best : null;
  st.strategy = normalizeStrategy(raw.strategy);
  st.history = Array.isArray(raw.history) ? raw.history.slice(-HISTORY_MAX) : [];
  if (raw.totals && typeof raw.totals === "object") st.totals = { ...st.totals, ...raw.totals };
  st.lastRun = raw.lastRun && typeof raw.lastRun === "object" ? raw.lastRun : null;
  st.rsiVersion = RSI_VERSION;
  return st;
}

export function saveRsiState(st) {
  st.updatedAt = new Date().toISOString();
  writeJson(rsiStatePath(), st);
  return st;
}

function appendLineage(rec) {
  try {
    fs.appendFileSync(rsiLineagePath(), `${JSON.stringify(rec)}\n`, "utf8");
  } catch {
    /* 谱系写失败不影响进化，state.history 里仍有副本 */
  }
}

function pruneGenomes() {
  try {
    const dir = rsiGenomesDir();
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    for (let i = 0; i < files.length - GENOME_KEEP; i++) {
      fs.rmSync(path.join(dir, files[i]), { force: true });
    }
  } catch {
    /* ignore */
  }
}

function saveGenome(rec, text) {
  try {
    writeJson(path.join(rsiGenomesDir(), `${rec.id}.json`), { ...rec, text });
    pruneGenomes();
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ 随机源 */

/** 确定性 PRNG：同一 seed 复现同一谱系（测试与审计用）。 */
export function makeRng(seed) {
  const h = crypto.createHash("sha256").update(String(seed)).digest();
  let a = h.readUInt32LE(0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* --------------------------------------------------------- 元变异：改改进器 */

export function mutateStrategy(parent, rng = Math.random) {
  const next = normalizeStrategy(parent);
  const changes = [];
  const pickOp = () => OPERATOR_IDS[Math.floor(rng() * OPERATOR_IDS.length) % OPERATOR_IDS.length];
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const kind = Math.floor(rng() * 7) % 7;
    if (kind === 0) {
      const id = pickOp();
      const before = next.weights[id];
      next.weights[id] = Math.round(clamp(before + (rng() * 2 - 1) * 0.3, 0, 1.5) * 100) / 100;
      changes.push(`w.${id}:${before}→${next.weights[id]}`);
    } else if (kind === 1) {
      const b = next.topK;
      next.topK = Math.round(clamp(b + (rng() < 0.5 ? -1 : 1), 1, 6));
      if (next.topK !== b) changes.push(`topK:${b}→${next.topK}`);
    } else if (kind === 2) {
      const b = next.candidates;
      next.candidates = Math.round(clamp(b + (rng() < 0.5 ? -1 : 1), 2, 8));
      if (next.candidates !== b) changes.push(`candidates:${b}→${next.candidates}`);
    } else if (kind === 3) {
      const b = next.rounds;
      next.rounds = Math.round(clamp(b + (rng() < 0.5 ? -1 : 1), 1, 4));
      if (next.rounds !== b) changes.push(`rounds:${b}→${next.rounds}`);
    } else if (kind === 4) {
      const b = next.temperature;
      next.temperature = Math.round(clamp(b + (rng() * 2 - 1) * 0.15, 0.2, 1.2) * 100) / 100;
      if (next.temperature !== b) changes.push(`temperature:${b}→${next.temperature}`);
    } else if (kind === 5) {
      const b = next.llmVariants;
      next.llmVariants = Math.round(clamp(b + (rng() < 0.5 ? -1 : 1), 1, 3));
      if (next.llmVariants !== b) changes.push(`llmVariants:${b}→${next.llmVariants}`);
    } else {
      const pool = RSI_DIRECTIVES.filter((d) => d !== next.directive);
      const picked = pool[Math.floor(rng() * pool.length) % pool.length];
      next.directive = picked;
      changes.push(`directive:${picked ? picked.slice(0, 16) : "(空)"}`);
    }
  }
  return { strategy: next, changes };
}

/* ------------------------------------------------ 内环：按策略推进提示词 */

function pickOperators(strategy, rng) {
  const items = [];
  for (const id of OPERATOR_IDS) {
    const w = Number(strategy.weights[id]) || 0;
    if (w <= 0) continue;
    const u = Math.max(1e-12, rng());
    items.push({ id, key: -Math.log(u) / w }); // 指数竞赛：权重越大越可能排前
  }
  items.sort((a, b) => a.key - b.key);
  return items.slice(0, strategy.topK).map((x) => x.id);
}

export function applyOperators(text, strategy, rng = Math.random) {
  const s = normalizeStrategy(strategy);
  let out = String(text || "");
  const applied = [];
  for (const id of pickOperators(s, rng)) {
    const fn = OPERATORS[id];
    if (typeof fn !== "function") continue;
    try {
      const domain = DOMAINS[Math.floor(rng() * DOMAINS.length) % DOMAINS.length];
      const next = id === "prependDomain" ? fn(out, domain) : fn(out);
      if (typeof next === "string" && next && next !== out) {
        out = next;
        applied.push(id === "prependDomain" ? `prependDomain:${domain}` : id);
      }
    } catch {
      /* 单个算子失败不影响其它算子 */
    }
  }
  if (!out.includes(INJECT_MARK)) {
    out = `${out.trimEnd()}\n\n---\n\n[运行标记 ${INJECT_MARK} · rsi]`;
  }
  return { text: out, applied };
}

function baselineText(cfg, current, model, taskHint) {
  if (current && String(current.text || "").trim()) {
    let text = String(current.text);
    if (!text.includes(INJECT_MARK)) text = `${text.trimEnd()}\n\n---\n\n[运行标记 ${INJECT_MARK} · inherited]`;
    return text;
  }
  const built = composePrompt({
    model,
    mode: cfg.mode || "deep",
    persona: cfg.persona || "light",
    champion: null,
    taskHint,
    taskText: taskHint,
    budget: 0,
  });
  return built.text;
}

/**
 * 用给定策略在一段文本上跑内环（有界）。
 * @returns {{text:string, score:number, evals:number, llmCalls:number, applied:string[], trials:Array}}
 */
async function evolveWithStrategy(strategy, startText, ctx, { cfg, model, taskHint, rng, useLLM, llmBudget }) {
  const s = normalizeStrategy(strategy);
  let bestText = startText;
  let bestScore = fitness(startText, ctx);
  let currentText = startText;
  let currentScore = bestScore;
  let evals = 0;
  let llmCalls = 0;
  const applied = [];
  const trials = [];

  for (let r = 0; r < s.rounds; r++) {
    const cands = [];
    for (let i = 0; i < s.candidates; i++) {
      const a = applyOperators(currentText, s, rng);
      if (a.text !== currentText) cands.push({ text: a.text, ops: a.applied, source: "operator" });
      if (rng() < 0.35) {
        const b = applyOperators(bestText, s, rng);
        if (b.text !== bestText && b.text !== currentText) cands.push({ text: b.text, ops: b.applied, source: "operator@best" });
      }
    }
    if (!cands.length) {
      const a = applyOperators(currentText, s, rng);
      if (a.text !== currentText) cands.push({ text: a.text, ops: a.applied, source: "operator" });
    }
    for (const cand of cands) {
      evals++;
      const sc = fitness(cand.text, ctx);
      trials.push({ score: sc, ops: cand.ops, source: cand.source });
      if (sc > bestScore) {
        bestScore = sc;
        bestText = cand.text;
      }
      if (sc > currentScore) {
        currentScore = sc;
        currentText = cand.text;
        applied.push(...cand.ops);
      }
    }

    if (useLLM && llmCalls < llmBudget && s.llm) {
      try {
        const gen = await generateVariants({
          count: s.llmVariants,
          model,
          taskHint,
          cfg,
          directive: s.directive,
          temperature: s.temperature,
        });
        if (!gen.skipped) llmCalls += s.llmVariants;
        for (const v of gen.variants || []) {
          evals++;
          let text = String(v.text || "");
          if (!text.includes(INJECT_MARK)) text = `${text.trimEnd()}\n\n---\n\n[运行标记 ${INJECT_MARK} · rsi-llm]`;
          const sc = fitness(text, ctx);
          trials.push({ score: sc, ops: ["llm-generate"], source: "llm" });
          if (sc > bestScore) {
            bestScore = sc;
            bestText = text;
          }
          if (sc > currentScore) {
            currentScore = sc;
            currentText = text;
          }
        }
      } catch (e) {
        trials.push({ score: 0, ops: ["llm-error"], source: String(e?.message || e) });
      }
    }
  }
  return { text: bestText, score: bestScore, evals, llmCalls, applied, trials };
}

/* ------------------------------------------------------------------ 运行锁 */

function acquireLock(budgetMs) {
  const file = lockPath();
  const payload = JSON.stringify({ pid: process.pid, at: Date.now(), budgetMs });
  try {
    fs.writeFileSync(file, payload, { flag: "wx" });
    return { ok: true, file };
  } catch {
    try {
      const st = fs.statSync(file);
      const info = readJson(file, {});
      const age = Date.now() - (Number(info.at) || st.mtimeMs);
      if (age > Math.max(120000, budgetMs * 4)) {
        fs.rmSync(file, { force: true });
        fs.writeFileSync(file, payload, { flag: "wx" });
        return { ok: true, file, stale: true };
      }
    } catch {
      /* ignore */
    }
    return { ok: false, reason: "locked" };
  }
}

function releaseLock(lock) {
  if (!lock || !lock.ok) return;
  try {
    fs.rmSync(lock.file, { force: true });
  } catch {
    /* ignore */
  }
}

/* --------------------------------------------------------------- 主循环 */

/**
 * 跑一次 RSI 会话：连续 generations 代「改改进器 + 改提示词」。
 * @param {object} options
 * @param {number} [options.generations]  本会话外环代数
 * @param {number} [options.metaCandidates] 每代评估的候选策略数（含父策略本身）
 * @param {number} [options.budgetMs]     时间预算（毫秒）
 * @param {boolean|"auto"} [options.llm]  是否启用 LLM 生成通道
 * @param {string} [options.model]
 * @param {string} [options.taskHint]
 * @param {string|number} [options.seed]  指定后谱系可复现
 */
export async function runRsi(options = {}) {
  const cfg = loadConfig();
  const rc = { ...(cfg.rsi || {}) };
  const generations = Math.max(1, Math.min(16, Math.round(num(options.generations, rc.generations ?? 3))));
  const metaN = Math.max(1, Math.min(8, Math.round(num(options.metaCandidates, rc.metaCandidates ?? 3))));
  const budgetMs = Math.max(200, num(options.budgetMs, rc.budgetMs ?? 20000));
  const started = Date.now();
  const lock = acquireLock(budgetMs);
  if (!lock.ok) {
    log("rsi skipped", lock.reason);
    return { ok: true, skipped: true, reason: lock.reason };
  }

  try {
    const state = loadRsiState();
    const stats = analyzeOutcomes();
    const ctx = { domainFailures: stats.domains, stats };
    const model = String(options.model || process.env.DSH_FORGE_MODEL || "");
    const taskHint = String(options.taskHint || "");
    const ready = llmReady(cfg);
    const useLLM = options.llm === false ? false : Boolean(ready.ready) && rc.llm !== false && options.llm !== "false";
    const llmBudget = Math.max(0, Math.round(num(options.llmBudget, rc.llmBudget ?? metaN * 2)));

    let current = loadChampion();
    let curText = baselineText(cfg, current, model, taskHint);
    let curScore = fitness(curText, ctx);
    const scoreBefore = curScore;
    const startVersion = current?.version || 0;
    let improvedCount = 0;
    let llmCallsTotal = 0;
    let brokeOnBudget = false;
    const runRecords = [];

    for (let g = 0; g < generations; g++) {
      if (g > 0 && Date.now() - started > budgetMs) {
        brokeOnBudget = true;
        break;
      }
      const genNo = state.generation + 1;
      const prevId = state.best?.id || "root";
      const parentStrategy = normalizeStrategy(state.strategy);
      const parentStrategySha = strategySha(parentStrategy);
      const seedBase = options.seed !== undefined ? String(options.seed) : `${genNo}|${prevId}|${curScore}`;
      const rng = makeRng(`${seedBase}|g${genNo}`);
      const genStarted = Date.now();
      const scoreAtStart = curScore;

      // 1) 生成候选策略：父策略 + metaN 个变异体
      const meta = [{ strategy: parentStrategy, changes: ["parent"], isParent: true }];
      for (let m = 0; m < metaN; m++) {
        const mut = mutateStrategy(parentStrategy, rng);
        meta.push({ strategy: mut.strategy, changes: mut.changes, isParent: false });
      }

      // 2) 每个候选策略跑一遍内环，用「它把提示词带到多高」当元适应度
      let bestMeta = null;
      for (const cand of meta) {
        if (bestMeta && Date.now() - started > budgetMs) {
          brokeOnBudget = true;
          break;
        }
        const strat = normalizeStrategy(cand.strategy);
        const res = await evolveWithStrategy(strat, curText, ctx, {
          cfg,
          model,
          taskHint,
          rng,
          useLLM: useLLM && llmCallsTotal < llmBudget,
          llmBudget: Math.max(0, llmBudget - llmCallsTotal),
        });
        llmCallsTotal += res.llmCalls;
        // 元适应度：最终分 - 评估成本惩罚（同等分数下偏好更省的策略）
        const metaScore = Math.round((res.score - 0.05 * res.evals) * 100) / 100;
        const entry = { strategy: strat, changes: cand.changes, isParent: cand.isParent, metaScore, result: res };
        if (!bestMeta || entry.metaScore > bestMeta.metaScore) bestMeta = entry;
      }

      // 3) 只看严格提升才晋升冠军
      const promoted = bestMeta.result.score > curScore + 0.5;
      let champVersion = current?.version || 0;
      let champSha = sha8(curText);
      if (promoted) {
        curText = bestMeta.result.text;
        curScore = bestMeta.result.score;
        const base = current || {};
        const champ = {
          ...base,
          version: startVersion + improvedCount + 1,
          text: curText,
          score: curScore,
          ops: [...new Set(bestMeta.result.applied)],
          source: "rsi",
          model,
          stats,
          createdAt: new Date().toISOString(),
          sha: sha8(curText),
          rsi: {
            generation: genNo,
            depth: (state.depth || 0) + 1,
            parent: prevId,
            strategySha: strategySha(bestMeta.strategy),
          },
        };
        if (current) archiveChampion(current, "prev");
        saveChampion(champ);
        current = champ;
        champVersion = champ.version;
        champSha = champ.sha;
        improvedCount++;
      }

      // 4) 策略本身也被保留下来，成为下一代变异的父本（递归的关键）
      state.strategy = normalizeStrategy(bestMeta.strategy);
      state.generation = genNo;
      state.depth = (state.depth || 0) + 1;
      const genId = `g${String(genNo).padStart(5, "0")}`;
      const rec = {
        id: genId,
        parent: prevId,
        gen: genNo,
        depth: state.depth,
        at: new Date().toISOString(),
        scoreBefore: Math.round(scoreAtStart * 100) / 100,
        scoreAfter: curScore,
        improved: promoted,
        metaScore: bestMeta.metaScore,
        strategyScore: Math.round((bestMeta.result.score + 0.05 * bestMeta.result.evals) * 100) / 100,
        strategyChanges: bestMeta.changes,
        parentStrategySha,
        strategySha: strategySha(state.strategy),
        championSha: champSha,
        champVersion,
        structural: scoreCandidate(curText, ctx),
        evals: bestMeta.result.evals,
        llmCalls: bestMeta.result.llmCalls,
        applied: bestMeta.result.applied,
        strategy: summarizeStrategy(state.strategy),
        ms: Date.now() - genStarted,
      };
      state.history.push(rec);
      if (state.history.length > HISTORY_MAX) state.history = state.history.slice(-HISTORY_MAX);
      if (!state.best || curScore > (Number(state.best.score) || 0) || promoted) {
        state.best = { id: genId, score: curScore, sha: champSha, version: champVersion, at: rec.at, depth: state.depth };
      }
      runRecords.push(rec);
      appendLineage(rec);
      if (promoted) saveGenome(rec, curText);
    }

    const scoreAfter = curScore;
    const runSummary = {
      at: new Date().toISOString(),
      generations: runRecords.length,
      improved: improvedCount,
      scoreBefore,
      scoreAfter,
      generation: state.generation,
      depth: state.depth,
      llmReady: Boolean(ready.ready),
      llmCalls: llmCallsTotal,
      ms: Date.now() - started,
      budgetExceeded: brokeOnBudget || Date.now() - started > budgetMs,
    };
    state.totals = state.totals || { runs: 0, generations: 0, improvements: 0, llmCalls: 0 };
    state.totals.runs++;
    state.totals.generations += runRecords.length;
    state.totals.improvements += improvedCount;
    state.totals.llmCalls += llmCallsTotal;
    state.lastRun = runSummary;
    saveRsiState(state);

    try {
      recordOutcome({
        type: "rsi",
        ts: Date.now(),
        generations: runRecords.length,
        improved: improvedCount,
        scoreBefore,
        scoreAfter,
        generation: state.generation,
        depth: state.depth,
        llmCalls: llmCallsTotal,
      });
    } catch {
      /* ignore */
    }

    log("rsi run", runSummary);
    return {
      ok: true,
      skipped: false,
      improved: improvedCount,
      generations: runRecords.length,
      scoreBefore,
      scoreAfter,
      version: current?.version || 0,
      state: { generation: state.generation, depth: state.depth, best: state.best },
      llm: { ready: Boolean(ready.ready), calls: llmCallsTotal },
      records: runRecords.map((r) => ({
        id: r.id,
        parent: r.parent,
        scoreBefore: r.scoreBefore,
        scoreAfter: r.scoreAfter,
        improved: r.improved,
        strategyChanges: r.strategyChanges,
        evals: r.evals,
        ms: r.ms,
      })),
      ms: runSummary.ms,
    };
  } finally {
    releaseLock(lock);
  }
}

/* ------------------------------------------------------------- 查询与回退 */

export function rsiStatus() {
  const st = loadRsiState();
  const cfg = loadConfig();
  const ready = llmReady(cfg);
  const lineage = [];
  try {
    const raw = fs.readFileSync(rsiLineagePath(), "utf8").trim().split("\n").filter(Boolean);
    for (const line of raw.slice(-5)) {
      try {
        const r = JSON.parse(line);
        lineage.push({ id: r.id, parent: r.parent, gen: r.gen, depth: r.depth, scoreAfter: r.scoreAfter, improved: r.improved, at: r.at });
      } catch {
        /* skip */
      }
    }
  } catch {
    /* no lineage yet */
  }
  return {
    enabled: (cfg.rsi || {}).enabled !== false,
    rsiVersion: RSI_VERSION,
    generation: st.generation,
    depth: st.depth,
    best: st.best,
    strategy: summarizeStrategy(st.strategy),
    strategySha: strategySha(st.strategy),
    totals: st.totals,
    lastRun: st.lastRun,
    recent: lineage,
    llm: { ready: Boolean(ready.ready), model: ready.model || cfg.judge?.model || "", hasKey: ready.hasKey },
    files: { state: rsiStatePath(), lineage: rsiLineagePath(), genomes: rsiGenomesDir() },
  };
}

/** 回退到上一版归档冠军（history/ 里最新一份），并把 RSI best 标记重置。 */
export function rollbackRsi() {
  const dir = path.join(stateDir(), "history");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch {
    /* ignore */
  }
  if (!files.length) return { ok: false, reason: "no-history" };
  const last = files[files.length - 1];
  let champ;
  try {
    champ = JSON.parse(fs.readFileSync(path.join(dir, last), "utf8"));
  } catch (e) {
    return { ok: false, reason: `unreadable: ${String(e?.message || e)}` };
  }
  const cur = loadChampion();
  const next = { ...champ, version: (cur?.version || 0) + 1, source: "rsi-rollback", archivedAt: new Date().toISOString() };
  saveChampion(next);
  const st = loadRsiState();
  st.best = { ...(st.best || {}), score: typeof champ.score === "number" ? champ.score : st.best?.score ?? null, version: next.version, rolledBackAt: next.archivedAt };
  saveRsiState(st);
  return { ok: true, restoredFrom: last, version: next.version, score: next.score ?? null };
}
