// The persistent store for the file lists (net.js: persistent()). Node has no
// IndexedDB, so an in-memory store is used here; the real store is tested in
// the browser.

import test from 'node:test';
import assert from 'node:assert/strict';

import { INDEX_MAX_AGE_MS, clearCache, forgetPersistent, persistent, persistentInfo, setPersistentBackend } from '../../js/sources/net.js';
import { INDEXES, indexInfo, refreshIndex } from '../../js/sources/index.js';

function memoryBackend() {
  const map = new Map();
  return {
    map,
    calls: { get: 0, set: 0, delete: 0 },
    async get(key) { this.calls.get += 1; return structuredClone(map.get(key)); },
    async set(key, record) { this.calls.set += 1; map.set(key, structuredClone(record)); },
    async delete(key) { this.calls.delete += 1; map.delete(key); },
  };
}

function counter(value) {
  const load = async () => {
    load.calls += 1;
    if (load.fail) throw new Error(load.fail);
    return typeof value === 'function' ? value() : value;
  };
  load.calls = 0;
  load.fail = null;
  return load;
}

test.afterEach(() => setPersistentBackend(null));

test('without a store (Node, blocked storage): fetched from the network and kept for the session', async () => {
  setPersistentBackend(null);
  const load = counter(['a', 'b']);
  assert.deepEqual(await persistent('k', load), ['a', 'b']);
  assert.deepEqual(await persistent('k', load), ['a', 'b']);
  assert.equal(load.calls, 1);
  const info = persistentInfo('k');
  assert.equal(info.from, 'net');
  assert.equal(info.stored, false);
  assert.ok(info.savedAt instanceof Date);
  assert.equal(persistentInfo('unknown'), null);
});

test('with a store: saved the first time and read from there in the next session', async () => {
  const db = memoryBackend();
  setPersistentBackend(db);
  const load = counter(['a']);
  assert.deepEqual(await persistent('k', load), ['a']);
  assert.equal(persistentInfo('k').stored, true);
  assert.equal(db.map.get('k').value[0], 'a');

  // New "session": memory is empty, the store is the same.
  clearCache();
  assert.deepEqual(await persistent('k', load), ['a']);
  assert.equal(load.calls, 1, 'no new fetch');
  assert.equal(persistentInfo('k').from, 'store');
});

test('an outdated copy is fetched again; if the network does not answer, the old one is used', async () => {
  const db = memoryBackend();
  setPersistentBackend(db);
  db.map.set('k', { savedAt: Date.now() - INDEX_MAX_AGE_MS - 1000, value: ['old'] });
  const load = counter(['new']);
  assert.deepEqual(await persistent('k', load), ['new']);
  assert.equal(persistentInfo('k').from, 'net');
  assert.deepEqual(db.map.get('k').value, ['new']);

  clearCache();
  db.map.set('k', { savedAt: Date.now() - INDEX_MAX_AGE_MS - 1000, value: ['old'] });
  load.fail = 'api.github.com has reached the limit';
  assert.deepEqual(await persistent('k', load), ['old']);
  const info = persistentInfo('k');
  assert.equal(info.from, 'stale');
  assert.match(info.error, /the limit/);
  assert.deepEqual(db.map.get('k').value, ['old'], 'the old copy is not overwritten by an error');
});

test('errors without a stored copy are rethrown and not remembered', async () => {
  setPersistentBackend(memoryBackend());
  const load = counter(['x']);
  load.fail = 'no connection';
  await assert.rejects(persistent('k', load), /no connection/);
  assert.equal(persistentInfo('k'), null);
  load.fail = null;
  assert.deepEqual(await persistent('k', load), ['x']);
  assert.equal(load.calls, 2);
});

test('a store that throws does not break the lookup', async () => {
  setPersistentBackend({
    get: async () => { throw new Error('SecurityError'); },
    set: async () => { throw new Error('QuotaExceededError'); },
    delete: async () => { throw new Error('SecurityError'); },
  });
  const load = counter(['a']);
  assert.deepEqual(await persistent('k', load), ['a']);
  assert.deepEqual(persistentInfo('k').stored, false);
  await assert.doesNotReject(forgetPersistent('k'));
});

test('forgetPersistent ("refresh") removes the copy, so it is fetched again', async () => {
  const db = memoryBackend();
  setPersistentBackend(db);
  let n = 0;
  const load = counter(() => [`version ${(n += 1)}`]);
  assert.deepEqual(await persistent('k', load), ['version 1']);
  await forgetPersistent('k');
  assert.equal(db.map.has('k'), false);
  assert.deepEqual(await persistent('k', load), ['version 2']);
  assert.deepEqual(db.map.get('k').value, ['version 2']);
});

test('corrupt records in the store are ignored', async () => {
  const db = memoryBackend();
  setPersistentBackend(db);
  db.map.set('k', { savedAt: 'yesterday', value: ['x'] });
  const load = counter(['fresh']);
  assert.deepEqual(await persistent('k', load), ['fresh']);
  clearCache();
  db.map.set('k', 'not a record');
  assert.deepEqual(await persistent('k', load), ['fresh']);
  assert.equal(load.calls, 2);
});

test('indexInfo and refreshIndex know the two file lists', async () => {
  assert.deepEqual(INDEXES.map((x) => x.id), ['flipper-irdb', 'tv-logos']);
  assert.equal(indexInfo('flipper-irdb'), null, 'not fetched in this session');
  assert.equal(indexInfo('tv-logos'), null);
  assert.throws(() => indexInfo('other'), /Unknown file list/);
  assert.throws(() => refreshIndex('other'), /Unknown file list/);
});

test('the Flipper-IRDB file list is stored as paths and reused without a new API call', async () => {
  const db = memoryBackend();
  setPersistentBackend(db);
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /api\.github\.com\/repos\/Lucaslhm\/Flipper-IRDB\/git\/trees/);
    const tree = [
      { type: 'blob', path: 'TVs/Samsung/Samsung_TV.ir' },
      { type: 'blob', path: 'TVs/LG/LG_OLED.ir' },
      { type: 'blob', path: '_Converted_/CSV/S/Samsung/x.ir' },
      { type: 'blob', path: 'README.md' },
      { type: 'tree', path: 'TVs' },
    ];
    return new Response(JSON.stringify({ tree }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const { searchIrDevices } = await import('../../js/sources/index.js');
    const hits = await searchIrDevices('samsung', { provider: 'flipper-irdb' });
    assert.deepEqual(hits.map((h) => h.ref), ['flipper-irdb:TVs/Samsung/Samsung_TV.ir']);
    assert.equal(calls, 1);
    assert.deepEqual(db.map.get('flipper-irdb-index-v1').value, ['TVs/Samsung/Samsung_TV.ir', 'TVs/LG/LG_OLED.ir']);
    assert.equal(indexInfo('flipper-irdb').from, 'net');
    assert.equal(indexInfo('flipper-irdb').stored, true);

    await searchIrDevices('lg', { provider: 'flipper-irdb' });
    assert.equal(calls, 1, 'same session: no new call');

    assert.equal(await refreshIndex('flipper-irdb'), 2);
    assert.equal(calls, 2, '"refresh" fetches the list again');
  } finally {
    globalThis.fetch = realFetch;
  }
});
