// Saving the automation "Beo5 buttons" in Home Assistant.
//
// THE ROUTE (the same as Home Assistant's own automation editor uses)
//   GET    /api/config/automation/config/<id>   → the automation from automations.yaml, 404 if it does not exist
//   POST   /api/config/automation/config/<id>   JSON body = the automation → {"result":"ok"}
//   Sources (read 2026-12-06, github.com/home-assistant, branch dev):
//     core: homeassistant/components/config/automation.py and config/view.py
//       - the route is /api/config/{component}/{config_type}/{config_key}; all three
//         methods have @require_admin.
//       - POST validates, writes automations.yaml (atomically) and then starts
//         automation.reload with {id} as a background task. So the reply arrives
//         before the reload has finished; hence the wait for it below.
//       - Validation error: 400 with {"message": "Message malformed: …", "errors": […]}.
//       - Without admin rights, Unauthorized is raised → HTTP 401 (helpers/http.py), and
//         the ban middleware (http/ban.py) counts it as a failed login and shows
//         the notification "Login attempt failed" in Home Assistant. Hence we first
//         ask over WebSocket (auth/current_user) whether the user is an administrator.
//     frontend: src/data/automation.ts uses callApi("POST"|"GET", `config/automation/config/${id}`).
//   The route is NOT described in the official REST documentation
//   (https://contributors.home-assistant.io/core/internals/rest-api/, examples
//   with 2026.10.0); it is the editor's internal API and may change.
//   There is no WebSocket command that saves an automation; WebSocket
//   is used to read the result (automation/config) and for the admin check.
//
// CORS
//   The tool's page and Home Assistant have different origins. A POST with an
//   Authorization header requires a CORS preflight, and Home Assistant
//   only says yes to origins in "CORS allowed origins" (the http integration;
//   from 2026.8 under Settings → System → Network → HTTP server, which
//   restarts Home Assistant; before 2026.8 `http: cors_allowed_origins:` in
//   configuration.yaml). Sources: https://www.home-assistant.io/integrations/http/,
//   homeassistant/components/http/cors.py and helpers/http.py (HomeAssistantView
//   has cors_allowed = False, so the route follows the configured list).
//   The browser hides the reason for a CORS rejection (fetch just gives TypeError).
//   Since the WebSocket connection to the same address works, CORS is the likely
//   reason, and the error text says so.
//
// Pure logic: fetch and the connection can be swapped out, so the module can run in Node.

import { t } from '../i18n.js';
import { isManaged, sameAutomation } from './automation.js';
import { parseBaseUrl } from './ws-client.js';

export class PublishError extends Error {
  /**
   * @param {'cors'|'not-admin'|'no-route'|'invalid'|'not-loaded'|'cancelled'|'network'|'http'|'closed'} kind
   */
  constructor(kind, message, info = {}) {
    super(message);
    this.name = 'PublishError';
    this.kind = kind;
    this.status = info.status;
    this.detail = info.detail;
  }
}

const corsText = (origin, host) => t('Home Assistant at {host} did not allow the request from this page. This is almost always CORS: add {origin} under "CORS allowed origins" (Settings → System → Network → HTTP server in Home Assistant 2026.8 and newer; in older versions "http: cors_allowed_origins:" in configuration.yaml), and restart Home Assistant. Until then the YAML can be copied instead.', { origin, host });
const notAdminText = () => t('The user the access token belongs to is not an administrator in Home Assistant. Only administrators can save automations. Use a token from an administrator user, or copy the YAML.');

/** REST client for the automations' configuration. */
export class AutomationApi {
  /**
   * @param {{url:string, token:string, fetchImpl?:typeof fetch, pageOrigin?:string}} options
   */
  constructor({ url, token, fetchImpl, pageOrigin }) {
    this.base = parseBaseUrl(url);
    this.token = String(token ?? '').trim();
    this.fetch = fetchImpl ?? globalThis.fetch?.bind(globalThis);
    this.pageOrigin = pageOrigin ?? globalThis.location?.origin ?? '';
  }

  endpoint(id) {
    return new URL(`/api/config/automation/config/${encodeURIComponent(id)}`, this.base).href;
  }

  async call(method, id, body) {
    let response;
    try {
      response = await this.fetch(this.endpoint(id), {
        method,
        headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch (error) {
      throw new PublishError('cors', corsText(this.pageOrigin || t('this page\'s address'), this.base.host), { detail: String(error?.message ?? error) });
    }
    const text = await response.text().catch(() => '');
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json, text };
  }

  /** The automation with this id from automations.yaml, or null. */
  async get(id) {
    const { status, json, text } = await this.call('GET', id);
    if (status === 200 && json && typeof json === 'object') return json;
    if (status === 404 && json?.message === 'Resource not found') return null;
    throw this.failure(status, json, text);
  }

  /** Save the automation. Home Assistant reloads it afterwards by itself. */
  async save(id, config) {
    const { status, json, text } = await this.call('POST', id, config);
    if (status === 200 && json?.result === 'ok') return;
    throw this.failure(status, json, text);
  }

  failure(status, json, text) {
    if (status === 401 || status === 403) return new PublishError('not-admin', notAdminText(), { status });
    if (status === 404) return new PublishError('no-route', t('Home Assistant does not have the route /api/config/automation/config (response 404). It comes with the "config" integration, which is part of default_config. Check that default_config: or config: is in configuration.yaml, or copy the YAML.'), { status });
    if (status === 400) {
      const message = json?.message || text || 'HTTP 400';
      return new PublishError('invalid', t('Home Assistant rejected the automation: {message}', { message }), { status, detail: message });
    }
    return new PublishError('http', t('Home Assistant gave an unexpected response (HTTP {status}): {text}', { status, text: String(json?.message ?? text ?? '').slice(0, 200) }), { status });
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The automation's entity_id from the entity registry (unique_id = the automation's id). */
export async function findAutomationEntity(connection, id) {
  const entries = await connection.listEntities();
  const hit = (entries ?? []).find((e) => e?.platform === 'automation' && e?.unique_id === id && String(e?.entity_id ?? '').startsWith('automation.'));
  return hit?.entity_id ?? null;
}

/**
 * The whole sequence: check admin rights, read the existing one, ask before a
 * foreign one is overwritten, save, wait for the reload, and read the result back.
 *
 * @param {Object} options
 * @param {import('./ws-client.js').HaConnection} options.connection  open WebSocket connection
 * @param {AutomationApi} options.api
 * @param {object} options.config                     from buildAutomation()
 * @param {(existing: object) => Promise<boolean>} options.confirmReplace  ask the user
 * @param {number} [options.waitMs=8000]              how long to wait for the reload
 * @param {(step: string) => void} [options.onStep]
 * @returns {Promise<{entityId:string, readBack:object, identical:boolean, replaced:'none'|'own'|'foreign'}>}
 */
export async function publishAutomation({ connection, api, config, confirmReplace, waitMs = 8000, onStep = () => {} }) {
  if (!connection?.ready) throw new PublishError('closed', t('There is no connection to Home Assistant.'));
  const id = config.id;

  onStep('admin');
  const user = await connection.currentUser().catch(() => null);
  if (user && user.is_admin === false) throw new PublishError('not-admin', notAdminText());

  onStep('read');
  // First over WebSocket (a loaded automation with this id); only if there is
  // none is the REST route asked, which also sees one that is in the file without being loaded.
  let existing = null;
  const loadedId = await findAutomationEntity(connection, id).catch(() => null);
  if (loadedId) existing = await connection.automationConfig(loadedId).catch(() => null);
  if (!existing) existing = await api.get(id);
  let replaced = 'none';
  if (existing) {
    replaced = isManaged(existing) ? 'own' : 'foreign';
    if (replaced === 'foreign' && !(await confirmReplace(existing))) {
      throw new PublishError('cancelled', t('Nothing has been changed in Home Assistant.'));
    }
  }

  onStep('write');
  await api.save(id, config);

  // The reload runs after the reply; wait until the automation is loaded with the new content.
  onStep('reload');
  const deadline = Date.now() + waitMs;
  let reloadAsked = false;
  let entityId = null;
  let readBack = null;
  while (Date.now() < deadline) {
    entityId = await findAutomationEntity(connection, id).catch(() => null);
    if (entityId) {
      readBack = await connection.automationConfig(entityId).catch(() => null);
      if (readBack && sameAutomation(readBack, config)) break;
    }
    if (!reloadAsked && Date.now() > deadline - waitMs / 2) {
      // Normally unnecessary; Home Assistant reloads by itself after POST.
      reloadAsked = true;
      await connection.callService('automation', 'reload', { id }).catch(() => {});
    }
    await sleep(250);
  }
  onStep('verify');
  if (!entityId || !readBack) {
    // Saved in automations.yaml, but not loaded. Read the file again to tell the difference.
    const stored = await api.get(id).catch(() => null);
    if (stored && sameAutomation(stored, config)) {
      throw new PublishError('not-loaded', t('The automation has been saved in automations.yaml, but Home Assistant has not loaded it. Check that configuration.yaml contains "automation: !include automations.yaml", and see the log under Settings → System → Logs.'));
    }
    throw new PublishError('not-loaded', t('Home Assistant said the automation was saved, but it could not be read back. See the log under Settings → System → Logs.'));
  }
  return { entityId, readBack, identical: sameAutomation(readBack, config), replaced };
}
