// IR codes from B&O's tool to the design model's codes.
//
// Two entry points, one shared intermediate:
//   the text form in the XML ("F0:TV:TV", "NEC:…#BITS=…#", "Delay: 250ms")
//   the code record in a compiled file (protocol, flags, 32-bit words, lists)
// Third-party codes in text form are first translated into exactly the code record B&O's
// serializer would write (with its quirks), and from there to the model. That way there
// is only one conversion to the model, and it can be checked against the compiler: every
// code is compiled again with js/cfg/ir.js, and the fields that do not come out the same
// are reported one by one.
//
// The word layouts are in analysis/02-config-format.md, section 3.

import { PROTOCOL } from '../cfg/binary.js';
import { encodeIrCode, packBits } from '../cfg/ir.js';
import { t } from '../i18n.js';

/**
 * @typedef {Object} CodeResult
 * @property {import('../design/model.js').IrCode|null} code   null = could not be imported
 * @property {{kind:string, text:string}[]} notes              approximations
 * @property {string} [dropped]                                 why the code was left out
 */

const u32 = (v) => v >>> 0;

function u32Bytes(values) {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint32(4 * i, u32(v), true));
  return out;
}

function u32Values(bytes) {
  const out = [];
  if (!bytes) return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 4 <= bytes.length; i += 4) out.push(dv.getUint32(i, true));
  return out;
}

function bitString(bytes, count) {
  let s = '';
  for (let i = 0; i < count; i += 1) {
    const byte = bytes && i >> 3 < bytes.length ? bytes[i >> 3] : 0;
    s += (byte >> (7 - (i & 7))) & 1 ? '1' : '0';
  }
  return s;
}

const listAt = (record, word) => (record.lists || []).find((l) => l.word === word)?.bytes ?? null;

// ---------------------------------------------------------------------------
// Text form -> code record (third-party codes), as B&O's serializer does it
// ---------------------------------------------------------------------------

/**
 * Field lookup like _3PartyIRFormat.SerializeNumber: the first occurrence of "NAME="
 * (also inside a longer name); the value runs to the next "#".
 * @returns {string|null}
 */
function fieldText(text, name) {
  const key = `${name}=`;
  const at = text.indexOf(key);
  if (at <= 0) return null;
  const from = at + key.length;
  const end = text.indexOf('#', from);
  return end < 0 ? text.slice(from) : text.slice(from, end);
}

class TextCodeError extends Error {}

function fieldNumber(text, name, fallback = 0, smallFactor = 1) {
  const raw = fieldText(text, name);
  if (raw === null) return fallback;
  if (!/^\s*[+-]?\d+\s*$/.test(raw)) throw new TextCodeError(t('the field {name} has the value "{value}", which is not a number', { name, value: raw }));
  let v = parseInt(raw, 10);
  if (v > 0 && v < 100) v *= smallFactor; // Carrier below 100 is kHz
  return v;
}

function alternatingType(text) {
  if (text.includes('AltSigWhenRepressed')) return 1;
  if (text.includes('AltSigWhenRepeat')) return 2;
  if (text.includes('AltSigWhenKeyDownUp')) return 3;
  if (text.includes('AltSigWhenReleased')) return 4;
  if (text.includes('REPEATSIGNAL=1#')) return 5;
  return 0;
}

/** Like fieldText, but without the requirement that the field is not first (BITS, ALTBIT, lists). */
function fieldAnywhere(text, name) {
  const key = `${name}=`;
  const at = text.indexOf(key);
  if (at < 0) return null;
  const from = at + key.length;
  const end = text.indexOf('#', from);
  return end < 0 ? text.slice(from) : text.slice(from, end);
}

function bitsField(text, name) {
  const bits = fieldAnywhere(text, name) ?? '';
  if (!/^[01]*$/.test(bits)) throw new TextCodeError(t('the field {name} contains something other than 0 and 1', { name }));
  return bits;
}

function flankList(text, name) {
  const raw = fieldAnywhere(text, name);
  if (raw === null) return null;
  const out = [];
  for (const part of raw.split(/[,$]/)) {
    if (part.length === 0) continue;
    if (!/^\s*[0-9a-fA-F]+\s*$/.test(part)) throw new TextCodeError(t('the field {name} contains "{value}", which is not a hex number', { name, value: part }));
    out.push(parseInt(part, 16));
  }
  return out;
}

/**
 * Which third-party protocol a text selects, decided the way UI_CODE_T.ParseIrString
 * does it: by text search in the whole string. null = not a third-party code.
 * @returns {('NEC'|'BITSTREAM'|'RC5'|'RAW'|null)}
 */
export function thirdPartyProtocol(text) {
  let s = text;
  if (s.indexOf('RC5') >= 0) s += 'IRSEQUENCE=RC5';
  else if (s.indexOf('BITSTREAM') > 0) s += 'IRSEQUENCE=BITSTREAM';
  else if (s.indexOf('NEC') > 0) s += 'IRSEQUENCE=NEC';
  else if (s.indexOf('RAW') > 0) s += 'IRSEQUENCE=RAW';
  if (s.indexOf('IRSEQUENCE') < 0) return null;
  if (s.indexOf('IRSEQUENCE=NEC') > 0) return 'NEC';
  if (s.indexOf('IRSEQUENCE=BITSTREAM') > 0) return 'BITSTREAM';
  if (s.indexOf('IRSEQUENCE=RC5') > 0) return 'RC5';
  if (s.indexOf('IRSEQUENCE=RAW') > 0) return 'RAW';
  return null;
}

/**
 * Translates a third-party code in text form into the code record B&O's serializer
 * writes for it.
 * @param {string} text
 * @returns {import('../cfg/format.js').CodeRecord}
 * @throws {Error} with text in the chosen language if the text cannot be read
 */
export function recordFromThirdPartyText(text) {
  const protocol = thirdPartyProtocol(text);
  const n = (name, fallback, factor) => fieldNumber(text, name, fallback, factor);
  if (protocol === 'RC5') {
    const address = fieldAnywhere(text, 'ADDRESS');
    const command = fieldAnywhere(text, 'CODE');
    if (address === null || command === null || !/^\s*\d+\s*$/.test(address) || !/^\s*\d+\s*$/.test(command)) {
      throw new TextCodeError(t('the RC5 code lacks ADDRESS or CODE'));
    }
    const c = parseInt(command, 10);
    const word = ((parseInt(address, 10) & 0x1f) << 6) | (c & 0x3f) | (c > 63 ? 0x2000 : 0x3000);
    return { protocol: PROTOCOL.RC5, flags: 0, words: [n('Carrier', 0, 1000), word, n('Pause1')], lists: [] };
  }
  if (protocol === 'NEC' || protocol === 'BITSTREAM') {
    const nec = protocol === 'NEC';
    const words = [n('NumSignalReps'), n('IRTimeout'), alternatingType(text), n('Carrier', 0, 1000)];
    const mark = n('MARKFLANK');
    const space = n('SPACEFLANK');
    words.push(mark, space);
    let space2 = 0;
    if (nec) {
      space2 = n('SPACE2FLANK');
      words.push(space2);
    }
    words.push(n('ALTMARKFLANK', mark), n('ALTSPACEFLANK', space));
    if (nec) words.push(n('ALTSPACE2FLANK', space2));
    const preHi = n('PRESIGNALHI');
    const preLo = n('PRESIGNALLO');
    words.push(preHi, preLo, n('ALTPRESIGNALHI', preHi), n('ALTPRESIGNALLO', preLo), n('Pause1'), n('Pause2'));
    const bits = bitsField(text, 'BITS');
    // Empty ALTBIT: the text after REPEATSIGNAL= is used as the bit (typically "0" or "1").
    let altBits = bitsField(text, 'ALTBIT');
    if (altBits.length === 0) altBits = bitsField(text, 'REPEATSIGNAL');
    const at = words.length;
    words.push(bits.length, 0, altBits.length, 0);
    return {
      protocol: nec ? PROTOCOL.NEC : PROTOCOL.BITSTREAM,
      flags: 0,
      words,
      lists: [
        { word: at + 1, kind: 'bits', bytes: packBits(bits) },
        { word: at + 3, kind: 'bits', bytes: packBits(altBits) },
      ],
    };
  }
  if (protocol === 'RAW') {
    const flanks = flankList(text, 'ListOfFlanks') ?? [];
    // "ALTListOfFlanks=" is also found by the search for "ListOfFlanks=" if it comes first;
    // B&O's own files always have the main list first.
    const hasAlt = text.indexOf('ALTListOfFlanks=') > 0;
    const alt = hasAlt ? flankList(text, 'ALTListOfFlanks') : null;
    const words = [n('NumSignalReps'), n('IRTimeout'), alternatingType(text), n('Carrier', 0, 1000), flanks.length, 0];
    const lists = [{ word: 5, kind: 'u32', bytes: u32Bytes(flanks) }];
    if (alt) {
      words.push(alt.length, 0);
      lists.push({ word: 7, kind: 'u32', bytes: u32Bytes(alt) });
    } else {
      words.push(0, 0);
    }
    words.push(n('Pause1'), n('Pause2'));
    return { protocol: PROTOCOL.RAW, flags: 0, words, lists };
  }
  throw new TextCodeError(t('the text is not a known third-party code'));
}

// ---------------------------------------------------------------------------
// BITSTREAM -> raw times
// ---------------------------------------------------------------------------

/**
 * Converts a BITSTREAM code into alternating pulse and space times.
 *
 * The interpretation follows analysis/02-config-format.md: first the leading
 * pulse and space (PRESIGNALHI/PRESIGNALLO), then each bit is a period with
 * carrier (1, length MARKFLANK) or without (0, length SPACEFLANK). Equal consecutive bits
 * are merged. The interpretation is derived from the file format and NOT tested
 * on a remote.
 *
 * The result starts with a pulse and ends with a pulse: a space before the first
 * pulse cannot be expressed and is left out (`leadingSpace`), and a space after the last
 * pulse is returned separately (`trailingSpace`), so it can be added to the gap
 * after the signal.
 *
 * @param {{preMark:number, preSpace:number, mark:number, space:number, bits:string}} p
 * @returns {{timings:number[], leadingSpace:number, trailingSpace:number}}
 */
export function bitstreamToTimings({ preMark, preSpace, mark, space, bits }) {
  /** @type {{on:boolean, us:number}[]} */
  const runs = [];
  const push = (on, us) => {
    if (!(us > 0)) return;
    const last = runs[runs.length - 1];
    if (last && last.on === on) last.us += us;
    else runs.push({ on, us });
  };
  push(true, preMark);
  push(false, preSpace);
  for (const bit of bits) push(bit === '1', bit === '1' ? mark : space);
  let leadingSpace = 0;
  let trailingSpace = 0;
  if (runs.length && !runs[0].on) leadingSpace = runs.shift().us;
  if (runs.length && !runs[runs.length - 1].on) trailingSpace = runs.pop().us;
  return { timings: runs.map((r) => r.us), leadingSpace, trailingSpace };
}

// ---------------------------------------------------------------------------
// Code record -> model
// ---------------------------------------------------------------------------

/** Field names per word, as they are called in B&O's XML; used in messages about differences. */
const WORD_NAMES = Object.freeze({
  [PROTOCOL.NEC]: ['NumSignalReps', 'IRTimeout', 'AltSig', 'Carrier', 'MARKFLANK', 'SPACEFLANK', 'SPACE2FLANK', 'ALTMARKFLANK', 'ALTSPACEFLANK',
    'ALTSPACE2FLANK', 'PRESIGNALHI', 'PRESIGNALLO', 'ALTPRESIGNALHI', 'ALTPRESIGNALLO', 'Pause1', 'Pause2', 'BITS', 'BITS', 'ALTBIT', 'ALTBIT'],
  [PROTOCOL.RAW]: ['NumSignalReps', 'IRTimeout', 'AltSig', 'Carrier', 'ListOfFlanks', 'ListOfFlanks', 'ALTListOfFlanks', 'ALTListOfFlanks', 'Pause1', 'Pause2'],
  [PROTOCOL.RC5]: ['Carrier', 'RC5', 'Pause1'],
  [PROTOCOL.BITSTREAM]: ['NumSignalReps', 'IRTimeout', 'AltSig', 'Carrier', 'MARKFLANK', 'SPACEFLANK', 'ALTMARKFLANK', 'ALTSPACEFLANK',
    'PRESIGNALHI', 'PRESIGNALLO', 'ALTPRESIGNALHI', 'ALTPRESIGNALLO', 'Pause1', 'Pause2', 'BITS', 'BITS', 'ALTBIT', 'ALTBIT'],
});

/** "Alternative signal" (word 2) in words. */
function altTypeText(type) {
  switch (type) {
    case 0: return t('no alternative signal');
    case 1: return t('alternates between two signals on each new press (AltSigWhenRepressed)');
    case 2: return t('own signal on repeat (AltSigWhenRepeat)');
    case 3: return t('own signal on key down/up (AltSigWhenKeyDownUp)');
    case 4: return t('own signal on release (AltSigWhenReleased)');
    case 5: return t('the signal is repeated (REPEATSIGNAL=1)');
    default: return t('unknown type {n}', { n: type });
  }
}

const sameBytes = (a, b) => {
  const x = a ?? new Uint8Array(0);
  const y = b ?? new Uint8Array(0);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/**
 * Compares the original code record with what the compiler makes of the model code,
 * and gives one note per field that does not come out the same.
 */
function compareWithCompiled(record, code) {
  const notes = [];
  let ours;
  try {
    ours = encodeIrCode(code);
  } catch (e) {
    return { notes, error: e.message };
  }
  const names = WORD_NAMES[record.protocol] || [];
  const listWords = new Set((record.lists || []).map((l) => l.word).concat((ours.lists || []).map((l) => l.word)));
  const seen = new Set();
  for (let i = 0; i < Math.max(record.words.length, ours.words.length); i += 1) {
    const name = names[i] ?? t('word {n}', { n: i });
    const theirs = record.words[i] ?? 0;
    const mine = ours.words[i] ?? 0;
    const listDiffers = listWords.has(i) && !sameBytes(listAt(record, i), listAt(ours, i));
    if (theirs === mine && !listDiffers) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    if (name === 'AltSig') {
      notes.push({ kind: 'code-approx', text: t('Alternative signal: the file has "{theirs}"; the model can only express "{ours}".', { theirs: altTypeText(theirs), ours: altTypeText(mine) }) });
    } else if (name === 'Pause2') {
      notes.push({ kind: 'code-approx', text: t('Pause2 ({theirs}) differs from Pause1 ({ours}); the model has only one pause after the signal, so Pause1 is used in both places.', { theirs, ours: mine }) });
    } else if (listWords.has(i) || listWords.has(i + 1)) {
      notes.push({ kind: 'code-approx', text: t('{name} cannot be expressed as in the file; the built code gets a different list.', { name }) });
    } else {
      notes.push({ kind: 'code-approx', text: t('{name} = {theirs} cannot be expressed; the built code gets {ours}.', { name, theirs, ours: mine }) });
    }
  }
  return { notes };
}

function beoFromRecord(record, ctx) {
  const word = u32(record.words[0] ?? 0);
  const f1 = record.protocol === PROTOCOL.BEO_F1;
  const addressNumber = (word >>> 23) & 0x1f;
  const commandNumber = f1 ? (word >>> 12) & 0xff : (word >>> 15) & 0xff;
  const names = ctx.names;
  const address = names ? names.address(addressNumber) : null;
  const command = names ? names.command(commandNumber) : null;
  if (!address || !command) {
    return {
      code: null,
      notes: [],
      dropped: !names
        ? t('The B&O code (address {address}, command 0x{command}) cannot be named because the B&O command table is missing.', { address: addressNumber, command: commandNumber.toString(16).toUpperCase().padStart(2, '0') })
        : t('The B&O code (address {address}, command 0x{command}) has a number that is not in the B&O command table.', { address: addressNumber, command: commandNumber.toString(16).toUpperCase().padStart(2, '0') }),
    };
  }
  /** @type {import('../design/model.js').BeoCode} */
  const code = { type: 'beo', format: f1 ? 'F1' : 'F0', link: word >>> 31 === 1, address, command };
  if (f1) code.unit = (word >>> 20) & 7;
  if (record.flags) code.follow = record.flags;
  const notes = [];
  if (record.flags > 6) {
    delete code.follow;
    notes.push({ kind: 'code-approx', text: t('The code’s flag ({flags}) is unknown and was not carried over.', { flags: record.flags }) });
  }
  // Bits outside the known fields (e.g. an F0 word with unit bits) cannot be expressed.
  const rebuilt = f1
    ? u32((code.link ? 0x80000000 : 0) | 0x10000000 | (addressNumber << 23) | ((code.unit ?? 0) << 20) | (commandNumber << 12))
    : u32((code.link ? 0x80000000 : 0) | (addressNumber << 23) | (commandNumber << 15));
  if (rebuilt !== word) {
    notes.push({ kind: 'code-approx', text: t('The B&O word 0x{word} has bits outside the known fields; the built code becomes 0x{ours}.', { word: word.toString(16).toUpperCase().padStart(8, '0'), ours: rebuilt.toString(16).toUpperCase().padStart(8, '0') }) });
  }
  return { code, notes };
}

function bitstreamFromRecord(record) {
  const w = record.words;
  if (w.length < 18) return { code: null, notes: [], dropped: t('The BITSTREAM code is shorter than the format requires.') };
  const [reps, timeout, altType, carrierHz, mark, space, altMark, altSpace, preMark, preSpace, altPreMark, altPreSpace, pause1, pause2, bitCount, , altCount] = w;
  const bits = bitString(listAt(record, 15), bitCount);
  const altBits = bitString(listAt(record, 17), altCount);
  const main = bitstreamToTimings({ preMark, preSpace, mark, space, bits });
  if (main.timings.length === 0) return { code: null, notes: [], dropped: t('The BITSTREAM code contains no pulses.') };
  /** @type {import('../design/model.js').RawCode} */
  const code = { type: 'raw', carrierHz, timings: main.timings, gap: pause1 + main.trailingSpace };
  const notes = [{
    kind: 'bitstream',
    text: t('BITSTREAM code ({bits} bits) was converted to {n} raw pulse/pause timings. This is a conversion based on the description of the format (1 = carrier for MARKFLANK µs, 0 = pause for SPACEFLANK µs) and has not been tested on a remote.', { bits: bitCount, n: main.timings.length }),
  }];
  if (main.leadingSpace > 0) notes.push({ kind: 'code-approx', text: t('The signal starts with a pause of {us} µs, which was left out.', { us: main.leadingSpace }) });
  if (altType === 2 || altType === 5) {
    const alt = bitstreamToTimings({ preMark: altPreMark, preSpace: altPreSpace, mark: altMark, space: altSpace, bits: altBits });
    if (alt.timings.length > 0) code.repeatTimings = alt.timings;
    else if (altType === 5) code.repeatTimings = main.timings.slice();
    else notes.push({ kind: 'code-approx', text: t('The alternative signal on repeat contains no pulses and was left out.') });
  } else if (altType !== 0) {
    notes.push({ kind: 'code-approx', text: t('Alternative signal: the file has "{theirs}"; the model can only express repetition.', { theirs: altTypeText(altType) }) });
  }
  if (reps !== 0) notes.push({ kind: 'code-approx', text: t('{name} = {theirs} cannot be expressed; the built code gets {ours}.', { name: 'NumSignalReps', theirs: reps, ours: 0 }) });
  if (timeout !== 0) notes.push({ kind: 'code-approx', text: t('{name} = {theirs} cannot be expressed; the built code gets {ours}.', { name: 'IRTimeout', theirs: timeout, ours: 0 }) });
  if (pause2 !== pause1) notes.push({ kind: 'code-approx', text: t('Pause2 ({theirs}) differs from Pause1 ({ours}); the model has only one pause after the signal, so Pause1 is used in both places.', { theirs: pause2, ours: pause1 }) });
  return { code, notes };
}

/**
 * Converts one code record into a code in the design model.
 *
 * @param {import('../cfg/format.js').CodeRecord} record
 * @param {{names?: {address:(n:number)=>string|null, command:(n:number)=>string|null}}} [ctx]
 *        `names` looks up B&O numbers as names (makeNameLookup from js/emulator/ircode.js).
 * @returns {CodeResult}
 */
export function codeFromRecord(record, ctx = {}) {
  const w = record.words || [];
  switch (record.protocol) {
    case PROTOCOL.BEO_F0:
    case PROTOCOL.BEO_F1:
      return beoFromRecord(record, ctx);
    case PROTOCOL.BEO_F17:
    case PROTOCOL.BEO_F20:
    case PROTOCOL.BEO_FDA: {
      const name = { [PROTOCOL.BEO_F17]: 'F17', [PROTOCOL.BEO_F20]: 'F20', [PROTOCOL.BEO_FDA]: 'FDA' }[record.protocol];
      return { code: null, notes: [], dropped: t('B&O codes in the format {name} do not exist in the design model (only F0 and F1).', { name }) };
    }
    case PROTOCOL.DELAY:
      return { code: { type: 'pause', ms: w[0] ?? 0 }, notes: [] };
    case PROTOCOL.RC5: {
      if (w.length < 3) return { code: null, notes: [], dropped: t('The RC5 code is shorter than the format requires.') };
      const word = w[1];
      const code = { type: 'rc5', carrierHz: w[0], address: (word >>> 6) & 0x1f, command: (word & 0x3f) | (word & 0x1000 ? 0 : 0x40), gap: w[2] };
      const { notes, error } = compareWithCompiled(record, code);
      return error ? { code: null, notes: [], dropped: error } : { code, notes };
    }
    case PROTOCOL.NEC: {
      if (w.length < 20) return { code: null, notes: [], dropped: t('The NEC code is shorter than the format requires.') };
      const code = {
        type: 'nec', carrierHz: w[3], mark: w[4], space0: w[5], space1: w[6], preMark: w[10], preSpace: w[11],
        bits: bitString(listAt(record, 17), w[16]), gap: w[14],
      };
      // NEC repeat frame: alternative signal on repeat without data bits.
      if (w[2] === 2 && w[18] === 0) code.repeat = 'nec-repeat';
      const { notes, error } = compareWithCompiled(record, code);
      return error ? { code: null, notes: [], dropped: error } : { code, notes };
    }
    case PROTOCOL.RAW: {
      if (w.length < 10) return { code: null, notes: [], dropped: t('The RAW code is shorter than the format requires.') };
      const timings = u32Values(listAt(record, 5)).slice(0, w[4]);
      const alt = u32Values(listAt(record, 7)).slice(0, w[6]);
      const code = { type: 'raw', carrierHz: w[3], timings, gap: w[8] };
      if (alt.length > 0 && w[2] !== 0) code.repeatTimings = alt;
      // "The signal is repeated" without its own list: the main signal is the repeat.
      else if (w[2] === 5) code.repeatTimings = timings.slice();
      const { notes, error } = compareWithCompiled(record, code);
      return error ? { code: null, notes: [], dropped: error } : { code, notes };
    }
    case PROTOCOL.BITSTREAM:
      return bitstreamFromRecord(record);
    default:
      return { code: null, notes: [], dropped: t('The code has protocol {n}, which the design model does not know.', { n: record.protocol }) };
  }
}

// ---------------------------------------------------------------------------
// XML attributes -> codes
// ---------------------------------------------------------------------------

/**
 * Splits a pair of attributes (e.g. stIR and stShortPressCommand) into single codes, as
 * BUTTON_T.BuildIrString does: "+" separates the codes in a macro; a digit 1-6 in
 * stIR means "follow the active source" and takes the command name from the other
 * attribute.
 *
 * @param {string|undefined} irValue        e.g. stIR
 * @param {string|undefined} commandValue   e.g. stShortPressCommand
 * @returns {{text:string, follow:number}[]}
 */
export function splitIrAttribute(irValue, commandValue) {
  if (irValue === undefined && commandValue === undefined) return [];
  const ir = String(irValue ?? '').trim().replace(/^\++|\++$/g, '').split('+');
  const commands = String(commandValue ?? '').trim().replace(/^\++|\++$/g, '').split('+');
  const out = [];
  for (let i = 0; i < ir.length || i < commands.length; i += 1) {
    const text = (i < ir.length ? ir[i] : ir[ir.length - 1]).trim();
    const text2 = i < commands.length ? commands[i].trim() : '';
    let result = '';
    let follow = 0;
    const alternatives = text2.split('*');
    if (alternatives.length <= 1) {
      result = text2.includes('#') ? text2 : text.endsWith(':') ? text + text2 : text;
    } else if (alternatives.some((a) => text.endsWith(a))) {
      result = text;
    }
    if (/^[1-6]$/.test(text)) {
      follow = Number(text);
      result = text2;
    }
    if (result !== '') out.push({ text: result, follow });
  }
  return out;
}

const BEO_FORMATS = Object.freeze({ F0: ['F0', false], L_F0: ['F0', true], F1: ['F1', false], L_F1: ['F1', true] });

function hasName(table, name) {
  return !table || Object.hasOwn(table, name) || Object.hasOwn(table, name.toUpperCase());
}

function beoFromText(text, follow, ctx) {
  let parts = text.split(':');
  if (parts.length === 1) parts = ['F0', 'TV', text];
  const head = parts[0].trim().toUpperCase();
  if (/^(L_)?F17$|^(L_)?F20$|^FDA$|^F_DA$/.test(head)) {
    return { code: null, notes: [], dropped: t('B&O codes in the format {name} do not exist in the design model (only F0 and F1).', { name: head }) };
  }
  const format = BEO_FORMATS[head];
  if (!format || parts.length < 3 || (format[0] === 'F1' && parts.length < 4)) {
    return { code: null, notes: [], dropped: t('The text "{text}" is not a code the import knows.', { text: text.length > 60 ? `${text.slice(0, 60)}…` : text }) };
  }
  const address = parts[1].trim();
  const command = (format[0] === 'F1' ? parts[3] : parts[2]).trim();
  const table = ctx.beoTable;
  if (address === '' || command === '' || (table && (!hasName(table.addresses, address) || !hasName(table.commands, command)))) {
    return { code: null, notes: [], dropped: t('The B&O code "{text}" uses an address or command name that is not in the B&O command table.', { text }) };
  }
  /** @type {import('../design/model.js').BeoCode} */
  const code = { type: 'beo', format: format[0], link: format[1], address, command };
  if (format[0] === 'F1') {
    const unitText = parts[2].trim().replace(/^U_/, '');
    if (!/^[0-7]$/.test(unitText)) return { code: null, notes: [], dropped: t('The B&O code "{text}" has a unit number outside 0-7.', { text }) };
    code.unit = Number(unitText);
  }
  if (follow) code.follow = follow;
  return { code, notes: [] };
}

/**
 * Converts one code in B&O's text form into the design model.
 *
 * @param {string} text     one code (without "+")
 * @param {number} follow   0, or 1-6 if stIR was a digit
 * @param {{beoTable?: {addresses: Record<string, number>, commands: Record<string, number>}}} [ctx]
 *        With `beoTable`, B&O names are checked, so a code with an unknown name is reported
 *        here instead of breaking the compilation later.
 * @returns {CodeResult}
 */
export function codeFromText(text, follow = 0, ctx = {}) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return { code: null, notes: [], dropped: t('The code is empty.') };
  if (thirdPartyProtocol(trimmed)) {
    let record;
    try {
      record = recordFromThirdPartyText(trimmed);
    } catch (e) {
      if (!(e instanceof TextCodeError)) throw e;
      return { code: null, notes: [], dropped: t('The third-party code cannot be read: {reason}.', { reason: e.message }) };
    }
    const result = codeFromRecord(record);
    const comment = fieldAnywhere(trimmed, 'Comment');
    if (result.code && comment && comment.trim() !== '') result.code.label = comment.trim();
    return result;
  }
  const delay = /^Delay:\s*(\d+)\s*ms$/i.exec(trimmed);
  if (delay) return { code: { type: 'pause', ms: Number(delay[1]) }, notes: [] };
  return beoFromText(trimmed, follow, ctx);
}
