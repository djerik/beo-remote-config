// IR blasters in Home Assistant that the tool can test codes through.
//
// Two kinds are supported:
//   'broadlink'  a `remote.*` entity from the Broadlink integration. The code is sent
//                with remote.send_command and command: ["b64:…"] (see broadlink.js).
//   'esphome'    an ESPHome device with the action `send_raw` from
//                transmitterYaml() in esphome-yaml.js. Home Assistant shows it
//                as esphome.<device name>_send_raw with the fields carrier_hz
//                and code (times in µs; pulses positive, spaces negative, as
//                ESPHome's transmit_raw).
//
// Home Assistant's `infrared` platform (introduced in 2026.4;
// https://www.home-assistant.io/integrations/infrared/, read 2026-11-29) is
// deliberately not used: it is a building block for other integrations and has no
// action that a user or a tool can call with its own timings.
//
// Pure logic without DOM; can run in Node.

import { t } from '../i18n.js';
import { toTimings } from '../sources/encoders.js';
import { codeToBroadlinkCommand, isSendable } from './broadlink.js';
import { SEND_RAW_ACTION } from './esphome-yaml.js';

/**
 * @typedef {Object} Blaster
 * @property {string} id               unique key, e.g. 'remote.living_room' or 'esphome.ir_living_room_send_raw'
 * @property {'broadlink'|'remote'|'esphome'} kind   'remote' = remote entity from another or unknown integration
 * @property {string} label
 * @property {boolean} available
 */

/**
 * Find possible IR blasters in the replies from get_states, get_services and
 * config/entity_registry/list (the last may be missing).
 * @returns {Blaster[]}
 */
export function findBlasters({ states = [], services = {}, entities = null } = {}) {
  const platform = new Map((entities || []).map((entry) => [entry.entity_id, entry.platform]));
  const out = [];
  for (const state of states || []) {
    const id = String(state?.entity_id ?? '');
    if (!id.startsWith('remote.')) continue;
    const from = platform.get(id);
    // Only Broadlink accepts "b64:" codes. If the integration is not known
    // (the registry could not be read), the entity is shown with a caveat.
    if (from && from !== 'broadlink') continue;
    out.push({
      id,
      kind: from === 'broadlink' ? 'broadlink' : 'remote',
      label: `${state.attributes?.friendly_name || id}${from === 'broadlink' ? ' (Broadlink)' : ''}`,
      available: state.state !== 'unavailable',
    });
  }
  const suffix = `_${SEND_RAW_ACTION}`;
  for (const [name, info] of Object.entries(services?.esphome || {})) {
    if (!name.endsWith(suffix)) continue;
    const fields = info?.fields;
    if (fields && !('code' in fields)) continue;
    out.push({ id: `esphome.${name}`, kind: 'esphome', label: `ESPHome: ${name.slice(0, -suffix.length)} (${SEND_RAW_ACTION})`, available: true });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** Signed timings, as ESPHome's transmit_raw wants them: pulse > 0, space < 0. */
export function signedTimings(code) {
  return toTimings(code).map((value, index) => (index % 2 === 0 ? Math.round(value) : -Math.round(value)));
}

/**
 * The call to Home Assistant that sends a code through an IR blaster.
 * @param {Blaster} blaster
 * @param {object} code   'nec', 'rc5' or 'raw'
 * @returns {{domain:string, service:string, serviceData:object, target:(object|undefined)}}
 */
export function blasterCall(blaster, code) {
  if (!isSendable(code)) throw new Error(t('Codes of type "{type}" cannot be sent through an IR blaster in Home Assistant.', { type: code?.type ?? '?' }));
  if (blaster?.kind === 'esphome') {
    return {
      domain: 'esphome',
      service: blaster.id.replace(/^esphome\./, ''),
      serviceData: { carrier_hz: Math.round(code.carrierHz), code: signedTimings(code) },
      target: undefined,
    };
  }
  if (blaster?.kind === 'broadlink' || blaster?.kind === 'remote') {
    return {
      domain: 'remote',
      service: 'send_command',
      serviceData: { command: [codeToBroadlinkCommand(code)] },
      target: { entity_id: blaster.id },
    };
  }
  throw new Error(t('Choose an IR blaster first.'));
}

/** Caveats the user should know before the code is sent; empty list if none. */
export function blasterNotes(blaster, code) {
  const notes = [];
  if (blaster?.kind !== 'esphome' && Number.isFinite(code?.carrierHz) && Math.abs(code.carrierHz - 38000) > 3000) {
    notes.push(t('Broadlink transmits at its own fixed carrier frequency (around 38 kHz); the code is at {khz} kHz.', { khz: Math.round(code.carrierHz / 100) / 10 }));
  }
  if (blaster?.kind === 'remote') notes.push(t('It has not been confirmed that this entity is a Broadlink; other integrations do not understand "b64:" codes.'));
  return notes;
}
