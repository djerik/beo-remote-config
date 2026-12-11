// The optional connection to the user's own Home Assistant, and the settings that
// belong to the Home Assistant features.
//
// PRIVACY: The URL and access token are only stored in this browser's
// localStorage (and only if the user asks for it). The token is only sent in the
// "auth" message to the URL the user typed (js/ha/ws-client.js).
// Nothing from here goes into the design file.
//
// Without a saved connection nothing happens: the module never opens a
// connection on its own and shows no messages.

import { t } from '../i18n.js';
import { blasterCall, findBlasters } from '../ha/blaster.js';
import { listEntityIcons } from '../ha/entity-icons.js';
import { AutomationApi, publishAutomation } from '../ha/config-api.js';
import { entityAreas } from '../ha/room.js';
import { HaConnection, HaError } from '../ha/ws-client.js';

const CONNECTION_KEY = 'beo-ha-connection-v1';
const PREFS_KEY = 'beo-ha-prefs-v1';

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null; // storage blocked or corrupt content
  }
}

function writeJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Settings that are not secret: ESPHome version, pins, event name etc. */
export const prefs = {
  enabled: false, // show "Trigger in Home Assistant…" at the code lists
  version: 'current',
  rxPin: '',
  txPin: '',
  event: '',
  dump: true,
  inverted: true,
  automationId: '', // empty = beo5_remote_buttons
  automationAlias: '', // empty = "Beo5 buttons"
  receiverDeviceId: '', // empty = events from all ESPHome devices
  ...(readJson(PREFS_KEY) || {}),
};

export function setPrefs(patch) {
  Object.assign(prefs, patch);
  writeJson(PREFS_KEY, prefs);
  emit();
}

/** The connection's state. Read by the UI; changed only here. */
export const ha = {
  /** 'off' | 'connecting' | 'on' | 'error' */
  status: 'off',
  /** user-facing text when status is 'error' */
  error: null,
  url: '',
  token: '',
  /** are URL and token saved in the browser? */
  saved: false,
  version: null,
  /** @type {string[]} the areas' names */
  areas: [],
  /** @type {import('../ha/blaster.js').Blaster[]} */
  blasters: [],
  blasterId: '',
  /** @type {ReturnType<typeof listEntityIcons>} entities that can be chosen for an HA button, with icon */
  entities: [],
  /** @type {{id:string, name:string}[]} the areas with id */
  areaList: [],
  /** @type {Map<string,string>} entity_id → area_id */
  areaOf: new Map(),
  /** @type {{id:string, name:string}[]} ESPHome devices (possible IR receivers) */
  receivers: [],
  /** is the token's user an administrator? null = unknown */
  isAdmin: null,
  /** @type {HaConnection|null} */
  connection: null,
};

const listeners = new Set();
export function onHaChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function emit() {
  for (const listener of listeners) listener();
}

const stored = readJson(CONNECTION_KEY);
if (stored && typeof stored.url === 'string' && typeof stored.token === 'string') {
  ha.url = stored.url;
  ha.token = stored.token;
  ha.blasterId = typeof stored.blasterId === 'string' ? stored.blasterId : '';
  ha.saved = true;
}

function save() {
  if (ha.saved) ha.saved = writeJson(CONNECTION_KEY, { url: ha.url, token: ha.token, blasterId: ha.blasterId });
}

const errorText = (error) => (error instanceof HaError ? error.message : String(error?.message ?? error));

/** Fetch areas and possible IR blasters. A failure in a single request is not fatal. */
export async function refresh() {
  const connection = ha.connection;
  if (!connection?.ready) return;
  const [states, services, entities, areas, devices, user] = await Promise.all([
    connection.getStates().catch(() => []),
    connection.getServices().catch(() => ({})),
    connection.listEntities().catch(() => null),
    connection.listAreas().catch(() => []),
    connection.listDevices().catch(() => []),
    connection.currentUser().catch(() => null),
  ]);
  if (ha.connection !== connection) return;
  ha.blasters = findBlasters({ states, services, entities });
  ha.entities = listEntityIcons({ states, entities });
  ha.areaList = (areas || []).map((area) => ({ id: String(area?.area_id ?? ''), name: String(area?.name ?? '').trim() })).filter((a) => a.id && a.name);
  ha.areas = ha.areaList.map((a) => a.name);
  ha.areaOf = entityAreas({ entities, devices });
  const espDevices = new Set((entities || []).filter((e) => e?.platform === 'esphome' && e.device_id).map((e) => e.device_id));
  ha.receivers = (devices || []).filter((d) => espDevices.has(d?.id)).map((d) => ({ id: d.id, name: String(d.name_by_user || d.name || d.id) }));
  ha.isAdmin = typeof user?.is_admin === 'boolean' ? user.is_admin : null;
  if (!ha.blasters.some((b) => b.id === ha.blasterId)) ha.blasterId = ha.blasters.length === 1 ? ha.blasters[0].id : '';
  emit();
}

/**
 * Connect. Resolves to true on success; on failure the explanation is in ha.error.
 * @param {{url:string, token:string, remember:boolean}} input
 */
export async function connect({ url, token, remember }) {
  disconnect(false);
  ha.url = String(url ?? '').trim();
  ha.token = String(token ?? '').trim();
  ha.status = 'connecting';
  ha.error = null;
  emit();
  const connection = new HaConnection({ url: ha.url, token: ha.token });
  ha.connection = connection;
  try {
    const info = await connection.connect();
    if (ha.connection !== connection) return false;
    ha.status = 'on';
    ha.version = info.haVersion;
    connection.onClose = () => {
      if (ha.connection !== connection) return;
      ha.connection = null;
      ha.status = 'error';
      ha.error = t('The connection to Home Assistant was lost. Choose "Connect" to open it again.');
      clearLists();
      emit();
    };
    if (remember) {
      ha.saved = true;
      save();
      if (!ha.saved) ha.error = t('The connection works, but the browser does not allow saving it; it must be entered again next time.');
    } else if (ha.saved) {
      writeJson(CONNECTION_KEY, null);
      ha.saved = false;
    }
    emit();
    await refresh();
    return true;
  } catch (error) {
    if (ha.connection !== connection) return false;
    ha.connection = null;
    ha.status = 'error';
    ha.error = errorText(error);
    emit();
    return false;
  }
}

function clearLists() {
  ha.blasters = [];
  ha.areas = [];
  ha.entities = [];
  ha.areaList = [];
  ha.areaOf = new Map();
  ha.receivers = [];
  ha.isAdmin = null;
}

/** Connect with the saved URL and token, if any. Silent on failure. */
export function connectSaved() {
  if (ha.saved && ha.url && ha.token && ha.status === 'off') return connect({ url: ha.url, token: ha.token, remember: true });
  return Promise.resolve(false);
}

export function disconnect(notify = true) {
  ha.connection?.close();
  ha.connection = null;
  ha.status = 'off';
  ha.error = null;
  ha.version = null;
  clearLists();
  if (notify) emit();
}

/** Disconnect, and delete the URL and token from the browser and from memory. */
export function forget() {
  disconnect(false);
  writeJson(CONNECTION_KEY, null);
  ha.url = '';
  ha.token = '';
  ha.blasterId = '';
  ha.saved = false;
  emit();
}

export function setBlaster(id) {
  ha.blasterId = id;
  save();
  emit();
}

export const currentBlaster = () => ha.blasters.find((b) => b.id === ha.blasterId) ?? null;

/**
 * Send a code through the chosen IR blaster. Throws an Error with a user-facing message.
 * @param {object} code
 */
export async function sendCode(code) {
  if (ha.status !== 'on' || !ha.connection) throw new Error(t('There is no connection to Home Assistant.'));
  const blaster = currentBlaster();
  if (!blaster) throw new Error(t('First choose an IR blaster under Home Assistant → Test codes.'));
  const call = blasterCall(blaster, code);
  await ha.connection.callService(call.domain, call.service, call.serviceData, call.target);
  return blaster;
}

/**
 * Send the automation to Home Assistant (see js/ha/config-api.js).
 * @param {object} config  from buildAutomation()
 * @param {(existing: object) => Promise<boolean>} confirmReplace
 * @param {(step: string) => void} [onStep]
 */
export function publish(config, confirmReplace, onStep) {
  if (ha.status !== 'on' || !ha.connection) return Promise.reject(new Error(t('There is no connection to Home Assistant.')));
  const api = new AutomationApi({ url: ha.url, token: ha.token });
  return publishAutomation({ connection: ha.connection, api, config, confirmReplace, onStep });
}
