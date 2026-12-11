// Flipper-IRDB (github.com/Lucaslhm/Flipper-IRDB, CC0-1.0): .ir files with
// either "parsed" signals (protocol + address + command) or raw times.
//
// Search: one call to GitHub's tree API fetches all file names (about 0.6 MB
// compressed); it costs 1 of the 60 anonymous API calls per hour. The list of
// .ir files is therefore kept in the browser for a day (net.js: persistent()). The files themselves are fetched from raw.githubusercontent.com, which
// does not count towards that limit. (jsDelivr's file API rejects this repository because
// it is larger than 50 MB.)

import { fetchOk, getText, encodePath, queryWords, searchable, SourceError, persistent, persistentInfo, forgetPersistent } from './net.js';
import { encodeFlipperParsed } from './encoders.js';
import { t } from '../i18n.js';

const REPO = 'Lucaslhm/Flipper-IRDB';
const BRANCH = 'main';
const TREE_URL = `https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`;
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/`;
const CDN_BASE = `https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}/`;
const PAGE_BASE = `https://github.com/${REPO}/blob/${BRANCH}/`;

export const FLIPPER_ORIGIN = Object.freeze({
  db: 'flipper-irdb',
  license: 'CC0-1.0',
  attribution: t('Flipper-IRDB (Lucaslhm et al.)'),
});

/** Gap after a raw signal when the file gives none. */
const DEFAULT_GAP = 100000;

const INDEX_KEY = 'flipper-irdb-index-v1';

/** The paths of all .ir files in the repository (the only thing stored in the browser). */
async function fetchPaths() {
  const data = await (await fetchOk(TREE_URL)).json();
  const paths = [];
  for (const item of data.tree || []) {
    if (item.type !== 'blob' || !item.path.endsWith('.ir')) continue;
    // _Converted_/CSV is irdb converted to Flipper format; that data is fetched directly from irdb.
    if (item.path.startsWith('_Converted_/CSV/')) continue;
    paths.push(item.path);
  }
  if (!paths.length) throw new SourceError(t('The file list from Flipper-IRDB was empty.'), { kind: 'format', url: TREE_URL });
  return paths;
}

function toEntries(paths) {
  const entries = [];
  for (const path of paths) {
    const parts = path.split('/');
    const file = parts[parts.length - 1].replace(/\.ir$/, '');
    let brand;
    let category;
    const converted = parts[0] === '_Converted_';
    if (converted) {
      // _Converted_/<Pronto|IR_Plus>/<letter>/<brand>/<file>
      brand = parts.length >= 5 ? parts[3] : parts[1];
      category = t('converted from {format}', { format: parts[1].replace(/_/g, ' ') });
    } else {
      category = parts[0];
      brand = parts.length >= 3 ? parts[1] : '';
    }
    brand = brand.replace(/_/g, ' ');
    category = category.replace(/_/g, ' ');
    entries.push({ path, brand, category, file, converted, text: searchable(path.replace(/_/g, ' ')) });
  }
  return entries;
}

let indexPromise = null;

/** @returns {Promise<{path:string, brand:string, category:string, file:string, converted:boolean, text:string}[]>} */
function loadIndex() {
  if (!indexPromise) {
    indexPromise = persistent(INDEX_KEY, fetchPaths).then(toEntries);
    indexPromise.catch(() => { indexPromise = null; });
  }
  return indexPromise;
}

/** Where the file list came from and when it was fetched (null until it has been used in this session). */
export function flipperIndexInfo() {
  return persistentInfo(INDEX_KEY);
}

/** Fetch the file list anew from GitHub (uses one API call). Returns the number of files. */
export async function refreshFlipperIndex() {
  indexPromise = null;
  await forgetPersistent(INDEX_KEY);
  return (await loadIndex()).length;
}

/**
 * @param {string} query
 * @param {number} limit
 * @returns {Promise<import('./index.js').IrDeviceRef[]>}
 */
export async function searchFlipper(query, limit) {
  const words = queryWords(query);
  if (!words.length) return [];
  const index = await loadIndex();
  const hits = index.filter((e) => words.every((w) => e.text.includes(w)));
  // Hand-made files before machine-converted ones; brand hits before file-name hits.
  const score = (e) => (e.converted ? 2 : 0) + (words.some((w) => searchable(e.brand).includes(w)) ? 0 : 1);
  hits.sort((a, b) => score(a) - score(b) || a.path.localeCompare(b.path));
  return hits.slice(0, limit).map((e) => ({
    provider: 'flipper-irdb',
    brand: e.brand,
    // For a machine-converted file, `category` is a text in the chosen language ("converted
    // from …" / Danish "konverteret fra …"), not a device type; js/editor/keymap.js recognises both.
    category: e.category,
    label: `${e.brand ? `${e.brand} – ` : ''}${e.file.replace(/_/g, ' ')} (${e.category})`,
    ref: `flipper-irdb:${e.path}`,
  }));
}

/**
 * Read the contents of a Flipper .ir file.
 * @param {string} text
 * @returns {({name:string, type:'parsed', protocol:string, address:number, command:number}
 *          |{name:string, type:'raw', frequency:number, data:number[]})[]}
 */
export function parseFlipperIr(text) {
  const lines = String(text).split(/\r?\n/);
  if (!/^Filetype:\s*IR (signals|library) file/i.test(lines[0] || '')) {
    throw new SourceError(t('The file is not a Flipper IR file.'), { kind: 'format' });
  }
  const signals = [];
  let current = null;
  const leBytes = (value) => {
    const bytes = value.trim().split(/\s+/).map((b) => parseInt(b, 16));
    return bytes.reduce((acc, b, i) => (acc | ((b & 255) << (8 * i))) >>> 0, 0);
  };
  for (const line of lines) {
    if (!line.trim() || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (key === 'name') {
      current = { name: value };
      signals.push(current);
    } else if (current) {
      if (key === 'type') current.type = value;
      else if (key === 'protocol') current.protocol = value;
      else if (key === 'address') current.address = leBytes(value);
      else if (key === 'command') current.command = leBytes(value);
      else if (key === 'frequency') current.frequency = Number(value);
      else if (key === 'data') current.data = value.split(/\s+/).map(Number).filter((n) => n > 0);
    }
  }
  return signals.filter((s) => (s.type === 'parsed' && s.protocol) || (s.type === 'raw' && s.data && s.data.length));
}

/**
 * @param {string} path  path in the repository
 * @returns {Promise<{functions: object[], unsupported: object[]}>}
 */
export async function loadFlipper(path) {
  const encoded = encodePath(path);
  const text = await getText(RAW_BASE + encoded, [CDN_BASE + encoded]);
  const device = path.split('/').slice(-2).join(' / ').replace(/\.ir$/, '').replace(/_/g, ' ');
  const url = PAGE_BASE + encoded;
  const functions = [];
  const unsupported = [];
  for (const signal of parseFlipperIr(text)) {
    const origin = { ...FLIPPER_ORIGIN, label: `${device} / ${signal.name}`, url };
    if (signal.type === 'raw') {
      const data = signal.data.slice();
      // Odd count = ends on a pulse; even count = the last number is the gap after the signal.
      const gap = data.length % 2 === 0 ? data.pop() : DEFAULT_GAP;
      functions.push({
        name: signal.name,
        code: { type: 'raw', carrierHz: signal.frequency || 38000, timings: data, gap, label: signal.name, origin },
        protocolLabel: t('raw recording'),
        exact: true, // a recording is reproduced unchanged
      });
      continue;
    }
    const encoded2 = encodeFlipperParsed(signal.protocol, signal.address, signal.command);
    if (!encoded2) {
      unsupported.push({
        name: signal.name,
        protocolLabel: signal.protocol,
        reason: t('The protocol {protocol} is not supported yet.', { protocol: signal.protocol }),
      });
      continue;
    }
    const fn = {
      name: signal.name,
      code: { ...encoded2.code, label: signal.name, origin },
      protocolLabel: signal.protocol,
      exact: encoded2.exact,
    };
    if (encoded2.note) fn.note = encoded2.note;
    functions.push(fn);
  }
  return { functions, unsupported };
}
