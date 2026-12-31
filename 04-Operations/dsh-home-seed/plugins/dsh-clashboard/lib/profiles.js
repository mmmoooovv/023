/**
 * Subscription store, owned by the plugin.
 *
 * Profiles live next to the panel's own state (`run/`), not in Clash Verge's
 * directory: importing, switching and updating a subscription must work with no
 * other client installed or running.
 *
 * Fetching happens here on the Host side — a browser fetch to a subscription URL
 * is blocked by CORS, and the panel must not need a proxy to bootstrap a proxy.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const STATE = 'profiles.json';
const DIR = 'profiles';
const UA = 'clash-verge/v2.5.8 dsh-clashboard';
const FETCH_TIMEOUT = 15000;
const TEXT_LIMIT = 4 * 1024 * 1024;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** A Clash config has at least one of these top-level keys. */
function looksLikeClash(text) {
  return /(^|\n)\s*(proxies|proxy-providers|proxy-groups)\s*:/m.test(text);
}

function looksBase64(text) {
  const trimmed = text.trim();
  if (trimmed.length < 32 || /\s/.test(trimmed)) return false;
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed)) return false;
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    return /(^|\n)\s*(ss|vmess|vless|trojan|hysteria2?):\/\//m.test(decoded);
  } catch {
    return false;
  }
}

function deriveName(url, index) {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname;
    return decodeURIComponent(tail).replace(/\.(ya?ml|txt)$/i, '').slice(0, 40) || `订阅 ${index}`;
  } catch {
    return `订阅 ${index}`;
  }
}

export function createProfiles({ dir }) {
  const statePath = path.join(dir, STATE);
  const profileDir = path.join(dir, DIR);

  const ensure = () => {
    fs.mkdirSync(profileDir, { recursive: true });
  };

  const load = () => {
    const state = readJson(statePath, { active: '', items: [] });
    if (!Array.isArray(state.items)) state.items = [];
    return state;
  };

  const save = (state) => {
    ensure();
    writeJson(statePath, state);
  };

  const fileOf = (id) => path.join(profileDir, `${id}.yaml`);

  const readText = (id) => {
    try {
      return fs.readFileSync(fileOf(id), 'utf8');
    } catch {
      return '';
    }
  };

  function list() {
    const state = load();
    return state.items.map((item) => ({
      ...item,
      active: item.id === state.active,
      available: fs.existsSync(fileOf(item.id)),
      size: item.size || 0,
    }));
  }

  function activeId() {
    const state = load();
    if (state.active && fs.existsSync(fileOf(state.active))) return state.active;
    const fallback = state.items.find((item) => fs.existsSync(fileOf(item.id)));
    return fallback ? fallback.id : '';
  }

  function activeText() {
    const id = activeId();
    return id ? readText(id) : '';
  }

  function store(id, name, kind, url, text) {
    const state = load();
    state.items = state.items.filter((item) => item.id !== id);
    state.items.unshift({
      id,
      name,
      kind,
      url: url || '',
      added: Date.now(),
      updated: Date.now(),
      size: Buffer.byteLength(text),
    });
    state.active = id;
    save(state);
    ensure();
    fs.writeFileSync(fileOf(id), text, 'utf8');
  }

  async function download(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/yaml,text/plain,*/*' },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > TEXT_LIMIT) throw new Error('订阅文件超过 4 MB，已拒绝');
      return text;
    } catch (error) {
      const message = String((error && error.message) || error);
      throw new Error(/abort/i.test(message) ? `${FETCH_TIMEOUT / 1000} s 超时` : message);
    } finally {
      clearTimeout(timer);
    }
  }

  function validate(text) {
    if (!text || !text.trim()) return '内容是空的';
    if (looksBase64(text)) {
      return '这是 base64 节点列表（v2ray / ss 分享链接），不是 Clash 配置，面板无法直接使用；请在订阅方选择「Clash」格式';
    }
    if (!looksLikeClash(text)) {
      return '内容里没有 proxies / proxy-groups / proxy-providers，不像是 Clash 配置';
    }
    return '';
  }

  async function addRemote(url, name) {
    let text;
    try {
      text = await download(url);
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
    const problem = validate(text);
    if (problem) return { ok: false, error: problem };
    const id = crypto.randomBytes(6).toString('hex');
    store(id, name || deriveName(url, list().length + 1), 'remote', url, text);
    return { ok: true, id, name: (name || deriveName(url, list().length + 1)), bytes: Buffer.byteLength(text) };
  }

  function addText(text, name) {
    const problem = validate(text);
    if (problem) return { ok: false, error: problem };
    const id = crypto.randomBytes(6).toString('hex');
    const label = name || `本地配置 ${list().length + 1}`;
    store(id, label, 'local', '', text);
    return { ok: true, id, name: label, bytes: Buffer.byteLength(text) };
  }

  async function refresh(id) {
    const state = load();
    const item = state.items.find((entry) => entry.id === id);
    if (!item) return { ok: false, error: '订阅不存在' };
    if (!item.url) return { ok: false, error: '本地导入的配置没有来源地址，无法更新' };
    let text;
    try {
      text = await download(item.url);
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
    const problem = validate(text);
    if (problem) return { ok: false, error: problem };
    fs.writeFileSync(fileOf(id), text, 'utf8');
    item.updated = Date.now();
    item.size = Buffer.byteLength(text);
    save(state);
    return { ok: true, id, bytes: item.size };
  }

  function activate(id) {
    const state = load();
    if (!state.items.some((item) => item.id === id)) return { ok: false, error: '订阅不存在' };
    if (!fs.existsSync(fileOf(id))) return { ok: false, error: '订阅文件已丢失，请重新更新' };
    state.active = id;
    save(state);
    const item = state.items.find((entry) => entry.id === id);
    return { ok: true, id, name: item.name };
  }

  function remove(id) {
    const state = load();
    if (!state.items.some((item) => item.id === id)) return { ok: false, error: '订阅不存在' };
    state.items = state.items.filter((item) => item.id !== id);
    if (state.active === id) state.active = state.items[0] ? state.items[0].id : '';
    save(state);
    try {
      fs.rmSync(fileOf(id), { force: true });
    } catch {
      /* file already gone */
    }
    return { ok: true, active: state.active };
  }

  return { list, activeId, activeText, addRemote, addText, refresh, activate, remove, validate };
}
