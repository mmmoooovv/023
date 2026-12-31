/**
 * Test for the native skills index (lib/native/skills.js).
 *
 * Everything runs inside a temp fixture: DSH_HUB_DATA / DSH_HERMES_HOME point
 * at the temp dir and USERPROFILE+HOME are redirected too, so the claude /
 * codex / dsh roots resolve under the fixture and the real ~/.claude, ~/.codex
 * and ~/.hermes are never read.
 *
 * Run:  node test/native-skills.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const failures = [];
const check = (name, condition, extra = '') => {
  if (condition) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name} ${extra}`);
    failures.push(name);
  }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-skills-'));

// Must be set before db.js / paths.js are imported.
process.env.DSH_HUB_DATA = path.join(tmp, 'data');
process.env.DSH_HERMES_HOME = path.join(tmp, 'hermes');
process.env.USERPROFILE = path.join(tmp, 'home');
process.env.HOME = path.join(tmp, 'home');

const hermesSkills = path.join(tmp, 'hermes', 'skills');

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

// skills/cat-a/skill-one/SKILL.md — category layer + full frontmatter.
write(
  path.join(hermesSkills, 'cat-a', 'skill-one', 'SKILL.md'),
  [
    '---',
    'name: skill-one',
    'description: "苹果笔记助手，支持中文搜索"',
    'version: 1.2.3',
    'license: MIT',
    'platforms: [macos, linux]',
    'metadata:',
    '  hermes:',
    '    tags:',
    '      - apple',
    '      - notes',
    '---',
    '',
    '# 苹果笔记',
    '',
    '正文第一段，用来验证 inspect 的 body 截取。',
    '',
  ].join('\n'),
);
write(path.join(hermesSkills, 'cat-a', 'DESCRIPTION.md'), '# Apple\n\n苹果生态相关技能。\n');

// skills/skill-two/SKILL.md — no category layer.
write(
  path.join(hermesSkills, 'skill-two', 'SKILL.md'),
  ['---', 'name: skill-two', 'description: 第二个技能，用来验证无分类目录', 'version: 0.1.0', '---', '', '# 二', '', '正文。', ''].join('\n'),
);

const skills = await import('../lib/native/skills.js');
const store = await import('../lib/native/db.js');

const click = (action, input = {}) => skills.ACTIONS[action].run(input);
const rowsInDb = () => Number(store.get('SELECT COUNT(*) AS n FROM skills')?.n || 0);

console.log('\n[1] 契约外形');
{
  check('模块 id', skills.id === 'skills');
  const names = Object.keys(skills.ACTIONS);
  check('六个动作齐全', names.length === 6 && names.every((name) => name.startsWith('native.skills.')), names.join(','));
  check('动作都归属 skills 模块', names.every((name) => skills.ACTIONS[name].module === 'skills'));
  check('导出 importFromHermes', typeof skills.importFromHermes === 'function');
}

console.log('\n[2] scan');
let first;
{
  first = await click('native.skills.scan');
  check('scan ok', first.ok === true, first.error);
  check('scan shape=json', first.shape === 'json');
  check('找到 2 个技能', first.json?.found === 2, JSON.stringify(first.json));
  check('added=2 / updated=0', first.json?.added === 2 && first.json?.updated === 0);
  check('只有 hermes 一路被扫到', first.json?.dirs?.length === 1 && first.json.dirs[0].source === 'hermes', JSON.stringify(first.json?.dirs));
  check('dirs 计数为 2', first.json?.dirs?.[0]?.count === 2);
  check('库里 2 行', rowsInDb() === 2, String(rowsInDb()));

  const row = store.get('SELECT * FROM skills WHERE id = ?', 'hermes:cat-a/skill-one');
  check('id 用 <source>:<分类>/<目录名>', Boolean(row));
  check('path 指向 SKILL.md', String(row?.path || '').endsWith(path.join('skill-one', 'SKILL.md')), row?.path);
  check('category 取分类目录', row?.category === 'cat-a', row?.category);
  check('updated_at 是 ISO', /^\d{4}-\d{2}-\d{2}T/.test(String(row?.updated_at)), row?.updated_at);
  check('无分类技能 category 为空', store.get('SELECT category FROM skills WHERE id = ?', 'hermes:skill-two')?.category === '');
}

console.log('\n[3] list');
{
  const listed = await click('native.skills.list', { limit: 10 });
  check('list ok', listed.ok === true);
  check('list shape=table', listed.shape === 'table');
  check('list 2 行', listed.rows === 2 && listed.json.length === 2, String(listed.rows));
  const row = listed.json.find((item) => item.name === 'skill-one');
  check('list 行字段', Boolean(row && 'category' in row && 'source' in row && 'version' in row && 'description' in row), JSON.stringify(row));
  check('version 来自 frontmatter', row?.version === '1.2.3', row?.version);
  check('source=hermes', row?.source === 'hermes');
  check('描述截断不超过 80 字', row.description.length <= 80, String(row.description.length));

  const filtered = await click('native.skills.list', { source: 'claude' });
  check('按来源过滤为空', filtered.ok === true && filtered.rows === 0, String(filtered.rows));
  const onlyHermes = await click('native.skills.list', { source: 'hermes', limit: 1 });
  check('limit 生效', onlyHermes.rows === 1, String(onlyHermes.rows));
}

console.log('\n[4] search');
{
  const chinese = await click('native.skills.search', { q: '中文' });
  check('中文关键词可搜', chinese.ok === true && chinese.rows === 1, JSON.stringify(chinese.json));
  check('命中 skill-one', chinese.json?.[0]?.name === 'skill-one', JSON.stringify(chinese.json?.[0]));

  const category = await click('native.skills.search', { q: 'cat-a' });
  check('按分类可搜', category.ok === true && category.rows === 1);

  const upper = await click('native.skills.search', { q: 'SKILL-ONE' });
  check('不区分大小写', upper.ok === true && upper.rows === 1, String(upper.rows));

  const none = await click('native.skills.search', { q: '不存在的技能' });
  check('无命中返回空表', none.ok === true && none.rows === 0);

  const empty = await click('native.skills.search', { q: '  ' });
  check('空关键词被拒', empty.ok === false && /关键词/.test(empty.error || ''), empty.error);
}

console.log('\n[5] inspect');
{
  const byId = await click('native.skills.inspect', { skillId: 'hermes:cat-a/skill-one' });
  check('inspect ok', byId.ok === true, byId.error);
  check('inspect shape=json', byId.shape === 'json');
  check('名称正确', byId.json?.name === 'skill-one', byId.json?.name);
  check('描述去引号', byId.json?.description === '苹果笔记助手，支持中文搜索', byId.json?.description);
  check('版本正确', byId.json?.version === '1.2.3', byId.json?.version);
  check('frontmatter 原文', /^---[\s\S]*description:[\s\S]*---$/.test(byId.json?.frontmatter || ''), (byId.json?.frontmatter || '').slice(0, 80));
  check('body 是正文', /正文第一段/.test(byId.json?.body || ''), (byId.json?.body || '').slice(0, 60));

  const byName = await click('native.skills.inspect', { name: 'skill-two' });
  check('按名字也能查', byName.ok === true && byName.json?.name === 'skill-two', byName.error);

  const missing = await click('native.skills.inspect', { skillId: 'hermes:nope' });
  check('找不到返回 ok:false', missing.ok === false && Boolean(missing.error), missing.error);
}

console.log('\n[6] toggle');
{
  const off = await click('native.skills.toggle', { skillId: 'hermes:cat-a/skill-one', enabled: false });
  check('toggle ok', off.ok === true, off.error);
  check('库里 enabled=0', Number(store.get('SELECT enabled FROM skills WHERE id = ?', 'hermes:cat-a/skill-one')?.enabled) === 0);
  check('物理文件没动', fs.existsSync(path.join(hermesSkills, 'cat-a', 'skill-one', 'SKILL.md')));

  const on = await click('native.skills.toggle', { skillId: 'hermes:cat-a/skill-one', enabled: true });
  check('可再启用', on.ok === true && Number(store.get('SELECT enabled FROM skills WHERE id = ?', 'hermes:cat-a/skill-one')?.enabled) === 1);

  await click('native.skills.toggle', { skillId: 'hermes:skill-two', enabled: false });
  const missing = await click('native.skills.toggle', { skillId: 'hermes:nope', enabled: true });
  check('未知 ID 返回 ok:false', missing.ok === false && Boolean(missing.error), missing.error);
}

console.log('\n[7] 幂等');
{
  const again = await click('native.skills.scan');
  check('二次 scan ok', again.ok === true, again.error);
  check('二次 found 仍是 2', again.json?.found === 2, JSON.stringify(again.json));
  check('二次 added=0 / updated=2', again.json?.added === 0 && again.json?.updated === 2, JSON.stringify(again.json));
  check('行数不变', rowsInDb() === 2, String(rowsInDb()));
  check('scan 不覆盖 enabled', Number(store.get('SELECT enabled FROM skills WHERE id = ?', 'hermes:skill-two')?.enabled) === 0);
}

console.log('\n[8] 坏文件');
{
  write(path.join(hermesSkills, 'cat-b', 'broken', 'SKILL.md'), '---\nname: broken\n');
  let threw = null;
  let result = null;
  try {
    result = await click('native.skills.scan');
  } catch (error) {
    threw = error;
  }
  check('坏文件不抛错', threw === null, String(threw?.message || ''));
  check('scan 仍然返回', result?.ok === true, result?.error);
  check('坏文件被收录（3 个）', result?.json?.found === 3, JSON.stringify(result?.json));
  check('缺 frontmatter 时用目录名兜底', store.get('SELECT name FROM skills WHERE id LIKE ?', 'hermes:%broken')?.name === 'broken');
  check('行数 3', rowsInDb() === 3, String(rowsInDb()));
}

console.log('\n[9] stats');
{
  const stats = await click('native.skills.stats');
  check('stats ok', stats.ok === true, stats.error);
  check('stats shape=json', stats.shape === 'json');
  check('total=3', stats.json?.total === 3, JSON.stringify(stats.json));
  check('by_source 只有一个来源', stats.json?.by_source?.length === 1 && stats.json.by_source[0].source === 'hermes', JSON.stringify(stats.json?.by_source));
  check('by_source 计数 3', stats.json?.by_source?.[0]?.count === 3);
  check('last_scan 是时间戳', /^\d{4}-\d{2}-\d{2}T/.test(String(stats.json?.last_scan)), String(stats.json?.last_scan));
}

console.log('\n[10] importFromHermes');
{
  const imported = await skills.importFromHermes();
  check('导入 ok', imported.ok === true, imported.error);
  check('只导入 hermes 的技能', imported.count === 3, JSON.stringify(imported));
  check('markImported 记录 count', store.importedAt('skills')?.count === 3, JSON.stringify(store.importedAt('skills')));
  const again = await skills.importFromHermes();
  check('重复导入行数不变', again.ok === true && rowsInDb() === 3, String(rowsInDb()));
  check('local 行不被扫描覆盖', store.get("SELECT COUNT(*) AS n FROM skills WHERE source = 'local'")?.n === 0);
}

store.resetForTests();
fs.rmSync(tmp, { recursive: true, force: true });
check('临时目录已清理', !fs.existsSync(tmp));

console.log(failures.length ? `\nFAILED ${failures.length}: ${failures.join(', ')}` : '\nALL PASS');
process.exit(failures.length ? 1 : 0);
