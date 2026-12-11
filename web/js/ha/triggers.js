// "HA buttons": buttons and keys on the remote that trigger something in
// Home Assistant.
//
// Beo5 can only send IR. An HA button is therefore an entirely ordinary 'nec' code in
// the design, taken from a reserved address range that a cheap IR receiver on
// an ESP board (ESPHome) recognises and passes on as an event.
//
// RESERVED RANGE
//   NEC with a 16-bit ("extended") address, 38 kHz:
//     1st address byte (sent first)  0xB5
//     2nd address byte               0xE0-0xEF   (16 addresses)
//     command                        0x00-0xFF   (+ complement, as NEC requires)
//   = 4096 codes. Rationale:
//   * The 2nd byte is neither the complement of 0xB5 (0x4A) nor 0xB5 itself. The code can
//     therefore never be a valid classic NEC code (address + complement) or
//     a Samsung code (address sent twice), which are the two forms that by far the
//     most consumer devices in the NEC family listen for.
//   * Device number 181 (0xB5) does not occur at all in irdb's index
//     (probonopd/irdb, 3,206 device files, fetched November 2026), regardless of
//     protocol. That is not proof that no manufacturer uses the address:
//     NEC assigns 16-bit addresses to manufacturers, and the assignments are not
//     public.
//   * The command is sent with its complement, so standard NEC decoders (ESPHome,
//     IRremote, Broadlink's learning) accept the frame.
//
// Metadata lives in the code's `origin` (free format in the data model):
//   origin: { db: 'home-assistant', label, ha: { trigger: true, name, entity?, action? } }
// `entity` and `action` (what Home Assistant should do) are described in actions.js.
// Which code it is is always read from the bits themselves, so the uniqueness also holds
// for codes that were typed in by hand or copied.
//
// Pure logic without DOM; can run in Node.

import { EVENTS, HARD_KEYS } from '../design/model.js';
import { t } from '../i18n.js';

export const HA_ORIGIN_DB = 'home-assistant';

/** The reserved range (see the top of the file). */
export const HA_RANGE = Object.freeze({
  carrierHz: 38000,
  addressLow: 0xb5,
  addressHighFirst: 0xe0,
  addressHighCount: 16,
  commands: 256,
});
export const HA_CAPACITY = HA_RANGE.addressHighCount * HA_RANGE.commands;

// NEC's standard timings (µs); the same ones ESPHome's NEC decoder expects
// (esphome/components/remote_base/nec_protocol.h: 9000/4500/560/1690/560).
const TIMING = Object.freeze({ mark: 560, space0: 560, space1: 1690, preMark: 9000, preSpace: 4500, frame: 108000 });

const lsb8 = (value) => Array.from({ length: 8 }, (_, i) => ((value >> i) & 1 ? '1' : '0')).join('');
const byteAt = (bits, index) => {
  let value = 0;
  for (let i = 0; i < 8; i += 1) if (bits[index * 8 + i] === '1') value |= 1 << i;
  return value;
};
const hex = (value, digits) => `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;

/** Slot number (0 … HA_CAPACITY-1) → the three bytes that are sent. */
export function slotBytes(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= HA_CAPACITY) throw new Error(t('The HA button number must be from 0 to {max}.', { max: HA_CAPACITY - 1 }));
  return {
    addressLow: HA_RANGE.addressLow,
    addressHigh: HA_RANGE.addressHighFirst + Math.floor(slot / HA_RANGE.commands),
    command: slot % HA_RANGE.commands,
  };
}

/**
 * The slot number for a code, or null if the code is not in the
 * reserved range. Decided by the bits alone.
 */
export function slotOf(code) {
  if (code?.type !== 'nec') return null;
  const bits = String(code.bits ?? '');
  if (bits.length !== 32 || !/^[01]+$/.test(bits)) return null;
  const [b0, b1, b2, b3] = [0, 1, 2, 3].map((i) => byteAt(bits, i));
  const high = b1 - HA_RANGE.addressHighFirst;
  if (b0 !== HA_RANGE.addressLow || high < 0 || high >= HA_RANGE.addressHighCount) return null;
  if (b3 !== (~b2 & 0xff)) return null;
  return high * HA_RANGE.commands + b2;
}

const reverse16 = (value) => {
  let out = 0;
  for (let i = 0; i < 16; i += 1) if (value & (1 << i)) out |= 1 << (15 - i);
  return out;
};

/**
 * Address and command as ESPHome writes them (`nec:` / `on_nec` / `transmit_nec`).
 *
 * ESPHome's NEC uses two 16-bit numbers and does not form complements itself:
 *   - 2021.12.0 and newer: the bits are sent least significant first (the NEC standard),
 *     so address = 1st byte | 2nd byte << 8, and command = command | ~command << 8.
 *   - older than 2021.12.0: most significant bit first, i.e. the same numbers with the
 *     16 bits in reverse order (the documentation's example: 0x84ED ↔ 0xB721).
 * Sources: https://esphome.io/components/remote_receiver/ and
 * https://esphome.io/components/remote_transmitter/ (ESPHome 2026.11.1, read
 * 2026-11-29) and nec_protocol.cpp in versions 2021.11.0 and 2021.12.0.
 *
 * @param {number} slot
 * @param {'lsb'|'msb'} [bitOrder='lsb']  'msb' = ESPHome older than 2021.12
 * @returns {{address:number, command:number, addressText:string, commandText:string}}
 */
export function esphomeNec(slot, bitOrder = 'lsb') {
  const bytes = slotBytes(slot);
  let address = bytes.addressLow | (bytes.addressHigh << 8);
  let command = bytes.command | ((~bytes.command & 0xff) << 8);
  if (bitOrder === 'msb') {
    address = reverse16(address);
    command = reverse16(command);
  }
  return { address, command, addressText: hex(address, 4), commandText: hex(command, 4) };
}

/** Short, language-neutral label for the code, e.g. "B5.E0:00". */
export function slotText(slot) {
  const b = slotBytes(slot);
  const h2 = (v) => v.toString(16).toUpperCase().padStart(2, '0');
  return `${h2(b.addressLow)}.${h2(b.addressHigh)}:${h2(b.command)}`;
}

/**
 * Build the code for an HA button.
 * @param {number} slot
 * @param {string} name   the name the event in Home Assistant gets
 * @param {{entity?:string, action?:object}|null} [extra]  entity and action (see actions.js)
 * @returns {import('../design/model.js').NecCode}
 */
export function makeTriggerCode(slot, name, extra = null) {
  const bytes = slotBytes(slot);
  const clean = cleanName(name);
  if (!clean) throw new Error(t('Give the HA button a name.'));
  const bits = lsb8(bytes.addressLow) + lsb8(bytes.addressHigh) + lsb8(bytes.command) + lsb8(~bytes.command & 0xff);
  const duration = TIMING.preMark + TIMING.preSpace + TIMING.mark + [...bits].reduce((sum, bit) => sum + TIMING.mark + (bit === '1' ? TIMING.space1 : TIMING.space0), 0);
  return {
    type: 'nec',
    carrierHz: HA_RANGE.carrierHz,
    mark: TIMING.mark,
    space0: TIMING.space0,
    space1: TIMING.space1,
    preMark: TIMING.preMark,
    preSpace: TIMING.preSpace,
    bits,
    gap: Math.max(20000, TIMING.frame - duration),
    repeat: 'none',
    label: `HA: ${clean}`,
    origin: originFor(slot, clean, extra),
  };
}

function originFor(slot, name, keep = null) {
  const ha = { trigger: true, name };
  // Entity and action are carried along when the button is renamed or gets a new code.
  if (typeof keep?.entity === 'string' && keep.entity) ha.entity = keep.entity;
  if (keep?.action && typeof keep.action === 'object') ha.action = structuredClone(keep.action);
  return {
    db: HA_ORIGIN_DB,
    label: t('HA button "{name}" (NEC {code})', { name, code: slotText(slot) }),
    ha,
  };
}

export function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** The name of an HA button: the stored name, otherwise the code's own text. */
export function triggerName(code) {
  const stored = cleanName(code?.origin?.ha?.name);
  if (stored) return stored;
  const label = cleanName(String(code?.label ?? '').replace(/^HA:\s*/, ''));
  const slot = slotOf(code);
  return label || (slot === null ? '' : slotText(slot));
}

/** Give an existing HA button a new name (modifies the code in place). */
export function renameTrigger(code, name) {
  const slot = slotOf(code);
  const clean = cleanName(name);
  if (slot === null || !clean) return false;
  code.label = `HA: ${clean}`;
  code.origin = originFor(slot, clean, code.origin?.ha);
  return true;
}

const EVENT_LABEL = Object.fromEntries(EVENTS.map((e) => [e.name, e.label]));
const KEY_LABEL = Object.fromEntries(HARD_KEYS.map((k) => [k.name, k.label]));

/**
 * Walk through all code lists in the design with information about where they are.
 * @yields {{list: object[], zone: object, source: (object|null), kind: ('button'|'key'|'zone-key'|'select'), button?: object, parent?: object, key?: string, event: (string|null)}}
 */
export function* codeLists(design) {
  const fromEvents = function* (events, place) {
    for (const [event, list] of Object.entries(events || {})) if (Array.isArray(list)) yield { ...place, event, list };
  };
  const fromButtons = function* (buttons, zone, source, parent) {
    for (const button of buttons || []) {
      yield* fromEvents(button.events, { zone, source, kind: 'button', button, parent });
      if (!parent) yield* fromButtons(button.children, zone, source, button);
    }
  };
  for (const zone of design?.zones || []) {
    for (const [key, events] of Object.entries(zone.hardKeys || {})) yield* fromEvents(events, { zone, source: null, kind: 'zone-key', key });
    for (const source of zone.sources || []) {
      if (Array.isArray(source.select)) yield { zone, source, kind: 'select', event: null, list: source.select };
      yield* fromButtons(source.buttons, zone, source, null);
      for (const [key, events] of Object.entries(source.hardKeys || {})) yield* fromEvents(events, { zone, source, kind: 'key', key });
    }
  }
}

/** Readable description of a place in the design, e.g. 'the button "Light" (long press)'. */
export function placeText(place) {
  const event = place.event && place.event !== 'short' ? ` (${(EVENT_LABEL[place.event] ?? place.event).toLowerCase()})` : '';
  if (place.kind === 'select') return t('when the source is selected');
  if (place.kind === 'button') {
    const label = place.button?.label || t('(no text)');
    return `${place.parent ? t('the button "{name}" in the submenu "{menu}"', { name: label, menu: place.parent.label || '' }) : t('the button "{name}"', { name: label })}${event}`;
  }
  return `${t('the key {name}', { name: KEY_LABEL[place.key] ?? place.key })}${event}`;
}

/** What is written on the button or key itself (for the event's data). */
export function placeControl(place) {
  if (place.kind === 'select') return 'select';
  if (place.kind === 'button') return place.button?.label || '';
  return place.key;
}

/**
 * All HA buttons in the design, in the order they appear.
 * @returns {Array<{slot:number, name:string, code:object, place:object, index:number, duplicate:boolean}>}
 *   `duplicate` is set on every occurrence after the first of the same code.
 */
export function listTriggers(design) {
  const out = [];
  const seen = new Set();
  for (const place of codeLists(design)) {
    place.list.forEach((code, index) => {
      const slot = slotOf(code);
      if (slot === null) return;
      out.push({ slot, name: triggerName(code), code, place, index, duplicate: seen.has(slot) });
      seen.add(slot);
    });
  }
  return out;
}

/** The slots in use in the design. */
export function usedSlots(design) {
  return new Set(listTriggers(design).map((entry) => entry.slot));
}

/** Lowest free slot. Throws if the range is used up. */
export function nextFreeSlot(design, alsoTaken = new Set()) {
  const used = usedSlots(design);
  for (let slot = 0; slot < HA_CAPACITY; slot += 1) if (!used.has(slot) && !alsoTaken.has(slot)) return slot;
  throw new Error(t('All {n} codes for HA buttons are in use in this design.', { n: HA_CAPACITY }));
}

/**
 * Assign the next free code to a new HA button.
 * @param {object} design
 * @param {string} name
 * @param {{entity?:string, action?:object}|null} [extra]
 * @returns {import('../design/model.js').NecCode}
 */
export function allocateTrigger(design, name, extra = null) {
  return makeTriggerCode(nextFreeSlot(design), name, extra);
}

/**
 * Give every duplicate (the same code in several places, e.g. after "Duplicate") its own new
 * code. The first occurrence keeps its own. Modifies the design in place.
 * @returns {number} number of codes that were changed
 */
export function fixDuplicates(design) {
  const duplicates = listTriggers(design).filter((entry) => entry.duplicate);
  const taken = new Set();
  for (const entry of duplicates) {
    const slot = nextFreeSlot(design, taken);
    taken.add(slot);
    const fresh = makeTriggerCode(slot, entry.name || slotText(slot));
    fresh.origin = originFor(slot, triggerName(fresh), entry.code.origin?.ha);
    entry.place.list[entry.index] = fresh;
  }
  return duplicates.length;
}
