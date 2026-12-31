/**
 * dsh-hermes-hub — process helpers.
 *
 * Everything the hub does to the outside world goes through here: one spawn
 * wrapper with a hard timeout, a byte cap and UTF-8 forced on, plus a tolerant
 * JSON reader for CLIs that print a banner before their payload.
 *
 * No shell is ever involved (`shell: false`, argv arrays only), so a value that
 * comes back from the browser can never turn into a second command.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

/** Default read cap for stdout, in characters. */
export const MAX_OUT = 24000;

/**
 * Run one executable with an argv array.
 *
 * Never rejects: a missing binary, a timeout and a non-zero exit all come back
 * as a normal result object so callers can render them without try/catch.
 */
export function run(bin, args, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 60000;
  const maxChars = Number(options.maxChars) || MAX_OUT;
  const started = Date.now();

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd: options.cwd,
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          ...(options.env || {}),
        },
      });
    } catch (error) {
      resolve({
        ok: false,
        code: -1,
        timedOut: false,
        stdout: '',
        stderr: `进程启动失败: ${error?.message ?? error}`,
        ms: Date.now() - started,
        argv: [bin, ...args],
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0 && !timedOut,
        code,
        timedOut,
        stdout: clip(stdout, maxChars),
        stderr: clip(stderr, 8000),
        ms: Date.now() - started,
        argv: [bin, ...args],
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < maxChars * 3) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 24000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      stderr += `\n${error?.message ?? error}`;
      finish(-1);
    });
    child.on('close', (code) => finish(typeof code === 'number' ? code : -1));
  });
}

export function clip(text, maxChars) {
  const value = String(text ?? '');
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n…[已截断，共 ${value.length} 字符]`;
}

/** True when `file` exists and is a file. */
export function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Parse JSON out of noisy CLI output.
 *
 * Tries the whole string first, then the first `{`/`[` that balances out, so a
 * "INFO: profile default" banner above a JSON array still parses.
 */
export function parseJsonLoose(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    /* fall through */
  }
  const starts = [raw.indexOf('{'), raw.indexOf('[')].filter((index) => index >= 0).sort((a, b) => a - b);
  for (const start of starts) {
    const slice = balancedSlice(raw, start);
    if (!slice) continue;
    try {
      return JSON.parse(slice);
    } catch {
      /* try the next start */
    }
  }
  return undefined;
}

function balancedSlice(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/** JSON response helper shared by every route. */
export function sendJson(response, status, payload) {
  const body = JSON.stringify(payload ?? null);
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.end(body);
}

/** Read a JSON request body with a size cap. */
export function readJsonBody(request, limit = 1_000_000) {
  return new Promise((resolve) => {
    let total = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        request.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
    request.on('error', () => resolve(null));
  });
}
