// Activities: a source built from several devices, e.g. picture from the TV, sound
// from the amplifier and navigation from the player. Pure logic, no DOM.
//
// The result is an ordinary source in the design (keys, on-screen buttons and codes
// sent when the source is selected), so everything can be edited by hand afterwards.

import { GRID, HARD_KEYS, createButton, createSource, newId } from '../design/model.js';
import { t, tc } from '../i18n.js';
import { DEFAULT_BUTTON_LIMIT, KEY_GROUPS, deviceName, functionCode, guessKind, keyEvents, keypadButtons, prettyName, remainingButtons, shortDeviceName } from './keymap.js';

/** The roles a device can have in an activity. */
export const ROLES = Object.freeze([
  { id: 'volume', label: tc('role', 'Sound'), hint: t('the wheel and mute'), role: tc('role', 'sound') },
  { id: 'navigation', label: t('Navigation and playback'), hint: t('arrows, GO, Back, colour keys, play, stop and wind'), role: t('navigation') },
  { id: 'channels', label: t('Channels and digits'), hint: t('step up/down and the digit page'), role: t('channels') },
]);

const count = (list, test) => list.filter(test).length;

/**
 * Propose roles and startup for a set of devices.
 * @param {{entry:object, functions:object[], mapping:import('./keymap.js').Mapping}[]} devices
 * @returns {{roles: {volume:(number|null), navigation:(number|null), channels:(number|null)},
 *            startup: {device:number, index:number}[], powerOff: {device:number, index:number}[]}}
 */
export function proposeActivity(devices) {
  const mapped = (device, keys) => count(keys, (key) => device.mapping.keys[key] !== null);
  const best = (score) => {
    let winner = null;
    let top = 0;
    devices.forEach((device, i) => {
      const value = score(device, i);
      if (value > top) {
        top = value;
        winner = i;
      }
    });
    return winner;
  };
  // Sound: preferably an amplifier; otherwise the first device with volume.
  const volume = best((d) => (d.mapping.keys.WheelRight !== null ? (guessKind(d.entry) === 'audio' ? 3 : 2) : 0));
  // Navigation: the device with the most arrow and playback keys. On a tie the last one
  // added wins (typically the player), and a device included only for sound is picked last.
  const navigation = best((d, i) => mapped(d, KEY_GROUPS.navigation) * 10 + (i === volume ? 0 : 5) + i / 100);
  // Channels: the navigation device if it has digits or channel step; otherwise another one that does.
  const hasChannels = (d) => Object.keys(d.mapping.digits).length * 2 + mapped(d, KEY_GROUPS.channels);
  const channels = navigation !== null && hasChannels(devices[navigation]) > 0 ? navigation : best((d) => hasChannels(d));

  const startup = [];
  const powerOff = [];
  devices.forEach((device, i) => {
    // Only discrete power-on codes are sent automatically; a toggle code would turn off a device that is already on.
    if (device.mapping.select !== null) startup.push({ device: i, index: device.mapping.select });
    const off = device.mapping.keys.StandBy;
    if (off !== null) powerOff.push({ device: i, index: off });
  });
  return { roles: { volume, navigation, channels }, startup, powerOff };
}

/**
 * A macro of codes with a pause between them. A step that is itself a pause
 * ({ type: 'pause', ms }) replaces the ordinary pause at that point.
 */
export function macro(codes, pauseMs) {
  const out = [];
  for (const code of codes) {
    const last = out[out.length - 1];
    if (code.type === 'pause') {
      if (!out.length || code.ms <= 0) continue;
      if (last.type === 'pause') last.ms = Math.max(last.ms, code.ms);
      else out.push({ type: 'pause', ms: code.ms });
      continue;
    }
    if (last && last.type !== 'pause' && pauseMs > 0) out.push({ type: 'pause', ms: pauseMs });
    out.push(code);
  }
  while (out.length && out[out.length - 1].type === 'pause') out.pop();
  return out;
}

/**
 * Build an activity as a source.
 *
 * @param {Object} input
 * @param {string} input.name
 * @param {'video'|'audio'|'other'} [input.kind]
 * @param {{entry:object, functions:object[], mapping:import('./keymap.js').Mapping}[]} input.devices
 * @param {{volume:(number|null), navigation:(number|null), channels:(number|null)}} input.roles  indexes into devices
 * @param {({device:number, index:number}|{pauseMs:number})[]} [input.startup]
 *        codes sent when the source is selected, in order; { pauseMs } is a longer pause, e.g. while a TV powers on
 * @param {{device:number, index:number}[]} [input.powerOff]  codes on the standby key and the "All off" button
 * @param {Object} [input.options]
 * @param {number} [input.options.pauseMs=500]        pause between the codes in the two macros
 * @param {boolean} [input.options.repeat=true]
 * @param {('first'|'last'|'submenu'|'none')} [input.options.digits='last']
 * @param {number} [input.options.buttonLimit]
 * @returns {import('../design/model.js').Source}
 */
export function buildActivity({ name, kind, devices, roles, startup = [], powerOff = [], options = {} }) {
  const pauseMs = Number.isFinite(options.pauseMs) ? Math.max(0, Math.round(options.pauseMs)) : 500;
  const repeat = options.repeat !== false;
  const placement = options.digits ?? 'last';
  const limit = options.buttonLimit ?? DEFAULT_BUTTON_LIMIT;
  const codeOf = (d, index) => functionCode(devices[d].functions[index], devices[d].entry);
  const valid = (step) => devices[step.device]?.functions[step.index]?.code;

  const source = createSource(name || t('Activity'), kind || 'video');
  /** Functions placed on a key, per device. */
  const used = devices.map(() => []);

  for (const [group, keys] of Object.entries(KEY_GROUPS)) {
    const d = roles[group];
    if (d === null || d === undefined || !devices[d]) continue;
    for (const key of keys) {
      const index = devices[d].mapping.keys[key];
      if (index === null || index === undefined) continue;
      source.hardKeys[key] = keyEvents(codeOf(d, index), key, repeat);
      used[d].push(index);
    }
  }

  const offSteps = powerOff.filter(valid);
  if (offSteps.length) {
    source.hardKeys.StandBy = { short: macro(offSteps.map((s) => codeOf(s.device, s.index)), pauseMs) };
  }
  const isPause = (step) => Number.isFinite(step?.pauseMs);
  source.select = macro(
    startup.filter((s) => isPause(s) || valid(s)).map((s) => (isPause(s) ? { type: 'pause', ms: Math.round(s.pauseMs) } : codeOf(s.device, s.index))),
    pauseMs,
  );

  // On-screen buttons: the navigation device's other functions at the top level; each of the
  // other devices gets a submenu with its functions.
  const main = roles.navigation ?? roles.channels ?? 0;
  const buttonsFor = (d) => {
    const device = devices[d];
    const digitIndexes = d === roles.channels && placement !== 'none' ? [...Object.values(device.mapping.digits), ...device.mapping.digitExtras] : [];
    return remainingButtons(device.mapping, [...used[d], ...digitIndexes])
      .filter((index) => !String(device.mapping.items[index].id || '').startsWith('digit:') || !digitIndexes.length)
      .slice(0, limit)
      .map((index) => {
        const button = createButton(device.mapping.items[index].label || prettyName(device.functions[index].name));
        button.events = { short: [codeOf(d, index)] };
        return button;
      });
  };

  const top = [];
  if (offSteps.length > 1) {
    const all = createButton(t('All off'));
    all.events = { short: macro(offSteps.map((s) => codeOf(s.device, s.index)), pauseMs) };
    top.push(all);
  }
  devices.forEach((device, d) => {
    if (d === main) return;
    const children = buttonsFor(d);
    if (!children.length) return;
    const parent = createButton(shortDeviceName(device.entry).slice(0, 24));
    parent.children = children;
    top.push(parent);
  });
  if (devices[main]) top.push(...buttonsFor(main));

  const ch = roles.channels;
  const digits = ch !== null && ch !== undefined && devices[ch] ? devices[ch].mapping.digits : {};
  if (placement === 'none' || !Object.keys(digits).length) {
    source.buttons = top;
  } else {
    const labelOf = (index) => devices[ch].mapping.items[index].label;
    const pad = (page) => keypadButtons(digits, devices[ch].mapping.digitExtras, labelOf, (index) => codeOf(ch, index), page);
    if (placement === 'submenu') {
      const parent = createButton(t('Digits'));
      parent.children = pad(1);
      source.buttons = [parent, ...top];
    } else {
      const perPage = GRID.rows * GRID.columns;
      source.buttons = [...pad(placement === 'last' ? Math.ceil(top.length / perPage) + 1 : 1), ...top];
    }
  }

  source.devices = devices.map((device, d) => {
    const mine = ROLES.filter((r) => roles[r.id] === d).map((r) => r.role);
    return { id: newId('d'), label: deviceName(device.entry, ' '), ref: device.entry?.ref ?? null, ...(mine.length ? { role: mine.join(', ') } : {}) };
  });
  return source;
}

/**
 * The keys for "sound for the whole room": the wheel and mute from one device.
 * @param {{up:(number|null), down:(number|null), mute:(number|null)}} picks  function indexes
 * @returns {Object.<string, import('../design/model.js').EventCodes>}
 */
export function volumeKeys(entry, functions, picks, repeat = true) {
  const keys = {};
  const set = (key, index) => {
    if (index === null || index === undefined || !functions[index]?.code) return;
    keys[key] = keyEvents(functionCode(functions[index], entry), key, repeat);
  };
  set('WheelRight', picks.up);
  set('WheelRightFast', picks.up);
  set('WheelLeft', picks.down);
  set('WheelLeftFast', picks.mute);
  return keys;
}

/**
 * Where a key in a source gets its codes from.
 * @returns {{from: 'source'|'zone'|'default', events: (object|null)}}
 */
export function effectiveKey(zone, source, keyName) {
  const has = (events) => events && Object.values(events).some((list) => Array.isArray(list) && list.length);
  const own = source?.hardKeys?.[keyName];
  if (has(own)) return { from: 'source', events: own };
  const shared = zone?.hardKeys?.[keyName];
  if (has(shared)) return { from: 'zone', events: shared };
  return { from: 'default', events: null };
}

export const KEY_LABEL = Object.freeze(Object.fromEntries(HARD_KEYS.map((k) => [k.name, k.label])));
