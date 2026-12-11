// irdb (github.com/probonopd/irdb): CSV files with the rows
// functionname,protocol,device,subdevice,function – one file per device.
//
// Search: the repository's own index file (codes/index, about 100 kB) lists all
// files as <brand>/<device type>/<device>,<subdevice>.csv. It and the
// CSV files themselves are fetched from jsDelivr (CORS open, no known limit for
// ordinary use) with raw.githubusercontent.com as fallback.
//
// Licence: irdb may be used "under permission" on conditions (see IRDB_ORIGIN.license
// and the repository's LICENSE.md): the project must be notified via an issue, and a
// specific text must be shown in the product. It is not a free licence.

import { getText, encodePath, queryWords, searchable, SourceError } from './net.js';
import { encodeIrdb, resolveIrdbProtocol } from './encoders.js';
import { t } from '../i18n.js';

const CDN_BASE = 'https://cdn.jsdelivr.net/gh/probonopd/irdb@master/codes/';
const RAW_BASE = 'https://raw.githubusercontent.com/probonopd/irdb/master/codes/';
const PAGE_BASE = 'https://github.com/probonopd/irdb/blob/master/codes/';

export const IRDB_ORIGIN = Object.freeze({
  db: 'irdb',
  license: t('irdb licence (use by permission, see {url})', { url: 'https://github.com/probonopd/irdb/blob/master/LICENSE.md' }),
  // This is the text irdb's licence requires to be shown; it is not translated.
  attribution: 'Contains/accesses irdb by Simon Peter and contributors, used under permission. '
    + 'For licensing details and for information on how to contribute to the database, see https://github.com/probonopd/irdb',
});

let indexPromise = null;

/** @returns {Promise<{path:string, brand:string, category:string, file:string, text:string}[]>} */
function loadIndex() {
  if (!indexPromise) {
    indexPromise = getText(`${CDN_BASE}index`, [`${RAW_BASE}index`]).then((text) => {
      const entries = [];
      for (const line of text.split(/\r?\n/)) {
        const path = line.trim();
        if (!path.endsWith('.csv')) continue;
        const parts = path.split('/');
        if (parts.length < 3) continue;
        const brand = parts[0];
        const category = parts.slice(1, -1).join('/');
        const file = parts[parts.length - 1].replace(/\.csv$/, '');
        entries.push({ path, brand, category, file, text: searchable(`${brand} ${category}`.replace(/_/g, ' ')) });
      }
      return entries;
    });
    indexPromise.catch(() => { indexPromise = null; });
  }
  return indexPromise;
}

/**
 * @param {string} query
 * @param {number} limit
 * @returns {Promise<import('./index.js').IrDeviceRef[]>}
 */
export async function searchIrdb(query, limit) {
  const words = queryWords(query);
  if (!words.length) return [];
  const index = await loadIndex();
  const hits = index.filter((e) => words.every((w) => e.text.includes(w)));
  // Hits where the brand starts with the first search word come first.
  const score = (e) => (searchable(e.brand).startsWith(words[0]) ? 0 : 1);
  hits.sort((a, b) => score(a) - score(b) || a.path.localeCompare(b.path));
  return hits.slice(0, limit).map((e) => ({
    provider: 'irdb',
    brand: e.brand,
    category: e.category.replace(/_/g, ' '),
    label: t('{brand} – {category} (code set {file})', { brand: e.brand, category: e.category.replace(/_/g, ' '), file: e.file }),
    ref: `irdb:${e.path}`,
  }));
}

/** Split a CSV line; quotes around fields containing commas are supported. */
function splitCsvLine(line) {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(field); field = ''; } else field += ch;
  }
  out.push(field);
  return out;
}

/**
 * Read an irdb CSV.
 * @param {string} text
 * @returns {{name:string, protocol:string, device:number, subdevice:number, function:number}[]}
 */
export function parseIrdbCsv(text) {
  const rows = [];
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  for (const line of lines) {
    const cols = splitCsvLine(line);
    if (cols.length < 5) continue;
    // Function names may contain commas without quotes; the last four fields are fixed.
    const [protocol, device, subdevice, fn] = cols.slice(-4).map((c) => c.trim());
    const name = cols.slice(0, -4).join(',').trim();
    if (protocol.toLowerCase() === 'protocol') continue; // the header line
    rows.push({ name, protocol, device: Number(device), subdevice: Number(subdevice), function: Number(fn) });
  }
  return rows;
}

/**
 * @param {string} path  path under codes/
 * @returns {Promise<{functions: object[], unsupported: object[]}>}
 */
export async function loadIrdb(path) {
  if (!path.endsWith('.csv')) throw new SourceError(t('Invalid irdb reference.'), { kind: 'format' });
  const encoded = encodePath(path);
  const text = await getText(CDN_BASE + encoded, [RAW_BASE + encoded]);
  const device = path.replace(/\.csv$/, '').split('/').slice(0, 2).join(' ').replace(/_/g, ' ');
  const url = PAGE_BASE + encoded;
  const functions = [];
  const unsupported = [];
  for (const row of parseIrdbCsv(text)) {
    const name = row.name || t('Function {n}', { n: row.function });
    const sub = row.subdevice >= 0 ? `.${row.subdevice}` : '';
    const protocolLabel = `${row.protocol} ${row.device}${sub}:${row.function}`;
    const encoded2 = encodeIrdb(row.protocol, row.device, row.subdevice, row.function);
    if (!encoded2) {
      const known = resolveIrdbProtocol(row.protocol);
      unsupported.push({
        name,
        protocolLabel,
        reason: known ? t('The row has invalid numbers.') : t('The protocol {protocol} is not supported yet.', { protocol: row.protocol }),
      });
      continue;
    }
    const fn = {
      name,
      code: {
        ...encoded2.code,
        label: name,
        origin: { ...IRDB_ORIGIN, label: `${device} / ${name} (${protocolLabel})`, url },
      },
      protocolLabel,
      exact: encoded2.exact,
    };
    if (encoded2.note) fn.note = encoded2.note;
    functions.push(fn);
  }
  return { functions, unsupported };
}
