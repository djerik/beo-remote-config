// Channel logos and product images from public collections.
//
// Sources:
//   wikimedia-commons  Wikimedia Commons' API (origin=*): licence and attribution come
//                      with every image. Used for product images and logos.
//   tv-logos           github.com/tv-logo/tv-logos: uniform PNG logos per country.
//                      The repository has no licence file; the logos are trademarks.
//                      Therefore marked with licenseClear:false.
//   radio-browser      radio-browser.info: radio stations' icons (the station's own
//                      favicon). Licence unclear, and the icon's server often does
//                      not allow cross-site reading.
//
// All results have `licenseClear`: true only when the source states a licence
// for that particular image. Trademark rights apply to logos regardless of licence.

import { getJson, encodePath, queryWords, searchable, fetchOk, SourceError, persistent, persistentInfo, forgetPersistent } from './net.js';
import { t } from '../i18n.js';

/**
 * @typedef {Object} ImageHit
 * @property {string} name
 * @property {string} thumbUrl
 * @property {string} imageUrl
 * @property {string} license        the licence's name, or an explanation in the chosen language when it is unclear
 * @property {string} attribution
 * @property {string} sourceUrl      the page where the image and its terms can be seen
 * @property {string} db             'wikimedia-commons' | 'tv-logos' | 'radio-browser'
 * @property {boolean} licenseClear  false = the licence is not stated or unclear
 */

// ---------------------------------------------------------------- Wikimedia Commons

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
/** Wikimedia only serves thumbnails in fixed widths; 500 px is enough for the remote's screen. */
const COMMONS_WIDTH = 500;
/** Wait before the single retry when Wikimedia rejects a lookup. */
const COMMONS_RETRY_MS = 5000;

const stripHtml = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Remove tracking parameters (utm_*) that the API adds to image URLs. */
function withoutTracking(url) {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) if (key.startsWith('utm_')) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * @param {string} search  search text in Commons' search syntax
 * @param {number} limit
 * @returns {Promise<ImageHit[]>}
 */
async function searchCommons(search, limit) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    // Only images and drawings (not pdf, djvu, audio or video).
    gsrsearch: `${search} filetype:bitmap|drawing`,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|mime|size',
    iiurlwidth: String(COMMONS_WIDTH),
    iiextmetadatafilter: 'LicenseShortName|Artist|LicenseUrl|UsageTerms',
  });
  // Wikimedia rejects short bursts of anonymous lookups with 429 and a "retry-after" of a few
  // seconds. The reply has no CORS header, so a browser sees it as a network error.
  // Hence: wait briefly and try once more, whatever the error looks like.
  let data;
  try {
    data = await getJson(`${COMMONS_API}?${params}`);
  } catch (error) {
    if (!(error instanceof SourceError) || (error.kind !== 'net' && error.kind !== 'rate-limit')) throw error;
    await new Promise((resolve) => { setTimeout(resolve, COMMONS_RETRY_MS); });
    data = await getJson(`${COMMONS_API}?${params}`);
  }
  const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  const hits = [];
  for (const page of pages) {
    const info = page.imageinfo && page.imageinfo[0];
    if (!info || !/^image\//.test(info.mime || '')) continue;
    const meta = info.extmetadata || {};
    const license = stripHtml(meta.LicenseShortName?.value || meta.UsageTerms?.value);
    const artist = stripHtml(meta.Artist?.value);
    const image = withoutTracking(info.thumburl || info.url);
    hits.push({
      name: String(page.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, ''),
      thumbUrl: image,
      imageUrl: image,
      license: license || t('Licence not stated – see the source page'),
      attribution: `${artist || t('Unknown author')}, via Wikimedia Commons`,
      sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
      db: 'wikimedia-commons',
      licenseClear: Boolean(license),
    });
  }
  return hits;
}

// ---------------------------------------------------------------- tv-logos

const TVLOGOS_TREE = 'https://api.github.com/repos/tv-logo/tv-logos/git/trees/main?recursive=1';
const TVLOGOS_RAW = 'https://raw.githubusercontent.com/tv-logo/tv-logos/main/';
const TVLOGOS_PAGE = 'https://github.com/tv-logo/tv-logos/blob/main/';

const TVLOGOS_KEY = 'tv-logos-index-v1';

/** The paths of all logos (the only thing stored in the browser; see net.js: persistent()). */
async function fetchTvLogoPaths() {
  const data = await (await fetchOk(TVLOGOS_TREE)).json();
  const paths = (data.tree || []).filter((item) => item.type === 'blob' && /^countries\/.+\.png$/i.test(item.path)).map((item) => item.path);
  if (!paths.length) throw new SourceError(t('The file list from tv-logos was empty.'), { kind: 'format', url: TVLOGOS_TREE });
  return paths;
}

let tvLogosPromise = null;

/** @returns {Promise<{path:string, name:string, country:string, text:string}[]>} */
function loadTvLogos() {
  if (!tvLogosPromise) {
    tvLogosPromise = persistent(TVLOGOS_KEY, fetchTvLogoPaths).then((paths) => paths.map((path) => {
      const file = path.split('/').pop().replace(/\.png$/i, '');
      // File names have the form <channel>-<country code>.png, e.g. dr1-dk.png
      const match = /^(.*)-([a-z]{2,3})$/.exec(file);
      const base = match ? match[1] : file;
      const country = match ? match[2] : '';
      const name = base.replace(/-/g, ' ');
      return { path, name, country, text: searchable(name) };
    }));
    tvLogosPromise.catch(() => { tvLogosPromise = null; });
  }
  return tvLogosPromise;
}

/** Where the logo list came from and when it was fetched (null until it has been used in this session). */
export function tvLogosIndexInfo() {
  return persistentInfo(TVLOGOS_KEY);
}

/** Fetch the logo list anew from GitHub (uses one API call). Returns the number of logos. */
export async function refreshTvLogosIndex() {
  tvLogosPromise = null;
  await forgetPersistent(TVLOGOS_KEY);
  return (await loadTvLogos()).length;
}

/** tv-logos uses 'uk' for the United Kingdom. */
const tvLogosCountry = (country) => {
  const cc = String(country || '').toLowerCase();
  return cc === 'gb' ? 'uk' : cc;
};

/** @returns {Promise<ImageHit[]>} */
async function searchTvLogos(query, country, limit) {
  const words = queryWords(query);
  if (!words.length) return [];
  const cc = tvLogosCountry(country);
  const all = await loadTvLogos();
  const squashed = words.join('');
  const hits = all.filter((e) => (!cc || e.country === cc)
    && (words.every((w) => e.text.includes(w)) || e.text.replace(/ /g, '').includes(squashed)));
  hits.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
  return hits.slice(0, limit).map((e) => {
    const url = TVLOGOS_RAW + encodePath(e.path);
    return {
      name: `${e.name.toUpperCase()}${e.country ? ` (${e.country.toUpperCase()})` : ''}`,
      thumbUrl: url,
      imageUrl: url,
      license: t('Unclear: the repository has no licence file, and the logo is the channel\'s trademark'),
      attribution: t('tv-logo/tv-logos (GitHub); the logo belongs to the channel\'s owner'),
      sourceUrl: TVLOGOS_PAGE + encodePath(e.path),
      db: 'tv-logos',
      licenseClear: false,
    };
  });
}

// ---------------------------------------------------------------- radio-browser

const RADIO_API = 'https://all.api.radio-browser.info/json/stations/search';

/** @returns {Promise<ImageHit[]>} */
async function searchRadioBrowser(query, country, limit) {
  const params = new URLSearchParams({
    name: query,
    limit: String(limit * 2),
    hidebroken: 'true',
    order: 'votes',
    reverse: 'true',
  });
  if (country) params.set('countrycode', String(country).toUpperCase());
  const stations = await getJson(`${RADIO_API}?${params}`);
  const seen = new Set();
  const hits = [];
  for (const station of Array.isArray(stations) ? stations : []) {
    const icon = String(station.favicon || '');
    // Only https: a page loaded over https may not read images over http.
    if (!icon.startsWith('https://') || seen.has(icon)) continue;
    seen.add(icon);
    hits.push({
      name: String(station.name || '').trim(),
      thumbUrl: icon,
      imageUrl: icon,
      license: t('Unclear: the station\'s own icon, no licence stated'),
      attribution: t('{name} (icon found via radio-browser.info)', { name: String(station.name || '').trim() }),
      sourceUrl: station.homepage || `https://www.radio-browser.info/history/${station.stationuuid}`,
      db: 'radio-browser',
      licenseClear: false,
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

// ---------------------------------------------------------------- public functions

/** Gather results from several sources; one source's failure does not bring down the others. */
async function gather(tasks) {
  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  const hits = [];
  const warnings = [];
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') hits.push(...result.value);
    else warnings.push(`${tasks[i].name}: ${result.reason?.message || result.reason}`);
  });
  if (!hits.length && warnings.length === tasks.length && tasks.length) {
    throw new SourceError(t('None of the image sources replied. {details}', { details: warnings.join(' ') }), { kind: 'net' });
  }
  Object.defineProperty(hits, 'warnings', { value: warnings, enumerable: false });
  return hits;
}

/**
 * Search for logos for TV channels and radio stations.
 * The results come in the order tv-logos, Wikimedia Commons, radio-browser.
 * The array also has `warnings` (texts in the chosen language) for sources that failed.
 * @param {string} query
 * @param {{country?: string, limit?: number}} [options]  country = ISO country code (default 'dk'; '' = all countries)
 * @returns {Promise<ImageHit[]>}
 */
export async function searchChannelLogos(query, { country = 'dk', limit = 20 } = {}) {
  const text = String(query || '').trim();
  if (!text) return [];
  return gather([
    { name: 'tv-logos', run: () => searchTvLogos(text, country, limit) },
    { name: 'Wikimedia Commons', run: () => searchCommons(`${text} logo`, limit) },
    { name: 'radio-browser', run: () => searchRadioBrowser(text, country, Math.min(limit, 10)) },
  ]);
}

/**
 * Search for images of products (TVs, speakers, players …) on Wikimedia Commons.
 * @param {string} query
 * @param {{limit?: number}} [options]
 * @returns {Promise<ImageHit[]>}
 */
export async function searchProductImages(query, { limit = 30 } = {}) {
  const text = String(query || '').trim();
  if (!text) return [];
  return gather([{ name: 'Wikimedia Commons', run: () => searchCommons(text, limit) }]);
}

/**
 * Fetch an image as a Blob, so it can be scaled and stored in the design.
 * @param {string} url
 * @returns {Promise<Blob>}
 */
export async function fetchImageBlob(url) {
  let host = String(url);
  try {
    host = new URL(url).host;
  } catch {
    throw new SourceError(t('The image address is invalid.'), { kind: 'format', url });
  }
  let response;
  try {
    response = await fetchOk(url);
  } catch (error) {
    if (error instanceof SourceError && error.status) throw error;
    throw new SourceError(
      t('The image cannot be fetched directly from {host}: the server does not allow other websites to read its images (CORS), or there is no connection. Save the image to your computer and load it as a file instead.', { host }),
      { kind: 'cors', url });
  }
  const blob = await response.blob();
  if (blob.type && !blob.type.startsWith('image/')) {
    throw new SourceError(t('The address at {host} did not return an image ({type}).', { host, type: blob.type }), { kind: 'format', url });
  }
  return blob;
}
