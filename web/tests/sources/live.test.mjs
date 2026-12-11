// Smoke test against the real services. Skipped without a network connection or
// with the environment variable SKIP_LIVE=1. Run: node --test web/tests/sources/live.test.mjs
//
// The test uses 2 of GitHub's 60 anonymous API calls per hour (the file lists for
// Flipper-IRDB and tv-logos). If the limit is reached, the affected tests are skipped.
//
// Node does not enforce CORS, so cross-site access is checked separately:
// each host is asked with an Origin header, and the response must carry
// Access-Control-Allow-Origin.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  searchIrDevices, loadIrDevice, searchChannelLogos, searchProductImages, fetchImageBlob, toTimings, SourceError,
} from '../../js/sources/index.js';

const ORIGIN = 'https://example.org';

async function isOnline() {
  if (process.env.SKIP_LIVE) return false;
  try {
    const response = await fetch('https://cdn.jsdelivr.net/gh/probonopd/irdb@master/codes/index', { method: 'HEAD' });
    return response.ok;
  } catch {
    return false;
  }
}
const online = await isOnline();
const skip = online ? false : 'no network connection (or SKIP_LIVE set)';

/** Check that a URL can be read from a foreign page in a browser. */
async function assertCors(url, t) {
  let response = await fetch(url, { headers: { Origin: ORIGIN } });
  await response.arrayBuffer();
  if (response.status === 429) {
    // Wikimedia throttles bursts of anonymous requests; wait as the response asks and try once more.
    const wait = Math.min(Number(response.headers.get('retry-after')) || 5, 15);
    await new Promise((resolve) => { setTimeout(resolve, (wait + 1) * 1000); });
    response = await fetch(url, { headers: { Origin: ORIGIN } });
    await response.arrayBuffer();
    if (response.status === 429 && t) return t.skip(`${new URL(url).host} is temporarily rejecting too many requests`);
  }
  assert.ok(response.ok, `${url} replied ${response.status}`);
  const allow = response.headers.get('access-control-allow-origin');
  assert.ok(allow === '*' || allow === ORIGIN, `${new URL(url).host} does not send Access-Control-Allow-Origin (got ${allow})`);
}

/** Skip instead of failing when GitHub's hourly limit is reached. */
async function unlessRateLimited(t, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SourceError && error.kind === 'rate-limit') {
      t.skip(error.message);
      return undefined;
    }
    throw error;
  }
}

test('CORS: all hosts the lookups use can be read from a browser', { skip }, async (t) => {
  const urls = [
    'https://cdn.jsdelivr.net/gh/probonopd/irdb@master/codes/index',
    'https://raw.githubusercontent.com/probonopd/irdb/master/codes/index',
    'https://cdn.jsdelivr.net/gh/probonopd/irdb@master/codes/Samsung/TV/7,7.csv',
    'https://api.github.com/rate_limit', // same CORS setup as the tree API, but does not count towards the limit
    'https://raw.githubusercontent.com/Lucaslhm/Flipper-IRDB/main/TVs/Samsung/Samsung.ir',
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&meta=siteinfo',
    'https://all.api.radio-browser.info/json/stations/search?name=dr&limit=1',
  ];
  for (const url of urls) await t.test(new URL(url).host + new URL(url).pathname.slice(0, 40), (st) => assertCors(url, st));
});

test('irdb: searching for a common brand gives devices', { skip }, async () => {
  const hits = await searchIrDevices('samsung', { provider: 'irdb' });
  assert.ok(hits.length >= 20, `got ${hits.length}`);
  const tv = await searchIrDevices('samsung tv', { provider: 'irdb' });
  assert.ok(tv.some((h) => h.ref === 'irdb:Samsung/TV/7,7.csv'));
  for (const hit of hits) {
    assert.equal(hit.provider, 'irdb');
    assert.match(hit.brand, /samsung/i);
    assert.ok(hit.label && hit.category && hit.ref.startsWith('irdb:'));
  }
});

test('irdb: a device loads with functions and codes', { skip }, async () => {
  const device = await loadIrDevice('irdb:Samsung/TV/7,7.csv');
  assert.equal(device.ref, 'irdb:Samsung/TV/7,7.csv');
  assert.ok(device.functions.length > 20, `got ${device.functions.length}`);
  const power = device.functions.find((f) => /^power$/i.test(f.name));
  assert.ok(power, 'POWER is missing');
  assert.equal(power.code.type, 'nec');
  assert.equal(power.exact, true);
  assert.equal(power.code.origin.db, 'irdb');
  assert.match(power.code.origin.attribution, /irdb by Simon Peter/);
  assert.match(power.protocolLabel, /^NECx2 7\.7:2$/);
  for (const fn of device.functions) assert.ok(toTimings(fn.code).length > 10);
});

test('irdb: a Sony device gives raw codes, and unknown protocols are reported separately', { skip }, async () => {
  const hits = await searchIrDevices('sony tv', { provider: 'irdb' });
  const device = await loadIrDevice(hits[0]);
  assert.ok(device.functions.length > 0);
  assert.ok(Array.isArray(device.unsupported));
});

test('Flipper-IRDB: search and loading', { skip }, async (t) => {
  await unlessRateLimited(t, async () => {
    const hits = await searchIrDevices('samsung', { provider: 'flipper-irdb' });
    assert.ok(hits.length >= 5, `got ${hits.length}`);
    assert.ok(hits.every((h) => h.provider === 'flipper-irdb' && h.ref.startsWith('flipper-irdb:')));
    assert.ok(!hits.some((h) => h.ref.includes('_Converted_/CSV')), 'the irdb copies must be excluded');
    const tv = hits.find((h) => h.ref === 'flipper-irdb:TVs/Samsung/Samsung.ir') || hits[0];
    const device = await loadIrDevice(tv.ref);
    assert.ok(device.functions.length >= 5);
    assert.equal(device.functions[0].code.origin.license, 'CC0-1.0');
  });
});

test('Flipper-IRDB: a file with raw recordings loads unchanged', { skip }, async () => {
  const device = await loadIrDevice('flipper-irdb:Cable_Boxes/DIRECTV/Direct_TV_RC65.ir');
  const rawFn = device.functions.find((f) => f.code.type === 'raw');
  assert.ok(rawFn);
  assert.equal(rawFn.exact, true);
  assert.equal(rawFn.code.timings.length % 2, 1);
  assert.ok(rawFn.code.gap > 0);
});

test('search in all databases at once', { skip }, async () => {
  const hits = await searchIrDevices('panasonic');
  assert.ok(hits.some((h) => h.provider === 'irdb'));
  assert.ok(Array.isArray(hits.warnings));
  // The Flipper part may be missing if GitHub's limit is reached; then it is in warnings.
  assert.ok(hits.some((h) => h.provider === 'flipper-irdb') || hits.warnings.length === 1);
});

test('channel logos: search gives results, and the images can be read', { skip }, async (t) => {
  const hits = await searchChannelLogos('dr1', { country: 'dk' });
  assert.ok(hits.length > 0, 'no logos found');
  for (const hit of hits) {
    for (const key of ['name', 'thumbUrl', 'imageUrl', 'license', 'attribution', 'sourceUrl', 'db']) {
      assert.equal(typeof hit[key], 'string', key);
      assert.ok(hit[key], key);
    }
    assert.equal(typeof hit.licenseClear, 'boolean');
  }
  const byDb = Object.groupBy(hits, (h) => h.db);
  t.diagnostic(`sources: ${Object.entries(byDb).map(([k, v]) => `${k} ${v.length}`).join(', ')}; warnings: ${hits.warnings.join(' | ') || 'none'}`);
  for (const db of ['tv-logos', 'wikimedia-commons']) {
    const hit = (byDb[db] || [])[0];
    if (!hit) continue; // tv-logos may be missing when GitHub's hourly limit is hit
    await assertCors(hit.imageUrl);
    const blob = await fetchImageBlob(hit.imageUrl);
    assert.match(blob.type, /^image\//);
    assert.ok(blob.size > 200);
  }
  assert.ok(byDb['wikimedia-commons'] || byDb['tv-logos']);
  for (const hit of byDb['tv-logos'] || []) assert.equal(hit.licenseClear, false);
});

test('product images: search gives results with a licence, and the images can be read', { skip }, async (t) => {
  let hits;
  try {
    hits = await searchProductImages('Beovision');
  } catch (error) {
    // Wikimedia may temporarily reject bursts of anonymous requests (HTTP 429).
    if (error instanceof SourceError && /429|the limit/.test(error.message)) return t.skip(error.message);
    throw error;
  }
  assert.ok(hits.length >= 3, `got ${hits.length}`);
  const clear = hits.filter((h) => h.licenseClear);
  assert.ok(clear.length > 0);
  for (const hit of hits) {
    assert.equal(hit.db, 'wikimedia-commons');
    assert.match(hit.sourceUrl, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    assert.ok(!/utm_/.test(hit.imageUrl), 'tracking parameters must be removed');
  }
  await assertCors(clear[0].imageUrl);
  await assertCors(clear[0].thumbUrl);
  const blob = await fetchImageBlob(clear[0].imageUrl);
  assert.match(blob.type, /^image\//);
});

test('fetchImageBlob: a rejected cross-site read gives a clear error', async () => {
  // In a browser, fetch throws a TypeError without details when CORS rejects.
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    await assert.rejects(
      fetchImageBlob('https://www.dr.dk/favicon.ico'),
      (error) => error instanceof SourceError && error.kind === 'cors'
        && /www\.dr\.dk/.test(error.message) && /CORS/.test(error.message) && /load it as a file/.test(error.message));
  } finally {
    globalThis.fetch = original;
  }
});

test('GitHub\'s hourly limit gives an error with a time', async () => {
  const original = globalThis.fetch;
  const reset = Math.floor(Date.now() / 1000) + 1800;
  globalThis.fetch = async () => new Response('{}', {
    status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
  });
  try {
    const { getJson } = await import('../../js/sources/net.js');
    await assert.rejects(
      getJson('https://api.github.com/repos/x/y/git/trees/main?recursive=1&test=1'),
      (error) => error.kind === 'rate-limit' && /limit for anonymous requests/.test(error.message)
        && error.retryAt instanceof Date && /Try again after /.test(error.message));
  } finally {
    globalThis.fetch = original;
  }
});
