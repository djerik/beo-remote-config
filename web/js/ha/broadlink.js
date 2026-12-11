// Broadlink's IR packet: conversion between pulse/space times in microseconds and the
// base64 code that Home Assistant's `remote.send_command` accepts as "b64:…".
//
// FORMAT (python-broadlink, protocol.md, the section "Sending data"; read 2026-11-29
// from https://github.com/mjg59/python-broadlink/blob/master/protocol.md):
//   byte 0      0x26 = IR  (0xb2 = RF 433 MHz, 0xd7 = RF 315 MHz)
//   byte 1      number of repeats (0 = send once)
//   byte 2-3    length of the following data, little endian
//   byte 4…     pulse and space lengths alternately, the first is a pulse (ON, OFF, ON, …),
//               in units of 2^-15 s ("µs * 269 / 8192 works very well").
//               One byte per value; values above 255 are written as 0x00 followed
//               by two bytes, big endian.
//   Learned codes always end with the space 0x00 0x0d 0x05 (about 102 ms); when
//   sending, the trailing space may be anything.
//   The packet has no field for the carrier frequency: a Broadlink sends IR at its own
//   fixed frequency (around 38 kHz), whatever the code was recorded at.
//
// THE UNIT IS 8192/269 ≈ 30.45 µs. A cross-check against another source gave a discrepancy:
// python-broadlink's own helper functions (broadlink/remote.py, pulses_to_data /
// data_to_pulses, which Home Assistant's infrared platform for Broadlink also
// uses) compute with tick = 32.84 µs, i.e. the same constant inverted
// (269/8192 = 0.03284). The two sources agree on everything else in the format. Three
// published examples fit 30.45 µs and not 32.84 µs:
//   - protocol.md: 8920 µs → 0x124 and 4450 µs → 0x92;
//   - protocol.md: the fixed trailing space 0x0d05 = 3333 units ≈ 102 ms
//     (3333 × 30.45 µs = 101.5 ms; with 32.84 µs it would be 109.5 ms);
//   - the example in Home Assistant's documentation for Broadlink (an RC5 code, see
//     web/tests/ha/broadlink.test.mjs) has half-bits of 0x1b-0x1f units, i.e.
//     about 883 µs at 30.45 µs/unit vs. RC5's 889 µs.
// Hence 269/8192 is used here. The difference is 7.8 %, which most receivers
// tolerate, so both versions probably work in practice.
//
// Home Assistant: https://www.home-assistant.io/integrations/broadlink/ (read
// 2026-11-29): `command` can be "b64:" + the base64 code; `device` can be omitted.
//
// Pure logic without DOM; can run in Node.

import { t } from '../i18n.js';
import { toTimings } from '../sources/encoders.js';

export const BROADLINK_IR = 0x26;
/** Units per microsecond. */
const UNITS_PER_US = 269 / 8192;
const MAX_UNITS = 0xffff;
/** Trailing space if the code has none of its own: the one Broadlink itself writes (0x0d05). */
const DEFAULT_GAP_UNITS = 0x0d05;

// Round down, as in the example in protocol.md (8920 µs → 0x124) and in python-broadlink.
const toUnits = (us) => Math.min(MAX_UNITS, Math.max(1, Math.floor(us * UNITS_PER_US + 1e-9)));

/**
 * @param {number[]} timings  alternating pulse and space in µs, the first is a pulse
 * @param {Object} [options]
 * @param {number} [options.gap]     space after the signal in µs (used if the list ends with a pulse)
 * @param {number} [options.repeat=0] number of extra transmissions (0-255)
 * @returns {Uint8Array}
 */
export function timingsToBroadlink(timings, { gap, repeat = 0 } = {}) {
  if (!Array.isArray(timings) || timings.length === 0) throw new Error(t('The code has no timings to send.'));
  if (timings.some((v) => !Number.isFinite(v) || v <= 0)) throw new Error(t('All timings must be positive numbers in microseconds.'));
  const units = timings.map(toUnits);
  // IR data must be pairs of ON, OFF: a list that ends with a pulse gets the trailing space.
  if (units.length % 2 === 1) units.push(Number.isFinite(gap) && gap > 0 ? toUnits(gap) : DEFAULT_GAP_UNITS);
  const data = [];
  for (const value of units) {
    if (value > 255) data.push(0, value >> 8, value & 255);
    else data.push(value);
  }
  if (data.length > 0xffff) throw new Error(t('The code is too long for a Broadlink packet.'));
  return Uint8Array.from([BROADLINK_IR, Math.min(255, Math.max(0, repeat | 0)), data.length & 255, data.length >> 8, ...data]);
}

/**
 * Read a Broadlink packet.
 * @param {Uint8Array} bytes
 * @returns {{kind:number, repeat:number, timings:number[]}}  times in µs, the first is a pulse
 */
export function broadlinkToTimings(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) throw new Error(t('The Broadlink packet is too short.'));
  const end = Math.min(bytes.length, 4 + (bytes[2] | (bytes[3] << 8)));
  const timings = [];
  let i = 4;
  while (i < end) {
    let value = bytes[i];
    i += 1;
    if (value === 0) {
      if (i + 1 >= end) throw new Error(t('The Broadlink packet ends in the middle of a value.'));
      value = (bytes[i] << 8) | bytes[i + 1];
      i += 2;
    }
    timings.push(Math.round(value / UNITS_PER_US));
  }
  return { kind: bytes[0], repeat: bytes[1], timings };
}

export function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(text) {
  const binary = atob(String(text).replace(/^b64:/, '').trim());
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

/** Can the code type be expanded into times and thus be sent by an IR blaster? */
export const isSendable = (code) => code?.type === 'nec' || code?.type === 'rc5' || code?.type === 'raw';

/**
 * A code from the design as the string `remote.send_command` needs in `command`.
 * @param {object} code  'nec', 'rc5' or 'raw'
 * @returns {string}  "b64:…"
 */
export function codeToBroadlinkCommand(code) {
  if (!isSendable(code)) throw new Error(t('Codes of type "{type}" cannot be sent through an IR blaster in Home Assistant.', { type: code?.type ?? '?' }));
  return `b64:${toBase64(timingsToBroadlink(toTimings(code), { gap: code.gap }))}`;
}
