// A small simulation of Home Assistant's WebSocket API for testing.
//
// It follows the documented flow (auth_required → auth → auth_ok /
// auth_invalid) and answers the commands the tool uses. It is NOT a
// Home Assistant: that the client works against it only shows that the client
// follows the documentation as we have read it.
//
// Used by the tests, and can be started on its own for trying things in a browser:
//   node web/tests/ha/fake-ha.mjs 8765 secret-token
//
// The WebSocket part (RFC 6455) is written by hand so that no third-party
// libraries are needed: handshake, masked text frames from the client and
// unmasked text frames to the client.

import { createHash } from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(text, opcode = 1) {
  const payload = Buffer.from(text, 'utf8');
  let header;
  if (payload.length < 126) header = Buffer.from([0x80 | opcode, payload.length]);
  else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

/** Read whole frames out of the buffer; returns the remainder. */
function readFrames(buffer, onFrame) {
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let length = buffer[offset + 1] & 0x7f;
    let head = 2;
    if (length === 126) {
      if (buffer.length - offset < 4) break;
      length = buffer.readUInt16BE(offset + 2);
      head = 4;
    } else if (length === 127) {
      if (buffer.length - offset < 10) break;
      length = Number(buffer.readBigUInt64BE(offset + 2));
      head = 10;
    }
    const maskLength = masked ? 4 : 0;
    if (buffer.length - offset < head + maskLength + length) break;
    const mask = buffer.subarray(offset + head, offset + head + maskLength);
    const payload = Buffer.from(buffer.subarray(offset + head + maskLength, offset + head + maskLength + length));
    if (masked) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    onFrame(opcode, payload);
    offset += head + maskLength + length;
  }
  return buffer.subarray(offset);
}

export const FAKE_STATES = [
  { entity_id: 'remote.stue', state: 'on', attributes: { friendly_name: 'Stue IR' } },
  { entity_id: 'remote.fjernsyn', state: 'on', attributes: { friendly_name: 'Fjernsyn (Android TV)' } },
  { entity_id: 'light.stue', state: 'off', attributes: { friendly_name: 'Stue loft' } },
  { entity_id: 'scene.film', state: 'scening', attributes: { friendly_name: 'Filmaften', icon: 'mdi:movie-open' } },
  { entity_id: 'light.stue_gulvlampe', state: 'off', attributes: { friendly_name: 'Gulvlampe i stuen', icon: 'mdi:floor-lamp' } },
  { entity_id: 'light.stue_vindueslampe_venstre', state: 'off', attributes: { friendly_name: 'Stue vindueslampe venstre' } },
  { entity_id: 'switch.stue_juletrae', state: 'off', attributes: { friendly_name: 'Juletræ', device_class: 'outlet' } },
  { entity_id: 'cover.stue_persienne', state: 'open', attributes: { friendly_name: 'Stue persienne', device_class: 'blind' } },
  { entity_id: 'media_player.stue_tv', state: 'off', attributes: { friendly_name: 'Stue TV', device_class: 'tv' } },
  { entity_id: 'script.godnat', state: 'off', attributes: { friendly_name: 'Godnat' } },
  { entity_id: 'light.kokken_spots', state: 'off', attributes: { friendly_name: 'Køkken spots' } },
  { entity_id: 'climate.stue', state: 'heat', attributes: { friendly_name: 'Stue termostat' } },
];
export const FAKE_ENTITIES = [
  { entity_id: 'remote.stue', platform: 'broadlink' },
  { entity_id: 'remote.fjernsyn', platform: 'androidtv_remote' },
  { entity_id: 'light.stue', platform: 'hue', device_id: 'dev-hue-stue' },
  { entity_id: 'light.stue_gulvlampe', platform: 'hue', area_id: 'stue' },
  { entity_id: 'light.stue_vindueslampe_venstre', platform: 'hue', device_id: 'dev-hue-stue' },
  { entity_id: 'switch.stue_juletrae', platform: 'shelly', area_id: 'stue' },
  { entity_id: 'cover.stue_persienne', platform: 'somfy', area_id: 'stue' },
  { entity_id: 'media_player.stue_tv', platform: 'webostv', area_id: 'stue' },
  { entity_id: 'scene.film', platform: 'homeassistant', area_id: 'stue' },
  { entity_id: 'script.godnat', platform: 'script', area_id: 'stue' },
  { entity_id: 'light.kokken_spots', platform: 'hue', area_id: 'kokken' },
  { entity_id: 'climate.stue', platform: 'tado', area_id: 'stue' },
  { entity_id: 'sensor.beo5_ir_wifi', platform: 'esphome', device_id: 'dev-esp-beo5' },
];
export const FAKE_DEVICES = [
  { id: 'dev-hue-stue', name: 'Hue-bro stue', area_id: 'stue', manufacturer: 'Signify' },
  { id: 'dev-esp-beo5', name: 'beo5-ir', name_by_user: 'Beo5 IR-modtager', area_id: 'stue', manufacturer: 'Espressif' },
];
export const FAKE_SERVICES = {
  remote: { send_command: { fields: { command: {}, device: {}, num_repeats: {}, delay_secs: {} } } },
  esphome: { ir_stue_send_raw: { fields: { carrier_hz: {}, code: {} } }, andet_blink: { fields: {} } },
  light: { toggle: { fields: {} } },
  automation: { reload: { fields: {} } },
};
export const FAKE_AREAS = [
  { area_id: 'stue', name: 'Stue' },
  { area_id: 'kokken', name: 'Køkken' },
  { area_id: 'sovevaerelse', name: 'Soveværelse' },
];

/** The simplified validation of an automation that the simulator requires. */
function validateAutomation(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return 'expected a dictionary';
  const triggers = config.triggers ?? config.trigger;
  const actions = config.actions ?? config.action;
  if (!Array.isArray(triggers) || triggers.length === 0) return "required key not provided @ data['triggers']";
  if (!Array.isArray(actions)) return "required key not provided @ data['actions']";
  for (const trigger of triggers) if (trigger?.trigger !== 'event' || typeof trigger.event_type !== 'string') return 'invalid trigger';
  return null;
}

/**
 * @param {Object} [options]
 * @param {string} [options.token='test-token']
 * @param {'ha'|'not-ha'|'no-websocket'|'silent'} [options.mode='ha']
 * @param {number} [options.port=0]   0 = a free port
 * @param {boolean} [options.admin=true]          is the token's user an administrator?
 * @param {string[]|'*'} [options.cors=[]]        origins in "CORS allowed origins"
 * @param {boolean} [options.configRoute=true]    does /api/config/automation/config exist (the "config" integration)?
 * @param {boolean} [options.loadAutomations=true] is automations.yaml loaded (is "automation: !include automations.yaml" present)?
 * @param {number} [options.reloadDelayMs=150]    the reload runs after the response, as in Home Assistant
 * @param {object[]} [options.automations=[]]     automations.yaml at start
 * @returns {Promise<{port:number, url:string, calls:object[], received:object[], http:object[], automations:object[], loaded:Map, subscriptions:Map, fire:Function, close:Function}>}
 *
 * The REST part simulates /api/config/automation/config/<id> (GET/POST) the way
 * homeassistant/components/config/view.py describes it: 401 without
 * administrator rights, 404 {"message":"Resource not found"} for an unknown id, 400
 * {"message":"Message malformed: …"} on validation errors, {"result":"ok"} and
 * then a reload as a background task. CORS as in aiohttp_cors: only
 * origins on the list get Access-Control-Allow-Origin.
 */
export async function startFakeHa({ token = 'test-token', mode = 'ha', port = 0, version = '2026.11.0', admin = true, cors = [], configRoute = true, loadAutomations = true, reloadDelayMs = 150, automations: initial = [] } = {}) {
  const calls = [];
  const received = [];
  const httpLog = [];
  const subscriptions = new Map(); // id → { eventType, send }
  const sockets = new Set();
  const automations = structuredClone(initial); // "automations.yaml"
  const loaded = new Map(); // id → loaded configuration
  const automationEntities = new Map(); // id → entity_id

  const reload = (onlyId) => {
    if (!loadAutomations) return;
    for (const config of automations) {
      if (onlyId && config.id !== onlyId) continue;
      loaded.set(config.id, structuredClone(config));
      if (!automationEntities.has(config.id)) {
        const base = String(config.alias ?? config.id).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'automation';
        automationEntities.set(config.id, `automation.${base}`);
      }
    }
  };
  reload();

  const allowedOrigin = (origin) => origin && (cors === '*' || (Array.isArray(cors) && cors.includes(origin)));

  const server = http.createServer((request, response) => {
    const origin = request.headers.origin;
    const corsHeaders = allowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    const url = new URL(request.url, 'http://fake');
    const send = (status, body, json = true) => {
      response.writeHead(status, { 'Content-Type': json ? 'application/json' : 'text/plain', ...corsHeaders });
      response.end(json ? JSON.stringify(body) : body);
    };
    if (url.pathname === '/manifest.json') {
      // Other origins may also fetch the manifest without CORS headers ("no-cors").
      send(200, {});
      return;
    }
    const match = /^\/api\/config\/automation\/config\/([^/]+)$/.exec(url.pathname);
    if (request.method === 'OPTIONS') {
      httpLog.push({ method: 'OPTIONS', path: url.pathname, origin });
      // Preflight: without an allowed origin there are no CORS headers, so the browser refuses.
      response.writeHead(allowedOrigin(origin) ? 200 : 403, allowedOrigin(origin)
        ? { ...corsHeaders, 'Access-Control-Allow-Methods': request.headers['access-control-request-method'] || 'GET', 'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] || '' }
        : {});
      response.end();
      return;
    }
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      httpLog.push({ method: request.method, path: url.pathname, origin, authorization: request.headers.authorization ?? null, body: body || null });
      if (!match || !configRoute) {
        send(404, '404: Not Found', false);
        return;
      }
      if (request.headers.authorization !== `Bearer ${token}`) {
        send(401, '401: Unauthorized', false);
        return;
      }
      if (!admin) {
        send(401, '401: Unauthorized', false);
        return;
      }
      const id = decodeURIComponent(match[1]);
      if (request.method === 'GET') {
        const found = automations.find((a) => a.id === id);
        if (found) send(200, found);
        else send(404, { message: 'Resource not found' });
        return;
      }
      if (request.method === 'POST') {
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          send(400, { message: 'Invalid JSON specified.' });
          return;
        }
        const problem = validateAutomation(data);
        if (problem) {
          send(400, { message: `Message malformed: ${problem}`, errors: [problem] });
          return;
        }
        const value = { ...data, id };
        const index = automations.findIndex((a) => a.id === id);
        if (index >= 0) automations[index] = value;
        else automations.push(value);
        send(200, { result: 'ok' });
        setTimeout(() => reload(id), reloadDelayMs);
        return;
      }
      send(405, '405: Method Not Allowed', false);
    });
  });

  server.on('upgrade', (request, socket) => {
    if (mode === 'no-websocket' || !request.url.startsWith('/api/websocket')) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    const send = (message) => socket.writable && socket.write(frame(JSON.stringify(message)));
    const hangUp = () => {
      socket.write(frame('', 8));
      socket.end();
    };
    let authed = false;
    let rest = Buffer.alloc(0);

    if (mode === 'not-ha') send({ hello: 'world' });
    else if (mode === 'ha') send({ type: 'auth_required', ha_version: version });

    const onMessage = (message) => {
      received.push(message);
      if (!authed) {
        if (message.type === 'auth' && message.access_token === token) {
          authed = true;
          send({ type: 'auth_ok', ha_version: version });
        } else {
          send({ type: 'auth_invalid', message: 'Invalid access token or password' });
          hangUp();
        }
        return;
      }
      const ok = (result = null) => send({ id: message.id, type: 'result', success: true, result });
      const error = (code, text) => send({ id: message.id, type: 'result', success: false, error: { code, message: text } });
      switch (message.type) {
        case 'ping': send({ id: message.id, type: 'pong' }); break;
        case 'get_states': ok(FAKE_STATES); break;
        case 'get_services': ok(FAKE_SERVICES); break;
        case 'get_config': ok({ version, location_name: 'Test home' }); break;
        case 'config/area_registry/list': ok(FAKE_AREAS); break;
        case 'config/entity_registry/list':
          ok([...FAKE_ENTITIES, ...[...automationEntities].filter(([id]) => loaded.has(id)).map(([id, entityId]) => ({ entity_id: entityId, platform: 'automation', unique_id: id }))]);
          break;
        case 'config/device_registry/list': ok(FAKE_DEVICES); break;
        case 'auth/current_user': ok({ id: 'user-1', name: admin ? 'Owner' : 'Guest', is_owner: admin, is_admin: admin, credentials: [], mfa_modules: [] }); break;
        case 'automation/config': {
          if (!admin) {
            error('unauthorized', 'Unauthorized');
            break;
          }
          const id = [...automationEntities].find(([, entityId]) => entityId === message.entity_id)?.[0];
          if (!id || !loaded.has(id)) error('not_found', 'Entity not found');
          else ok({ config: loaded.get(id) });
          break;
        }
        case 'subscribe_events':
          subscriptions.set(message.id, { eventType: message.event_type, send });
          ok();
          break;
        case 'unsubscribe_events':
          subscriptions.delete(message.subscription);
          ok();
          break;
        case 'call_service':
          if (!FAKE_SERVICES[message.domain]?.[message.service]) {
            error('not_found', `Action ${message.domain}.${message.service} not found.`);
            break;
          }
          calls.push({ domain: message.domain, service: message.service, service_data: message.service_data, target: message.target });
          if (message.domain === 'automation' && message.service === 'reload') reload(message.service_data?.id);
          ok({ context: { id: 'fake' } });
          break;
        default: error('unknown_command', 'Unknown command.');
      }
    };

    socket.on('data', (chunk) => {
      rest = readFrames(Buffer.concat([rest, chunk]), (opcode, payload) => {
        if (opcode === 8) hangUp();
        else if (opcode === 9) socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]));
        else if (opcode === 1) {
          try {
            onMessage(JSON.parse(payload.toString('utf8')));
          } catch {
            hangUp();
          }
        }
      });
    });
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actualPort = server.address().port;
  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    calls,
    received,
    http: httpLog,
    automations,
    loaded,
    subscriptions,
    /** Send an event to everyone subscribed to the type. */
    fire(eventType, data) {
      for (const [id, sub] of subscriptions) {
        if (sub.eventType === eventType) sub.send({ id, type: 'event', event: { event_type: eventType, data, origin: 'LOCAL', time_fired: new Date().toISOString() } });
      }
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

// Started directly: run until the process is stopped.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Optional 5th argument: JSON with more options, e.g. '{"cors":["http://localhost:8000"],"admin":false}'.
  const extra = process.argv[5] ? JSON.parse(process.argv[5]) : {};
  const fake = await startFakeHa({ port: Number(process.argv[2]) || 8765, token: process.argv[3] || 'test-token', mode: process.argv[4] || 'ha', ...extra });
  console.log(`Simulated Home Assistant at ${fake.url} (token: ${process.argv[3] || 'test-token'})`);
}
