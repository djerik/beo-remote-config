// Icon search (js/sources/icons.js). Run: node --test web/tests/sources/icons.test.mjs
//
// The first part uses a mocked response and needs no network. The second part is a
// smoke test against Iconify's real service; it is skipped without a network or with
// SKIP_LIVE=1. Node does not enforce CORS, so each host is asked separately with an
// Origin header and must reply with Access-Control-Allow-Origin.

import test from 'node:test';
import assert from 'node:assert/strict';

import { searchIcons, fetchIconSvg, ICON_SETS, SourceError, clearCache } from '../../js/sources/index.js';
import { getLanguage, setLanguage } from '../../js/i18n.js';

const HOSTS = ['https://api.iconify.design', 'https://api.simplesvg.com', 'https://api.unisvg.com'];

/** Replaces fetch with a function that answers via `handler` and records the URLs. */
const realFetch = globalThis.fetch;
function mockFetch(t, handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(new URL(url));
  };
  clearCache();
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });
  return calls;
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const INFO = {
  mdi: { name: 'Material Design Icons', author: { name: 'Pictogrammers' }, license: { title: 'Apache 2.0', spdx: 'Apache-2.0' } },
  lucide: { name: 'Lucide', author: { name: 'Lucide Contributors' }, license: { title: 'ISC', spdx: 'ISC' } },
  'simple-icons': { name: 'Simple Icons', author: { name: 'Simple Icons Collaborators' }, license: { title: 'CC0 1.0', spdx: 'CC0-1.0' } },
};

test('ICON_SETS: the promised kinds of sets are included, and each has a rationale and a licence', () => {
  const ids = ICON_SETS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids[0], 'mdi'); // Home Assistant's set first
  for (const s of ICON_SETS) {
    assert.ok(s.title && s.license && s.author, s.id);
    assert.ok(s.why.length > 20, `${s.id} is missing a rationale`);
    assert.ok(Number.isInteger(s.grid) && s.grid > 0, s.id);
  }
  assert.ok(ICON_SETS.some((s) => s.small && s.grid === 15)); // drawn for 15 × 15
  assert.ok(ICON_SETS.some((s) => s.id === 'pixelarticons' && s.small && s.crisp.includes(12))); // pixel art
  assert.ok(ICON_SETS.some((s) => s.stroke)); // the stroke width can be changed
  assert.ok(ICON_SETS.some((s) => s.palette)); // colour emoji
  assert.deepEqual(ICON_SETS.filter((s) => s.trademark).map((s) => s.id), ['simple-icons']);
});

test('searchIcons: one search call, only the selected sets, and the licence comes along', async (t) => {
  const calls = mockFetch(t, (url) => {
    assert.equal(url.pathname, '/search');
    return json({
      icons: ['mdi:television', 'mdi:television-box', 'mdi:television-classic-outline', 'lucide:tv', 'simple-icons:netflix',
        'fa:tv', 'mdi:Bad Name', 'no-colon'],
      total: 8,
      collections: { ...INFO, fa: { name: 'Font Awesome', license: { title: 'CC BY 4.0' } } },
    });
  });
  const hits = await searchIcons('television');
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, HOSTS[0]);
  assert.equal(url.searchParams.get('query'), 'television');
  assert.equal(url.searchParams.get('prefixes'), ICON_SETS.map((s) => s.id).join(','));
  assert.ok(Number(url.searchParams.get('limit')) >= 32);
  // No cookies and no referrer (like the other lookups).
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.referrerPolicy, 'no-referrer');

  // Sets outside the selection and invalid names are filtered out; hits are interleaved set by set.
  assert.deepEqual(hits.map((h) => `${h.set}:${h.name}`), [
    'mdi:television', 'lucide:tv', 'simple-icons:netflix', 'mdi:television-box', 'mdi:television-classic-outline',
  ]);
  const [mdi, lucide, logo] = hits;
  assert.deepEqual(mdi, {
    name: 'television',
    set: 'mdi',
    setTitle: 'Material Design Icons',
    svgUrl: 'https://api.iconify.design/mdi/television.svg',
    license: 'Apache 2.0',
    licenseClear: true,
    attribution: 'Pictogrammers: Material Design Icons, via Iconify',
    sourceUrl: 'https://icon-sets.iconify.design/mdi/television/',
    db: 'iconify',
    style: 'solid',
  });
  assert.equal(lucide.license, 'ISC');
  assert.equal(lucide.style, 'outline');
  assert.equal(hits[4].style, 'outline');
  // Logos: the file is free, but the licence is not called clear, because the logo is a trademark.
  assert.equal(logo.licenseClear, false);
  assert.match(logo.license, /^CC0 1\.0 for the file; the logo is a trademark/);

  // The same search again uses the cached response.
  await searchIcons('television');
  assert.equal(calls.length, 1);
});

test('searchIcons: one set, limit, Danish words and empty search', async (t) => {
  const calls = mockFetch(t, (url) => json({
    icons: Array.from({ length: 40 }, (_, i) => `lucide:lamp-${i}`),
    collections: {}, // without metadata the built-in table is used
    request: { query: url.searchParams.get('query') },
  }));
  // Danish words are only translated when the language is Danish.
  const language = getLanguage();
  t.after(() => setLanguage(language, { reload: false }));
  setLanguage('da', { reload: false });
  const hits = await searchIcons('  Lampe ', { set: 'lucide', limit: 5 });
  assert.equal(hits.length, 5);
  assert.equal(hits[0].license, 'ISC');
  assert.equal(hits[0].attribution, 'Lucide Contributors: Lucide, via Iconify');
  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get('query'), 'lamp'); // "lampe" is translated
  assert.equal(url.searchParams.get('prefixes'), 'lucide');
  assert.equal(url.searchParams.get('limit'), '32'); // the service's minimum limit

  await searchIcons('højttaler lys');
  assert.equal(new URL(calls[1].url).searchParams.get('query'), 'speaker light');

  // In English the words are used as written.
  setLanguage('en', { reload: false });
  await searchIcons('Lampe');
  assert.equal(new URL(calls[2].url).searchParams.get('query'), 'lampe');

  assert.deepEqual(await searchIcons('   '), []);
  assert.equal(calls.length, 3);
  await assert.rejects(searchIcons('tv', { set: 'does-not-exist' }), /Unknown icon set/);
});

test('searchIcons: fallback host on errors, and error messages', async (t) => {
  let calls = mockFetch(t, (url) => (url.origin === HOSTS[0] ? json({}, 503) : json({ icons: ['mdi:home'], collections: INFO })));
  const hits = await searchIcons('home', { set: 'mdi' });
  assert.deepEqual(calls.map((c) => new URL(c.url).origin), HOSTS.slice(0, 2));
  assert.equal(hits[0].svgUrl, 'https://api.iconify.design/mdi/home.svg');

  calls = mockFetch(t, () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(searchIcons('home'), (e) => e instanceof SourceError && e.kind === 'net' && /Could not fetch data from api\./.test(e.message));
  assert.equal(calls.length, 3); // all three hosts were tried

  mockFetch(t, () => json({ error: true }));
  await assert.rejects(searchIcons('home'), (e) => e instanceof SourceError && e.kind === 'format');

  mockFetch(t, () => new Response('', { status: 429, headers: { 'retry-after': '30' } }));
  await assert.rejects(searchIcons('home'), (e) => e instanceof SourceError && e.kind === 'rate-limit' && /Try again in 30 seconds/.test(e.message));
});

test('fetchIconSvg: returns the SVG text and rejects everything else', async (t) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path fill="currentColor" d="M0 0h24v24H0z"/></svg>';
  let calls = mockFetch(t, (url) => (url.pathname === '/mdi/television.svg' ? new Response(`${svg}\n`) : new Response('Not found', { status: 404 })));
  assert.equal(await fetchIconSvg({ set: 'mdi', name: 'television' }), svg);
  assert.equal(calls[0].url, 'https://api.iconify.design/mdi/television.svg');
  await assert.rejects(fetchIconSvg({ set: 'mdi', name: 'does-not-exist' }), (e) => e instanceof SourceError && e.kind === 'not-found'
    && /no longer exists in Material Design Icons/.test(e.message));
  // The URL is built from set and name; a hit's own svgUrl is not used, and foreign sets and odd names are rejected without a network call.
  const before = calls.length;
  await assert.rejects(fetchIconSvg({ set: 'mdi', name: '../../etc', svgUrl: 'https://example.org/x.svg' }), SourceError);
  await assert.rejects(fetchIconSvg({ set: 'fa', name: 'tv' }), SourceError);
  await assert.rejects(fetchIconSvg(null), SourceError);
  assert.equal(calls.length, before);

  calls = mockFetch(t, () => new Response('<html>maintenance</html>'));
  await assert.rejects(fetchIconSvg({ set: 'mdi', name: 'home' }), (e) => e instanceof SourceError && e.kind === 'format');
});

test('fetchIconSvg: if the main host does not answer, the image is built from the icon data from a fallback host', async (t) => {
  const body = '<path fill="currentColor" d="M0 0h15v15H0z"/>';
  let calls = mockFetch(t, (url) => {
    if (url.origin === HOSTS[0]) throw new TypeError('Failed to fetch');
    if (url.origin === HOSTS[1]) return json({}, 500);
    assert.equal(`${url.pathname}${url.search}`, '/radix-icons.json?icons=home');
    return json({ prefix: 'radix-icons', width: 15, height: 15, aliases: {}, icons: { home: { body } } });
  });
  assert.equal(await fetchIconSvg({ set: 'radix-icons', name: 'home' }),
    `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 15 15">${body}</svg>`);
  assert.deepEqual(calls.map((c) => new URL(c.url).origin), HOSTS);

  // The icon's own dimensions take precedence over the set's, and an alias without flipping follows its parent.
  mockFetch(t, (url) => (url.origin === HOSTS[0] ? json({}, 502) : json({
    width: 24, height: 24, aliases: { tv: { parent: 'television' } }, icons: { television: { body, width: 20, left: 2 } },
  })));
  assert.match(await fetchIconSvg({ set: 'mdi', name: 'tv' }), /viewBox="2 0 20 24"/);

  // If the fallback hosts fail too, the user gets the main host's error.
  calls = mockFetch(t, (url) => (url.origin === HOSTS[0] ? json({}, 503) : json({ icons: {}, not_found: ['home'] })));
  await assert.rejects(fetchIconSvg({ set: 'mdi', name: 'home' }), (e) => e instanceof SourceError && e.status === 503
    && /api\.iconify\.design replied with error 503/.test(e.message));
});

// ---------------------------------------------------------------------------
// Smoke test against the real service
// ---------------------------------------------------------------------------

async function isOnline() {
  if (process.env.SKIP_LIVE) return false;
  try {
    const response = await fetch(`${HOSTS[0]}/version`);
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}
const online = await isOnline();
const skip = online ? false : 'no network connection (or SKIP_LIVE set)';
const ORIGIN = 'https://example.org';

test('live: search and SVG can be read from a foreign page (CORS) on the main host', { skip }, async () => {
  for (const path of ['/search?query=tv&limit=32&prefixes=mdi', '/mdi/television.svg', '/collections?prefixes=mdi']) {
    const response = await fetch(`${HOSTS[0]}${path}`, { headers: { Origin: ORIGIN } });
    await response.arrayBuffer();
    assert.ok(response.ok, `${path} replied ${response.status}`);
    assert.equal(response.headers.get('access-control-allow-origin'), '*', path);
  }
});

test('live: the fallback hosts answer search and icon data with CORS, and the data gives the same SVG', { skip }, async (t) => {
  const main = await (await fetch(`${HOSTS[0]}/mdi/television.svg`)).text();
  for (const host of HOSTS.slice(1)) {
    for (const path of ['/search?query=tv&limit=32&prefixes=mdi', '/mdi.json?icons=television']) {
      let response;
      try {
        response = await fetch(`${host}${path}`, { headers: { Origin: ORIGIN } });
      } catch (error) {
        t.diagnostic(`${host} could not be reached: ${error.message}`);
        continue;
      }
      await response.arrayBuffer();
      assert.ok(response.ok, `${host}${path} replied ${response.status}`);
      assert.equal(response.headers.get('access-control-allow-origin'), '*', host);
    }
  }
  // Force the fallback path: the main host "does not answer", the rest go to the real hosts.
  mockFetch(t, (url) => {
    if (url.origin === HOSTS[0]) throw new TypeError('Failed to fetch');
    return realFetch(url);
  });
  assert.equal(await fetchIconSvg({ set: 'mdi', name: 'television' }), main.trim());
});

test('live: the selected sets exist, and their licence and grid are as in ICON_SETS', { skip }, async () => {
  const response = await fetch(`${HOSTS[0]}/collections?prefixes=${ICON_SETS.map((s) => s.id).join(',')}`);
  const live = await response.json();
  for (const s of ICON_SETS) {
    const info = live[s.id];
    assert.ok(info, `${s.id} no longer exists at Iconify`);
    assert.equal(info.license.title, s.license, `${s.id}: the licence has changed`);
    assert.equal(info.name, s.title, s.id);
    assert.equal(Boolean(info.palette), s.palette, `${s.id}: palette`);
  }
});

test('live: searchIcons finds icons in several sets, and fetchIconSvg fetches them', { skip }, async () => {
  clearCache();
  const hits = await searchIcons('tv', { limit: 40 });
  assert.ok(hits.length >= 10, `only ${hits.length} hits`);
  const sets = new Set(hits.map((h) => h.set));
  assert.ok(sets.size >= 4, `only the sets ${[...sets]}`);
  for (const h of hits) {
    assert.ok(ICON_SETS.some((s) => s.id === h.set));
    assert.ok(h.license && h.attribution && h.sourceUrl.startsWith('https://icon-sets.iconify.design/'));
    assert.equal(h.licenseClear, h.set !== 'simple-icons');
  }
  const mdi = await searchIcons('television', { set: 'mdi', limit: 10 });
  const tv = mdi.find((h) => h.name === 'television');
  assert.ok(tv, `mdi:television missing among ${mdi.map((h) => h.name)}`);
  assert.equal(tv.license, 'Apache 2.0');
  const svg = await fetchIconSvg(tv);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"/);
  assert.match(svg, /currentColor/);

  // The grid in ICON_SETS matches the real files' viewBox (it controls scaling in the editor).
  for (const [setId, name] of [['radix-icons', 'home'], ['teenyicons', 'tv-outline'], ['pixelarticons', 'tv'], ['ph', 'television'], ['lucide', 'tv']]) {
    const text = await fetchIconSvg({ set: setId, name });
    const box = /viewBox="0 0 (\d+) (\d+)"/.exec(text);
    assert.ok(box, `${setId}:${name}`);
    assert.equal(Number(box[2]), ICON_SETS.find((s) => s.id === setId).grid, `${setId}: grid`);
  }
  // Pixelarticons is pixel art: only integers in the path (no curves with decimals).
  // The dots are 2 units, but can be offset by one unit, so the editor tries
  // offsets itself when it draws the icon.
  const pixel = await fetchIconSvg({ set: 'pixelarticons', name: 'tv' });
  const numbers = (/ d="([^"]+)"/.exec(pixel)[1].match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  assert.ok(numbers.length > 10 && numbers.every((n) => Number.isInteger(n)), 'pixelarticons:tv has decimals');
  // Stroke sets: the stroke is an attribute, so the width can be changed.
  assert.match(await fetchIconSvg({ set: 'lucide', name: 'tv' }), /stroke-width="2"/);
});

test('live: a missing icon gives a not-found error', { skip }, async () => {
  await assert.rejects(fetchIconSvg({ set: 'mdi', name: 'this-icon-does-not-exist-xyz' }), (e) => e instanceof SourceError && e.kind === 'not-found');
  assert.deepEqual(await searchIcons('zzzqqqxxyy', { set: 'mdi' }), []);
});

test('fetchIconSvgs: one call per set, and icons without data are left out', async (t) => {
  const { fetchIconSvgs } = await import('../../js/sources/index.js');
  const calls = mockFetch(t, (url) => {
    const names = url.searchParams.get('icons').split(',');
    if (url.pathname === '/lucide.json') return json({}, 500);
    return json({
      width: 24, height: 24, aliases: { flipped: { parent: 'home', hFlip: true } },
      icons: Object.fromEntries(names.filter((n) => n !== 'missing' && n !== 'flipped').map((n) => [n, { body: `<path d="${n}"/>` }])),
    });
  });
  const hits = [
    { set: 'mdi', name: 'home' }, { set: 'mdi', name: 'missing' }, { set: 'mdi', name: 'flipped' }, { set: 'mdi', name: 'home' },
    { set: 'lucide', name: 'tv' }, { set: 'fa', name: 'tv' }, { set: 'mdi', name: 'Bad Name' },
    ...Array.from({ length: 30 }, (_, i) => ({ set: 'tabler', name: `device-television-variant-${i}` })),
  ];
  const map = await fetchIconSvgs(hits);
  assert.equal(map.get('mdi:home'), '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path d="home"/></svg>');
  assert.ok(!map.has('mdi:missing') && !map.has('mdi:flipped') && !map.has('lucide:tv') && !map.has('fa:tv'));
  assert.equal([...map.keys()].filter((k) => k.startsWith('tabler:')).length, 30);
  const first = calls.filter((c) => new URL(c.url).origin === HOSTS[0]).map((c) => new URL(c.url));
  assert.deepEqual(first.map((u) => u.pathname).sort(), ['/lucide.json', '/mdi.json', '/tabler.json', '/tabler.json']);
  assert.equal(first.find((u) => u.pathname === '/mdi.json').searchParams.get('icons'), 'home,missing,flipped');
  assert.ok(first.every((u) => u.search.length < 520));
});

test('live: fetchIconSvgs gives the same SVG as fetchIconSvg', { skip }, async () => {
  const { fetchIconSvgs } = await import('../../js/sources/index.js');
  clearCache();
  const wanted = [{ set: 'mdi', name: 'television' }, { set: 'teenyicons', name: 'tv-outline' }, { set: 'noto', name: 'television' }];
  const map = await fetchIconSvgs(wanted);
  for (const hit of wanted) assert.equal(map.get(`${hit.set}:${hit.name}`), await fetchIconSvg(hit), `${hit.set}:${hit.name}`);
});
