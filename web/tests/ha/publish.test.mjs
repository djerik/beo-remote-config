// Sending "Beo5 buttons" to a simulated Home Assistant (fake-ha.mjs):
// the REST route /api/config/automation/config/<id>, reloading and reading back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { makeAction } from '../../js/ha/actions.js';
import { MANAGED_MARKER, buildAutomation } from '../../js/ha/automation.js';
import { AutomationApi, PublishError, publishAutomation } from '../../js/ha/config-api.js';
import { allocateTrigger } from '../../js/ha/triggers.js';
import { HaConnection } from '../../js/ha/ws-client.js';
import { startFakeHa } from './fake-ha.mjs';

function design() {
  const d = createDesign('Test');
  const zone = createZone('Stue');
  const source = createSource('HA', 'other');
  const button = createButton('Loft');
  source.buttons.push(button);
  zone.sources.push(source);
  d.zones.push(zone);
  button.events.short.push(allocateTrigger(d, 'Loft', { entity: 'light.stue', action: makeAction({ actionId: 'light.toggle', entityId: 'light.stue' }) }));
  return d;
}

async function setup(options = {}) {
  const fake = await startFakeHa(options);
  const connection = new HaConnection({ url: fake.url, token: options.clientToken ?? 'test-token', timeoutMs: 2000, pageProtocol: 'http:', probe: async () => true });
  await connection.connect();
  const api = new AutomationApi({ url: fake.url, token: options.clientToken ?? 'test-token', pageOrigin: 'http://localhost:8000' });
  return { fake, connection, api, done: async () => { connection.close(); await fake.close(); } };
}

async function failsWith(promise, kind) {
  const error = await promise.then(() => null, (e) => e);
  assert.ok(error instanceof PublishError, `expected PublishError, got ${error}`);
  assert.equal(error.kind, kind, error.message);
  return error;
}

test('new automation: saved, reloaded and read back', async () => {
  const { fake, connection, api, done } = await setup();
  try {
    const { config } = buildAutomation(design());
    const steps = [];
    const result = await publishAutomation({ connection, api, config, confirmReplace: async () => assert.fail('nothing to replace'), onStep: (s) => steps.push(s) });
    assert.equal(result.replaced, 'none');
    assert.equal(result.identical, true);
    assert.equal(result.entityId, 'automation.beo5_buttons');
    assert.deepEqual(steps, ['admin', 'read', 'write', 'reload', 'verify']);
    assert.equal(fake.automations.length, 1);
    assert.equal(fake.automations[0].id, 'beo5_remote_buttons');
    const post = fake.http.find((r) => r.method === 'POST');
    assert.equal(post.path, '/api/config/automation/config/beo5_remote_buttons');
    assert.equal(post.authorization, 'Bearer test-token');
    assert.deepEqual(JSON.parse(post.body), config);
    // Again: now it is our own, and nobody is asked.
    const again = await publishAutomation({ connection, api, config, confirmReplace: async () => assert.fail('must not ask') });
    assert.equal(again.replaced, 'own');
    // The loaded automation was found over WebSocket; the REST route was only read the first time.
    assert.equal(fake.http.filter((r) => r.method === 'GET').length, 1);
  } finally {
    await done();
  }
});

test('other automations are not touched; a foreign one with the same id is replaced only after consent', async () => {
  const foreign = { id: 'beo5_remote_buttons', alias: 'Min egen', description: 'Skrevet i hånden', triggers: [{ trigger: 'event', event_type: 'x' }], actions: [] };
  const other = { id: 'noget_andet', alias: 'Andet', triggers: [{ trigger: 'event', event_type: 'y' }], actions: [] };
  const { fake, connection, api, done } = await setup({ automations: [other, foreign] });
  try {
    const { config } = buildAutomation(design());
    let asked = null;
    await failsWith(publishAutomation({ connection, api, config, confirmReplace: async (existing) => { asked = existing; return false; } }), 'cancelled');
    assert.equal(asked.alias, 'Min egen');
    assert.equal(fake.automations[1].alias, 'Min egen', 'unchanged after no');
    assert.ok(!fake.http.some((r) => r.method === 'POST'));
    const result = await publishAutomation({ connection, api, config, confirmReplace: async () => true });
    assert.equal(result.replaced, 'foreign');
    assert.ok(fake.automations[1].description.includes(MANAGED_MARKER));
    assert.deepEqual(fake.automations[0], other, 'the other automation is untouched');
  } finally {
    await done();
  }
});

test('not an administrator: detected over WebSocket before the REST route is called', async () => {
  const { fake, connection, api, done } = await setup({ admin: false });
  try {
    const error = await failsWith(publishAutomation({ connection, api, config: buildAutomation(design()).config, confirmReplace: async () => true }), 'not-admin');
    assert.match(error.message, /administrator/);
    assert.equal(fake.http.length, 0, 'no 401, which Home Assistant would count as a failed login');
    // And the REST route itself answers 401.
    await failsWith(api.get('beo5_remote_buttons'), 'not-admin');
  } finally {
    await done();
  }
});

test('the route is missing (the "config" integration not loaded) and validation errors', async () => {
  const { connection, api, done } = await setup({ configRoute: false });
  try {
    const error = await failsWith(publishAutomation({ connection, api, config: buildAutomation(design()).config, confirmReplace: async () => true }), 'no-route');
    assert.match(error.message, /default_config/);
  } finally {
    await done();
  }
  const second = await setup();
  try {
    const error = await failsWith(second.api.save('beo5_remote_buttons', { alias: 'tom', triggers: [], actions: [] }), 'invalid');
    assert.match(error.message, /Message malformed/);
  } finally {
    await second.done();
  }
});

test('saved but not loaded (automations.yaml not included)', async () => {
  const { fake, connection, api, done } = await setup({ loadAutomations: false });
  try {
    const error = await failsWith(publishAutomation({ connection, api, config: buildAutomation(design()).config, confirmReplace: async () => true, waitMs: 1200 }), 'not-loaded');
    assert.match(error.message, /automation: !include automations.yaml/);
    assert.ok(fake.calls.some((c) => c.domain === 'automation' && c.service === 'reload'), 'requests a reload itself, once');
  } finally {
    await done();
  }
});

test('a network error in fetch (CORS in the browser) is explained with the page origin', async () => {
  const api = new AutomationApi({ url: 'http://ha.local:8123', token: 'x', pageOrigin: 'http://localhost:8000', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  const error = await failsWith(api.get('beo5_remote_buttons'), 'cors');
  assert.match(error.message, /http:\/\/localhost:8000/);
  assert.match(error.message, /CORS/);
});

test('the simulator\'s CORS: the preflight is answered only for allowed origins', async () => {
  const fake = await startFakeHa({ cors: ['http://localhost:8000'] });
  try {
    const ask = (origin) => fetch(`${fake.url}/api/config/automation/config/x`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    const yes = await ask('http://localhost:8000');
    assert.equal(yes.headers.get('access-control-allow-origin'), 'http://localhost:8000');
    assert.match(yes.headers.get('access-control-allow-headers'), /authorization/);
    const no = await ask('http://evil.example');
    assert.equal(no.headers.get('access-control-allow-origin'), null);
  } finally {
    await fake.close();
  }
});
