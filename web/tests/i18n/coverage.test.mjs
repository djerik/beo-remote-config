// Coverage test for the translations.
//
//   node --test "web/tests/i18n/*.test.mjs"
//
// 1. Every English source text the code asks for via t(), tc() and tn(), and
//    every text marked with data-i18n in HTML, must have a Danish translation
//    in js/i18n/da-*.js.
// 2. The dictionaries must not contain keys the code does not use (a typo in
//    the key would otherwise silently leave English text on the Danish page).
// 3. Placeholders ({n}, {name}) must be the same in both languages.
// 4. For information, string literals with Danish letters that do not go
//    through t() are listed. It is an aid for finding forgotten texts, not an
//    error in itself.
//
// Run with I18N_AREA=shell|editor|guides|core to see only one area's gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextKey, hasTranslation } from '../../js/i18n.js';

const WEB = fileURLToPath(new URL('../../', import.meta.url));
const rel = (path) => relative(WEB, path).replaceAll('\\', '/');

const AREAS = {
  shell: (p) => /^(index|emulator)\.html$/.test(p) || /^js\/[^/]+\.js$/.test(p),
  guides: (p) => /^js\/editor\/(keymap|device-picker|device-wizard|activity|activity-wizard|zone-keys|keys-table|favourites|favourites-dialog|duplicate|actions|overview|overview-data|index-cache)\.js$/.test(p),
  editor: (p) => /^js\/editor\//.test(p),
  core: (p) => /^js\/(design|cfg|sources|emulator)\//.test(p),
};
function areaOf(path) {
  for (const [name, match] of Object.entries(AREAS)) if (match(path)) return name;
  return 'other';
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!['tests', 'data', 'node_modules', 'i18n', 'dev-stubs'].includes(name)) walk(path, out);
    } else if (/\.(js|html)$/.test(name) && !/^(base-beo5|beo-extra|i18n)\.js$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

// A string literal in the source: '…', "…" or `…` without ${}.
const LITERAL = String.raw`(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|` + '`((?:[^`\\\\$]|\\\\.)*)`)';
const unescape = (raw) => raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (whole, code) => {
  if (code[0] === 'u') return String.fromCodePoint(parseInt(code.replace(/[u{}]/g, ''), 16));
  if (code[0] === 'x') return String.fromCharCode(parseInt(code.slice(1), 16));
  return { n: '\n', t: '\t', r: '\r', '\n': '' }[code] ?? code;
});
const pick = (m, from) => unescape(m[from] ?? m[from + 1] ?? m[from + 2] ?? '');

function keysInScript(source) {
  const keys = [];
  const add = (key, index) => keys.push({ key, line: source.slice(0, index).split('\n').length });
  for (const m of source.matchAll(new RegExp(String.raw`(?<![\w.$])t\(\s*${LITERAL}`, 'g'))) add(pick(m, 1), m.index);
  for (const m of source.matchAll(new RegExp(String.raw`(?<![\w.$])tc\(\s*${LITERAL}\s*,\s*${LITERAL}`, 'g'))) {
    add(contextKey(pick(m, 1), pick(m, 4)), m.index);
  }
  // tn(count, one, other): the count may itself contain commas and calls, so the
  // arguments are split with a small scanner that respects brackets and strings.
  for (const m of source.matchAll(/(?<![\w.$])tn\(/g)) {
    const args = topLevelArgs(source, m.index + m[0].length);
    for (const arg of args.slice(1, 3)) {
      const lit = new RegExp(`^${LITERAL}$`).exec(arg);
      if (lit) add(pick(lit, 1), m.index);
    }
  }
  return keys;
}

/** The top-level arguments of a call whose opening bracket ends just before `start`. */
function topLevelArgs(source, start) {
  const args = [];
  let depth = 1;
  let quote = null;
  let current = '';
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    if (quote) {
      current += c;
      if (c === '\\') { current += source[i + 1]; i += 1; } else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; current += c; continue; }
    if ('([{'.includes(c)) depth += 1;
    if (')]}'.includes(c)) {
      depth -= 1;
      if (depth === 0) break;
    }
    if (c === ',' && depth === 1) { args.push(current.trim()); current = ''; continue; }
    current += c;
  }
  args.push(current.trim());
  return args;
}

const collapse = (text) => text.replace(/\s+/g, ' ').trim();
function keysInHtml(source) {
  const keys = [];
  const line = (index) => source.slice(0, index).split('\n').length;
  // Elements without nested elements of the same name; enough for the page's static texts.
  for (const m of source.matchAll(/<([a-z0-9]+)\b[^>]*\bdata-i18n(-html)?(?=[\s>=])[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = m[2] ? collapse(m[3]) : collapse(m[3].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
    if (text) keys.push({ key: text, line: line(m.index) });
  }
  for (const m of source.matchAll(/<[a-z0-9]+\b[^>]*\bdata-i18n-attr="([^"]+)"[^>]*>/gi)) {
    for (const name of m[1].split(',').map((s) => s.trim())) {
      const attr = new RegExp(`\\b${name}="([^"]*)"`).exec(m[0]);
      if (attr) keys.push({ key: attr[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"'), line: line(m.index) });
    }
  }
  const title = /<title>([\s\S]*?)<\/title>/i.exec(source);
  if (title) keys.push({ key: collapse(title[1]), line: line(title.index) });
  // Scripts in HTML files can use t() too.
  for (const m of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) keys.push(...keysInScript(m[1]));
  return keys;
}

const used = new Map(); // key → [{file, line, area}]
const files = walk(WEB);
for (const path of files) {
  const source = readFileSync(path, 'utf8');
  const file = rel(path);
  for (const { key, line } of file.endsWith('.html') ? keysInHtml(source) : keysInScript(source)) {
    if (!used.has(key)) used.set(key, []);
    used.get(key).push({ file, line, area: areaOf(file) });
  }
}

const only = process.env.I18N_AREA;
const dictionaries = {};
for (const area of ['shell', 'editor', 'guides', 'core', 'backup', 'bo', 'import', 'ha']) {
  dictionaries[area] = (await import(`../../js/i18n/da-${area}.js`)).default;
}
const allEntries = Object.assign({}, ...Object.values(dictionaries));
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const show = (key) => JSON.stringify(key.replace('\u0004', ' ⟨context⟩ '));

test('every text in the code has a Danish translation', (t) => {
  const missing = [];
  for (const [key, places] of used) {
    if (hasTranslation(key)) continue;
    const here = places.filter((p) => !only || p.area === only);
    if (here.length) missing.push(`${here[0].file}:${here[0].line}  [${here[0].area}]  ${show(key)}`);
  }
  t.diagnostic(`${used.size} distinct texts in ${files.length} files; ${missing.length} missing a translation${only ? ` in the area ${only}` : ''}.`);
  assert.equal(missing.length, 0, `Missing Danish text:\n  ${missing.sort().join('\n  ')}`);
});

test('the dictionaries have no unused keys', () => {
  const unused = [];
  for (const [area, entries] of Object.entries(dictionaries)) {
    if (only && area !== only) continue;
    for (const key of Object.keys(entries)) if (!used.has(key)) unused.push(`da-${area}.js  ${show(key)}`);
  }
  assert.equal(unused.length, 0, `Keys the code does not use (typo?):\n  ${unused.join('\n  ')}`);
});

test('placeholders are the same in English and Danish', () => {
  const wrong = [];
  for (const [key, value] of Object.entries(allEntries)) {
    const source = key.includes('\u0004') ? key.split('\u0004')[1] : key;
    if (placeholders(source) !== placeholders(value)) wrong.push(`${show(key)} → ${JSON.stringify(value)}`);
  }
  assert.equal(wrong.length, 0, `Different placeholders:\n  ${wrong.join('\n  ')}`);
});

test('for information: texts with Danish letters outside t()', (t) => {
  const suspects = [];
  for (const path of files) {
    const file = rel(path);
    if (file.endsWith('.html') || (only && areaOf(file) !== only)) continue;
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    const translated = new Set(keysInScript(source).map((k) => k.key));
    for (const m of source.matchAll(new RegExp(LITERAL, 'g'))) {
      const text = pick(m, 1);
      if (/[æøåÆØÅ]/.test(text) && /[a-zæøå]{3,}\s+[a-zæøå]{2,}/i.test(text) && !translated.has(text)) {
        suspects.push(`${file}:${source.slice(0, m.index).split('\n').length}  ${JSON.stringify(text.slice(0, 70))}`);
      }
    }
  }
  t.diagnostic(`${suspects.length} possibly untranslated texts${suspects.length ? `:\n  ${suspects.slice(0, 400).join('\n  ')}` : '.'}`);
});
