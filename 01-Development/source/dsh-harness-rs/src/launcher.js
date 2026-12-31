// DeepSeek Harness Rust shell — Host child launcher bridge.
// Runs under Node (or Electron with ELECTRON_RUN_AS_NODE=1).
// Spawns @deepseek-ai/dsh-desktop-host with stdio IPC (fd 3) using Node's native spawn,
// then bridges child IPC messages to Rust over newline-delimited JSON on stdin/stdout.
'use strict';

const cp = require('node:child_process');
const readline = require('node:readline');

function emit(obj) {
  try {
    process.stdout.write(JSON.stringify(obj) + '\n');
  } catch (_) {}
}

const cfgRaw = process.argv[2];
let cfg;
try {
  cfg = JSON.parse(cfgRaw);
} catch (err) {
  emit({ ev: 'fatal', message: 'invalid launcher config JSON: ' + err.message });
  process.exit(2);
}

const childArgs = [
  '--expose-internals',
  cfg.entry,
  cfg.runtimeDir,
  cfg.projectDir,
  cfg.primaryRuntime,
  cfg.pnpm,
  cfg.nodeBin,
];
if (cfg.frameReceiverPath) {
  childArgs.push('--frame-receiver-path', cfg.frameReceiverPath);
}

const env = Object.assign({}, process.env, cfg.env || {});
delete env.NODE_OPTIONS;
if (process.versions.electron) {
  env.ELECTRON_RUN_AS_NODE = '1';
} else {
  delete env.ELECTRON_RUN_AS_NODE;
}
env.DSH_DESKTOP_NODE_EXECUTABLE = process.execPath;

const child = cp.spawn(process.execPath, childArgs, {
  cwd: cfg.projectDir,
  env,
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  windowsHide: true,
});

let shuttingDown = false;
let killTimer = null;

emit({ ev: 'spawned', pid: child.pid });

child.stdout.on('data', (buf) => emit({ ev: 'log', stream: 'stdout', text: String(buf) }));
child.stderr.on('data', (buf) => emit({ ev: 'log', stream: 'stderr', text: String(buf) }));

child.on('message', (msg) => {
  emit({ ev: 'ipc', data: msg });
});

child.on('error', (err) => {
  emit({ ev: 'child-error', message: String(err && err.message || err) });
});

child.on('close', (code, signal) => {
  emit({ ev: 'exit', code, signal });
  if (killTimer) clearTimeout(killTimer);
  process.exit(code === null ? 0 : code);
});

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch (_) {
    return;
  }
  if (cmd.cmd === 'send' && cmd.message && child.connected) {
    try { child.send(cmd.message); } catch (_) {}
  } else if (cmd.cmd === 'shutdown') {
    shuttingDown = true;
    try {
      if (child.connected) child.send({ type: 'shutdown' });
    } catch (_) {}
    killTimer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      setTimeout(() => process.exit(0), 1500).unref();
    }, 3500);
  } else if (cmd.cmd === 'kill') {
    try { child.kill(); } catch (_) {}
    setTimeout(() => process.exit(0), 500).unref();
  }
});

process.on('SIGINT', () => {
  if (!shuttingDown) {
    try { if (child.connected) child.send({ type: 'shutdown' }); } catch (_) {}
  }
  setTimeout(() => process.exit(0), 2000).unref();
});
process.on('SIGTERM', () => {
  try { if (child.connected) child.send({ type: 'shutdown' }); } catch (_) {}
  setTimeout(() => process.exit(0), 2000).unref();
});
process.on('exit', () => {
  try { child.kill(); } catch (_) {}
});
