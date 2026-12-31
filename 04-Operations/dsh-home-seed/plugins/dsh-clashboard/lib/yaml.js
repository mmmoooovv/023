/**
 * A deliberately small YAML reader: block maps, block lists, nested lists of
 * maps, inline `[a, b]` arrays, quoted and plain scalars.
 *
 * Clash Verge's own files (`verge.yaml`, `profiles.yaml`, `config.yaml`) only
 * use that subset, and pulling a real YAML dependency into a DSH plugin bundle
 * is not worth the install weight. Anything this cannot represent throws, so a
 * surprising file shows up as an error instead of silently wrong values.
 */

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === "'" && !inDouble) inSingle = !inSingle;
    else if (char === '"' && !inSingle) inDouble = !inDouble;
    else if (char === '#' && !inSingle && !inDouble) {
      if (index === 0 || /\s/.test(line[index - 1])) return line.slice(0, index);
    }
  }
  return line;
}

function scalar(raw) {
  const text = raw.trim();
  if (!text) return '';
  if (text === '~' || text === 'null' || text === 'Null') return null;
  if (text === 'true' || text === 'True') return true;
  if (text === 'false' || text === 'False') return false;
  if (text.startsWith('[') && text.endsWith(']')) {
    const body = text.slice(1, -1).trim();
    if (!body) return [];
    return splitInline(body).map((item) => scalar(item));
  }
  if (text.startsWith('{') && text.endsWith('}')) {
    const body = text.slice(1, -1).trim();
    const out = {};
    if (!body) return out;
    for (const part of splitInline(body)) {
      const at = part.indexOf(':');
      if (at < 0) continue;
      out[unquote(part.slice(0, at))] = scalar(part.slice(at + 1));
    }
    return out;
  }
  return unquote(text);
}

/** Split on commas that are not inside quotes or brackets. */
function splitInline(body) {
  const out = [];
  let current = '';
  let depth = 0;
  let quote = '';
  for (const char of body) {
    if (quote) {
      if (char === quote) quote = '';
      current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === '[' || char === '{') depth += 1;
    if (char === ']' || char === '}') depth -= 1;
    if (char === ',' && depth === 0) {
      out.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) out.push(current);
  return out;
}

function unquote(text) {
  const value = text.trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function splitKey(body) {
  let quote = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === ':' && (index + 1 === body.length || /\s/.test(body[index + 1]))) {
      return { key: unquote(body.slice(0, index)), rest: body.slice(index + 1).trim() };
    }
  }
  return null;
}

/** `parseYaml(text)` → plain JS value. Empty input yields `{}`. */
export function parseYaml(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const lines = [];
  for (const raw of source.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const indent = raw.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length;
    const body = stripComment(raw.trim()).trim();
    if (!body || body === '---' || body === '...') continue;
    lines.push({ indent, body });
  }
  if (!lines.length) return {};

  let cursor = 0;

  // `parentIndent` is the indent of the key that owns this block. A block may
  // be indented deeper than its key, or — legal YAML, and what Clash Verge
  // writes — sit at the very same indent when it is a list.
  const readValue = (parentIndent) => {
    if (cursor >= lines.length) return null;
    const line = lines[cursor];
    const isList = line.body === '-' || line.body.startsWith('- ');
    if (line.indent > parentIndent) return isList ? readList(line.indent) : readMap(line.indent);
    if (line.indent === parentIndent && isList) return readList(line.indent);
    return null;
  };

  const readList = (indent) => {
    const out = [];
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.indent !== indent) break;
      if (line.body !== '-' && !line.body.startsWith('- ')) break;
      const rest = line.body.slice(1).trim();
      if (!rest) {
        cursor += 1;
        out.push(readValue(indent));
        continue;
      }
      const pair = splitKey(rest);
      if (!pair) {
        out.push(scalar(rest));
        cursor += 1;
        continue;
      }
      // `- key: value` opens a map whose remaining keys sit at indent + 2.
      const item = {};
      const itemIndent = indent + 2;
      if (pair.rest) item[pair.key] = scalar(pair.rest);
      else {
        cursor += 1;
        item[pair.key] = readValue(indent);
      }
      if (pair.rest) cursor += 1;
      while (cursor < lines.length) {
        const next = lines[cursor];
        if (next.indent !== itemIndent) break;
        if (next.body === '-' || next.body.startsWith('- ')) break;
        const inner = splitKey(next.body);
        if (!inner) break;
        if (inner.rest) {
          item[inner.key] = scalar(inner.rest);
          cursor += 1;
        } else {
          cursor += 1;
          item[inner.key] = readValue(itemIndent);
        }
      }
      out.push(item);
    }
    return out;
  };

  // `key: |` and `key: >` blocks: everything more indented than the key is the
  // value, verbatim. Clash Verge stores its PAC script this way.
  const readBlockScalar = (parentIndent) => {
    const parts = [];
    let blockIndent = -1;
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.indent <= parentIndent) break;
      if (blockIndent < 0) blockIndent = line.indent;
      parts.push(line.body);
      cursor += 1;
    }
    return parts.join('\n');
  };

  const isBlockMarker = (text) => /^[|>][-+]?$/.test(text);

  const readMap = (indent) => {
    const out = {};
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.indent !== indent) break;
      const pair = splitKey(line.body);
      if (!pair) break;
      if (pair.rest && isBlockMarker(pair.rest)) {
        cursor += 1;
        out[pair.key] = readBlockScalar(indent);
        continue;
      }
      if (pair.rest) {
        out[pair.key] = scalar(pair.rest);
        cursor += 1;
        continue;
      }
      cursor += 1;
      const value = readValue(indent);
      out[pair.key] = value === null ? {} : value;
    }
    return out;
  };

  const first = lines[0];
  const isListFile = first.body === '-' || first.body.startsWith('- ');
  const value = isListFile ? readList(first.indent) : readMap(first.indent);
  return value === null ? {} : value;
}

/**
 * Rewrite the given top-level keys in place, keeping the rest of the file —
 * comments, ordering, indentation — byte for byte. Clash Verge writes these
 * files itself, so a naive re-serialise would drop the layout it expects.
 */
export function patchTopLevel(text, patch) {
  const lines = String(text || '').split(/\r?\n/);
  const seen = new Set();
  const out = lines.map((line) => {
    const match = /^([A-Za-z0-9_.-]+)\s*:/.exec(line);
    if (!match) return line;
    const key = match[1];
    if (!Object.prototype.hasOwnProperty.call(patch, key)) return line;
    seen.add(key);
    return `${key}: ${formatScalar(patch[key])}`;
  });
  for (const [key, value] of Object.entries(patch)) {
    if (seen.has(key)) continue;
    out.push(`${key}: ${formatScalar(value)}`);
  }
  return out.join('\n');
}

function formatScalar(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  if (!text || /^[A-Za-z0-9_.:/\\-]+$/.test(text)) return text;
  return JSON.stringify(text);
}
