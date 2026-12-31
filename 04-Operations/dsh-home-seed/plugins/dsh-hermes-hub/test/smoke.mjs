/**
 * Smoke test for dsh-hermes-hub.
 *
 * Boots the Host half against a fake cordis context whose webServer is a real
 * node:http server, then hits every route over HTTP. Also checks the pure
 * pieces (patch applier, config parser) directly.
 *
 * Run:  node test/smoke.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';
import { applyPatch } from '../lib/patch.js';
import { parseToml, readConfig, listSessions, usage, discoverAgents } from '../lib/codex.js';

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

function startServer() {
  const routes = [];
  const fakeCtx = {
    webServer: {
      register(entry) {
        routes.push(entry);
        return () => {};
      },
    },
    effect(fn) {
      const dispose = fn();
      return () => dispose?.();
    },
    logger: { info: () => {}, warn: console.warn },
  };
  apply(fakeCtx);
  const prefix = routes[0];
  if (!prefix) throw new Error('插件没有注册路由');
  const server = http.createServer((req, res) => prefix.handler(req, res));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const { server, port } = await startServer();
const base = `http://127.0.0.1:${port}/dsh-hermes-hub`;
const get = async (route) => {
  const response = await fetch(base + route);
  return { status: response.status, json: await response.json() };
};
const post = async (route, body) => {
  const response = await fetch(base + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
};

console.log('\n[1] 静态目录');
{
  const { status, json } = await get('/api/modules');
  check('GET /api/modules 200', status === 200);
  check('矩阵行数 > 20', json.matrix?.length > 20, String(json.matrix?.length));
  check('Hermes 模块 8 个', json.hermesModules?.length === 8, String(json.hermesModules?.length));
  check('Codex 模块 11 个', json.codexModules?.length === 11, String(json.codexModules?.length));
  check('动作目录非空', (json.actions?.length || 0) > 20, String(json.actions?.length));
}

console.log('\n[2] 总览');
{
  const { status, json } = await get('/api/overview');
  check('GET /api/overview 200', status === 200);
  check('hermes 探测返回', typeof json.hermes?.exists === 'boolean');
  check('codex 概览返回', json.codex && typeof json.codex.sessions === 'number', JSON.stringify(json.codex)?.slice(0, 120));
  console.log(`       hermes: ${json.hermes?.version || '(无)'}  codex 会话: ${json.codex?.sessions}  mcp: ${json.codex?.mcp}`);
}

console.log('\n[3] Hermes 只读动作');
{
  const { json } = await post('/api/hermes/run', { action: 'kanban.list', input: {} });
  check('kanban.list ok', json.ok === true, json.stderr?.slice(0, 200));
  const stats = (await post('/api/hermes/run', { action: 'sessions.stats', input: {} })).json;
  check('sessions.stats ok', stats.ok === true, stats.stderr?.slice(0, 200));
  const skills = (await post('/api/hermes/run', { action: 'skills.list', input: {} })).json;
  check('skills.list ok', skills.ok === true, skills.stderr?.slice(0, 200));
  const bad = (await post('/api/hermes/run', { action: 'kanban.create', input: { title: '' } })).json;
  check('必填校验拦截', bad.ok === false && /不能为空/.test(bad.error || ''), bad.error);
  const unknown = (await post('/api/hermes/run', { action: 'rm.rf', input: {} })).json;
  check('未知动作被拒', unknown.ok === false);
}

console.log('\n[4] Codex 读取');
{
  const config = (await get('/api/codex/config')).json;
  check('config 解析', config.ok === true && typeof config.exists === 'boolean');
  check('模型读到', typeof config.model === 'string', config.model);
  const sessions = (await get('/api/codex/sessions?limit=5')).json;
  check('会话列表', sessions.ok === true && Array.isArray(sessions.sessions));
  const used = (await get('/api/codex/usage?days=3650')).json;
  check('用量聚合', used.ok === true && typeof used.totals?.total === 'number');
  const agents = (await get('/api/codex/agents')).json;
  check('AGENTS 发现', agents.ok === true && Array.isArray(agents.files));
  const slash = (await get('/api/codex/slash')).json;
  check('斜杠命令目录', slash.ok === true && slash.commands.length > 5);
  console.log(`       model=${config.model} sessions=${sessions.total} mcp=${config.mcp?.length} agents=${agents.files.length}`);
}

console.log('\n[4b] Codex 无窗口执行');
{
  const info = (await get('/api/codex/run-info')).json;
  check('run-info 返回', info.ok === true && typeof info.found === 'boolean', JSON.stringify(info)?.slice(0, 120));
  const empty = (await post('/api/codex/run', { prompt: '  ' })).json;
  check('空提示词被拒', empty.ok === false && /不能为空/.test(empty.error || ''), empty.error);
  const run = (await post('/api/codex/run', { prompt: 'echo hi', cwd: process.cwd() })).json;
  check('无 CLI 时给出安装指引', info.found ? typeof run.code === 'number' : run.needsBin === true, JSON.stringify(run)?.slice(0, 160));
  console.log(`       codex CLI: ${info.found ? info.bin : '未安装（面板会显示安装指引）'}`);
}

console.log('\n[5] 补丁引擎');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-patch-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n', 'utf8');
  const patch = [
    '*** Begin Patch',
    '*** Add File: sub/new.txt',
    '+hello',
    '*** Update File: a.txt',
    '@@',
    ' one',
    '-two',
    '+TWO',
    '*** Delete File: a.txt.old',
    '*** End Patch',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'a.txt.old'), 'x\n', 'utf8');

  let dry;
  try {
    dry = applyPatch(patch, { root: dir, dryRun: true });
  } catch (error) {
    check('dry-run 通过', false, error.message);
  }
  check('dry-run 未落盘', fs.readFileSync(path.join(dir, 'a.txt'), 'utf8') === 'one\ntwo\nthree\n');
  check('dry-run 统计 added/removed', dry?.added === 2 && dry?.removed === 2, JSON.stringify(dry));

  const real = applyPatch(patch, { root: dir });
  check('实际写入新文件', fs.readFileSync(path.join(dir, 'sub/new.txt'), 'utf8') === 'hello\n');
  check('替换上下文命中', fs.readFileSync(path.join(dir, 'a.txt'), 'utf8') === 'one\nTWO\nthree\n');
  check('删除文件', !fs.existsSync(path.join(dir, 'a.txt.old')));
  check('报告文件数 3', real.files.length === 3, String(real.files.length));

  let escaped = false;
  try {
    applyPatch('*** Begin Patch\n*** Add File: ../escape.txt\n+x\n*** End Patch', { root: dir, dryRun: true });
  } catch {
    escaped = true;
  }
  check('路径越界被拒', escaped);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n[6] exec 与斜杠命令');
{
  const exec = (await post('/api/codex/exec', { command: 'echo hub-ok', timeoutMs: 15000 })).json;
  check('exec 执行', exec.ok === true && /hub-ok/.test(exec.stdout || ''), JSON.stringify(exec).slice(0, 160));
  const status = (await post('/api/codex/slash', { cmd: '/status', args: '' })).json;
  check('/status 本地实现', status.ok === true && /model:/.test(status.text || ''), status.text?.slice(0, 120));
  const modelRead = (await post('/api/codex/slash', { cmd: '/model', args: '' })).json;
  check('/model 只读', modelRead.ok === true);
  const hint = (await post('/api/codex/slash', { cmd: '/compact', args: '' })).json;
  check('未实现命令给提示', hint.ok === false && /压缩/.test(hint.text || ''));
}

console.log('\n[7] TOML 解析');
{
  const parsed = parseToml('[a]\nx = 1\narr = [\n  "one",\n  "two",\n]\n');
  check('小节解析', parsed.sections[0]?.name === 'a');
  check('跨行数组被合并', (parsed.sections[0]?.entries || []).some((entry) => entry.key === 'arr'));
}

await new Promise((resolve) => server.close(resolve));
console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
