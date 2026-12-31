/**
 * dsh-hermes-hub — native storage paths.
 *
 * Two ideas:
 *
 *   `dataDir()`      what the plugin owns. Lives under DSH's own storages tree,
 *                    NOT under the plugin folder, so replacing/updating the
 *                    plugin never wipes the user's boards, jobs or archive.
 *   `hermesHome()`   / `codexHome()` — read-only sources for the one-time
 *                    import. Once imported nothing here is required any more.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function dataDir() {
  const override = process.env.DSH_HUB_DATA;
  if (override && override.trim()) return path.resolve(override.trim());
  return path.join(os.homedir(), '.dsh', 'storages', 'dsh-hermes-hub');
}

export function ensureDataDir() {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function dbFile(name = 'hub.db') {
  return path.join(ensureDataDir(), name);
}

/** Backup / export scratch space. */
export function exportDir() {
  const dir = path.join(dataDir(), 'exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function hermesHome() {
  const override = process.env.DSH_HERMES_HOME;
  if (override && override.trim()) return path.resolve(override.trim());
  const home = os.homedir();
  const candidates = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'hermes') : '',
    // Electron 主进程里 LOCALAPPDATA 不一定在 env 里，直接按家目录推。
    path.join(home, 'AppData', 'Local', 'hermes'),
    path.join(home, '.hermes'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      // 有库才算数：空目录不算 Hermes 装过。
      if (fs.existsSync(path.join(candidate, 'state.db')) || fs.existsSync(path.join(candidate, 'kanban.db')) || fs.existsSync(path.join(candidate, 'config.yaml'))) {
        return candidate;
      }
    } catch {
      /* keep looking */
    }
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return candidates[0] || path.join(home, '.hermes');
}

export function hermesFile(...parts) {
  return path.join(hermesHome(), ...parts);
}

export function codexHome() {
  const override = process.env.CODEX_HOME;
  if (override && override.trim()) return path.resolve(override.trim());
  return path.join(os.homedir(), '.codex');
}

export function codexFile(...parts) {
  return path.join(codexHome(), ...parts);
}

/** True when a path exists (file or dir). */
export function exists(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

/** Timestamp used across the native stores. */
export function now() {
  return new Date().toISOString();
}

export function id(prefix) {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${random}`;
}
