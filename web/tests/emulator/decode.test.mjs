// Tests of the code decoder (ircode.js) and the BMP decoder (bmp.js).

import test from 'node:test';
import assert from 'node:assert/strict';

import { decodeCode, makeNameLookup, decodeBmp, BmpDecodeError, createEmulator } from '../../js/emulator/index.js';
import { encodeIrCode } from '../../js/cfg/ir.js';
import { encodeBmp } from '../../js/cfg/bmp.js';
import { parseConfig } from '../../js/cfg/format.js';
import { skipUnless, read, SMALL_TABLE } from './helpers.mjs';

const names = makeNameLookup(SMALL_TABLE);
const describe = (code) => decodeCode(encodeIrCode(code, { beoTable: SMALL_TABLE }), { names });

test('decoding is the inverse of js/cfg/ir.js', () => {
  assert.equal(describe({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'STEP_UP' }).text, 'B&O F0: TV / STEP_UP');
  assert.equal(describe({ type: 'beo', format: 'F0', link: true, address: 'RADIO', command: 'CD' }).text, 'B&O F0 (link): RADIO / CD');
  assert.equal(describe({ type: 'beo', format: 'F1', link: false, address: 'LIGHT', command: 'LIGHT', unit: 3 }).text, 'B&O F1: LIGHT unit 3 / LIGHT');
  const follow = describe({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'EXIT', follow: 1 });
  assert.equal(follow.text, 'B&O F0: (active source) / EXIT');
  assert.match(follow.detail, /active source/);

  const nec = describe({
    type: 'nec', carrierHz: 38000, mark: 560, space0: 560, space1: 1690, preMark: 9000, preSpace: 4500,
    bits: '00100000110111110001000011101111', gap: 40000, repeat: 'nec-repeat',
  });
  assert.equal(nec.text, 'NEC 38 kHz, 32 bits: 0x20DF10EF');
  assert.equal(nec.fields.bits, '00100000110111110001000011101111');
  assert.equal(nec.fields.altType, 2);
  assert.equal(nec.fields.altPreSpace, 2250);
  assert.equal(describe({
    type: 'nec', carrierHz: 36700, mark: 1, space0: 1, space1: 2, preMark: 1, preSpace: 1, bits: '10110', gap: 1,
  }).text, 'NEC 36.7 kHz, 5 bits: 0b10110');

  const rc5 = describe({ type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 89000 });
  assert.equal(rc5.text, 'RC5 address 30 command 51');
  assert.equal(rc5.fields.word, 0x37b3);
  assert.equal(describe({ type: 'rc5', carrierHz: 36000, address: 20, command: 100, gap: 89000 }).text, 'RC5 address 20 command 100');

  const timings = Array.from({ length: 67 }, (_, i) => 500 + i);
  const raw = describe({ type: 'raw', carrierHz: 38000, timings, gap: 30000 });
  assert.equal(raw.text, 'RAW 38 kHz, 67 edges');
  assert.deepEqual(raw.fields.timings, timings);
  assert.equal(raw.fields.pause1, 30000);

  const pause = describe({ type: 'pause', ms: 250 });
  assert.equal(pause.text, 'Pause 250 ms');
  assert.equal(pause.kind, 'pause');
});

test('without a B&O table numbers are shown, and unknown protocols do not crash', () => {
  const code = encodeIrCode({ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'STEP_UP' }, { beoTable: SMALL_TABLE });
  assert.equal(decodeCode(code).text, 'B&O F0: address 0 / command 0x1E');
  assert.equal(decodeCode({ protocol: 2, flags: 0, words: [0x12345678], lists: [] }).text, 'B&O F17: 0x12345678');
  assert.match(decodeCode({ protocol: 77, flags: 0, words: [], lists: [] }).text, /protocol 77/);
  assert.match(decodeCode({ protocol: 5, flags: 0, words: [1, 2], lists: [] }).text, /too short/);
});

test('irtest: BITSTREAM and the other protocols in B&O\'s own examples', { skip: skipUnless('irtest') }, () => {
  const t = parseConfig(read('irtest'));
  const byProtocol = new Map();
  for (const code of t.codes) if (!byProtocol.has(code.protocol)) byProtocol.set(code.protocol, code);
  for (const p of [0, 1, 5, 6, 7, 8, 9]) assert.ok(byProtocol.has(p), `irtest lacks protocol ${p}`);
  const bitstream = decodeCode(byProtocol.get(7));
  assert.match(bitstream.text, /^BITSTREAM \d+(\.\d)? kHz, \d+ bits: 0[xb][0-9A-F]+$/);
  assert.equal(bitstream.fields.bits.length, bitstream.fields.bitCount);
  // The RC5 example in the format notes: address 30, code 51.
  assert.ok(t.codes.some((c) => c.protocol === 6 && decodeCode(c).text === 'RC5 address 30 command 51'));
  // Every code in the file can be described, and every button in the test zone can be pressed.
  for (const code of t.codes) assert.ok(decodeCode(code).text.length > 0);
  const emu = createEmulator(read('irtest'));
  emu.pressSoft(emu.screen.buttons[0].id); // the zone
  const kinds = new Set();
  for (const e of emu.pressSoft(emu.screen.buttons[0].id).emitted) kinds.add(e.protocolName ?? e.kind); // the source
  for (const b of emu.screen.buttons) {
    const snap = emu.snapshot();
    for (const e of emu.pressSoft(b.id).emitted) kinds.add(e.protocolName ?? e.kind);
    emu.restore(snap);
  }
  for (const want of ['B&O F0', 'B&O F1', 'NEC', 'RC5', 'BITSTREAM', 'RAW']) assert.ok(kinds.has(want), `no button sent ${want}: ${[...kinds]}`);
});

function testImage(width, height, colours) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = 4 * (y * width + x);
      const c = colours === 'many' ? [x & 255, (y * 9) & 255, (x * 7 + y * 13) & 255] : [[0, 0, 0], [255, 255, 255], [200, 30, 30], [10, 120, 240]][(x >> 2) + (y % 3 === 0 ? 1 : 0) & 3];
      rgba[i] = c[0];
      rgba[i + 1] = c[1];
      rgba[i + 2] = c[2];
      rgba[i + 3] = 255;
    }
  }
  return { width, height, rgba };
}

test('BMP: what js/cfg/bmp.js writes can be read back (RLE8 and 24-bit)', () => {
  for (const [w, hgt, colours, bits] of [[92, 21, 'few', 8], [15, 15, 'few', 8], [1, 1, 'few', 8], [40, 10, 'many', 24], [213, 25, 'many', 24]]) {
    const src = testImage(w, hgt, colours);
    const bmp = encodeBmp(src);
    assert.equal(bmp.data[28], bits, `${w}×${hgt} ${colours}: expected ${bits}-bit`);
    const out = decodeBmp(bmp.data);
    assert.equal(out.width, w);
    assert.equal(out.height, hgt);
    assert.deepEqual(Array.from(out.rgba), Array.from(src.rgba), `${w}×${hgt} ${colours}`);
  }
});

test('BMP: the images in B&O\'s default configuration', { skip: skipUnless('base') }, () => {
  const t = parseConfig(read('base'));
  assert.equal(t.images.length, 4);
  for (const image of t.images) {
    const out = decodeBmp(image.data);
    assert.equal(out.width, image.width);
    assert.equal(out.height, image.height);
    let lit = 0;
    for (let i = 0; i < out.rgba.length; i += 4) if (out.rgba[i] + out.rgba[i + 1] + out.rgba[i + 2] > 300) lit += 1;
    assert.ok(lit > 10 && lit < out.width * out.height / 2, 'an arrow: some bright pixels on a black background');
  }
});

test('BMP: invalid data gives a readable error', () => {
  assert.throws(() => decodeBmp(new Uint8Array(10)), BmpDecodeError);
  assert.throws(() => decodeBmp(new Uint8Array(100)), /BM/);
  const bmp = encodeBmp(testImage(40, 10, 'many')).data.slice();
  assert.throws(() => decodeBmp(bmp.slice(0, 400)), /truncated/);
  bmp[28] = 16;
  assert.throws(() => decodeBmp(bmp), /16 bits/);
  const rle = encodeBmp(testImage(8, 8, 'few')).data;
  assert.throws(() => decodeBmp(rle.slice(0, 60)), /outside the file/);
});
