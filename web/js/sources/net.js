// Shared network helpers for lookups in public databases.
//
// Only the request itself is sent: no cookies, no referrer,
// no custom headers and no keys. Replies are kept in memory, so the same
// lookup is not repeated in the same session. The two large file lists (Flipper-IRDB and
// tv-logos), each of which costs one of GitHub's 60 anonymous API calls an hour, are
// also stored in the browser's IndexedDB for a day; see persistent() at the bottom.

import { t, getLocale } from '../i18n.js';

/** Error from a lookup, with text for the user in the chosen language. */
export class SourceError extends Error {
  /**
   * @param {string} message  text in the chosen language
   * @param {{kind?:('net'|'cors'|'rate-limit'|'not-found'|'format'), url?:string, status?:number, retryAt?:Date}} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'SourceError';
    this.kind = info.kind || 'net';
    this.url = info.url;
    this.status = info.status;
    this.retryAt = info.retryAt;
  }
}

const FETCH_OPTIONS = Object.freeze({
  mode: 'cors',
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
});

/** @type {Map<string, Promise<any>>} */
const cache = new Map();

/** Empty the memory cache (used by tests). The persistent store is not touched. */
export function clearCache() {
  cache.clear();
  persistentMemory.clear();
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const clock = (date) => date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });

/**
 * Fetch a URL and throw SourceError with text in the chosen language on failure.
 * @param {string} url
 * @returns {Promise<Response>}
 */
export async function fetchOk(url) {
  let response;
  try {
    response = await fetch(url, FETCH_OPTIONS);
  } catch (cause) {
    // The browser does not distinguish between "no connection" and "rejected by CORS".
    throw new SourceError(
      t('Could not fetch data from {host}. Either there is no network connection, or the service is rejecting the request (too many requests in a short time, or reading from a browser is not allowed).', { host: hostOf(url) }),
      { kind: 'net', url });
  }
  if (response.ok) return response;

  const remaining = response.headers.get('x-ratelimit-remaining');
  if ((response.status === 403 || response.status === 429) && (remaining === '0' || response.status === 429)) {
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    const retryAfter = Number(response.headers.get('retry-after'));
    const host = hostOf(url);
    let retryAt;
    let message = t('{host} has reached the limit for anonymous requests from this network connection. Try again shortly.', { host });
    if (reset) {
      retryAt = new Date(reset * 1000);
      message = t('{host} has reached the limit for anonymous requests from this network connection. Try again after {time}.', { host, time: clock(retryAt) });
    } else if (retryAfter > 0) {
      retryAt = new Date(Date.now() + retryAfter * 1000);
      message = t('{host} has reached the limit for anonymous requests from this network connection. Try again in {seconds} seconds.', { host, seconds: Math.ceil(retryAfter) });
    }
    throw new SourceError(message, { kind: 'rate-limit', url, status: response.status, retryAt });
  }
  if (response.status === 404) {
    throw new SourceError(t('The file no longer exists at {host}.', { host: hostOf(url) }), { kind: 'not-found', url, status: 404 });
  }
  throw new SourceError(t('{host} replied with error {status}.', { host: hostOf(url), status: response.status }), { kind: 'net', url, status: response.status });
}

/**
 * Fetch with an in-memory cache. Failed lookups are not cached.
 * @param {string} url
 * @param {'json'|'text'} kind
 * @param {string[]} [fallbackUrls]  tried in order if the first fails (not on 404)
 */
export function cached(url, kind, fallbackUrls = []) {
  const key = `${kind} ${url}`;
  if (!cache.has(key)) {
    const promise = (async () => {
      let lastError;
      for (const candidate of [url, ...fallbackUrls]) {
        try {
          const response = await fetchOk(candidate);
          return kind === 'json' ? await response.json() : await response.text();
        } catch (error) {
          lastError = error;
          if (error.kind === 'not-found') break;
        }
      }
      throw lastError;
    })();
    promise.catch(() => cache.delete(key));
    cache.set(key, promise);
  }
  return cache.get(key);
}

export const getJson = (url, fallbackUrls) => cached(url, 'json', fallbackUrls);
export const getText = (url, fallbackUrls) => cached(url, 'text', fallbackUrls);

/** Encode a path segment by segment (keeps the slashes). */
export function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Split a search text into lower-case words; every word must occur in a candidate. */
export function queryWords(query) {
  return String(query || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9æøå]+/).filter(Boolean);
}

/** Prepare a text for comparison with queryWords(). */
export function searchable(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

// ---------------------------------------------------------------- persistent store
//
// IndexedDB is chosen because the file lists are too large for localStorage (which
// is also shared with the autosaved design), and because the Cache API only exists on
// secure origins. All access is wrapped: if the store is blocked (private window,
// settings) or does not exist (Node), data is simply fetched from the network as before.

const DB_NAME = 'beo-sources-cache';
const DB_STORE = 'entries';

/** One day: the file lists rarely change, and "refresh" fetches them anew. */
export const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function indexedDbBackend() {
  if (typeof indexedDB === 'undefined') return null;
  let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('the store is blocked'));
      });
      opening.catch(() => { opening = null; });
    }
    return opening;
  };
  const run = async (mode, action) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const request = action(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    set: (key, record) => run('readwrite', (store) => store.put(record, key)),
    delete: (key) => run('readwrite', (store) => store.delete(key)),
  };
}

let backend;
let backendChosen = false;
const persistentStore = () => {
  if (!backendChosen) {
    backendChosen = true;
    try {
      backend = indexedDbBackend();
    } catch {
      backend = null;
    }
  }
  return backend;
};

/** Use a different store (tests), or null for none. */
export function setPersistentBackend(next) {
  backend = next;
  backendChosen = true;
  persistentMemory.clear();
}

/**
 * @typedef {Object} PersistentInfo
 * @property {('net'|'store'|'stale')} from  fetched now; read from the browser's store; or an outdated
 *                                           copy from the store, because the network did not reply
 * @property {Date|null} savedAt             when the data was fetched from the network
 * @property {boolean} stored                whether the data is in the browser's store
 * @property {string} [error]                error text in the chosen language when from is 'stale'
 */

/** @type {Map<string, {promise: Promise<any>, info: PersistentInfo}>} */
const persistentMemory = new Map();

/**
 * Fetch a value that is kept in the browser between visits.
 * @param {string} key
 * @param {() => Promise<any>} load   fetches the value from the network (must be storable as a structured clone)
 * @param {{maxAgeMs?: number}} [options]
 * @returns {Promise<any>}
 */
export function persistent(key, load, { maxAgeMs = INDEX_MAX_AGE_MS } = {}) {
  if (!persistentMemory.has(key)) {
    const entry = { promise: null, info: { from: 'net', savedAt: null, stored: false } };
    entry.promise = (async () => {
      const db = persistentStore();
      let record = null;
      if (db) {
        try {
          record = await db.get(key);
        } catch {
          record = null; // the store is blocked or broken
        }
      }
      const usable = Boolean(record) && typeof record.savedAt === 'number' && record.value !== undefined;
      if (usable && Date.now() - record.savedAt < maxAgeMs) {
        entry.info = { from: 'store', savedAt: new Date(record.savedAt), stored: true };
        return record.value;
      }
      let value;
      try {
        value = await load();
      } catch (error) {
        // Better an old list than none, e.g. when GitHub's hourly limit has been reached.
        if (!usable) throw error;
        entry.info = { from: 'stale', savedAt: new Date(record.savedAt), stored: true, error: error?.message || String(error) };
        return record.value;
      }
      const savedAt = Date.now();
      let stored = false;
      if (db) {
        try {
          await db.set(key, { savedAt, value });
          stored = true;
        } catch {
          stored = false; // e.g. the store is full; the value is still used in this session
        }
      }
      entry.info = { from: 'net', savedAt: new Date(savedAt), stored };
      return value;
    })();
    entry.promise.catch(() => {
      if (persistentMemory.get(key) === entry) persistentMemory.delete(key);
    });
    persistentMemory.set(key, entry);
  }
  return persistentMemory.get(key).promise;
}

/** Information about a value fetched with persistent(), or null if it has not been fetched in this session. */
export function persistentInfo(key) {
  return persistentMemory.get(key)?.info ?? null;
}

/** Forget a stored value, so the next persistent() fetches it from the network. */
export async function forgetPersistent(key) {
  persistentMemory.delete(key);
  const db = persistentStore();
  if (!db) return;
  try {
    await db.delete(key);
  } catch {
    // The store cannot be reached; then there is nothing to forget either.
  }
}
