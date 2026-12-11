// The WebSocket client against a simulated Home Assistant (fake-ha.mjs) that
// follows the documented flow. Node 22+ has WebSocket built in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HaConnection, HaError, isMixedContent, parseBaseUrl, websocketUrl } from '../../js/ha/ws-client.js';
import { blasterCall, findBlasters } from '../../js/ha/blaster.js';
import { makeTriggerCode } from '../../js/ha/triggers.js';
import { fromBase64, broadlinkToTimings } from '../../js/ha/broadlink.js';
import { FAKE_AREAS, FAKE_ENTITIES, FAKE_STATES, startFakeHa } from './fake-ha.mjs';

const connectTo = (fake, extra = {}) => new HaConnection({ url: fake.url, token: 'test-token', timeoutMs: 2000, pageProtocol: 'http:', probe: async () => true, ...extra });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function rejects(promise, kind) {
  const error = await promise.then(() => null, (e) => e);
  assert.ok(error instanceof HaError, `expected HaError, got ${error}`);
  assert.equal(error.kind, kind, error.message);
  assert.ok(error.message.length > 20, 'the error has an explanation');
  return error;
}

test('addresses: scheme is added, path is removed, the ws address is formed', () => {
  assert.equal(parseBaseUrl('homeassistant.local:8123').href, 'http://homeassistant.local:8123/');
  assert.equal(parseBaseUrl(' https://ha.example.org/lovelace/0?x=1#y ').href, 'https://ha.example.org/');
  assert.equal(websocketUrl('http://192.168.1.10:8123/'), 'ws://192.168.1.10:8123/api/websocket');
  assert.equal(websocketUrl('https://ha.example.org'), 'wss://ha.example.org/api/websocket');
  assert.equal(websocketUrl('wss://ha.example.org/api/websocket'), 'wss://ha.example.org/api/websocket');
  assert.equal(parseBaseUrl('http://user:pass@ha.local:8123').href, 'http://ha.local:8123/', 'user name and password in the address are removed');
  for (const bad of ['', '   ', 'ftp://ha.local', 'http://', 'not an address']) assert.throws(() => parseBaseUrl(bad), (e) => e instanceof HaError && e.kind === 'bad-url', bad);
});

test('mixed content: an HTTPS page to an http address is refused, except to this computer', () => {
  assert.equal(isMixedContent('http://homeassistant.local:8123', 'https:'), true);
  assert.equal(isMixedContent('http://192.168.1.10:8123', 'https:'), true);
  assert.equal(isMixedContent('https://ha.example.org', 'https:'), false);
  assert.equal(isMixedContent('http://homeassistant.local:8123', 'http:'), false);
  assert.equal(isMixedContent('http://localhost:8123', 'https:'), false);
  assert.equal(isMixedContent('http://127.0.0.1:8123', 'https:'), false);
});

test('mixed content is explained without any connection being attempted', async () => {
  let constructed = 0;
  class NeverSocket { constructor() { constructed += 1; } }
  const connection = new HaConnection({ url: 'http://homeassistant.local:8123', token: 'x', pageProtocol: 'https:', WebSocketImpl: NeverSocket });
  const error = await rejects(connection.connect(), 'mixed-content');
  assert.match(error.message, /HTTPS/);
  assert.match(error.message, /https address/);
  assert.equal(constructed, 0);
});

test('a browser that throws SecurityError gives the same explanation', async () => {
  class Throwing { constructor() { const e = new Error('insecure'); e.name = 'SecurityError'; throw e; } }
  await rejects(new HaConnection({ url: 'http://ha.local:8123', token: 'x', pageProtocol: 'http:', WebSocketImpl: Throwing }).connect(), 'mixed-content');
});

test('handshake: auth_required → auth → auth_ok', async () => {
  const fake = await startFakeHa();
  try {
    const connection = connectTo(fake);
    const info = await connection.connect();
    assert.equal(info.haVersion, '2026.11.0');
    assert.equal(connection.ready, true);
    // The first message from the client is auth with the token and without an id.
    assert.deepEqual(fake.received[0], { type: 'auth', access_token: 'test-token' });
    connection.close();
  } finally {
    await fake.close();
  }
});

test('wrong token: auth_invalid is explained as a rejected access token', async () => {
  const fake = await startFakeHa();
  try {
    const error = await rejects(connectTo(fake, { token: 'wrong' }).connect(), 'auth-invalid');
    assert.match(error.message, /Invalid access token or password/);
    await rejects(connectTo(fake, { token: '  ' }).connect(), 'auth-invalid');
  } finally {
    await fake.close();
  }
});

test('nobody at the address: "no answer" when the host does not answer HTTP either', async () => {
  const fake = await startFakeHa();
  const url = fake.url;
  await fake.close(); // the port is now closed
  const error = await rejects(new HaConnection({ url, token: 'x', timeoutMs: 3000, pageProtocol: 'http:', probe: async () => false }).connect(), 'unreachable');
  assert.match(error.message, /8123/);
});

test('the host answers HTTP but refuses WebSocket: explained as a proxy or wrong address', async () => {
  const fake = await startFakeHa({ mode: 'no-websocket' });
  try {
    // The real probe is used here (fetch of /manifest.json without credentials).
    const connection = new HaConnection({ url: fake.url, token: 'x', timeoutMs: 3000, pageProtocol: 'http:' });
    await rejects(connection.connect(), 'no-websocket');
  } finally {
    await fake.close();
  }
});

test('something other than Home Assistant at the address', async () => {
  const other = await startFakeHa({ mode: 'not-ha' });
  const silent = await startFakeHa({ mode: 'silent' });
  try {
    await rejects(connectTo(other).connect(), 'not-ha');
    await rejects(connectTo(silent, { timeoutMs: 300 }).connect(), 'not-ha');
  } finally {
    await other.close();
    await silent.close();
  }
});

test('commands: states, actions, areas and registries with increasing ids', async () => {
  const fake = await startFakeHa();
  try {
    const connection = connectTo(fake);
    await connection.connect();
    const [states, services, areas, entities] = await Promise.all([connection.getStates(), connection.getServices(), connection.listAreas(), connection.listEntities()]);
    assert.equal(states.length, FAKE_STATES.length);
    assert.ok(services.remote.send_command);
    assert.deepEqual(areas, FAKE_AREAS);
    assert.equal(entities.length, FAKE_ENTITIES.length);
    assert.deepEqual(fake.received.slice(1).map((m) => m.id), [1, 2, 3, 4]);
    assert.deepEqual(fake.received.slice(1).map((m) => m.type), ['get_states', 'get_services', 'config/area_registry/list', 'config/entity_registry/list']);
    assert.equal(await connection.request('ping'), null);
    const error = await rejects(connection.request('does_not_exist'), 'command');
    assert.equal(error.code, 'unknown_command');
    connection.close();
  } finally {
    await fake.close();
  }
});

test('call_service: an HA button code is sent through Broadlink and through ESPHome', async () => {
  const fake = await startFakeHa();
  try {
    const connection = connectTo(fake);
    await connection.connect();
    const blasters = findBlasters({ states: await connection.getStates(), services: await connection.getServices(), entities: await connection.listEntities() });
    const code = makeTriggerCode(2, 'Lys');
    for (const blaster of blasters) {
      const call = blasterCall(blaster, code);
      await connection.callService(call.domain, call.service, call.serviceData, call.target);
    }
    assert.equal(fake.calls.length, 2);
    const esphome = fake.calls.find((c) => c.domain === 'esphome');
    assert.equal(esphome.service, 'ir_stue_send_raw');
    assert.equal(esphome.target, undefined);
    assert.equal(esphome.service_data.carrier_hz, 38000);
    assert.deepEqual(esphome.service_data.code.slice(0, 2), [9000, -4500]);
    const broadlink = fake.calls.find((c) => c.domain === 'remote');
    assert.deepEqual(broadlink.target, { entity_id: 'remote.stue' });
    assert.equal(broadlink.service_data.command.length, 1);
    // What the server received is a readable Broadlink packet with the NEC preamble.
    const { timings } = broadlinkToTimings(fromBase64(broadlink.service_data.command[0]));
    assert.ok(Math.abs(timings[0] - 9000) < 40 && Math.abs(timings[1] - 4500) < 40);
    // The message on the wire has the documented field names.
    const wire = fake.received.find((m) => m.type === 'call_service' && m.domain === 'remote');
    assert.deepEqual(Object.keys(wire).sort(), ['domain', 'id', 'service', 'service_data', 'target', 'type']);

    const error = await rejects(connection.callService('remote', 'does_not_exist', {}), 'command');
    assert.equal(error.code, 'not_found');
    connection.close();
  } finally {
    await fake.close();
  }
});

test('subscribe_events: events from an HA button arrive, and unsubscribing works', async () => {
  const fake = await startFakeHa();
  try {
    const connection = connectTo(fake);
    await connection.connect();
    const seen = [];
    const unsubscribe = await connection.subscribeEvents('esphome.beo5_button', (event) => seen.push(event));
    assert.deepEqual(fake.received.at(-1), { id: 1, type: 'subscribe_events', event_type: 'esphome.beo5_button' });
    fake.fire('esphome.beo5_button', { name: 'Lys til', zone: 'Stue' });
    fake.fire('some_other_event', {});
    await wait(100);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].data, { name: 'Lys til', zone: 'Stue' });
    unsubscribe();
    await wait(100);
    assert.deepEqual(fake.received.at(-1), { id: 2, type: 'unsubscribe_events', subscription: 1 });
    assert.equal(fake.subscriptions.size, 0);
    connection.close();
  } finally {
    await fake.close();
  }
});

test('the server goes away: pending calls are rejected and onClose is called', async () => {
  const fake = await startFakeHa();
  const connection = connectTo(fake);
  await connection.connect();
  let closed = 0;
  connection.onClose = () => { closed += 1; };
  await fake.close();
  await wait(200);
  assert.equal(closed, 1);
  assert.equal(connection.ready, false);
  await rejects(connection.getStates(), 'closed');
});

test('the token is sent only in the auth message', async () => {
  const fake = await startFakeHa({ token: 'top-secret' });
  try {
    const connection = connectTo(fake, { token: 'top-secret' });
    await connection.connect();
    await connection.getStates();
    await connection.callService('light', 'toggle', {}, { entity_id: 'light.stue' });
    const withToken = fake.received.filter((m) => JSON.stringify(m).includes('top-secret'));
    assert.deepEqual(withToken.map((m) => m.type), ['auth']);
    assert.ok(!websocketUrl(fake.url).includes('top-secret'));
    connection.close();
  } finally {
    await fake.close();
  }
});
