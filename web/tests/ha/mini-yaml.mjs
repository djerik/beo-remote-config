// A small YAML reader for the tests: exactly the subset the tool itself
// writes (indented blocks of keys and lists, comments, single- or
// double-quoted strings, plain scalars and "|-" blocks).
// It rejects what it does not know (tabs, uneven indentation, duplicate
// keys), so an error in the generated YAML is caught. It is not a full
// YAML parser and does not prove that ESPHome accepts the file.

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  if (quote) throw new Error(`Unterminated string: ${line}`);
  return line;
}

function scalar(text) {
  const value = text.trim();
  if (value === '') return null;
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) {
    if (!value.endsWith("'") || value.length < 2) throw new Error(`Unterminated string: ${value}`);
    return value.slice(1, -1).replace(/''/g, "'");
  }
  // Empty lists and objects are the only flow forms the tool writes.
  if (value === '[]') return [];
  if (value === '{}') return {};
  if (value === 'null') return null;
  if (/^[[{&*!|>%@`]/.test(value)) throw new Error(`Unsupported scalar: ${value}`);
  if (/: | #/.test(value)) throw new Error(`Ambiguous unquoted scalar: ${value}`);
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

export function parseYaml(source) {
  if (source.includes('\t')) throw new Error('Tab in YAML');
  const raw = source.split('\n');
  const lines = [];
  for (let n = 0; n < raw.length; n += 1) {
    const text = stripComment(raw[n]).replace(/\s+$/, '');
    if (text.trim() === '') continue;
    const indent = text.length - text.trimStart().length;
    const entry = { indent, text: text.trim(), n };
    // Block scalar: take the following, more deeply indented lines as they are.
    if (/:\s*\|-$/.test(entry.text)) {
      const body = [];
      while (n + 1 < raw.length && (raw[n + 1].trim() === '' || raw[n + 1].length - raw[n + 1].trimStart().length > indent)) {
        n += 1;
        body.push(raw[n]);
      }
      const base = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
      entry.text = entry.text.replace(/\s*\|-$/, '');
      entry.block = body.map((l) => l.slice(base)).join('\n').replace(/\n+$/, '');
    }
    lines.push(entry);
  }
  let pos = 0;

  function parseBlock(indent) {
    if (lines[pos].text.startsWith('- ') || lines[pos].text === '-') return parseList(indent);
    return parseMap(indent);
  }

  function parseValue(rest, indent, line) {
    if (line.block !== undefined) return line.block;
    if (rest.trim() !== '') return scalar(rest);
    if (pos < lines.length && lines[pos].indent > indent) return parseBlock(lines[pos].indent);
    return null;
  }

  function parseMap(indent) {
    const map = {};
    while (pos < lines.length && lines[pos].indent === indent && !lines[pos].text.startsWith('- ')) {
      const line = lines[pos];
      const m = /^([A-Za-z_][\w.]*):(?:\s+(.*))?$/.exec(line.text);
      if (!m) throw new Error(`Line ${line.n + 1}: expected "key: value", got: ${line.text}`);
      if (Object.hasOwn(map, m[1])) throw new Error(`Line ${line.n + 1}: the key "${m[1]}" appears twice`);
      pos += 1;
      map[m[1]] = parseValue(m[2] ?? '', indent, line);
    }
    if (pos < lines.length && lines[pos].indent > indent) throw new Error(`Line ${lines[pos].n + 1}: unexpected indentation`);
    return map;
  }

  function parseList(indent) {
    const list = [];
    while (pos < lines.length && lines[pos].indent === indent && lines[pos].text.startsWith('- ')) {
      const line = lines[pos];
      const rest = line.text.slice(2);
      if (/^[A-Za-z_][\w.]*:(\s|$)/.test(rest)) {
        // "- key: value": an object whose other keys are indented below.
        line.text = rest;
        line.indent = indent + 2;
        list.push(parseMap(indent + 2));
      } else {
        pos += 1;
        list.push(scalar(rest));
      }
    }
    return list;
  }

  if (lines.length === 0) return null;
  const result = parseBlock(lines[0].indent);
  if (pos < lines.length) throw new Error(`Line ${lines[pos].n + 1}: could not be read: ${lines[pos].text}`);
  return result;
}
