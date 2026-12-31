/**
 * Ad-hoc probe: run the read-only Hermes actions the panel exposes and print a
 * one-line verdict each. Used to answer "does this really work right now?"
 * without opening the panel.
 *
 * Usage: node test/probe-hermes.mjs
 */
import { runAction, probe } from '../lib/hermes.js';

const CASES = [
  ['diag.status', {}],
  ['kanban.stats', {}],
  ['sessions.stats', {}],
  ['skills.list', { enabledOnly: false }],
  ['system.memoryStatus', {}],
  ['gateway.status', {}],
  ['system.configShow', {}],
];

const info = await probe();
console.log(`bin: ${info.bin}\nversion: ${info.version}  ok: ${info.ok}\n`);

for (const [id, input] of CASES) {
  const result = await runAction(id, input);
  const head = (result.stdout || result.stderr || '')
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(0, 3)
    .join(' ⏎ ');
  console.log(`[${result.ok ? 'OK ' : 'ERR'}] ${id.padEnd(20)} code=${result.code} ${result.ms}ms ${result.shape}`);
  console.log(`      ${head.slice(0, 240)}`);
}
