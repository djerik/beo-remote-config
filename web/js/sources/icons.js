// Icons from open icon sets, fetched through Iconify's public API.
//
// The service (measured November 2026):
//   https://api.iconify.design   search (/search), SVG (/{set}/{name}.svg) and
//                                information about the sets (/collections), all with
//                                Access-Control-Allow-Origin: *, no key.
//   api.simplesvg.com, api.unisvg.com   the same service on fallback hosts. They answer
//                                search and icon data (/{set}.json?icons=...), but
//                                reject finished SVG files (403), so there the
//                                SVG is built from the icon's data.
// Iconify states that the public service is free, that the search is meant for
// icon pickers like this one, and that there are limits against abuse (without giving numbers).
// Hence: one search call per search, replies are cached in memory, and an icon's SVG
// is only fetched when the user picks it. The search words are English; with Danish as the
// language, the most obvious Danish words are translated first (see DANISH).
//
// Only a selection of sets is offered (ICON_SETS): all have a free licence, stated in
// the set's own information at Iconify, and each is included for a specific reason.
// Licence and attribution come with every hit, so they can be stored with the image.

import { getJson, getText, SourceError } from './net.js';
import { t, getLanguage } from '../i18n.js';

const HOSTS = Object.freeze(['https://api.iconify.design', 'https://api.simplesvg.com', 'https://api.unisvg.com']);
const ICON_PAGE = 'https://icon-sets.iconify.design';

/**
 * @typedef {Object} IconSet
 * @property {string} id          Iconify prefix, e.g. 'mdi'
 * @property {string} title
 * @property {string} why         reason the set is included, in the chosen language
 * @property {string} license     the licence's name (checked against the service in the live test)
 * @property {string} author
 * @property {number} grid        height of the drawing area in the set's own units (viewBox)
 * @property {number[]} crisp     icon heights in pixels where the set's lines fall on whole pixels
 * @property {boolean} stroke     drawn with strokes, so the stroke width can be changed
 * @property {boolean} palette    has its own colours (cannot be recoloured)
 * @property {boolean} trademark  the content is trademarks (logos)
 * @property {boolean} small      drawn for very small sizes
 */

const set = (id, title, author, license, grid, crisp, why, flags = {}) => Object.freeze({
  id, title, author, license, grid, crisp: Object.freeze(crisp), why,
  stroke: false, palette: false, trademark: false, small: false, ...flags,
});

/** The icon sets that can be searched, in the order they are shown. */
export const ICON_SETS = Object.freeze([
  set('mdi', 'Material Design Icons', 'Pictogrammers', 'Apache 2.0', 24, [12, 24],
    t('The set Home Assistant uses ("mdi:..."), so the buttons can have the same icons as there.')),
  set('pixelarticons', 'Pixelarticons', 'Gerrit Halfmann', 'MIT', 24, [12, 24],
    t('Pixel art drawn on a grid of 12 × 12 points: each point becomes exactly one pixel in a 15 × 15 icon.'), { small: true }),
  set('radix-icons', 'Radix Icons', 'WorkOS', 'MIT', 15, [15],
    t('Drawn for exactly 15 × 15 pixels, the same size as the remote\'s small icons.'), { small: true }),
  set('teenyicons', 'Teenyicons', 'smhmd', 'MIT', 15, [15],
    t('Drawn for 15 × 15 pixels with one-pixel strokes; available both as outline and solid.'), { small: true, stroke: true }),
  set('material-symbols', 'Material Symbols', 'Google', 'Apache 2.0', 24, [12, 24],
    t('Google\'s large set (over 15,000), solid and outline; good when the others lack a subject.')),
  set('lucide', 'Lucide', 'Lucide Contributors', 'ISC', 24, [12, 24],
    t('Simple stroke icons; the stroke width can be changed, so they can be made bolder at small sizes.'), { stroke: true }),
  set('tabler', 'Tabler Icons', 'Paweł Kuna', 'MIT', 24, [12, 24],
    t('Large set of stroke icons (and solid variants) with many devices and media buttons.'), { stroke: true }),
  set('ph', 'Phosphor', 'Phosphor Icons', 'MIT', 256, [16, 32],
    t('The same subject in several weights (thin, light, bold, fill); "bold" and "fill" hold up best at small sizes.')),
  set('simple-icons', 'Simple Icons', 'Simple Icons Collaborators', 'CC0 1.0', 24, [],
    t('Logos for brands and services (Netflix, Spotify, Sonos …). The files are free, but the logos are trademarks.'), { trademark: true }),
  set('noto', 'Noto Emoji', 'Google Inc', 'Apache 2.0', 128, [],
    t('Colour emoji with a free licence (unlike the computer\'s own emoji font).'), { palette: true }),
  set('fluent-emoji-high-contrast', 'Fluent Emoji High Contrast', 'Microsoft Corporation', 'MIT', 32, [16, 32],
    t('Emoji in one colour; clearer than colour emoji when the icon is only 15 pixels high.')),
]);

const SET_BY_ID = new Map(ICON_SETS.map((s) => [s.id, s]));
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * @typedef {Object} IconHit
 * @property {string} name          the icon's name in the set, e.g. 'television'
 * @property {string} set           the set's id, e.g. 'mdi'
 * @property {string} setTitle
 * @property {string} svgUrl
 * @property {string} license       the licence's name; for logos with a trademark caveat
 * @property {boolean} licenseClear false for logos (trademarks) and if the service gives no licence
 * @property {string} attribution
 * @property {string} sourceUrl     the icon's page at Iconify, where the licence can be seen
 * @property {'iconify'} db
 * @property {('outline'|'solid'|null)} style  outline or solid, where the set has both
 */

/** Outline or solid, derived from the name, in the sets that have both. */
function styleOf(setId, name) {
  switch (setId) {
    case 'mdi':
    case 'material-symbols':
      return /-outline(?:-|$)/.test(name) ? 'outline' : 'solid';
    case 'teenyicons':
      return name.endsWith('-solid') ? 'solid' : name.endsWith('-outline') ? 'outline' : null;
    case 'tabler':
      return name.endsWith('-filled') ? 'solid' : 'outline';
    case 'ph':
      return name.endsWith('-fill') ? 'solid' : name.endsWith('-duotone') ? null : 'outline';
    case 'lucide':
      return 'outline';
    default:
      return null;
  }
}

/**
 * The search only understands English. With Danish as the language, the most obvious
 * Danish words for a remote control are translated, so "lys" and "højttaler" give hits. With
 * English as the language, the search words are used as written (otherwise e.g. "bad"
 * and "sol" would be changed).
 */
const DANISH = Object.freeze({
  fjernsyn: 'tv', tv: 'tv', lys: 'light', lampe: 'lamp', lyd: 'volume', lydstyrke: 'volume', højttaler: 'speaker',
  hojttaler: 'speaker', højtaler: 'speaker', musik: 'music', radio: 'radio', film: 'movie', hjem: 'home', hus: 'home',
  gardin: 'curtain', gardiner: 'curtains', persienne: 'blinds', varme: 'heat', sluk: 'power', tænd: 'power', taend: 'power',
  pil: 'arrow', op: 'up', ned: 'down', venstre: 'left', højre: 'right', hojre: 'right', spil: 'game', nyheder: 'news',
  vejr: 'weather', ur: 'clock', indstillinger: 'settings', søg: 'search', sog: 'search', stjerne: 'star', hjerte: 'heart',
  afspil: 'play', stop: 'stop', optag: 'record', kamera: 'camera', dør: 'door', dor: 'door', vindue: 'window',
  køkken: 'kitchen', kokken: 'kitchen', soveværelse: 'bed', seng: 'bed', stue: 'sofa', bad: 'shower', garage: 'garage',
  projektor: 'projector', forstærker: 'amplifier', forstaerker: 'amplifier', lyddæmp: 'mute', sol: 'sun', måne: 'moon', maane: 'moon',
});

function englishQuery(query) {
  const text = String(query || '').trim();
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (getLanguage() !== 'da') return words.join(' ');
  return words.map((w) => (Object.hasOwn(DANISH, w) ? DANISH[w] : w)).join(' ');
}

function toHit(prefix, name, info) {
  const known = SET_BY_ID.get(prefix);
  const title = known?.title || info?.name || prefix;
  const author = info?.author?.name || known?.author || '';
  const licenseName = info?.license?.title || known?.license || '';
  const trademark = Boolean(known?.trademark);
  return {
    name,
    set: prefix,
    setTitle: title,
    svgUrl: `${HOSTS[0]}/${prefix}/${name}.svg`,
    license: trademark
      ? t('{license} for the file; the logo is a trademark and belongs to the brand\'s owner', { license: licenseName || t('Free licence') })
      : licenseName || t('Licence not stated – see the source page'),
    licenseClear: Boolean(licenseName) && !trademark,
    attribution: `${author ? `${author}: ` : ''}${title}, via Iconify`,
    sourceUrl: `${ICON_PAGE}/${prefix}/${name}/`,
    db: 'iconify',
    style: styleOf(prefix, name),
  };
}

/**
 * Search for icons in the selected sets (ICON_SETS). The search words must be English;
 * with Danish as the language, a few Danish words are translated.
 *
 * Without `set`, all sets are searched and the hits are interleaved, so every set gets a turn
 * (otherwise the largest sets would fill the whole list).
 *
 * @param {string} query
 * @param {{set?: string, limit?: number}} [options]  set = an id from ICON_SETS; limit = maximum number of hits (default 60)
 * @returns {Promise<IconHit[]>}
 */
export async function searchIcons(query, { set: setId, limit = 60 } = {}) {
  if (setId && !SET_BY_ID.has(setId)) throw new Error(t('Unknown icon set "{id}".', { id: setId }));
  // A full icon name, as Home Assistant shows it ("mdi:sofa"), is looked up directly.
  const direct = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/i.exec(String(query ?? '').trim());
  if (direct) {
    const prefix = direct[1].toLowerCase();
    const name = direct[2].toLowerCase();
    if (!SET_BY_ID.has(prefix)) {
      throw new Error(t('The icon set "{id}" is not among the selected sets. Home Assistant\'s own icons are named "mdi:…".', { id: prefix }));
    }
    return [toHit(prefix, name)];
  }
  const text = englishQuery(query);
  if (!text) return [];
  const max = Math.max(1, Math.min(Number(limit) || 60, 999));
  const prefixes = setId ? [setId] : ICON_SETS.map((s) => s.id);
  // The service's smallest limit is 32 and its largest 999. When searching all sets, more
  // are fetched, so there is something to interleave from each set.
  const apiLimit = Math.max(32, Math.min(999, setId ? max : Math.max(max * 4, 200)));
  const params = new URLSearchParams({ query: text, limit: String(apiLimit), prefixes: prefixes.join(',') });
  const path = `/search?${params}`;
  const data = await getJson(`${HOSTS[0]}${path}`, HOSTS.slice(1).map((host) => `${host}${path}`));
  if (!data || !Array.isArray(data.icons)) {
    throw new SourceError(t('The icon service replied in an unexpected format.'), { kind: 'format', url: `${HOSTS[0]}${path}` });
  }
  const perSet = new Map(prefixes.map((p) => [p, []]));
  for (const full of data.icons) {
    const at = String(full).indexOf(':');
    const prefix = String(full).slice(0, at);
    const name = String(full).slice(at + 1);
    // Only the selected sets, and only names in the form the service itself uses.
    if (at <= 0 || !perSet.has(prefix) || !NAME.test(name)) continue;
    perSet.get(prefix).push(toHit(prefix, name, data.collections?.[prefix]));
  }
  const lists = [...perSet.values()];
  const hits = [];
  for (let i = 0; hits.length < max && lists.some((l) => i < l.length); i += 1) {
    for (const list of lists) {
      if (i < list.length && hits.length < max) hits.push(list[i]);
    }
  }
  return hits;
}

/** Build an icon's SVG from the reply to /{set}.json?icons=...; null if the icon is not included. */
function buildSvg(data, name) {
  let icon = data?.icons?.[name];
  const alias = data?.aliases?.[name];
  // Aliases with flipping or rotation are not handled here (they are fetched as finished SVG).
  if (!icon && alias && !alias.hFlip && !alias.vFlip && !alias.rotate) icon = data.icons?.[alias.parent];
  if (!icon || typeof icon.body !== 'string') return null;
  const box = [icon.left ?? data.left ?? 0, icon.top ?? data.top ?? 0, icon.width ?? data.width ?? 16, icon.height ?? data.height ?? 16];
  if (!box.every((n) => Number.isFinite(n))) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="${box.join(' ')}">${icon.body}</svg>`;
}

/** The icon's SVG built from its data from a fallback host. */
async function svgFromData(prefix, name) {
  const [first, ...rest] = HOSTS.slice(1).map((host) => `${host}/${prefix}.json?icons=${name}`);
  const svg = buildSvg(await getJson(first, rest), name);
  if (!svg) throw new SourceError(t('The icon\'s data is missing.'), { kind: 'format', url: first });
  return svg;
}

/**
 * Fetch the SVG of many icons at once, e.g. for the thumbnails in a result list:
 * one call per set (icon data) instead of one per icon. Icons that could not
 * be fetched are missing from the result; use fetchIconSvg for them.
 * @param {Array<IconHit|{set:string, name:string}>} hits
 * @returns {Promise<Map<string, string>>}  key "set:name" -> SVG text
 */
export async function fetchIconSvgs(hits) {
  const bySet = new Map();
  for (const hit of hits || []) {
    if (!hit || !SET_BY_ID.has(hit.set) || !NAME.test(String(hit.name || ''))) continue;
    if (!bySet.has(hit.set)) bySet.set(hit.set, []);
    if (!bySet.get(hit.set).includes(hit.name)) bySet.get(hit.set).push(hit.name);
  }
  const jobs = [];
  for (const [prefix, names] of bySet) {
    // The URL is kept short (as Iconify's own components do): at most about 480 characters of names per call.
    let chunk = [];
    let length = 0;
    const flush = () => {
      if (chunk.length) jobs.push({ prefix, names: chunk });
      chunk = [];
      length = 0;
    };
    for (const name of names) {
      if (length + name.length + 1 > 480) flush();
      chunk.push(name);
      length += name.length + 1;
    }
    flush();
  }
  const out = new Map();
  await Promise.all(jobs.map(async ({ prefix, names }) => {
    const path = `/${prefix}.json?icons=${names.join(',')}`;
    let data;
    try {
      data = await getJson(`${HOSTS[0]}${path}`, HOSTS.slice(1).map((host) => `${host}${path}`));
    } catch {
      return; // no thumbnails for this set; the icon itself can still be fetched individually
    }
    for (const name of names) {
      const svg = buildSvg(data, name);
      if (svg) out.set(`${prefix}:${name}`, svg);
    }
  }));
  return out;
}

/**
 * Fetch an icon's SVG as text. Single-colour icons use `currentColor`, so the colour
 * can be set by whoever draws the icon.
 * @param {IconHit|{set:string, name:string}} hit
 * @returns {Promise<string>}
 */
export async function fetchIconSvg(hit) {
  const prefix = hit && hit.set;
  const name = hit && hit.name;
  if (!SET_BY_ID.has(prefix) || !NAME.test(String(name || ''))) {
    throw new SourceError(t('The icon cannot be fetched: unknown icon set or invalid name.'), { kind: 'format' });
  }
  const path = `/${prefix}/${name}.svg`;
  let text;
  try {
    text = await getText(`${HOSTS[0]}${path}`);
  } catch (error) {
    if (error instanceof SourceError && error.kind === 'not-found') {
      throw new SourceError(t('The icon "{name}" no longer exists in {set}.', { name, set: SET_BY_ID.get(prefix).title }), { kind: 'not-found', url: error.url, status: 404 });
    }
    // The fallback hosts do not serve finished SVG files, but they do serve the icon's data.
    text = await svgFromData(prefix, name).catch(() => { throw error; });
  }
  if (!/^\s*<svg[\s>]/.test(text) || !text.includes('viewBox')) {
    throw new SourceError(t('The icon service did not return an SVG image.'), { kind: 'format', url: `${HOSTS[0]}${path}` });
  }
  return text.trim();
}
