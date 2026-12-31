/**
 * Where Clash Verge keeps its state, and how to read/write the three files the
 * panel needs without disturbing them.
 *
 * Verge owns these files: it rewrites them on exit and on every settings change.
 * So writes are always "patch one top-level key, keep every other byte", and
 * every write takes a timestamped backup first. Callers that write are expected
 * to tell the user the change needs a Verge restart.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseYaml, patchTopLevel } from './yaml.js';

const CONFIG = 'config.yaml';
const VERGE = 'verge.yaml';
const PROFILES = 'profiles.yaml';

function exists(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

function roaming() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

function candidates() {
  const out = [];
  if (process.env.DSH_CLASHBOARD_VERGE_HOME) out.push(process.env.DSH_CLASHBOARD_VERGE_HOME);
  out.push(path.join(roaming(), 'io.github.clash-verge-rev.clash-verge-rev'));
  out.push(path.join(roaming(), 'Clash Verge'));
  out.push(path.join(os.homedir(), '.config', 'io.github.clash-verge-rev.clash-verge-rev'));
  return out;
}

/** First directory that actually holds a Verge config, or the conventional one. */
export function vergeHome() {
  for (const dir of candidates()) {
    if (exists(path.join(dir, CONFIG)) || exists(path.join(dir, PROFILES))) return dir;
  }
  return candidates()[0];
}

function exeCandidates(name) {
  const roots = [
    'C:\\Program Files\\Clash Verge',
    'C:\\Program Files (x86)\\Clash Verge',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Clash Verge'),
  ];
  return roots.filter(Boolean).map((root) => path.join(root, name));
}

function firstExisting(list) {
  for (const item of list) if (exists(item)) return item;
  return '';
}

export function paths() {
  const home = vergeHome();
  return {
    home,
    config: path.join(home, CONFIG),
    verge: path.join(home, VERGE),
    profiles: path.join(home, PROFILES),
    profilesDir: path.join(home, 'profiles'),
    logsDir: path.join(home, 'logs'),
    appExe: firstExisting(exeCandidates('clash-verge.exe')),
    coreExe: firstExisting(exeCandidates('verge-mihomo.exe')),
    coreExeAlpha: firstExisting(exeCandidates('verge-mihomo-alpha.exe')),
  };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
}

function backup(file) {
  if (!exists(file)) return '';
  const target = `${file}.dsh-clashboard-${stamp()}.bak`;
  try {
    fs.copyFileSync(file, target);
    return target;
  } catch {
    return '';
  }
}

/**
 * Rewrite only the given top-level keys. Returns `{ ok, backup, error }` —
 * never throws, because a failed settings write must not take the panel down.
 */
export function patchFile(file, patch) {
  const text = readText(file);
  if (!text) return { ok: false, error: `读不到 ${path.basename(file)}` };
  const backupPath = backup(file);
  try {
    fs.writeFileSync(file, patchTopLevel(text, patch), 'utf8');
    return { ok: true, backup: backupPath };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error), backup: backupPath };
  }
}

function seconds(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number * 1000 : 0;
}

/** Everything the panel shows about the Verge side, in one read. */
export function readVergeState() {
  const all = paths();
  const config = parseYaml(readText(all.config));
  const verge = parseYaml(readText(all.verge));
  const profiles = parseYaml(readText(all.profiles));

  const items = Array.isArray(profiles.items) ? profiles.items : [];
  const list = items.map((item) => {
    const option = item.option || {};
    const extra = item.extra || {};
    return {
      uid: String(item.uid || ''),
      type: String(item.type || ''),
      name: item.name ? String(item.name) : '',
      file: item.file ? String(item.file) : '',
      url: item.url ? String(item.url) : '',
      updated: seconds(item.updated),
      current: item.uid === profiles.current,
      autoUpdate: option.allow_auto_update === true,
      interval: Number(option.update_interval) || 0,
      upload: Number(extra.upload) || 0,
      download: Number(extra.download) || 0,
      total: Number(extra.total) || 0,
      expire: seconds(extra.expire),
      selected: Array.isArray(item.selected) ? item.selected.slice(0, 4) : [],
    };
  });

  const controller = String(config['external-controller'] || '');
  const pipe = String(config['external-controller-pipe'] || '');

  return {
    home: all.home,
    files: {
      config: all.config,
      verge: all.verge,
      profiles: all.profiles,
      profilesDir: all.profilesDir,
      logsDir: all.logsDir,
      appExe: all.appExe,
      coreExe: all.coreExe,
    },
    present: {
      config: exists(all.config),
      verge: exists(all.verge),
      profiles: exists(all.profiles),
      appExe: Boolean(all.appExe),
      coreExe: Boolean(all.coreExe),
    },
    config: {
      controller,
      controllerPort: Number(String(controller).split(':').pop()) || 0,
      pipe: pipe ? '命名管道' : '',
      secret: String(config.secret || ''),
      secretSet: Boolean(config.secret) && String(config.secret) !== 'set-your-secret',
      mixedPort: Number(config['mixed-port']) || Number(verge.verge_mixed_port) || 0,
      socksPort: Number(verge.verge_socks_port) || 0,
      httpPort: Number(verge.verge_port) || 0,
      mode: String(config.mode || ''),
      tunInConfig: Boolean(config.tun && config.tun.enable),
    },
    flags: {
      externalController: verge.enable_external_controller === true,
      tun: verge.enable_tun_mode === true,
      systemProxy: verge.enable_system_proxy === true,
      autoLaunch: verge.enable_auto_launch === true,
      silentStart: verge.enable_silent_start === true,
      proxyGuard: verge.enable_proxy_guard === true,
      bypassCheck: verge.enable_bypass_check === true,
      allowLan: verge.enable_allow_lan === true,
      ipv6: verge.enable_ipv6 === true,
      trayIcon: String(verge.common_tray_icon || ''),
      language: String(verge.language || ''),
      theme: String(verge.theme_mode || ''),
      clashCore: String(verge.clash_core || ''),
      autoCloseConnection: verge.auto_close_connection !== false,
      logLevel: String(verge.app_log_level || ''),
    },
    profiles: {
      current: String(profiles.current || ''),
      items: list,
    },
  };
}

/** Flip the one flag that makes the HTTP controller reachable at all. */
export function enableExternalController() {
  const target = paths().verge;
  return patchFile(target, { enable_external_controller: true });
}

export function setCurrentProfile(uid) {
  const value = String(uid || '');
  if (!value) return { ok: false, error: '缺少 uid' };
  const state = readVergeState();
  if (!state.profiles.items.some((item) => item.uid === value)) {
    return { ok: false, error: `订阅不存在：${value}` };
  }
  return patchFile(paths().profiles, { current: value });
}

/** The YAML body of Clash Verge's current profile, for one-click adoption. */
export function currentProfileText() {
  const state = readVergeState();
  const current = state.profiles.items.find((item) => item.current) || state.profiles.items[0];
  if (!current || !current.file) return { ok: false, error: 'Clash Verge 没有当前订阅' };
  const file = path.join(state.files.profilesDir, current.file);
  const text = readText(file);
  if (!text) return { ok: false, error: `读不到 ${file}` };
  return { ok: true, name: current.name || current.uid, text };
}

export function backupFileOnly(file) {
  return backup(file);
}
