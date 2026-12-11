// Converts IR codes from the design model (js/design/model.js) into code records in
// the configuration file. The word layouts are in analysis/02-config-format.md, section 3.

import { PROTOCOL } from './binary.js';
import { t } from '../i18n.js';

/** Error in a single IR code. The text is in the selected language and can be shown directly. */
export class IrEncodeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IrEncodeError';
  }
}

/**
 * B&O commands that set the SENDS_PANEL_OFF bit on the button.
 *
 * WHAT THE BIT DOES. "Panel" is not the remote's screen but a state in
 * the remote ("panel on"), meaning the product is waiting for more
 * presses, e.g. after GOTO or PICTURE_FORMAT:
 *
 *   - The serializer's events are called UI_EVENT_SET_PANEL_OFF (4) and
 *     UI_EVENT_SHORT/CONTINUOUS/LONG_WHILE_PANEL_ON (5-7) (CONTAINER_T.EVENT_ID).
 *     In B&O's XML they are stIRDelay + stIRDelayTimer (e.g. "PANEL_OFF" after
 *     24000 ms) and stIR2/stShortPressCommand2 (the code while the panel is on,
 *     e.g. just the digit instead of GOTO + digit).
 *   - The firmware (Beo5.bin, the routine at 0x0800FC08 that sends a button's codes):
 *     a button with event 4 sets the state byte at +0x9ED4 to 1, remembers
 *     the button and starts a timer (PANEL_OFF_TIMER_EVENT). Before a button WITH
 *     bit 0x200000 sends its first code, and only if the byte is set, a
 *     routine is called on the timer (0x080283E4) and the byte is cleared (0x0800FCFC-FD1C
 *     and 0x08010548-5C). So the button has itself sent PANEL_OFF, EXIT or
 *     STANDBY, and the pending "turn the panel off" code is redundant.
 *   - The serializer sets the bit for all events except 4 when the code text
 *     contains one of the three commands (BUTTON_T.ParseButtonIr).
 *
 * So the bit does not turn the screen off and does not move to another screen; the
 * latter is controlled by the button's leave type (see Builder.hardKey on Standby). For
 * third-party codes it is not set, not even on Standby: B&O's serializer
 * does not do it, and a design cannot put the remote into "panel on"
 * (the model has neither event 4 nor 5-7), so the bit would have no effect.
 */
const PANEL_OFF_COMMANDS = new Set(['PANEL_OFF', 'EXIT', 'STANDBY']);

function fail(message) {
  throw new IrEncodeError(message);
}

/** `what` is the field's name with a definite article, or a function returning it (used only on errors). */
function uint(value, what, max = 0xffffffff) {
  const name = () => (typeof what === 'function' ? what() : what);
  if (!Number.isFinite(value)) fail(t('{what} is missing or is not a number.', { what: name() }));
  const v = Math.round(value);
  if (v < 0 || v > max) fail(t('{what} ({value}) is outside 0-{max}.', { what: name(), value, max }));
  return v;
}

/** Error texts for looking up an address or a command in the B&O table. */
const LOOKUP_ERRORS = Object.freeze({
  address: {
    missing: () => t('The B&O code has no address.'),
    noTable: (name) => t('Unknown B&O address "{name}": no B&O code table is available.', { name }),
    unknown: (name) => t('Unknown B&O address "{name}".', { name }),
  },
  command: {
    missing: () => t('The B&O code has no command.'),
    noTable: (name) => t('Unknown B&O command "{name}": no B&O code table is available.', { name }),
    unknown: (name) => t('Unknown B&O command "{name}".', { name }),
  },
});

/** @param {('address'|'command')} what */
function lookup(table, name, what) {
  const errors = LOOKUP_ERRORS[what];
  if (typeof name !== 'string' || name === '') fail(errors.missing());
  if (!table) fail(errors.noTable(name));
  let value = table[name];
  if (value === undefined) value = table[name.toUpperCase()];
  if (value === undefined) fail(errors.unknown(name));
  return value;
}

/** Packs a string of '0'/'1' into bytes, MSB first, padded with zeros. */
export function packBits(bits) {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i += 1) {
    if (bits[i] === '1') out[i >> 3] |= 0x80 >> (i & 7);
  }
  return out;
}

function u32List(values) {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint32(4 * i, v, true));
  return out;
}

function encodeBeo(code, ctx) {
  const table = (ctx && ctx.beoTable) || {};
  const address = uint(lookup(table.addresses, code.address, 'address'), () => t('The address "{name}"', { name: code.address }), 31);
  const command = uint(lookup(table.commands, code.command, 'command'), () => t('The command "{name}"', { name: code.command }), 255);
  const flags = code.follow === undefined || code.follow === null ? 0 : uint(code.follow, () => t('The "follow" field'), 6);
  const link = code.link ? 0x80000000 : 0;
  if (code.format === 'F0') {
    const word = (link | (address << 23) | (command << 15)) >>> 0;
    return { protocol: PROTOCOL.BEO_F0, flags, words: [word], lists: [] };
  }
  if (code.format === 'F1') {
    const unit = code.unit === undefined || code.unit === null ? 0 : uint(code.unit, () => t('The unit number'), 7);
    const word = (link | 0x10000000 | (address << 23) | (unit << 20) | (command << 12)) >>> 0;
    return { protocol: PROTOCOL.BEO_F1, flags, words: [word], lists: [] };
  }
  return fail(t('Unknown B&O format "{format}" (expected F0 or F1).', { format: code.format }));
}

function encodeNec(code) {
  const bits = String(code.bits ?? '');
  if (!/^[01]+$/.test(bits)) fail(t('The NEC code must have a bit string of 0s and 1s.'));
  const carrier = uint(code.carrierHz, () => t('The carrier frequency'));
  const mark = uint(code.mark, () => t('The pulse length (mark)'));
  const space0 = uint(code.space0, () => t('The pause for bit 0'));
  const space1 = uint(code.space1, () => t('The pause for bit 1'));
  const preMark = uint(code.preMark, () => t('The leading pulse'));
  const preSpace = uint(code.preSpace, () => t('The leading pause'));
  const gap = uint(code.gap, () => t('The pause after the signal'));
  const repeat = code.repeat ?? 'none';
  let altType = 0;
  let altPreSpace = preSpace;
  let altBits = '0'; // as in B&O's own files: empty ALTBIT + REPEATSIGNAL=0 gives one alternative bit
  if (repeat === 'nec-repeat') {
    // Repeat frame: leading pulse, half leading pause, trailing pulse, no data bits.
    altType = 2; // AltSigWhenRepeat
    altPreSpace = Math.round(preSpace / 2);
    altBits = '';
  } else if (repeat !== 'none') {
    fail(t('Unknown repeat "{repeat}" in the NEC code.', { repeat }));
  }
  const words = [
    0, 0, altType, carrier,
    mark, space0, space1,
    mark, space0, space1,
    preMark, preSpace,
    preMark, altPreSpace,
    gap, gap,
    bits.length, 0,
    altBits.length, 0,
  ];
  return {
    protocol: PROTOCOL.NEC,
    flags: 0,
    words,
    lists: [
      { word: 17, kind: 'bits', bytes: packBits(bits) },
      { word: 19, kind: 'bits', bytes: packBits(altBits) },
    ],
  };
}

function encodeRc5(code) {
  const carrier = uint(code.carrierHz, () => t('The carrier frequency'));
  const address = uint(code.address, () => t('The RC5 address'), 31);
  const command = uint(code.command, () => t('The RC5 command'), 127);
  const gap = uint(code.gap, () => t('The pause after the signal'));
  // Commands above 63 are extended RC5: the field bit (0x1000) is then 0.
  const word = (address << 6) | (command & 0x3f) | (command > 63 ? 0x2000 : 0x3000);
  return { protocol: PROTOCOL.RC5, flags: 0, words: [carrier, word, gap], lists: [] };
}

function timingList(list, what) {
  if (!Array.isArray(list) || list.length === 0) fail(t('{what} is empty.', { what: what() }));
  return list.map((v, i) => uint(v, () => t('{what}, time no. {n}', { what: what(), n: i + 1 })));
}

function encodeRaw(code) {
  const carrier = uint(code.carrierHz, () => t('The carrier frequency'));
  const gap = uint(code.gap, () => t('The pause after the signal'));
  const timings = timingList(code.timings, () => t('The list of pulse/pause times'));
  const lists = [{ word: 5, kind: 'u32', bytes: u32List(timings) }];
  let altType = 0;
  let altCount = 0;
  if (Array.isArray(code.repeatTimings) && code.repeatTimings.length > 0) {
    const alt = timingList(code.repeatTimings, () => t('The list of repeat times'));
    const same = alt.length === timings.length && alt.every((v, i) => v === timings[i]);
    // B&O's own RAW codes repeat the main signal with REPEATSIGNAL=1 (type 5);
    // a different repeat signal is marked as "alternative signal on repeat" (type 2).
    altType = same ? 5 : 2;
    altCount = alt.length;
    lists.push({ word: 7, kind: 'u32', bytes: u32List(alt) });
  }
  const words = [0, 0, altType, carrier, timings.length, 0, altCount, 0, gap, gap];
  return { protocol: PROTOCOL.RAW, flags: 0, words, lists };
}

function encodePause(code) {
  return { protocol: PROTOCOL.DELAY, flags: 0, words: [uint(code.ms, () => t('The length of the pause'))], lists: [] };
}

/**
 * Converts one IrCode from the design model into a code record.
 *
 * @param {import('../design/model.js').IrCode} code
 * @param {{beoTable?: {addresses: Record<string, number>, commands: Record<string, number>}}} [ctx]
 *        `beoTable` is used only for type 'beo' and translates names to B&O's numbers.
 * @returns {import('./format.js').CodeRecord}
 * @throws {IrEncodeError} with text in the selected language, e.g. for an unknown address or command
 */
export function encodeIrCode(code, ctx = {}) {
  if (!code || typeof code !== 'object') fail(t('The IR code is missing.'));
  switch (code.type) {
    case 'beo': return encodeBeo(code, ctx);
    case 'nec': return encodeNec(code);
    case 'rc5': return encodeRc5(code);
    case 'raw': return encodeRaw(code);
    case 'pause': return encodePause(code);
    default: return fail(t('Unknown code type "{type}".', { type: code.type }));
  }
}

/** Is the code a B&O command that ends "panel on" (PANEL_OFF, EXIT, STANDBY)? See PANEL_OFF_COMMANDS. */
export function sendsPanelOff(code) {
  return !!code && code.type === 'beo' && typeof code.command === 'string'
    && PANEL_OFF_COMMANDS.has(code.command.trim().toUpperCase());
}
