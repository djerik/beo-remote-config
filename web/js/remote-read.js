// Parsing of what can be read out of the remote without changing it:
// the service counters (command 0xB) and the button state (command 0xA).
// Background and evidence: analysis/05-reading-back.md.
//
// This file sends nothing to any device; it only computes on bytes.

import { formatNumber, t } from './i18n.js';
import { BUTTON_STATE_LENGTH } from './protocol.js';

export const SERVICE_COUNTERS_LENGTH = 180;

const MS_PER_HOUR = 3600000;

// The layout follows B&O's own structure SERVICE_COUNTERS (45 words of 32 bits):
// 10 counters, 25 key counters, mute, four 64-bit times in milliseconds and
// finally "battery low". `word` is the word's number in the reply.
const COUNTS = [
  [0, 'power_up_count', () => t('Power-ups')],
  [1, 'wake_up_from_ball_count', () => t('Woken by the ball')],
  [2, 'wake_up_from_touchpad_count', () => t('Woken by a touch on the screen')],
  [3, 'wake_up_from_keypad_count', () => t('Woken by a key')],
  [4, 'wake_up_from_wheel_count', () => t('Woken by the wheel')],
  [5, 'controlled_power_down_count', () => t('Controlled power-downs')],
  [6, 'configuration_download_count', () => t('Configuration downloads')],
  [7, 'channel_number_change_count', () => t('Channel number edits')],
  [8, 'default_configuration_selected_count', () => t('Default configuration selected')],
  [9, 'touchpad_press_count', () => t('Touch screen presses')],
  [10, 'keypad_press_count[0]', () => t('Key: none')],
  [11, 'keypad_press_count[1]', () => t('Key: up')],
  [12, 'keypad_press_count[2]', () => t('Key: down')],
  [13, 'keypad_press_count[3]', () => t('Key: right')],
  [14, 'keypad_press_count[4]', () => t('Key: left')],
  [15, 'keypad_press_count[5]', () => t('Key: play')],
  [16, 'keypad_press_count[6]', () => t('Key: stop')],
  [17, 'keypad_press_count[7]', () => t('Key: back')],
  [18, 'keypad_press_count[8]', () => t('Key: standby')],
  [19, 'keypad_press_count[9]', () => t('Joystick: up')],
  [20, 'keypad_press_count[10]', () => t('Joystick: down')],
  [21, 'keypad_press_count[11]', () => t('Joystick: right')],
  [22, 'keypad_press_count[12]', () => t('Joystick: left')],
  [23, 'keypad_press_count[13]', () => t('Key: green')],
  [24, 'keypad_press_count[14]', () => t('Key: yellow')],
  [25, 'keypad_press_count[15]', () => t('Key: blue')],
  [26, 'keypad_press_count[16]', () => t('Key: red')],
  [27, 'keypad_press_count[17]', () => t('Key: OK')],
  [28, 'keypad_press_count[18]', () => t('Key: digits')],
  [29, 'keypad_press_count[19]', () => t('Key: return')],
  [30, 'keypad_press_count[20]', () => t('Key: scene')],
  [31, 'keypad_press_count[21]', () => t('Wheel: right')],
  [32, 'keypad_press_count[22]', () => t('Wheel: left')],
  [33, 'keypad_press_count[23]', () => t('Wheel: fast right')],
  [34, 'keypad_press_count[24]', () => t('Wheel: fast left')],
  [35, 'mute_count', () => t('Mute')],
  [44, 'battery_gone_low_count', () => t('Battery low')],
];

const TIMES = [
  [36, 'on_milliseconds', () => t('Total on time')],
  [38, 'active_milliseconds', () => t('Active')],
  [40, 'in_charger_milliseconds', () => t('In the charger')],
  [42, 'in_usb_milliseconds', () => t('Connected to USB')],
];

/**
 * @typedef {Object} ServiceCounter
 * @property {number} word        first word in the reply (0-44)
 * @property {string} field       the field name in B&O's structure
 * @property {string} label       name in the user's language
 * @property {'count'|'time'} kind
 * @property {number} value       number of times, or milliseconds for times
 * @property {(number|null)} hours  times only
 */

/**
 * Parse the 180 bytes from command 0xB.
 * @param {Uint8Array} bytes
 * @returns {ServiceCounter[]} in the same order as in the reply
 */
export function parseServiceCounters(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== SERVICE_COUNTERS_LENGTH) {
    throw new RangeError(t('The service counters must be {expected} bytes; {n} arrived.', {
      expected: SERVICE_COUNTERS_LENGTH, n: bytes?.length ?? 0,
    }));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const word = (index) => view.getUint32(index * 4, true);
  const rows = [];
  for (const [index, field, label] of COUNTS) {
    rows.push({ word: index, field, label: label(), kind: 'count', value: word(index), hours: null });
  }
  for (const [index, field, label] of TIMES) {
    // 64 bits, low half first. Up to 2^53 ms (285,000 years) is exact as a number.
    const value = word(index + 1) * 0x100000000 + word(index);
    rows.push({ word: index, field, label: label(), kind: 'time', value, hours: value / MS_PER_HOUR });
  }
  return rows.sort((a, b) => a.word - b.word);
}

/** The value as text: a count, or hours with one decimal (and days, when there are many). */
export function formatCounterValue(counter) {
  if (counter.kind === 'count') return formatNumber(counter.value);
  const hours = formatNumber(counter.hours, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (counter.hours < 48) return t('{hours} hours', { hours });
  const days = formatNumber(counter.hours / 24, { maximumFractionDigits: 0 });
  return t('{hours} hours (about {days} days)', { hours, days });
}

// --- Button state (command 0xA) -------------------------------------------

/** 4 bytes of checksum + 30,000 entries of 4 bytes = 120,004 bytes. */
export const BUTTON_STATE_ENTRIES = 30000;

/**
 * @typedef {Object} ButtonState
 * @property {number} configCrc   checksum of the configuration the state belongs to
 *                                (as held in the remote's memory; not the file's own)
 * @property {number} used        number of entries up to and including the last non-zero one
 * @property {Array<{id:number, channel:number, hidden:boolean, marked:boolean}>} entries
 *                                entries with content: channel number, hidden or marked
 */

/**
 * Parse the 120,004 bytes from command 0xA: the firmware's table of what can
 * change per button while the remote is in use. The table does NOT contain
 * the configuration (no texts, menus or IR codes).
 * @param {Uint8Array} bytes
 * @returns {ButtonState}
 */
export function parseButtonState(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== BUTTON_STATE_LENGTH) {
    throw new RangeError(t('The button state must be {expected} bytes; {n} arrived.', {
      expected: BUTTON_STATE_LENGTH, n: bytes?.length ?? 0,
    }));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const entries = [];
  let used = 0;
  for (let id = 0; id < BUTTON_STATE_ENTRIES; id += 1) {
    const raw = view.getUint32(4 + id * 4, true);
    if (raw === 0) continue;
    used = id + 1;
    const flags = (raw >>> 16) & 0xff;
    const channel = raw & 0xffff;
    const hidden = (flags & 1) !== 0;
    const marked = (flags & 2) !== 0;
    if (channel !== 0 || hidden || marked) entries.push({ id, channel, hidden, marked });
  }
  return { configCrc: view.getUint32(0, true), used, entries };
}
