import { runAction } from '../lib/hermes.js';
const r = await runAction('chat.oneshot', { prompt: '只回复两个字：收到' });
console.log(`ok=${r.ok} code=${r.code} ${r.ms}ms`);
console.log('---');
console.log((r.stdout || r.stderr || '').slice(0, 700));
