/**
 * 把插件目录打成一个可移交的备份，放到桌面。
 *
 *   node backup.mjs                 # → ~/Desktop/dsh-clashboard-backup-<时间戳>/
 *
 * 会带走：源码、文档、测试、预览页、安装/诊断脚本。
 * 不带走两样东西，理由写在 BACKUP.md 里：
 *   runtime/  58 MB 的内核二进制（install.mjs 会重新复制）
 *   run/      你的订阅、secret、内核日志（属于运行期数据，不是插件本体）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.join(process.env.USERPROFILE || process.env.HOME || '', 'Desktop');

/** 目录按前缀排除；文件按名字排除。 */
const SKIP_DIRS = new Set(['run', 'runtime', 'node_modules', '.git', '.runtime', '.engine-runtime', '.fixture-runtime', '.dbg']);
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db']);

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

const TARGET = path.join(DESKTOP, `dsh-clashboard-backup-${stamp()}`);

if (!fs.existsSync(DESKTOP)) {
  console.error(`桌面目录不存在：${DESKTOP}`);
  process.exit(1);
}
if (fs.existsSync(TARGET)) {
  console.error(`目标已存在：${TARGET}`);
  process.exit(1);
}

const manifest = [];
let bytes = 0;

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      copyTree(source, target);
      continue;
    }
    if (SKIP_FILES.has(entry.name)) continue;
    if (entry.name.endsWith('.bak') || /\.bak-/.test(entry.name)) continue;
    fs.copyFileSync(source, target);
    const buffer = fs.readFileSync(target);
    bytes += buffer.length;
    manifest.push({
      path: path.relative(TARGET, target).replace(/\\/g, '/'),
      bytes: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16),
    });
  }
}

copyTree(HERE, TARGET);

manifest.sort((left, right) => left.path.localeCompare(right.path));

const pluginVersion = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
const lines = [];
const row = (cell, width) => String(cell).padEnd(width, ' ');

lines.push('# dsh-clashboard 备份');
lines.push('');
lines.push(`- 备份时间：${new Date().toLocaleString('zh-CN')}`);
lines.push(`- 插件版本：${pluginVersion}`);
lines.push(`- 文件数：${manifest.length}，合计 ${(bytes / 1024).toFixed(0)} KB`);
lines.push(`- 源目录：\`${HERE}\``);
lines.push('');
lines.push('## 这是什么');
lines.push('');
lines.push('DeepSeek Harness 的「Clash 控制台」插件：左栏一个入口，自带 mihomo 内核、自带订阅库、');
lines.push('自带系统代理开关，把节点、规则、连接、流量、日志都放进 DSH 里。详细说明见 `README.md`。');
lines.push('');
lines.push('## 怎么还原');
lines.push('');
lines.push('```bash');
lines.push(`# 1. 把整个文件夹复制到任意位置（路径随意，别放在 DSH 安装目录里）`);
lines.push(`#    例如：C:\\Users\\<你>\\dsh-clashboard`);
lines.push('');
lines.push('# 2. 注册进 profile（会写 package.json、建 node_modules 联接、复制内核到 runtime/）');
lines.push('node install.mjs');
lines.push('');
lines.push('# 3. 重启 DeepSeek Harness，左栏出现「Clash 控制台」');
lines.push('```');
lines.push('');
lines.push('打开面板后：订阅页粘订阅链接（或点「从 Clash Verge 复制当前订阅」）→ 概览页点「▶ 启动内核」。');
lines.push('');
lines.push('## 没备份的两样，以及为什么');
lines.push('');
lines.push('| 目录 | 内容 | 为什么不带 |');
lines.push('| --- | --- | --- |');
lines.push('| `runtime/` | 58 MB 的 `mihomo.exe` | 二进制，`install.mjs` 会从本机 Clash Verge 目录重新复制；没有 Clash Verge 时把任意 mihomo 放进去即可 |');
lines.push('| `run/` | 订阅原文、`external-controller` 的 secret、内核日志、系统代理原值快照 | 运行期数据 + 凭据，跟着源码一起备份容易被误传 |');
lines.push('');
lines.push('需要「连数据一起搬」时，单独复制 `run/profiles.json` 与 `run/profiles/` 到新机器的同一位置即可，');
lines.push('不要复制 `run/sysproxy.json`（那是本机注册表快照）。');
lines.push('');
lines.push('## 自检');
lines.push('');
lines.push('```bash');
lines.push('node diagnose.mjs                                   # 环境检查');
lines.push('node test/engine.test.mjs                           # 内核全链路（临时目录，不碰现有订阅）');
lines.push('NODE_PATH=<react/jsdom 所在目录> node test/render.mjs   # 界面渲染与点击');
lines.push('```');
lines.push('`test/render.mjs` 需要 react、react-dom、jsdom；没有就先跳过，前两个足够验证功能。');
lines.push('');
lines.push('## 文件清单');
lines.push('');
lines.push('```');
lines.push(`${row('文件', 42)}${row('大小', 9)}sha256(前16位)`);
for (const item of manifest) {
  lines.push(`${row(item.path, 42)}${row((item.bytes / 1024).toFixed(1) + ' KB', 9)}${item.sha256}`);
}
lines.push('```');
lines.push('');

fs.writeFileSync(path.join(TARGET, 'BACKUP.md'), lines.join('\n'), 'utf8');
fs.writeFileSync(path.join(TARGET, 'MANIFEST.json'), `${JSON.stringify({ version: pluginVersion, at: Date.now(), files: manifest }, null, 2)}\n`, 'utf8');

console.log(`[backup] ${TARGET}`);
console.log(`[backup] ${manifest.length} 个文件，${(bytes / 1024).toFixed(0)} KB（不含 runtime/ 与 run/）`);
