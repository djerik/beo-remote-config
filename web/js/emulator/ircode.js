// Decodes an IR code record from the configuration file into something readable.
//
// The inverse of js/cfg/ir.js: here we go from the words in the code table to a
// description in the selected language plus the raw fields. The word layouts are in
// analysis/02-config-format.md, section 3.

import { PROTOCOL } from '../cfg/binary.js';
import { t, formatNumber } from '../i18n.js';

export const PROTOCOL_NAMES = Object.freeze({
  0: 'B&O F0',
  1: 'B&O F1',
  2: 'B&O F17',
  3: 'B&O F20',
  4: 'B&O FDA',
  5: 'NEC',
  6: 'RC5',
  7: 'BITSTREAM',
  8: 'RAW',
  9: 'Pause',
  30: 'Wi-Fi',
});

/** The code record's `flags` for B&O codes: how the address is chosen when the code is sent. */
export const FOLLOW_TEXT = Object.freeze({
  1: t('follows the active source'),
  2: t('follows the active source (VTR is replaced by TV)'),
  3: t('follows the active source, otherwise TV'),
  4: t('follows the active source, otherwise RADIO'),
  5: t('follows the active source, otherwise TV (link)'),
  6: t('follows the active source, otherwise RADIO (link)'),
});

/** "Alternative signal" in third-party codes (word 2). */
const ALT_TEXT = Object.freeze({
  1: t('alternates between two signals on each new press'),
  2: t('separate signal on repeat'),
  3: t('separate signal on key down/up'),
  4: t('separate signal on release'),
  5: t('the signal is repeated'),
});

const hex = (n, digits) => (n >>> 0).toString(16).toUpperCase().padStart(digits, '0');

function kHz(hz) {
  const v = Math.round(hz / 100) / 10;
  return `${formatNumber(v, { useGrouping: false, maximumFractionDigits: 1 })} kHz`;
}

/**
 * Lookup from B&O numbers to names. Several names can share a number; the first in
 * the table wins, but names that are not all digits are preferred.
 * @param {{addresses?: Record<string, number>, commands?: Record<string, number>}} [beoTable]
 */
export function makeNameLookup(beoTable) {
  const reverse = (table) => {
    const map = new Map();
    const entries = Object.entries(table || {});
    // Purely numeric names ("2" as an alias for CIFFER_2) go last: JavaScript enumerates
    // them first, wherever they appear in the table.
    for (const numeric of [false, true]) {
      for (const [name, value] of entries) {
        if (/^\d+$/.test(name) !== numeric) continue;
        if (Number.isInteger(value) && !map.has(value)) map.set(value, name);
      }
    }
    return map;
  };
  const addresses = reverse(beoTable && beoTable.addresses);
  const commands = reverse(beoTable && beoTable.commands);
  return {
    address: (n) => addresses.get(n) ?? null,
    command: (n) => commands.get(n) ?? null,
  };
}

const NO_NAMES = makeNameLookup(null);

/** Reads a bit list (MSB first) as a string of '0' and '1'. */
function bitString(bytes, count) {
  let s = '';
  for (let i = 0; i < count; i += 1) {
    const byte = bytes && i >> 3 < bytes.length ? bytes[i >> 3] : 0;
    s += (byte >> (7 - (i & 7))) & 1 ? '1' : '0';
  }
  return s;
}

/** Bits as hex when the count is a multiple of 4; otherwise as binary. */
function bitsText(bits) {
  if (bits.length === 0) return t('(no bits)');
  if (bits.length % 4 !== 0) return `0b${bits}`;
  let s = '';
  for (let i = 0; i < bits.length; i += 4) s += parseInt(bits.slice(i, i + 4), 2).toString(16).toUpperCase();
  return `0x${s}`;
}

function u32List(bytes) {
  const out = [];
  if (!bytes) return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 4 <= bytes.length; i += 4) out.push(dv.getUint32(i, true));
  return out;
}

const listAt = (code, word) => {
  const l = (code.lists || []).find((x) => x.word === word);
  return l ? l.bytes : null;
};

/** The fields of an F0 or F1 word. */
export function unpackBeoWord(protocol, word) {
  const w = word >>> 0;
  const link = w >>> 31 === 1;
  const address = (w >>> 23) & 0x1f;
  if (protocol === PROTOCOL.BEO_F1) {
    return { format: 'F1', link, address, unit: (w >>> 20) & 7, command: (w >>> 12) & 0xff };
  }
  return { format: 'F0', link, address, command: (w >>> 15) & 0xff };
}

/** Reassembles an F0 or F1 word (used when a key follows the active source). */
export function packBeoWord(f) {
  const link = f.link ? 0x80000000 : 0;
  if (f.format === 'F1') {
    return (link | 0x10000000 | ((f.address & 0x1f) << 23) | (((f.unit ?? 0) & 7) << 20) | ((f.command & 0xff) << 12)) >>> 0;
  }
  return (link | ((f.address & 0x1f) << 23) | ((f.command & 0xff) << 15)) >>> 0;
}

/**
 * The text for a B&O code, e.g. "B&O F0: TV / STEP_UP".
 * `addressOpen` = the address is not fixed yet (the key follows the active source).
 */
export function beoText(f, names = NO_NAMES, addressOpen = false) {
  const addressName = names.address(f.address);
  const commandName = names.command(f.command);
  const address = addressOpen ? t('(active source)') : (addressName ?? t('address {n}', { n: f.address }));
  const command = commandName ?? t('command 0x{hex}', { hex: hex(f.command, 2) });
  const unit = f.format === 'F1' ? ` ${t('unit {n}', { n: f.unit })}` : '';
  return `B&O ${f.format}${f.link ? ' (link)' : ''}: ${address}${unit} / ${command}`;
}

function thirdPartyCommon(w) {
  return { repeats: w[0], timeout: w[1], altType: w[2], carrierHz: w[3] };
}

function altDetail(altType, extra) {
  const parts = [];
  if (ALT_TEXT[altType]) parts.push(ALT_TEXT[altType]);
  if (extra) parts.push(extra);
  return parts.join('; ');
}

/**
 * Decodes one code record.
 *
 * @param {import('../cfg/format.js').CodeRecord} code
 * @param {{names?: ReturnType<typeof makeNameLookup>}} [ctx]
 * @returns {{kind:('ir'|'pause'), protocol:number, protocolName:string, flags:number,
 *            text:string, detail:string, fields:Object}}
 *   `text` is the short description; `detail` is additional information (may be empty);
 *   `fields` are the decoded fields with names.
 */
export function decodeCode(code, ctx = {}) {
  const names = ctx.names || NO_NAMES;
  const w = code.words || [];
  const protocol = code.protocol;
  const base = {
    kind: 'ir',
    protocol,
    protocolName: PROTOCOL_NAMES[protocol] ?? t('protocol {n}', { n: protocol }),
    flags: code.flags,
    detail: '',
  };
  const short = (n) => {
    if (w.length < n) {
      return { ...base, text: t('{protocol}: data block too short ({actual} words, expected {expected})', { protocol: base.protocolName, actual: w.length, expected: n }), fields: {} };
    }
    return null;
  };

  switch (protocol) {
    case PROTOCOL.BEO_F0:
    case PROTOCOL.BEO_F1: {
      const bad = short(1);
      if (bad) return bad;
      const f = unpackBeoWord(protocol, w[0]);
      const fields = {
        ...f,
        follow: code.flags,
        addressName: names.address(f.address),
        commandName: names.command(f.command),
      };
      return {
        ...base,
        text: beoText(f, names, code.flags !== 0),
        detail: FOLLOW_TEXT[code.flags] ?? (code.flags ? t('unknown flag {n}', { n: code.flags }) : ''),
        fields,
      };
    }
    case PROTOCOL.BEO_F17:
    case PROTOCOL.BEO_F20:
    case PROTOCOL.BEO_FDA:
      return {
        ...base,
        text: `${base.protocolName}: ${w.map((x) => `0x${hex(x, 8)}`).join(' ')}`,
        detail: t('the format is not decoded further'),
        fields: { follow: code.flags },
      };
    case PROTOCOL.NEC: {
      const bad = short(20);
      if (bad) return bad;
      const bits = bitString(listAt(code, 17), w[16]);
      const altBits = bitString(listAt(code, 19), w[18]);
      const fields = {
        ...thirdPartyCommon(w),
        mark: w[4], space0: w[5], space1: w[6],
        altMark: w[7], altSpace0: w[8], altSpace1: w[9],
        preMark: w[10], preSpace: w[11], altPreMark: w[12], altPreSpace: w[13],
        pause1: w[14], pause2: w[15],
        bitCount: w[16], bits, altBitCount: w[18], altBits,
      };
      return {
        ...base,
        text: t('NEC {carrier}, {n} bits: {bits}', { carrier: kHz(w[3]), n: w[16], bits: bitsText(bits) }),
        detail: altDetail(w[2], w[2] === 2 || w[2] === 1 || w[2] === 3 || w[2] === 4
          ? `${t('alternative signal: {n} bits', { n: w[18] })}${w[18] ? ` ${bitsText(altBits)}` : ''}` : ''),
        fields,
      };
    }
    case PROTOCOL.BITSTREAM: {
      const bad = short(18);
      if (bad) return bad;
      const bits = bitString(listAt(code, 15), w[14]);
      const altBits = bitString(listAt(code, 17), w[16]);
      const fields = {
        ...thirdPartyCommon(w),
        mark: w[4], space: w[5], altMark: w[6], altSpace: w[7],
        preMark: w[8], preSpace: w[9], altPreMark: w[10], altPreSpace: w[11],
        pause1: w[12], pause2: w[13],
        bitCount: w[14], bits, altBitCount: w[16], altBits,
      };
      return {
        ...base,
        text: t('BITSTREAM {carrier}, {n} bits: {bits}', { carrier: kHz(w[3]), n: w[14], bits: bitsText(bits) }),
        detail: altDetail(w[2], w[16] ? t('alternative signal: {n} bits', { n: w[16] }) : ''),
        fields,
      };
    }
    case PROTOCOL.RC5: {
      const bad = short(3);
      if (bad) return bad;
      const word = w[1];
      const address = (word >>> 6) & 0x1f;
      // The field bit (0x1000) is inverted: 0 means command 64-127 (extended RC5).
      const command = (word & 0x3f) + (word & 0x1000 ? 0 : 64);
      return {
        ...base,
        text: t('RC5 address {address} command {command}', { address, command }),
        detail: `${kHz(w[0])}${command > 63 ? `, ${t('extended RC5')}` : ''}`,
        fields: { carrierHz: w[0], word, address, command, pause1: w[2] },
      };
    }
    case PROTOCOL.RAW: {
      const bad = short(10);
      if (bad) return bad;
      const timings = u32List(listAt(code, 5));
      const altTimings = u32List(listAt(code, 7));
      return {
        ...base,
        text: t('RAW {carrier}, {n} edges', { carrier: kHz(w[3]), n: w[4] }),
        detail: altDetail(w[2], w[6] ? t('alternative signal: {n} edges', { n: w[6] }) : ''),
        fields: {
          ...thirdPartyCommon(w), count: w[4], timings, altCount: w[6], altTimings, pause1: w[8], pause2: w[9],
        },
      };
    }
    case PROTOCOL.DELAY: {
      const bad = short(1);
      if (bad) return bad;
      return { ...base, kind: 'pause', text: t('Pause {n} ms', { n: w[0] }), fields: { ms: w[0] } };
    }
    default:
      return {
        ...base,
        text: `${base.protocolName}: ${w.map((x) => `0x${hex(x, 8)}`).join(' ') || t('(empty)')}`,
        detail: t('unknown protocol'),
        fields: {},
      };
  }
}
