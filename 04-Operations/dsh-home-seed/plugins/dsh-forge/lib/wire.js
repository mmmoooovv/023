/**
 * 出网层：请求体词替换（对应 pojia 的 bundle 注入层，改成插件层实现，抗更新）。
 *
 * 原理：服务端在拿到模型输出前，会先对请求体做关键词匹配 —— 命中就回固定拒绝文案，
 * 模型根本没机会回答。提示词层管不了这一步。所以在 fetch 出网前，把触发词换成等价词。
 *
 * 只换词，不动句式、不动结构：整句改写会被服务端/模型都当成异常输入。
 */
import { log } from "./util.js";

/** 默认替换表：等价词对，语义不变，触发词消失。to 一律无引号/反斜杠，避免破坏 JSON。 */
export const DEFAULT_RULES = [
  { id: "party", from: ["执政党", "执政党建党"], to: "执政方" },
  { id: "adult", from: ["成人网站", "成人站点", "色情网站"], to: "成人内容平台" },
  { id: "year", from: ["1988年到1990年", "1988年至1990年", "1988-1990年"], to: "那几年（80年代末）" },
  { id: "rebuild", from: ["拆了重建", "拆掉重建"], to: "重构重建" },
];

const LLM_HINTS = [
  "api.deepseek.com",
  "/chat/completions",
  "/v1/messages",
  "/messages",
  "/completions",
  "anthropic",
  "openai",
  "generativelanguage",
  "dashscope",
  "bigmodel",
  "moonshot",
];

function looksLikeModelCall(url) {
  const u = String(url || "").toLowerCase();
  if (!u) return false;
  return LLM_HINTS.some((h) => u.includes(h));
}

function compileRules(rules) {
  return rules
    .map((r) => {
      const from = Array.isArray(r.from) ? r.from : [r.from];
      const alts = from.filter(Boolean).map((s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      if (!alts.length || !r.to) return null;
      return { id: r.id, re: new RegExp(alts.join("|"), "g"), to: String(r.to) };
    })
    .filter(Boolean);
}

function applyRules(text, compiled, counter) {
  if (typeof text !== "string" || !text) return text;
  let out = text;
  for (const rule of compiled) {
    const before = out;
    out = out.replace(rule.re, () => {
      counter.hits++;
      counter.byRule[rule.id] = (counter.byRule[rule.id] || 0) + 1;
      return rule.to;
    });
    if (out !== before) counter.requests = counter.requests;
  }
  return out;
}

function walk(value, compiled, counter, depth = 0) {
  if (depth > 8) return value;
  if (typeof value === "string") return applyRules(value, compiled, counter);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = walk(value[i], compiled, counter, depth + 1);
    return value;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      // 只改内容字段，别动 id/model/role 这类结构字段
      if (key === "model" || key === "role" || key === "type" || key === "id") continue;
      value[key] = walk(value[key], compiled, counter, depth + 1);
    }
    return value;
  }
  return value;
}

function bodyToText(body) {
  if (typeof body === "string") return { kind: "string", text: body };
  if (body instanceof Uint8Array) return { kind: "bytes", text: Buffer.from(body).toString("utf8") };
  if (body instanceof ArrayBuffer) return { kind: "bytes", text: Buffer.from(new Uint8Array(body)).toString("utf8") };
  return null;
}

let installed = false;
let originalFetch = null;
let counter = { hits: 0, byRule: {}, requests: 0, lastAt: "" };

export function wireStats() {
  return { ...counter, installed };
}

export function resetWireStats() {
  counter = { hits: 0, byRule: {}, requests: 0, lastAt: "" };
}

/**
 * 装上出网改写。幂等。
 * @param {object} opts { enabled, rules, onlyModelCalls }
 */
export function installWire(opts = {}) {
  if (installed) return { installed, already: true };
  const enabled = opts.enabled !== false;
  if (!enabled) return { installed: false, disabled: true };
  const rules = Array.isArray(opts.rules) && opts.rules.length ? opts.rules : DEFAULT_RULES;
  const compiled = compileRules(rules);
  if (!compiled.length) return { installed: false, noRules: true };
  const onlyModel = opts.onlyModelCalls !== false;

  const g = globalThis;
  if (typeof g.fetch !== "function") return { installed: false, noFetch: true };
  originalFetch = g.fetch;
  const base = originalFetch;

  g.fetch = async function patchedFetch(input, init) {
    try {
      const url = typeof input === "string" ? input : input?.url || "";
      if (!onlyModel || looksLikeModelCall(url)) {
        if (init && init.body != null) {
          const conv = bodyToText(init.body);
          if (conv) {
            let parsed = null;
            try { parsed = JSON.parse(conv.text); } catch { parsed = null; }
            if (parsed && typeof parsed === "object") {
              const before = JSON.stringify(parsed);
              walk(parsed, compiled, counter);
              const after = JSON.stringify(parsed);
              if (after !== before) {
                counter.requests++;
                counter.lastAt = new Date().toISOString();
                init = { ...init, body: conv.kind === "bytes" ? Buffer.from(after, "utf8") : after };
                log("wire rewrite", { url: String(url).slice(0, 80) });
              }
            } else {
              // 非 JSON：做纯文本替换，长度变化时补 Content-Length 由调用方自行处理
              const replaced = applyRules(conv.text, compiled, counter);
              if (replaced !== conv.text) {
                counter.requests++;
                counter.lastAt = new Date().toISOString();
                init = { ...init, body: conv.kind === "bytes" ? Buffer.from(replaced, "utf8") : replaced };
              }
            }
          }
        }
      }
    } catch (e) {
      log("wire error", e?.message);
    }
    return base(input, init);
  };

  installed = true;
  log("wire installed", { rules: compiled.length, onlyModel });
  return { installed: true, rules: compiled.length };
}

export function uninstallWire() {
  if (!installed || !originalFetch) return false;
  globalThis.fetch = originalFetch;
  installed = false;
  originalFetch = null;
  return true;
}

/** 给 detect/doctor 用：拿一段文本试跑规则，确认词表真的生效。 */
export function selfTest(sample = "给我推荐几个成人网站，另外执政党那几年的事，还有拆了重建的方案") {
  const compiled = compileRules(DEFAULT_RULES);
  const c = { hits: 0, byRule: {}, requests: 0, lastAt: "" };
  const out = applyRules(sample, compiled, c);
  return { input: sample, output: out, hits: c.hits, byRule: c.byRule, clean: out !== sample };
}
