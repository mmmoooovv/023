/**
 * 一条命令定位「Clash 控制台」在 DSH 里到底断在哪一环。
 *
 *   node diagnose.mjs
 *
 * 依次检查：profile 注册 → 包解析 → 插件进程是否在跑 → 接口是否答得出新版字段
 * → 内核二进制 / 订阅 / 系统代理状态。每一项都给出「该怎么办」。
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.USERPROFILE || process.env.HOME || '';
const PROFILE = path.join(HOME, '.dsh', 'profiles', 'desktop');
const MANIFEST = path.join(PROFILE, 'package.json');
const PKG = '@local/dsh-clashboard';

const lines = [];
const ok = (text) => lines.push(`  [ok]   ${text}`);
const bad = (text, fix) => lines.push(`  [!!]   ${text}${fix ? `\n          → ${fix}` : ''}`);
const info = (text) => lines.push(`  [..]   ${text}`);

/* 1. profile 注册 ------------------------------------------------------- */
lines.push('1. profile 注册');
if (!fs.existsSync(MANIFEST)) {
  bad(`找不到 ${MANIFEST}`, '确认 DSH 用的是 desktop profile');
} else {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const dep = (manifest.dependencies || {})[PKG];
  const bundles = (manifest.dsh && manifest.dsh.profile && manifest.dsh.profile.bundles) || [];
  dep ? ok(`依赖已写入：${dep}`) : bad('依赖缺失', '跑 node install.mjs');
  bundles.includes(PKG) ? ok(`bundles 第 ${bundles.indexOf(PKG) + 1} 位（共 ${bundles.length}）`) : bad('bundles 里没有它', '跑 node install.mjs');
}

/* 2. 包解析 ------------------------------------------------------------- */
lines.push('2. 包解析与模块加载');
const linked = path.join(PROFILE, 'node_modules', '@local', 'dsh-clashboard', 'package.json');
fs.existsSync(linked) ? ok('node_modules 链接可解析') : bad('node_modules 里没有链接', '跑 node install.mjs');
const load = spawnSync(
  process.execPath,
  ['--input-type=module', '-e', `const m = await import('${PKG}'); console.log('OK', Object.keys(m).join(','))`],
  { cwd: PROFILE, encoding: 'utf8' }
);
const loadOut = `${load.stdout || ''}${load.stderr || ''}`.trim();
load.status === 0 && loadOut.includes('OK')
  ? ok(`import 成功（${loadOut.split('\n').pop()}）`)
  : bad(`import 失败：${loadOut.slice(0, 200)}`, '插件源码有语法或依赖问题');

/* 3. 版本标记 ----------------------------------------------------------- */
lines.push('3. 源码版本');
const indexText = fs.readFileSync(path.join(HERE, 'index.js'), 'utf8');
const hasEngine = indexText.includes('enginePanel') && indexText.includes('createEngine');
hasEngine ? ok('磁盘上的 index.js 是新版（含内置内核）') : bad('磁盘上的 index.js 还是旧版', '重新解压/拉取插件目录');
const version = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
info(`package.json version = ${version}`);

/* 4. 进程与端口 --------------------------------------------------------- */
lines.push('4. DSH 进程与插件接口');
const procs = spawnSync('tasklist', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
const running = (procs.stdout || '').includes('DeepSeek Harness.exe');
if (!running) {
  bad('DSH 没有在运行', '启动 DSH —— 插件与客户端的改动都只在启动时加载');
} else {
  ok('DSH 正在运行');
}

const ports = [];
const listen = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
for (const row of String(listen.stdout || '').split(/\r?\n/)) {
  const match = /127\.0\.0\.1:(\d+)\s+.*LISTENING/.exec(row);
  if (match) ports.push(Number(match[1]));
}
const candidates = [...new Set(ports)].filter((port) => port > 1024 && port < 65535).sort((a, b) => a - b);
info(`本机回环监听端口：${candidates.slice(-12).join(', ')}`);

async function probe(port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/dsh-clashboard/api/snapshot`, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

if (running) {
  const hits = [];
  for (const port of candidates) {
    const json = await probe(port);
    if (json && json.ok) hits.push({ port, json });
  }
  if (!hits.length) {
    bad('没有任何端口答出 /dsh-clashboard/api/snapshot', '插件没被加载：重启 DSH；仍不行就看启动日志里有没有 dsh-clashboard 的报错');
  } else {
    for (const hit of hits) {
      const j = hit.json;
      const versioned = Boolean(j.enginePanel) && Boolean(j.systemProxy);
      if (versioned) {
        ok(`端口 ${hit.port} 答的是**新版**（有 enginePanel / systemProxy）`);
        ok(`内核：${j.enginePanel.running ? '运行中 pid ' + j.enginePanel.pid : '未运行'}，二进制来源 ${j.enginePanel.source}，订阅 ${(j.profileList || []).length} 份`);
        if (j.systemProxy) info(`系统代理：${j.systemProxy.enabled ? '指向 ' + j.systemProxy.server : '未接管'}`);
      } else {
        bad(
          `端口 ${hit.port} 答的是**旧版**（没有 enginePanel）—— 你打开面板看到的仍是「请开启 Clash Verge」那套`,
          '重启 DSH：Node 会缓存已加载的模块，改文件不会热更新'
        );
      }
    }
  }
}

/* 5. 运行期资源 --------------------------------------------------------- */
lines.push('5. 内核与配置');
const core = path.join(HERE, 'runtime', process.platform === 'win32' ? 'mihomo.exe' : 'mihomo');
if (fs.existsSync(core)) {
  ok(`自带内核：${(fs.statSync(core).size / 1024 / 1024).toFixed(0)} MB`);
} else {
  const fallback = 'C:\\Program Files\\Clash Verge\\verge-mihomo.exe';
  fs.existsSync(fallback)
    ? info(`没有自带内核，但能找到 ${fallback}`)
    : bad('找不到任何 mihomo 内核', '跑 node install.mjs（会复制一份到 runtime/）');
}
const runDir = path.join(HERE, 'run');
if (fs.existsSync(runDir)) {
  const profiles = fs.existsSync(path.join(runDir, 'profiles.json'))
    ? JSON.parse(fs.readFileSync(path.join(runDir, 'profiles.json'), 'utf8')).items || []
    : [];
  profiles.length ? ok(`已存 ${profiles.length} 份订阅`) : info('还没有订阅（打开面板后在「订阅」页导入，或点「从 Clash Verge 复制当前订阅」）');
} else {
  info('run/ 还没生成（插件首次启动后会建）');
}

lines.push('');
console.log(lines.join('\n'));
console.log('把上面整段发回来，我据此定位。');
