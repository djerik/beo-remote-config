// Client for Home Assistant's WebSocket API.
//
// Sources (read 2026-11-29):
//   https://contributors.home-assistant.io/core/internals/websocket-api/
//     (formerly developers.home-assistant.io/docs/api/websocket; the examples show ha_version 2026.10.0)
//   homeassistant/components/websocket_api/{http,auth}.py and
//   homeassistant/components/config/{area,entity}_registry.py (branch dev)
//
// Sequence:
//   server → {"type":"auth_required","ha_version":"…"}
//   client → {"type":"auth","access_token":"<long-lived access token>"}
//   server → {"type":"auth_ok","ha_version":"…"}   or
//            {"type":"auth_invalid","message":"…"} after which the server closes
//   then commands with increasing "id":
//     {"id":1,"type":"get_states"} · get_services · get_config
//     {"id":2,"type":"call_service","domain":…,"service":…,"service_data":{…},"target":{…}}
//     {"id":3,"type":"subscribe_events","event_type":…}  → {"id":3,"type":"event","event":{…}}
//     {"id":4,"type":"config/area_registry/list"} · config/entity_registry/list ·
//       config/device_registry/list · auth/current_user (homeassistant/components/auth) ·
//       automation/config {entity_id} → {config} (requires administrator;
//       homeassistant/components/automation/__init__.py). There is no
//       WebSocket command that SAVES an automation; the REST route in
//       config-api.js does that.
//   reply: {"id":n,"type":"result","success":true,"result":…} or
//          {"id":n,"type":"result","success":false,"error":{"code":…,"message":…}}
//
// The browser and other origins: a WebSocket connection has no
// CORS preflight, and Home Assistant's WebSocket handling
// does not check the Origin header (http.cors_allowed_origins only applies to
// the REST API). Access is decided by the access token alone. The only block
// on the browser side is mixed content: a page loaded over HTTPS may not open
// ws:// (unencrypted) to anything other than this computer itself; a page on
// http://localhost may.
//
// The access token is only sent in the "auth" message on the connection the user has
// given. It is never put in a URL, and the reachability probe on failure
// (probe) sends no credentials.
//
// Pure logic: the WebSocket class and the probe can be swapped out, so the module can run in Node.

import { t } from '../i18n.js';

/** Error with text for the user in the chosen language. */
export class HaError extends Error {
  /**
   * @param {'bad-url'|'mixed-content'|'unreachable'|'no-websocket'|'not-ha'|'auth-invalid'|'closed'|'timeout'|'command'} kind
   * @param {string} message
   * @param {{code?:string, detail?:string}} [info]
   */
  constructor(kind, message, info = {}) {
    super(message);
    this.name = 'HaError';
    this.kind = kind;
    this.code = info.code;
    this.detail = info.detail;
  }
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i;

/**
 * The user's address as a URL. "homeassistant.local:8123" gets http:// in front.
 * @returns {URL}  with protocol http: or https: and no path
 */
export function parseBaseUrl(input) {
  const text = String(input ?? '').trim();
  const bad = () => new HaError('bad-url', t('"{url}" is not a valid address. Enter the address you open Home Assistant with, e.g. http://homeassistant.local:8123.', { url: text }));
  if (!text) throw bad();
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw bad();
  }
  if (url.protocol === 'ws:') url.protocol = 'http:';
  if (url.protocol === 'wss:') url.protocol = 'https:';
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) throw bad();
  url.username = '';
  url.password = '';
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  return url;
}

/** The WebSocket API's URL for a base address. */
export function websocketUrl(base) {
  const url = new URL(parseBaseUrl(base));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/api/websocket';
  return url.href;
}

/** Will the browser reject the connection as mixed content? */
export function isMixedContent(base, pageProtocol) {
  const url = parseBaseUrl(base);
  return pageProtocol === 'https:' && url.protocol === 'http:' && !LOOPBACK.test(url.hostname);
}

/** Default probe: does the host answer HTTP at all? Sends no credentials. */
async function defaultProbe(baseHref) {
  if (typeof fetch !== 'function') return null;
  try {
    await fetch(new URL('/manifest.json', baseHref), { mode: 'no-cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(4000) });
    return true;
  } catch {
    return false;
  }
}

const messages = {
  mixed: (host) => t('This page was loaded over HTTPS, and browsers do not let an HTTPS page open an unencrypted connection to {host}. Use Home Assistant’s https address, for example your Nabu Casa address. Without a connection you can still copy the YAML and paste it into Home Assistant yourself.', { host }),
  unreachable: (host) => t('There was no answer from {host}. Check the address and the port (normally 8123), that Home Assistant is running, and that this computer is on the same network. With an https address the certificate must be valid in this browser.', { host }),
  noWebsocket: (host) => t('{host} answers ordinary requests, but the WebSocket connection to /api/websocket was refused. This typically happens behind a reverse proxy that does not forward WebSocket, or if the address is not a Home Assistant.', { host }),
  notHa: (host) => t('A connection to {host} was opened, but the answer does not look like Home Assistant (the "auth_required" message never came).', { host }),
  auth: (detail) => t('Home Assistant rejected the access token ({detail}). Create a new long-lived access token under your profile → Security in Home Assistant, and paste the whole token.', { detail }),
  closed: () => t('The connection to Home Assistant was lost.'),
};

export class HaConnection {
  /**
   * @param {Object} options
   * @param {string} options.url                 Home Assistant's address, e.g. http://homeassistant.local:8123
   * @param {string} options.token               long-lived access token
   * @param {typeof WebSocket} [options.WebSocketImpl]
   * @param {string} [options.pageProtocol]      the page's protocol; default location.protocol
   * @param {number} [options.timeoutMs=10000]
   * @param {(baseHref:string) => Promise<boolean|null>} [options.probe]  does the host answer HTTP?
   */
  constructor({ url, token, WebSocketImpl, pageProtocol, timeoutMs = 10000, probe = defaultProbe }) {
    this.url = url;
    this.token = String(token ?? '').trim();
    this.WebSocketImpl = WebSocketImpl ?? globalThis.WebSocket;
    this.pageProtocol = pageProtocol ?? globalThis.location?.protocol ?? '';
    this.timeoutMs = timeoutMs;
    this.probe = probe;
    this.socket = null;
    this.ready = false;
    this.haVersion = null;
    this.nextId = 1;
    /** @type {Map<number, {resolve:Function, reject:Function, timer:any}>} */
    this.pending = new Map();
    /** @type {Map<number, Function>} */
    this.subscriptions = new Map();
    /** Called when an established connection closes (not on failure during connect()). */
    this.onClose = null;
  }

  /**
   * Connect and log in.
   * @returns {Promise<{haVersion: (string|null)}>}  throws HaError
   */
  connect() {
    const base = parseBaseUrl(this.url);
    const host = base.host;
    if (!this.token) return Promise.reject(new HaError('auth-invalid', t('Paste a long-lived access token from Home Assistant.')));
    if (isMixedContent(base, this.pageProtocol)) return Promise.reject(new HaError('mixed-content', messages.mixed(host)));

    return new Promise((resolve, reject) => {
      /** 'opening' → 'open' (waiting for auth_required) → 'auth' (token sent) → 'ready' */
      let stage = 'opening';
      let settled = false;
      let socket;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket?.close();
        } catch {
          // already closed
        }
        reject(error);
      };
      const failUnreachable = async () => {
        if (settled) return;
        // The browser does not say why a WebSocket could not be opened. An
        // ordinary request without credentials shows whether the host exists.
        const answers = await this.probe(base.href).catch(() => null);
        fail(answers ? new HaError('no-websocket', messages.noWebsocket(host)) : new HaError('unreachable', messages.unreachable(host)));
      };
      const timer = setTimeout(() => {
        if (stage === 'opening') failUnreachable();
        else fail(new HaError(stage === 'open' ? 'not-ha' : 'timeout', stage === 'open' ? messages.notHa(host) : t('Home Assistant did not answer the access token in time.')));
      }, this.timeoutMs);

      try {
        socket = new this.WebSocketImpl(websocketUrl(base));
      } catch (error) {
        // Browsers throw SecurityError for ws:// from an HTTPS page.
        fail(error?.name === 'SecurityError' ? new HaError('mixed-content', messages.mixed(host)) : new HaError('unreachable', messages.unreachable(host), { detail: String(error?.message ?? error) }));
        return;
      }
      this.socket = socket;

      socket.addEventListener('open', () => {
        if (stage === 'opening') stage = 'open';
      });
      socket.addEventListener('message', (event) => {
        let list;
        try {
          const parsed = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
          list = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          if (!settled) fail(new HaError('not-ha', messages.notHa(host)));
          return;
        }
        for (const message of list) {
          if (settled && this.ready) {
            this.handle(message);
          } else if (message?.type === 'auth_required') {
            stage = 'auth';
            this.haVersion = message.ha_version ?? null;
            socket.send(JSON.stringify({ type: 'auth', access_token: this.token }));
          } else if (message?.type === 'auth_ok' && stage === 'auth') {
            stage = 'ready';
            settled = true;
            clearTimeout(timer);
            this.ready = true;
            this.haVersion = message.ha_version ?? this.haVersion;
            resolve({ haVersion: this.haVersion });
          } else if (message?.type === 'auth_invalid') {
            fail(new HaError('auth-invalid', messages.auth(message.message || 'auth_invalid'), { detail: message.message }));
          } else if (!settled) {
            fail(new HaError('not-ha', messages.notHa(host)));
          }
        }
      });
      socket.addEventListener('error', () => {
        // 'close' always follows and decides what happened.
      });
      socket.addEventListener('close', () => {
        if (!settled) {
          if (stage === 'opening') failUnreachable();
          else fail(new HaError(stage === 'open' ? 'not-ha' : 'closed', stage === 'open' ? messages.notHa(host) : messages.closed()));
          return;
        }
        if (!this.ready) return;
        this.ready = false;
        for (const { reject: rejectPending, timer: pendingTimer } of this.pending.values()) {
          clearTimeout(pendingTimer);
          rejectPending(new HaError('closed', messages.closed()));
        }
        this.pending.clear();
        this.subscriptions.clear();
        this.onClose?.();
      });
    });
  }

  handle(message) {
    if (message?.type === 'event') {
      this.subscriptions.get(message.id)?.(message.event);
      return;
    }
    const waiting = this.pending.get(message?.id);
    if (!waiting) return;
    this.pending.delete(message.id);
    clearTimeout(waiting.timer);
    if (message.type === 'pong' || (message.type === 'result' && message.success)) {
      waiting.resolve(message.result ?? null);
    } else {
      const code = message.error?.code ?? 'unknown_error';
      const text = message.error?.message ?? '';
      waiting.reject(new HaError('command', t('Home Assistant answered with an error: {message} ({code})', { message: text || code, code }), { code, detail: text }));
    }
  }

  /**
   * Send a command and wait for the reply.
   * @param {string} type      e.g. 'get_states'
   * @param {object} [payload] other fields in the message
   * @returns {Promise<any>}   the field "result"
   */
  command(type, payload = {}) {
    if (!this.ready || !this.socket) return Promise.reject(new HaError('closed', t('There is no connection to Home Assistant.')));
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HaError('timeout', t('Home Assistant did not answer "{type}" in time.', { type })));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, type, ...payload }));
    }).then((result) => ({ id, result }));
  }

  async request(type, payload) {
    return (await this.command(type, payload)).result;
  }

  getStates() {
    return this.request('get_states');
  }

  getServices() {
    return this.request('get_services');
  }

  listAreas() {
    return this.request('config/area_registry/list');
  }

  listEntities() {
    return this.request('config/entity_registry/list');
  }

  /** The device registry (devices): id, name, area, manufacturer. */
  listDevices() {
    return this.request('config/device_registry/list');
  }

  /** The user the access token belongs to: { id, name, is_owner, is_admin, … } (auth/current_user). */
  currentUser() {
    return this.request('auth/current_user');
  }

  /**
   * The loaded configuration for an automation (requires administrator).
   * Reply from Home Assistant: { config: {…} }; here the configuration itself is returned.
   */
  async automationConfig(entityId) {
    return (await this.request('automation/config', { entity_id: entityId }))?.config ?? null;
  }

  /**
   * Call an action (formerly "service") in Home Assistant.
   * @param {string} domain
   * @param {string} service
   * @param {object} [serviceData]
   * @param {object} [target]  e.g. { entity_id: 'remote.living_room' }
   */
  callService(domain, service, serviceData, target) {
    const payload = { domain, service };
    if (serviceData) payload.service_data = serviceData;
    if (target) payload.target = target;
    return this.request('call_service', payload);
  }

  /**
   * Subscribe to an event type.
   * @returns {Promise<() => void>}  function that cancels the subscription
   */
  async subscribeEvents(eventType, onEvent) {
    const { id } = await this.command('subscribe_events', { event_type: eventType });
    this.subscriptions.set(id, onEvent);
    return () => {
      this.subscriptions.delete(id);
      if (this.ready) this.command('unsubscribe_events', { subscription: id }).catch(() => {});
    };
  }

  close() {
    // A deliberate close() does not report "disconnected" through onClose.
    this.ready = false;
    this.onClose = null;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new HaError('closed', messages.closed()));
    }
    this.pending.clear();
    this.subscriptions.clear();
    try {
      this.socket?.close();
    } catch {
      // already closed
    }
  }
}
