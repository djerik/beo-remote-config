// What an HA button should do in Home Assistant.
//
// An HA button only sends a code; Home Assistant does something when the code
// arrives (see automation.js). What that is gets stored with the code in its free-form
// `origin`:
//
//   origin.ha.entity = 'light.living_room'
//   origin.ha.action = { action: 'light.toggle', target: { entity_id: 'light.living_room' }, data?: { … } }
//
// The actions per domain have been checked against services.yaml in Home Assistant's
// source code (github.com/home-assistant/core, branch dev, read 2026-12-06):
//   climate: turn_on, turn_off, toggle, set_temperature …
//   cover: open_cover, close_cover, stop_cover, toggle …
//   media_player: toggle, turn_on, turn_off, volume_up, volume_down, media_play_pause,
//                 media_next_track, media_previous_track …
//   fan: turn_on, turn_off, toggle, increase_speed, decrease_speed …
//   lock: lock, unlock, open · vacuum: start, pause, stop, return_to_base …
//   automation: trigger, turn_on, turn_off, toggle
// The key "action:" (instead of "service:") applies from Home Assistant 2024.8.
//
// The list is deliberately short: the actions that make sense from a single button. The
// first in each list is the default. Other actions can be typed by hand.
//
// Pure logic without DOM; can run in Node.

import { t } from '../i18n.js';

const A = (service, label, extra = {}) => ({ service, label, ...extra });

/** Actions per domain; the first is the default. */
export const DOMAIN_ACTIONS = Object.freeze({
  light: [A('toggle', t('On/off (toggle)')), A('turn_on', t('Power on')), A('turn_off', t('Power off'))],
  switch: [A('toggle', t('On/off (toggle)')), A('turn_on', t('Power on')), A('turn_off', t('Power off'))],
  input_boolean: [A('toggle', t('On/off (toggle)')), A('turn_on', t('Power on')), A('turn_off', t('Power off'))],
  fan: [A('toggle', t('On/off (toggle)')), A('turn_on', t('Power on')), A('turn_off', t('Power off')), A('increase_speed', t('Faster')), A('decrease_speed', t('Slower'))],
  scene: [A('turn_on', t('Activate the scene'))],
  script: [A('turn_on', t('Run the script'))],
  cover: [A('toggle', t('Up/down (toggle)')), A('open_cover', t('Open / raise')), A('close_cover', t('Close / lower')), A('stop_cover', t('Stop'))],
  media_player: [
    A('toggle', t('On/off (toggle)')),
    A('media_play_pause', t('Play/pause')),
    A('volume_up', t('Volume up')),
    A('volume_down', t('Volume down')),
    A('media_next_track', t('Next')),
    A('media_previous_track', t('Previous')),
    A('turn_on', t('Power on')),
    A('turn_off', t('Power off')),
  ],
  climate: [
    A('toggle', t('On/off (toggle)')),
    A('turn_on', t('Power on')),
    A('turn_off', t('Power off')),
    A('set_temperature', t('Set temperature'), { fields: [{ key: 'temperature', label: t('Temperature (°C)'), min: 5, max: 35, step: 0.5, value: 21 }] }),
  ],
  lock: [A('lock', t('Lock')), A('unlock', t('Unlock'))],
  vacuum: [A('start', t('Start')), A('return_to_base', t('Return to dock')), A('pause', t('Pause')), A('stop', t('Stop'))],
  button: [A('press', t('Press'))],
  input_button: [A('press', t('Press'))],
  automation: [A('trigger', t('Run the automation')), A('toggle', t('Enable/disable (toggle)')), A('turn_on', t('Enable')), A('turn_off', t('Disable'))],
  valve: [A('toggle', t('Open/close (toggle)')), A('open_valve', t('Open')), A('close_valve', t('Close'))],
});

/** For domains without their own list: Home Assistant's generic actions. */
const GENERIC = Object.freeze([
  { domain: 'homeassistant', service: 'toggle', label: t('On/off (toggle)') },
  { domain: 'homeassistant', service: 'turn_on', label: t('Power on') },
  { domain: 'homeassistant', service: 'turn_off', label: t('Power off') },
]);

const ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;
/** Is the text an entity ID like "light.living_room"? */
export const isEntityId = (text) => ID.test(String(text ?? ''));
/** Is the text an action name like "light.toggle"? */
export const isActionName = isEntityId;

export const domainOf = (entityId) => String(entityId ?? '').split('.')[0];

/**
 * The actions offered for an entity.
 * @returns {{id:string, label:string, fields?:object[]}[]}  id is the full name, e.g. 'light.toggle'
 */
export function actionChoices(entityIdOrDomain) {
  const domain = String(entityIdOrDomain ?? '').includes('.') ? domainOf(entityIdOrDomain) : String(entityIdOrDomain ?? '');
  const own = DOMAIN_ACTIONS[domain];
  if (own) return own.map((a) => ({ id: `${domain}.${a.service}`, label: a.label, ...(a.fields ? { fields: a.fields } : {}) }));
  return GENERIC.map((a) => ({ id: `${a.domain}.${a.service}`, label: a.label }));
}

/** The default action for an entity (the first in the list). */
export const defaultActionId = (entityIdOrDomain) => actionChoices(entityIdOrDomain)[0].id;

const cleanNumber = (value) => {
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/**
 * Build the action that is stored with the code.
 * @param {{actionId:string, entityId?:string, areaId?:string, data?:object}} input
 * @returns {{action:string, target:object, data?:object}}  throws Error with text for the user
 */
export function makeAction({ actionId, entityId, areaId, data }) {
  const action = String(actionId ?? '').trim();
  if (!isActionName(action)) throw new Error(t('"{action}" is not a valid action name. Write it as type.action, e.g. light.toggle.', { action }));
  const target = {};
  if (entityId !== undefined && entityId !== null && String(entityId).trim() !== '') {
    const id = String(entityId).trim();
    if (!isEntityId(id)) throw new Error(t('"{id}" is not a valid entity ID. Write it as type.name, e.g. light.living_room.', { id }));
    target.entity_id = id;
  }
  if (areaId) target.area_id = String(areaId);
  if (!target.entity_id && !target.area_id) throw new Error(t('Pick an entity in Home Assistant, or type its ID.'));
  const out = { action, target };
  const choice = actionChoices(target.entity_id ?? domainOf(action)).find((c) => c.id === action);
  const extra = {};
  for (const field of choice?.fields ?? []) {
    const n = cleanNumber(data?.[field.key] ?? field.value);
    if (n === null || n < field.min || n > field.max) throw new Error(t('{label} must be a number from {min} to {max}.', { label: field.label, min: field.min, max: field.max }));
    extra[field.key] = n;
  }
  // Data that does not belong to a known field (typed by hand) is included as is.
  for (const [key, value] of Object.entries(data ?? {})) if (!(key in extra) && /^[a-z_][a-z0-9_]*$/.test(key)) extra[key] = value;
  if (Object.keys(extra).length) out.data = extra;
  return out;
}

/** Read hand-typed data as a JSON object; empty text gives undefined. */
export function parseDataText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return undefined;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(t('Data must be written as JSON, e.g. {"brightness_pct": 50}.'));
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(t('Data must be written as JSON, e.g. {"brightness_pct": 50}.'));
  return value;
}

/** Is this a valid stored action? */
export function isValidAction(value) {
  if (!value || typeof value !== 'object' || !isActionName(value.action)) return false;
  const target = value.target;
  if (!target || typeof target !== 'object') return false;
  const ok = (v) => (Array.isArray(v) ? v.length > 0 && v.every((x) => typeof x === 'string' && x) : typeof v === 'string' && v !== '');
  if (!ok(target.entity_id) && !ok(target.area_id)) return false;
  if (target.entity_id && ![target.entity_id].flat().every(isEntityId)) return false;
  return value.data === undefined || (value.data !== null && typeof value.data === 'object' && !Array.isArray(value.data));
}

/** The action stored with an HA button's code, or null. */
export function triggerAction(code) {
  const action = code?.origin?.ha?.action;
  return isValidAction(action) ? action : null;
}

/**
 * Store (or remove with action = null) the action with an HA button's code. Modifies the code.
 * @param {object} code
 * @param {{action: object|null, entity?: string|null}} what
 */
export function setTriggerAction(code, { action, entity }) {
  if (!code?.origin?.ha) return false;
  const ha = code.origin.ha;
  if (action) {
    if (!isValidAction(action)) throw new Error(t('The action is incomplete.'));
    ha.action = structuredClone(action);
  } else {
    delete ha.action;
  }
  const chosen = entity ?? action?.target?.entity_id ?? null;
  if (typeof chosen === 'string' && chosen) ha.entity = chosen;
  else if (entity === null) delete ha.entity;
  return true;
}

/** Short readable text, e.g. "light.toggle → light.living_room". */
export function describeAction(action) {
  if (!isValidAction(action)) return '';
  const target = action.target.entity_id ? [action.target.entity_id].flat().join(', ') : t('the area {area}', { area: [action.target.area_id].flat().join(', ') });
  const data = action.data ? ` ${JSON.stringify(action.data)}` : '';
  return `${action.action} → ${target}${data}`;
}

/** The readable label for an action ID, e.g. 'light.toggle' → 'On/off (toggle)'. */
export function actionLabel(actionId, entityId) {
  return actionChoices(entityId ?? domainOf(actionId)).find((c) => c.id === actionId)?.label ?? actionId;
}
