/**
 * dsh-hermes-hub — apply_patch, reimplemented.
 *
 * Codex's patch language (codex-rs/apply-patch) instead of raw diffs:
 *
 *   *** Begin Patch
 *   *** Add File: hello.txt
 *   +hi
 *   *** Update File: src/a.ts
 *   @@ fn main
 *   -old
 *   +new
 *   *** Move to: src/b.ts
 *   *** Delete File: junk.txt
 *   *** End Patch
 *
 * The applier is intentionally conservative: every write is confined to the
 * workspace root, every hunk must match before anything is written, and
 * `dryRun` reports the same numbers without touching the disk. Codex itself is
 * Rust; this is the same file semantics in JS so the panel can preview a patch
 * from a browser tab.
 */
import fs from 'node:fs';
import path from 'node:path';

const BEGIN = '*** Begin Patch';
const END = '*** End Patch';

export function parsePatch(text) {
  const source = String(text ?? '').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  const operations = [];
  let index = 0;

  // Skip chatter before the envelope.
  while (index < lines.length && lines[index].trim() !== BEGIN) index += 1;
  if (index >= lines.length) throw new Error(`补丁必须以 "${BEGIN}" 开头`);
  index += 1;

  let current = null;
  let hunk = null;

  const pushHunk = () => {
    if (current && hunk) {
      current.hunks.push(hunk);
      hunk = null;
    }
  };

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === END) {
      pushHunk();
      current = null;
      break;
    }
    if (line.startsWith('*** Add File: ')) {
      pushHunk();
      current = { type: 'add', path: line.slice('*** Add File: '.length).trim(), lines: [] };
      operations.push(current);
      continue;
    }
    if (line.startsWith('*** Delete File: ')) {
      pushHunk();
      current = { type: 'delete', path: line.slice('*** Delete File: '.length).trim() };
      operations.push(current);
      continue;
    }
    if (line.startsWith('*** Update File: ')) {
      pushHunk();
      current = { type: 'update', path: line.slice('*** Update File: '.length).trim(), hunks: [], moveTo: '' };
      operations.push(current);
      continue;
    }
    if (current && current.type === 'update' && line.startsWith('*** Move to: ')) {
      pushHunk();
      current.moveTo = line.slice('*** Move to: '.length).trim();
      continue;
    }
    if (line.startsWith('@@')) {
      if (!current || current.type !== 'update') throw new Error('@@ 只能出现在 Update File 段内');
      pushHunk();
      hunk = { header: line.slice(2).trim(), lines: [] };
      continue;
    }
    if (current?.type === 'add') {
      if (!line.startsWith('+')) throw new Error(`Add File 的每一行都要以 + 开头：${line.slice(0, 60)}`);
      current.lines.push(line.slice(1));
      continue;
    }
    if (current?.type === 'update') {
      if (!hunk) hunk = { header: '', lines: [] };
      const marker = line[0];
      if (marker === '+' || marker === '-' || marker === ' ') hunk.lines.push({ marker, text: line.slice(1) });
      else if (line === '') hunk.lines.push({ marker: ' ', text: '' });
      else throw new Error(`Update File 内出现无法识别的行：${line.slice(0, 60)}`);
      continue;
    }
    if (line.trim() === '') continue;
    throw new Error(`补丁结构错误：${line.slice(0, 60)}`);
  }

  if (!operations.length) throw new Error('补丁里没有任何文件操作');
  return operations;
}

function inside(root, relative) {
  const target = path.resolve(root, relative);
  const base = path.resolve(root);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`路径越界：${relative}`);
  }
  return target;
}

function readLines(file) {
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const trailing = normalized.endsWith('\n');
  if (trailing) lines.pop();
  return { lines, eol, trailing };
}

function writeLines(file, lines, eol, trailing) {
  const body = lines.join(eol) + (trailing ? eol : '');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, 'utf8');
}

/** Find `pattern` (array of strings) in `lines`, exact first then trimmed. */
function findBlock(lines, pattern, from) {
  if (!pattern.length) return from;
  for (let start = from; start + pattern.length <= lines.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < pattern.length; offset += 1) {
      if (lines[start + offset] !== pattern[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return start;
  }
  for (let start = from; start + pattern.length <= lines.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < pattern.length; offset += 1) {
      if (lines[start + offset].trim() !== pattern[offset].trim()) {
        matched = false;
        break;
      }
    }
    if (matched) return start;
  }
  return -1;
}

function applyHunk(lines, hunk) {
  const pattern = hunk.lines.filter((line) => line.marker !== '+').map((line) => line.text);
  const start = findBlock(lines, pattern, 0);
  if (start < 0) {
    const preview = pattern.slice(0, 3).join(' / ');
    throw new Error(`上下文未匹配${hunk.header ? `（@@ ${hunk.header}）` : ''}：${preview || '（空 hunk）'}`);
  }
  const replacement = [];
  let cursor = 0;
  for (const line of hunk.lines) {
    if (line.marker === ' ') {
      replacement.push(lines[start + cursor]);
      cursor += 1;
    } else if (line.marker === '-') {
      cursor += 1;
    } else {
      replacement.push(line.text);
    }
  }
  const removed = hunk.lines.filter((line) => line.marker === '-').length;
  const added = hunk.lines.filter((line) => line.marker === '+').length;
  lines.splice(start, cursor, ...replacement);
  return { removed, added };
}

/**
 * Apply a patch. `dryRun` computes the same report without writing, which is
 * what the panel's 预演 button uses.
 */
export function applyPatch(patchText, options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const dryRun = Boolean(options.dryRun);
  const operations = parsePatch(patchText);
  const report = { root, dryRun, files: [], added: 0, removed: 0 };

  // Validate every target before the first write, so a bad hunk cannot leave a
  // half-applied patch behind.
  const plans = [];
  for (const operation of operations) {
    const target = inside(root, operation.path);
    if (operation.type === 'add') {
      if (fs.existsSync(target)) throw new Error(`文件已存在：${operation.path}`);
      plans.push({ operation, target, content: operation.lines.join('\n') + '\n', added: operation.lines.length });
      report.added += operation.lines.length;
    } else if (operation.type === 'delete') {
      if (!fs.existsSync(target)) throw new Error(`文件不存在：${operation.path}`);
      const removedLines = readLines(target).lines.length;
      plans.push({ operation, target, removed: removedLines });
      report.removed += removedLines;
    } else {
      if (!fs.existsSync(target)) throw new Error(`文件不存在：${operation.path}`);
      const { lines, eol, trailing } = readLines(target);
      let added = 0;
      let removed = 0;
      for (const hunk of operation.hunks) {
        const delta = applyHunk(lines, hunk);
        added += delta.added;
        removed += delta.removed;
      }
      plans.push({ operation, target, lines, eol, trailing, added, removed });
      report.added += added;
      report.removed += removed;
    }
  }

  if (!dryRun) {
    for (const plan of plans) {
      const { operation, target } = plan;
      if (operation.type === 'add') {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, plan.content, 'utf8');
      } else if (operation.type === 'delete') {
        fs.rmSync(target, { force: true });
      } else {
        writeLines(target, plan.lines, plan.eol, plan.trailing);
        if (operation.moveTo) {
          const destination = inside(root, operation.moveTo);
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.renameSync(target, destination);
        }
      }
      report.files.push({
        type: operation.type,
        path: operation.path,
        moveTo: operation.moveTo || '',
        added: plan.added || 0,
        removed: plan.removed || 0,
      });
    }
  } else {
    for (const plan of plans) {
      report.files.push({
        type: plan.operation.type,
        path: plan.operation.path,
        moveTo: plan.operation.moveTo || '',
        added: plan.added || 0,
        removed: plan.removed || 0,
      });
    }
  }

  return report;
}
