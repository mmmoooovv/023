/**
 * Registers this plugin in a DSH profile: adds the `link:` dependency and the
 * bundle entry, then creates the node_modules junction so the loader can resolve
 * the package name.
 *
 * Safe by construction: `package.json` is backed up first, the result is parsed
 * again before it is written, and every step is idempotent — running it twice
 * changes nothing.
 *
 *   node install.mjs                 # desktop profile, default
 *   node install.mjs headless
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PLUGIN = '@local/dsh-clashboard';
const HERE = fs.realpathSync(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')));
const PROFILE_NAME = process.argv[2] || 'desktop';
const PROFILE = path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'profiles', PROFILE_NAME);
const MANIFEST = path.join(PROFILE, 'package.json');

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

if (!fs.existsSync(MANIFEST)) {
  console.error(`没有找到 profile 清单：${MANIFEST}`);
  process.exit(1);
}

const original = fs.readFileSync(MANIFEST, 'utf8');
const manifest = JSON.parse(original);
const dependency = `link:${HERE.replace(/\\/g, '/')}`;

manifest.dependencies = manifest.dependencies || {};
manifest.dependencies[PLUGIN] = dependency;

const bundles = (manifest.dsh && manifest.dsh.profile && manifest.dsh.profile.bundles) || [];
if (!bundles.includes(PLUGIN)) {
  const at = bundles.indexOf('@local/dsh-threekit');
  bundles.splice(at >= 0 ? at + 1 : bundles.length, 0, PLUGIN);
}
manifest.dsh = manifest.dsh || {};
manifest.dsh.profile = manifest.dsh.profile || {};
manifest.dsh.profile.bundles = bundles;

const next = `${JSON.stringify(manifest, null, 2)}\n`;
if (next === original) {
  console.log('[install] package.json 已经是最新，无需改动');
} else {
  const backup = `${MANIFEST}.bak-clashboard-${stamp()}`;
  fs.writeFileSync(backup, original, 'utf8');
  JSON.parse(next);
  fs.writeFileSync(MANIFEST, next, 'utf8');
  console.log(`[install] 已写入 ${MANIFEST}`);
  console.log(`[install] 备份 ${path.basename(backup)}`);
}

const scopeDir = path.join(PROFILE, 'node_modules', '@local');
const linkPath = path.join(scopeDir, PLUGIN.split('/')[1]);
fs.mkdirSync(scopeDir, { recursive: true });
let linked = false;
try {
  fs.lstatSync(linkPath);
  linked = true;
} catch {
  linked = false;
}
if (linked) {
  console.log(`[install] 链接已存在：${linkPath}`);
} else if (process.platform === 'win32') {
  const result = spawnSync('cmd', ['/c', 'mklink', '/J', linkPath, HERE], { encoding: 'utf8' });
  console.log(result.status === 0 ? `[install] 已建立目录联接 ${linkPath}` : `[install] 建立链接失败：${result.stderr || result.stdout}`);
} else {
  fs.symlinkSync(HERE, linkPath, 'dir');
  console.log(`[install] 已建立符号链接 ${linkPath}`);
}

const resolved = fs.existsSync(path.join(linkPath, 'package.json'));
console.log(resolved ? '[install] 包名解析正常' : '[install] 警告：链接未生效');

/**
 * Ship the kernel inside the plugin so the panel has nothing to depend on.
 * The copy comes from a locally installed mihomo build; `--no-core` skips it and
 * leaves the panel to find a binary on its own.
 */
const runtimeDir = path.join(HERE, 'runtime');
const coreName = process.platform === 'win32' ? 'mihomo.exe' : 'mihomo';
const coreTarget = path.join(runtimeDir, coreName);
const coreSources = [
  'C:/Program Files/Clash Verge/verge-mihomo.exe',
  'C:/Program Files (x86)/Clash Verge/verge-mihomo.exe',
  '/usr/local/bin/mihomo',
  '/opt/homebrew/bin/mihomo',
];

if (process.argv.includes('--no-core')) {
  console.log('[install] 跳过内核复制（--no-core）');
} else if (fs.existsSync(coreTarget)) {
  const size = (fs.statSync(coreTarget).size / 1024 / 1024).toFixed(0);
  console.log(`[install] 内核已在 runtime/（${size} MB）`);
} else {
  const source = coreSources.find((candidate) => fs.existsSync(candidate));
  if (!source) {
    console.log('[install] 没找到可复制的内核二进制，面板会在启动时按 PATH / Clash Verge 目录查找');
  } else {
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.copyFileSync(source, coreTarget);
    if (process.platform !== 'win32') fs.chmodSync(coreTarget, 0o755);
    const size = (fs.statSync(coreTarget).size / 1024 / 1024).toFixed(0);
    console.log(`[install] 已把内核对到插件内：runtime/${coreName}（${size} MB，来源 ${source}）`);
  }
}

console.log('[install] 重启 DeepSeek Harness 后，左侧栏会出现「Clash 控制台」');
console.log('[install] 打开面板 → 订阅页粘贴订阅链接 → 概览页点「启动内核」，全程不离开 DSH');
