// Online lookups for the design tool: IR codes, B&O commands, channel logos
// and product images from public databases.
//
// Only the user's search text is sent to the services. No keys,
// cookies or custom headers are used. Replies are kept in the page's memory; only the two
// file lists from GitHub (Flipper-IRDB, tv-logos) are stored in the browser, for a day.
//
// Sources and limits (measured November 2026):
//   irdb            jsDelivr (CDN). No practical limit. Licence: use by permission.
//   flipper-irdb    The file list comes from api.github.com (60 anonymous calls an hour per
//                   IP address; one search session uses one call). The files come from
//                   raw.githubusercontent.com. Licence: CC0-1.0.
//   tv-logos        Like flipper-irdb: one API call per session for the file list.
//   wikimedia       Commons' API with origin=*. No key; reasonable use is expected.
//   radio-browser   Open API without a key.

import { searchIrdb, loadIrdb } from './irdb.js';
import { searchFlipper, loadFlipper } from './flipper.js';
import { SourceError } from './net.js';
import { t } from '../i18n.js';

export { parsePronto } from './pronto.js';
export { beoCommands, makeBeoCode, BEO_TABLE, BEO_SOURCES, PUBLIC_COUNTS } from './beo.js';
export { searchChannelLogos, searchProductImages, fetchImageBlob } from './images.js';
export { searchIcons, fetchIconSvg, fetchIconSvgs, ICON_SETS } from './icons.js';
export { encodeIrdb, encodeFlipperParsed, toTimings, IRDB_PROTOCOLS, FLIPPER_PROTOCOLS } from './encoders.js';
export { IRDB_ORIGIN } from './irdb.js';
export { FLIPPER_ORIGIN, parseFlipperIr } from './flipper.js';
export { SourceError, clearCache } from './net.js';
export { indexInfo, refreshIndex, INDEXES } from './index-cache.js';

/**
 * @typedef {Object} IrDeviceRef
 * @property {'irdb'|'flipper-irdb'} provider
 * @property {string} brand
 * @property {string} category
 * @property {string} label     text for the result list, in the chosen language
 * @property {string} ref       passed to loadIrDevice()
 */

/**
 * @typedef {Object} IrFunction
 * @property {string} name
 * @property {import('../design/model.js').IrCode} code   with label and origin filled in
 * @property {string} protocolLabel   e.g. "NEC1 4.203:8", "Samsung32" or "raw recording"
 * @property {boolean} exact   true = the encoder has been checked against an independent source
 *                             (or the code is an unchanged recording); false = best guess
 * @property {string} [note]   caveat in the chosen language, e.g. about a toggle bit or missing information
 */

/** Databases of IR codes, in the order they are shown. */
export const IR_PROVIDERS = Object.freeze([
  {
    id: 'irdb',
    label: 'irdb',
    description: t('Large collection of code sets given as protocol and numbers; converted to signals here.'),
    license: t('Use by permission (not a free licence)'),
    url: 'https://github.com/probonopd/irdb',
  },
  {
    id: 'flipper-irdb',
    label: 'Flipper-IRDB',
    description: t('Remotes recorded or decoded with Flipper Zero; many newer models.'),
    license: 'CC0-1.0',
    url: 'https://github.com/Lucaslhm/Flipper-IRDB',
  },
]);

const SEARCHERS = { irdb: searchIrdb, 'flipper-irdb': searchFlipper };
const LOADERS = { irdb: loadIrdb, 'flipper-irdb': loadFlipper };

/**
 * Search for devices by brand and/or model. Every word in the search text must
 * occur (in the brand, device type or file name).
 *
 * The array also has the property `warnings`: texts for databases
 * that could not be reached (e.g. GitHub's hourly limit) when at least one other replied.
 *
 * @param {string} query
 * @param {{provider?: 'irdb'|'flipper-irdb', limit?: number}} [options]
 *        provider omitted = search all; limit = maximum number of hits per database (default 100)
 * @returns {Promise<IrDeviceRef[]>}
 */
export async function searchIrDevices(query, { provider, limit = 100 } = {}) {
  if (provider && !SEARCHERS[provider]) throw new Error(t('Unknown IR database "{provider}".', { provider }));
  const ids = provider ? [provider] : Object.keys(SEARCHERS);
  const settled = await Promise.allSettled(ids.map((id) => SEARCHERS[id](query, limit)));
  const hits = [];
  const warnings = [];
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') hits.push(...result.value);
    else warnings.push(result.reason?.message || String(result.reason));
  });
  if (warnings.length === ids.length) {
    const first = settled[0].reason;
    if (ids.length === 1 && first instanceof Error) throw first;
    throw new SourceError(t('None of the IR databases could be reached. {details}', { details: warnings.join(' ') }), { kind: 'net' });
  }
  Object.defineProperty(hits, 'warnings', { value: warnings, enumerable: false });
  return hits;
}

/**
 * Fetch a device's functions as IR codes.
 * @param {string|IrDeviceRef} ref  `ref` from searchIrDevices() or the whole hit
 * @returns {Promise<{ref: string, functions: IrFunction[],
 *   unsupported: {name:string, protocolLabel:string, reason:string}[]}>}
 *   `unsupported` are functions whose protocol cannot be converted yet.
 */
export async function loadIrDevice(ref) {
  const text = typeof ref === 'string' ? ref : ref && ref.ref;
  const colon = typeof text === 'string' ? text.indexOf(':') : -1;
  const provider = colon > 0 ? text.slice(0, colon) : '';
  const loader = LOADERS[provider];
  if (!loader) throw new Error(t('Invalid device reference; use "ref" from a search result.'));
  const { functions, unsupported } = await loader(text.slice(colon + 1));
  return { ref: text, functions, unsupported };
}
