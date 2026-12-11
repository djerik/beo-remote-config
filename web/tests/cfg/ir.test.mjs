// The IR codes compared with the code blocks in ref_beo5_irtest.bin, which B&O's
// serializer made from the text form in vendor/work/cfg/irtest.xml.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, encodeIrCode, IrEncodeError, packBits, PROTOCOL } from '../../js/cfg/index.js';
import { REF_IRTEST, read, skipRefs, BEO_TABLE } from './helpers.mjs';

const ctx = { beoTable: BEO_TABLE };
const refCodes = () => parseConfig(read(REF_IRTEST)).codes;

const NEC = {
  type: 'nec', carrierHz: 38000, mark: 538, space0: 571, space1: 1708, preMark: 8980, preSpace: 4531,
  bits: '1110001101111000111001000010011111011000001', gap: 68980,
};
const RAW_TIMINGS = [884, 952, 1792, 952, 888, 1856, 1820, 1856, 1820];

test('B&O F0: F0:TV:TV is code 76 in the reference', { skip: skipRefs }, () => {
  const code = encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'TV' }, ctx);
  assert.deepEqual(code, { protocol: PROTOCOL.BEO_F0, flags: 0, words: [0x00400000], lists: [] });
  assert.deepEqual(code, refCodes()[76]);
});

test('B&O F0 with link: L_F0:RADIO:CD is code 167', { skip: skipRefs }, () => {
  const code = encodeIrCode({ type: 'beo', format: 'F0', link: true, address: 'RADIO', command: 'CD' }, ctx);
  assert.equal(code.words[0], 0x80c90000);
  assert.deepEqual(code, refCodes()[167]);
});

test('B&O F1: F1:LIGHT:U_3:LIGHT is code 168', { skip: skipRefs }, () => {
  const code = encodeIrCode({ type: 'beo', format: 'F1', link: false, address: 'LIGHT', unit: 3, command: 'LIGHT' }, ctx);
  assert.equal(code.words[0], 0x1db9b000);
  assert.deepEqual(code, refCodes()[168]);
});

test('B&O: "follow" becomes flags, as on the default keys', { skip: skipRefs }, () => {
  // Code 132 in the default configuration: STEP_UP with flag 1 (follow active source).
  const code = encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'STEP_UP', follow: 1 }, ctx);
  assert.deepEqual(code, refCodes()[132]);
});

test('B&O: an unknown address or command gives an error with the name', () => {
  assert.throws(
    () => encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'FLYV' }, ctx),
    (e) => e instanceof IrEncodeError && /Unknown B&O command "FLYV"/.test(e.message),
  );
  assert.throws(
    () => encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'KÆLDER', command: 'TV' }, ctx),
    /Unknown B&O address "KÆLDER"/,
  );
  assert.throws(
    () => encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'TV' }, {}),
    /Unknown B&O address "TV"/,
  );
  assert.throws(() => encodeIrCode({ type: 'beo', format: 'F7', address: 'TV', command: 'TV' }, ctx), /Unknown B&O format/);
});

test('pause: 1500 ms is code 169', { skip: skipRefs }, () => {
  assert.deepEqual(encodeIrCode({ type: 'pause', ms: 1500 }), refCodes()[169]);
});

test('NEC: like code 170, except Pause2, which the model cannot express', { skip: skipRefs }, () => {
  const ref = refCodes()[170];
  const expected = { ...ref, words: ref.words.slice() };
  assert.equal(expected.words[15], 38980); // Pause2 in B&O's file
  expected.words[15] = 68980; // the model has only one "gap", used for both Pause1 and Pause2
  assert.deepEqual(encodeIrCode(NEC), expected);
});

test('NEC: word layout and bit packing', () => {
  const code = encodeIrCode(NEC);
  assert.equal(code.protocol, PROTOCOL.NEC);
  assert.equal(code.words.length, 20);
  assert.deepEqual(code.words.slice(0, 16), [0, 0, 0, 38000, 538, 571, 1708, 538, 571, 1708, 8980, 4531, 8980, 4531, 68980, 68980]);
  assert.equal(code.words[16], 43);
  assert.equal(code.words[18], 1);
  assert.deepEqual(Array.from(code.lists[0].bytes), [0xe3, 0x78, 0xe4, 0x27, 0xd8, 0x20]);
  assert.deepEqual(Array.from(code.lists[1].bytes), [0x00]);
  assert.deepEqual(Array.from(packBits('1')), [0x80]);
  assert.deepEqual(Array.from(packBits('')), []);
});

test('NEC: repeat frame', () => {
  const code = encodeIrCode({ ...NEC, repeat: 'nec-repeat' });
  assert.equal(code.words[2], 2); // AltSigWhenRepeat
  assert.equal(code.words[12], 8980);
  assert.equal(code.words[13], 2266); // half the leading space
  assert.equal(code.words[18], 0);
  assert.equal(code.lists[1].bytes.length, 0);
  assert.throws(() => encodeIrCode({ ...NEC, bits: '10x1' }), /bit string/);
  assert.throws(() => encodeIrCode({ ...NEC, repeat: 'other' }), /Unknown repeat/);
});

test('RC5: codes 171 and 172 (plain and extended)', { skip: skipRefs }, () => {
  const codes = refCodes();
  const plain = encodeIrCode({ type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 89825 });
  assert.equal(plain.words[1], 0x37b3);
  assert.deepEqual(plain, codes[171]);
  const extended = encodeIrCode({ type: 'rc5', carrierHz: 38000, address: 27, command: 94, gap: 89825 });
  assert.equal(extended.words[1], 0x26de);
  assert.deepEqual(extended, codes[172]);
  assert.throws(() => encodeIrCode({ type: 'rc5', carrierHz: 36000, address: 32, command: 1, gap: 1 }), /RC5 address/);
});

test('RAW: code 174 (the signal repeats unchanged)', { skip: skipRefs }, () => {
  const code = encodeIrCode({ type: 'raw', carrierHz: 39000, timings: RAW_TIMINGS, repeatTimings: RAW_TIMINGS, gap: 38420 });
  assert.deepEqual(code, refCodes()[174]);
});

test('RAW: without and with a different repeat', () => {
  const plain = encodeIrCode({ type: 'raw', carrierHz: 38000, timings: [100, 200, 300], gap: 5000 });
  assert.deepEqual(plain.words, [0, 0, 0, 38000, 3, 0, 0, 0, 5000, 5000]);
  assert.equal(plain.lists.length, 1);
  assert.deepEqual(Array.from(plain.lists[0].bytes), [100, 0, 0, 0, 200, 0, 0, 0, 0x2c, 1, 0, 0]);
  const alt = encodeIrCode({ type: 'raw', carrierHz: 38000, timings: [100, 200, 300], repeatTimings: [9, 8], gap: 5000 });
  assert.deepEqual(alt.words, [0, 0, 2, 38000, 3, 0, 2, 0, 5000, 5000]);
  assert.equal(alt.lists[1].word, 7);
  assert.throws(() => encodeIrCode({ type: 'raw', carrierHz: 38000, timings: [], gap: 1 }), /empty/);
});

test('an unknown code type is rejected', () => {
  assert.throws(() => encodeIrCode({ type: 'sirc' }), /Unknown code type "sirc"/);
  assert.throws(() => encodeIrCode(null), IrEncodeError);
});
