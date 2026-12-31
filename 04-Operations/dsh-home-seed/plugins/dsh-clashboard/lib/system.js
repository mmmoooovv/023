/**
 * The OS proxy setting, wrapped.
 *
 * A panel that owns a kernel but cannot route traffic through it is a viewer,
 * not a client — so this writes the Windows `Internet Settings` proxy and, just
 * as deliberately, guarantees it gets put back:
 *
 *   - the previous values are snapshotted before the first write
 *   - stopping the kernel or unloading the plugin reverts them
 *   - on plugin load, a leftover "ours" record with no running kernel is reverted
 *
 * That last point is the one that matters: a crash must not leave the machine
 * pointing at a port nothing is listening on.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'sysproxy.ps1');

function runPowerShell(dir, mode, port) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, error: '系统代理开关目前只实现了 Windows' });
      return;
    }
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      SCRIPT,
      '-Mode',
      mode,
      '-StatePath',
      path.join(dir, 'sysproxy.json'),
    ];
    if (port) args.push('-Port', String(port));
    const child = spawn('powershell.exe', args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => {
      out += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      err += String(chunk);
    });
    child.on('error', (error) => resolve({ ok: false, error: String((error && error.message) || error) }));
    child.on('close', () => {
      const text = out.trim();
      if (!text) {
        resolve({ ok: false, error: err.trim().slice(0, 300) || 'PowerShell 没有输出' });
        return;
      }
      try {
        resolve(JSON.parse(text.split(/\r?\n/).pop()));
      } catch {
        resolve({ ok: false, error: text.slice(0, 300) });
      }
    });
  });
}

export function createSystem({ dir }) {
  const statePath = path.join(dir, 'sysproxy.json');

  const ours = () => {
    try {
      // The shell writes UTF-8 *with* a BOM, which JSON.parse refuses.
      const text = fs.readFileSync(statePath, 'utf8').replace(/^\uFEFF/, '');
      return JSON.parse(text).ours === true;
    } catch {
      return false;
    }
  };

  async function status() {
    const result = await runPowerShell(dir, 'status');
    return {
      supported: process.platform === 'win32',
      enabled: Boolean(result.enabled),
      server: String(result.server || ''),
      ours: ours(),
      error: result.ok === false ? result.error : '',
    };
  }

  async function apply(port) {
    const result = await runPowerShell(dir, 'apply', port);
    return result.ok ? { ok: true, port, bypass: result.bypass || '' } : { ok: false, error: result.error };
  }

  async function clear() {
    const result = await runPowerShell(dir, 'clear');
    return result.ok ? { ok: true, changed: Boolean(result.changed) } : { ok: false, error: result.error };
  }

  /** Revert only if this plugin was the one that wrote the value. */
  async function releaseIfOurs() {
    if (!ours()) return { ok: true, changed: false };
    return clear();
  }

  return { status, apply, clear, releaseIfOurs, ours, statePath };
}
