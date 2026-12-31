/**
 * dsh-hermes-hub — native skills index.
 *
 * Scans the SKILL.md files that already live on this machine, keeps an index in
 * our own `skills` table, and answers list / search / inspect / toggle from that
 * index. Nothing here talks to hermes.exe or any remote registry: the only
 * inputs are the four directory layouts below, and every one of them is
 * optional (a missing path is skipped, never an error).
 *
 *   <hermesHome>/skills/<category>/<skill>/SKILL.md   (category layer optional)
 *   <home>/.claude/skills/<skill>/SKILL.md
 *   <home>/.codex/skills/<skill>/SKILL.md
 *   <home>/.dsh/skills/<skill>/SKILL.md
 *
 * Rows written by the plugin itself always keep `source = 'local'`; this module
 * only ever touches the four scanned sources, so a local row can never be
 * overwritten or dropped by a scan.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, get, getMeta, markImported, setMeta, sqlite, tx } from './db.js';
import { exists, hermesHome, now } from './paths.js';

export const id = 'skills';

const SOURCE_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'hermes', label: 'Hermes' },
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'Codex' },
  { value: 'dsh', label: 'DSH' },
  { value: 'local', label: '本地（插件自有）' },
];

const SOURCES = ['hermes', 'claude', 'codex', 'dsh'];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;
const LAST_SCAN_KEY = 'skills.last_scan';

/* ---------------------------------------------------------------- sources */

function rootFor(source) {
  const home = os.homedir();
  switch (source) {
    case 'hermes':
      return path.join(hermesHome(), 'skills');
    case 'claude':
      return path.join(home, '.claude', 'skills');
    case 'codex':
      return path.join(home, '.codex', 'skills');
    case 'dsh':
      return path.join(home, '.dsh', 'skills');
    default:
      return '';
  }
}

function subdirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => {
        if (entry.isDirectory()) return true;
        if (!entry.isSymbolicLink()) return false;
        try {
          return fs.statSync(path.join(dir, entry.name)).isDirectory();
        } catch {
          return false;
        }
      })
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function readText(file, max = 2000) {
  try {
    return fs.readFileSync(file, 'utf8').slice(0, max);
  } catch {
    return '';
  }
}

/* ---------------------------------------------------------------- parsing */

const indentOf = (line) => (line.match(/^[ \t]*/)?.[0] || '').replace(/\t/g, '  ').length;

function scalar(raw) {
  let value = String(raw ?? '').trim();
  // `description: >` / `|` block markers are not resolved, they are just empty.
  if (/^[>|][+-]?$/.test(value)) return '';
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n').trim();
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'").trim();
  }
  return value;
}

function inlineList(raw) {
  const inner = String(raw).trim().slice(1, -1);
  if (!inner.trim()) return [];
  return inner
    .split(',')
    .map((part) => scalar(part))
    .filter((part) => part !== '');
}

/**
 * Tiny YAML subset parser: `key: value`, `key: [a, b]`, nested blocks by indent
 * and `- item` sequences. Enough for SKILL.md frontmatter, no dependency.
 */
function parseYamlish(lines) {
  const root = {};
  const stack = [{ indent: -1, node: root, parent: null, key: null }];
  const top = () => stack[stack.length - 1];

  const asList = (frame) => {
    if (Array.isArray(frame.node)) return frame.node;
    if (frame.parent && frame.key !== null) {
      frame.parent[frame.key] = [];
      frame.node = frame.parent[frame.key];
    }
    return Array.isArray(frame.node) ? frame.node : [];
  };

  for (const raw of lines) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const indent = indentOf(raw);
    const trimmed = raw.trim();
    const item = trimmed.startsWith('-');

    // Pop frames we have left behind. A `- item` may sit at its key's indent.
    while (stack.length > 1 && (indent < top().indent || (indent === top().indent && !item))) {
      stack.pop();
    }

    if (item) {
      const value = scalar(trimmed.replace(/^-\s*/, ''));
      if (value !== '') asList(top()).push(value);
      continue;
    }

    const match = trimmed.match(/^([A-Za-z0-9_.\-$]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    const rest = match[2].trim();
    const node = top().node;

    if (!rest) {
      const child = {};
      if (node && typeof node === 'object' && !Array.isArray(node)) node[key] = child;
      stack.push({ indent, node: child, parent: node, key });
      continue;
    }

    if (node && typeof node === 'object' && !Array.isArray(node)) {
      node[key] = rest.startsWith('[') && rest.endsWith(']') ? inlineList(rest) : scalar(rest);
    }
  }

  return root;
}

function readFrontmatter(text) {
  const lines = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start += 1;

  if (lines[start]?.trim() !== '---') {
    return { data: {}, raw: '', body: lines.join('\n'), ok: false };
  }

  let end = -1;
  for (let index = start + 1; index < lines.length; index += 1) {
    const value = lines[index].trim();
    if (value === '---' || value === '...') {
      end = index;
      break;
    }
  }

  // Incomplete frontmatter: keep whatever is there, never throw.
  if (end < 0) return { data: {}, raw: lines.slice(start).join('\n'), body: '', ok: false };

  return {
    data: parseYamlish(lines.slice(start + 1, end)),
    raw: lines.slice(start, end + 1).join('\n'),
    body: lines.slice(end + 1).join('\n'),
    ok: true,
  };
}

const textOf = (value) => (Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '');
const listOf = (value) => {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string' && item.trim());
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
};

/* ------------------------------------------------------------ collection */

function collectSource(source) {
  const root = rootFor(source);
  const result = { source, dir: root, scanned: false, skills: [] };
  if (!root || !exists(root)) return result;
  result.scanned = true;

  for (const entry of subdirs(root)) {
    const dir = path.join(root, entry);
    const direct = path.join(dir, 'SKILL.md');

    // Flat layout: skills/<skill>/SKILL.md
    if (exists(direct)) {
      result.skills.push({ source, dir, file: direct, category: '' });
      continue;
    }

    // Category layout: skills/<category>/<skill>/SKILL.md (+ DESCRIPTION.md)
    const categoryFile = path.join(dir, 'DESCRIPTION.md');
    const categoryDescription = exists(categoryFile)
      ? readText(categoryFile, 600).replace(/^\uFEFF/, '').trim().split(/\r?\n/)[0].slice(0, 200)
      : '';
    for (const child of subdirs(dir)) {
      const file = path.join(dir, child, 'SKILL.md');
      if (exists(file)) {
        result.skills.push({
          source,
          dir: path.join(dir, child),
          file,
          category: entry,
          categoryDescription,
        });
      }
    }
  }

  return result;
}

function readSkill(entry) {
  const text = fs.readFileSync(entry.file, 'utf8');
  const { data } = readFrontmatter(text);
  const dirName = path.basename(entry.dir);
  const stats = fs.statSync(entry.file);
  const hermesBlock = data?.metadata?.hermes || {};

  return {
    // 分类也进 id：不同分类下同名目录不能互相覆盖
    id: `${entry.source}:${entry.category ? `${entry.category}/` : ''}${dirName}`,
    name: textOf(data.name) || dirName,
    description: textOf(data.description),
    category: entry.category || '',
    source: entry.source,
    path: entry.file,
    trust: '',
    updated_at: new Date(stats.mtimeMs || Date.now()).toISOString(),
    meta: JSON.stringify({
      dir: dirName,
      version: textOf(data.version),
      license: textOf(data.license),
      platforms: listOf(data.platforms),
      tags: listOf(hermesBlock.tags),
      category_description: entry.categoryDescription || '',
    }),
  };
}

function upsertSkills(records) {
  if (!records.length) return { added: 0, updated: 0 };
  return tx((database) => {
    const existing = new Set(database.prepare('SELECT id FROM skills').all().map((row) => row.id));
    const statement = database.prepare(`
      INSERT INTO skills (id, name, description, category, source, path, trust, enabled, updated_at, meta)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        category = excluded.category,
        source = excluded.source,
        path = excluded.path,
        trust = excluded.trust,
        updated_at = excluded.updated_at,
        meta = excluded.meta
    `);
    let added = 0;
    let updated = 0;
    for (const record of records) {
      statement.run(
        record.id,
        record.name,
        record.description,
        record.category,
        record.source,
        record.path,
        record.trust,
        1,
        record.updated_at,
        record.meta,
      );
      if (existing.has(record.id)) updated += 1;
      else added += 1;
    }
    return { added, updated };
  });
}

/** Scan the given sources and upsert. `local` rows are never touched. */
function scanSources(sources = SOURCES) {
  const dirs = [];
  const records = [];
  let skipped = 0;

  for (const source of sources) {
    const collected = collectSource(source);
    if (!collected.scanned) continue;
    for (const entry of collected.skills) {
      try {
        records.push(readSkill(entry));
      } catch {
        // A broken / unreadable SKILL.md must not abort the whole scan.
        skipped += 1;
      }
    }
    dirs.push({ source, dir: collected.dir, count: collected.skills.length });
  }

  const { added, updated } = upsertSkills(records);
  const found = records.length;
  setMeta(LAST_SCAN_KEY, { at: now(), found, added, updated, skipped, dirs });
  return { found, added, updated, skipped, dirs };
}

/* --------------------------------------------------------------- queries */

function metaOf(row) {
  try {
    return JSON.parse(row.meta || '{}') || {};
  } catch {
    return {};
  }
}

function clip(text, max = 80) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function project(row) {
  const meta = metaOf(row);
  return {
    name: row.name,
    category: row.category || '',
    source: row.source,
    version: textOf(meta.version),
    description: clip(row.description),
  };
}

function toLimit(value, fallback = DEFAULT_LIMIT) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.floor(number), MAX_LIMIT);
}

const escapeLike = (value) => String(value).replace(/[\\%_]/g, '\\$&');

function findSkill(reference) {
  const key = String(reference ?? '').trim();
  if (!key) return null;
  const exact = get('SELECT * FROM skills WHERE id = ?', key);
  if (exact) return exact;
  const byName = get('SELECT * FROM skills WHERE lower(name) = lower(?) ORDER BY updated_at DESC LIMIT 1', key);
  if (byName) return byName;
  // 兼容旧写法的 id（hermes:目录名 或 带分类的尾部）：按尾部再匹配一次
  const bySuffix = all('SELECT * FROM skills WHERE id LIKE ? OR id LIKE ? LIMIT 2', `%:${key}`, `%/${key}`);
  return bySuffix.length === 1 ? bySuffix[0] : null;
}

function rowCount() {
  return Number(get('SELECT COUNT(*) AS n FROM skills')?.n || 0);
}

/* ---------------------------------------------------------------- actions */

function guard(fn) {
  return async (input) => {
    try {
      if (!sqlite.ok) return { ok: false, error: `node:sqlite 不可用：${sqlite.error || '未知原因'}` };
      return await fn(input || {});
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  };
}

const table = (rows) => ({ ok: true, shape: 'table', json: rows, rows: rows.length });
const json = (value) => ({ ok: true, shape: 'json', json: value });

export const ACTIONS = {
  'native.skills.scan': {
    module: 'skills',
    label: '重新扫描技能',
    kind: 'write',
    fields: [],
    run: guard(async () => {
      const result = scanSources();
      return json({ found: result.found, added: result.added, updated: result.updated, dirs: result.dirs });
    }),
  },

  'native.skills.list': {
    module: 'skills',
    label: '技能列表',
    kind: 'read',
    fields: [
      { key: 'source', type: 'select', label: '来源', options: SOURCE_OPTIONS },
      { key: 'limit', type: 'number', label: '条数', min: 1, max: MAX_LIMIT, placeholder: String(DEFAULT_LIMIT) },
    ],
    run: guard(async (input) => {
      // First run on a fresh machine: index once so the table is not empty.
      if (rowCount() === 0) scanSources();

      const source = String(input.source || '').trim();
      const limit = toLimit(input.limit);
      const rows = source
        ? all('SELECT * FROM skills WHERE source = ? ORDER BY source, category, name LIMIT ?', source, limit)
        : all('SELECT * FROM skills ORDER BY source, category, name LIMIT ?', limit);
      return table(rows.map(project));
    }),
  },

  'native.skills.search': {
    module: 'skills',
    label: '搜索技能',
    kind: 'read',
    fields: [
      { key: 'q', type: 'text', label: '关键词', required: true, placeholder: '名称 / 描述 / 分类，支持中文' },
      { key: 'limit', type: 'number', label: '条数', min: 1, max: MAX_LIMIT, placeholder: String(DEFAULT_LIMIT) },
    ],
    run: guard(async (input) => {
      const query = String(input.q || '').trim();
      if (!query) return { ok: false, error: '请输入搜索关键词' };
      if (rowCount() === 0) scanSources();

      const like = `%${escapeLike(query)}%`;
      const rows = all(
        `SELECT * FROM skills
          WHERE name LIKE ? ESCAPE '\\'
             OR description LIKE ? ESCAPE '\\'
             OR category LIKE ? ESCAPE '\\'
          ORDER BY source, name
          LIMIT ?`,
        like,
        like,
        like,
        toLimit(input.limit),
      );
      return table(rows.map(project));
    }),
  },

  'native.skills.inspect': {
    module: 'skills',
    label: '技能详情',
    kind: 'read',
    fields: [
      { key: 'skillId', type: 'text', label: '技能 ID', placeholder: 'hermes:apple-notes' },
      { key: 'name', type: 'text', label: '或技能名', placeholder: 'apple-notes' },
    ],
    run: guard(async (input) => {
      const reference = String(input.skillId || input.name || '').trim();
      if (!reference) return { ok: false, error: '请填写技能 ID 或技能名' };

      const row = findSkill(reference);
      if (!row) return { ok: false, error: `没有找到技能：${reference}` };
      if (!exists(row.path)) return { ok: false, error: `技能文件已不存在：${row.path}` };

      const text = fs.readFileSync(row.path, 'utf8');
      const { raw, body } = readFrontmatter(text);
      const meta = metaOf(row);
      const slice = (value, max) => value.split(/\r?\n/).slice(0, max).join('\n');

      return json({
        id: row.id,
        name: row.name,
        description: row.description,
        version: textOf(meta.version) || '(未标注)',
        path: row.path,
        frontmatter: slice(raw, 40),
        body: slice(body.replace(/^\s*\n/, ''), 120),
      });
    }),
  },

  'native.skills.toggle': {
    module: 'skills',
    label: '启用 / 停用',
    kind: 'write',
    fields: [
      { key: 'skillId', type: 'text', label: '技能 ID', required: true, placeholder: 'hermes:apple-notes' },
      { key: 'enabled', type: 'bool', label: '启用' },
    ],
    run: guard(async (input) => {
      const reference = String(input.skillId || '').trim();
      if (!reference) return { ok: false, error: '请填写技能 ID' };

      const row = findSkill(reference);
      if (!row) return { ok: false, error: `没有找到技能：${reference}` };

      const enabled = input.enabled === undefined ? !row.enabled : Boolean(input.enabled);
      // Only our own index changes; the SKILL.md on disk is left alone.
      tx((database) => database.prepare('UPDATE skills SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, row.id));
      return json({ id: row.id, name: row.name, enabled });
    }),
  },

  'native.skills.stats': {
    module: 'skills',
    label: '技能统计',
    kind: 'read',
    fields: [],
    run: guard(async () => {
      const total = rowCount();
      const bySource = all('SELECT source, COUNT(*) AS count FROM skills GROUP BY source ORDER BY count DESC, source').map((row) => ({
        source: row.source,
        count: Number(row.count),
      }));
      const lastScan = getMeta(LAST_SCAN_KEY, null);
      return json({
        total,
        by_source: bySource,
        last_scan: lastScan?.at || null,
      });
    }),
  },
};

/** One-way import: only `<hermesHome>/skills`, labelled `hermes`. */
export async function importFromHermes() {
  if (!sqlite.ok) return { ok: false, error: `node:sqlite 不可用：${sqlite.error || '未知原因'}`, count: 0 };
  try {
    const result = scanSources(['hermes']);
    markImported('skills', { count: result.found });
    return { ok: true, count: result.found, found: result.found, added: result.added, updated: result.updated, dirs: result.dirs };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), count: 0 };
  }
}
