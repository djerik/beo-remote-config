// Unit tests for the protocol encoders. Run: node --test web/tests/sources/
//
// The reference data (fixtures/captures.json) is independent of the encoders:
//   captures   signals from Flipper-IRDB that are not derived from irdb (own
//              recordings and converted Pronto/irplus codes), paired with
//              the irdb row that describes the same button on the same device
//   firmware   recordings with expected decoding from the Flipper Zero firmware's tests
// In addition there are pairs of (irdb row, Flipper "parsed" signal) for the same button.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  encodeIrdb, encodeFlipperParsed, toTimings, IRDB_PROTOCOLS, FLIPPER_PROTOCOLS,
} from '../../js/sources/encoders.js';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/captures.json', import.meta.url), 'utf8'));

/** First frame: everything before the first long gap. */
function firstFrame(timings, limit = 15000) {
  for (let i = 1; i < timings.length; i += 2) if (timings[i] > limit) return timings.slice(0, i);
  return timings;
}
/** Recordings typically deviate 5-15 % from the nominal timings. */
const close = (a, b) => Math.abs(a - b) <= Math.max(0.22 * Math.max(a, b), 130);

function assertMatchesCapture(mine, capture, what) {
  assert.ok(Math.abs(mine.length - capture.length) <= 1,
    `${what}: frame length ${mine.length} vs. the recording's ${capture.length}`);
  const n = Math.min(mine.length, capture.length);
  assert.ok(n >= 12, `${what}: frame too short`);
  for (let i = 0; i < n; i += 1) {
    assert.ok(close(mine[i], capture[i]), `${what}: timing no. ${i} is ${mine[i]}, the recording has ${capture[i]}`);
  }
}

test('NEC1: bit layout and timings per the specification', () => {
  const { code, exact } = encodeIrdb('NEC1', 4, -1, 8);
  assert.equal(exact, true);
  assert.deepEqual(
    { ...code },
    {
      type: 'nec', carrierHz: 38400, mark: 564, space0: 564, space1: 1692,
      preMark: 9024, preSpace: 4512,
      // device 4, ~device, function 8, ~function – least significant bit first
      bits: '00100000' + '11011111' + '00010000' + '11101111',
      gap: 108000 - (9024 + 4512 + 32 * 564 + 16 * 564 + 16 * 1692 + 564),
      repeat: 'nec-repeat',
    });
});

test('NEC variants: subdevice, repeat form and spelling variants', () => {
  assert.equal(encodeIrdb('NEC1', 4, 203, 8).code.bits.slice(8, 16), '11010011');
  assert.equal(encodeIrdb('NEC2', 4, -1, 8).code.repeat, 'none');
  assert.deepEqual(encodeIrdb('NEC', 4, -1, 8), encodeIrdb('NEC1', 4, -1, 8));
  assert.deepEqual(encodeIrdb('nec1', 4, -1, 8), encodeIrdb('NEC1', 4, -1, 8));
  const x2 = encodeIrdb('NECx2', 7, 7, 2).code;
  assert.equal(x2.type, 'nec');
  assert.equal(x2.preMark, 4512);
  assert.equal(x2.preSpace, 4512);
  // NECx1 has its own repeat frame and must therefore be raw
  const x1 = encodeIrdb('NECx1', 7, 7, 2).code;
  assert.equal(x1.type, 'raw');
  assert.deepEqual(x1.timings, toTimings(x2));
  assert.deepEqual(x1.repeatTimings, [4512, 4512, 564, 564, 564]);
});

test('RC5: compact type, extended command and expansion', () => {
  const { code } = encodeIrdb('RC5', 30, -1, 51);
  assert.deepEqual(code, { type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 114000 - 14 * 1778 });
  // S1=1, field=1 (command < 64), toggle=0, address 11110, command 110011
  // Manchester: 1 = space+mark, 0 = mark+space; the frame starts with the second half of S1.
  // Bits: 1 0 1 1 1 1 0 1 1 0 0 1 1 after the half start mark; neighbours at the same level merge.
  assert.deepEqual(toTimings(code),
    [889, 889, 1778, 1778, 889, 889, 889, 889, 889, 889, 1778, 1778, 889, 889, 1778, 889, 889, 1778, 889, 889, 889]);
  assert.equal(toTimings(code).reduce((a, b) => a + b, 0) % 889, 0);
  assert.equal(encodeIrdb('RC5', 5, -1, 100).code.command, 100);
});

test('Sony: three frames with a 45 ms period', () => {
  const { code } = encodeIrdb('Sony12', 1, -1, 21);
  assert.equal(code.type, 'raw');
  assert.equal(code.carrierHz, 40000);
  // function 21 = 1010100 (lsb first), device 1 = 10000
  const frame = [2400, 600];
  for (const bit of '1010100' + '10000') frame.push(bit === '1' ? 1200 : 600, 600);
  frame.pop(); // the last space is absorbed into the frame gap
  assert.deepEqual(firstFrame(code.timings), frame);
  const frameTotal = frame.reduce((a, b) => a + b, 0);
  assert.equal(code.timings[frame.length], 45000 - frameTotal);
  assert.equal(code.timings.length, 3 * frame.length + 2);
  assert.equal(code.gap, 45000 - frameTotal);
});

test('Kaseikyo family: checksums', () => {
  const pana = encodeIrdb('Panasonic', 128, 0, 61).code;
  assert.equal(pana.type, 'nec');
  assert.equal(pana.bits.length, 48);
  assert.equal(pana.bits.slice(0, 16), '0100000000000100'); // 0x02, 0x20 lsb first
  assert.equal(parseInt([...pana.bits.slice(40)].reverse().join(''), 2), 128 ^ 0 ^ 61);
  const denon = encodeIrdb('Denon-K', 2, 1, 2).code;
  const byte = (i) => parseInt([...denon.bits.slice(8 * i, 8 * i + 8)].reverse().join(''), 2);
  assert.deepEqual([0, 1].map(byte), [84, 50]);
  assert.equal(byte(5), byte(2) ^ byte(3) ^ byte(4));
});

test('unknown protocols and invalid numbers give null', () => {
  assert.equal(encodeIrdb('XMP-1', 1, 2, 3), null);
  assert.equal(encodeIrdb('NEC1', NaN, -1, 3), null);
  assert.equal(encodeFlipperParsed('Ukendt', 1, 2), null);
});

test('all protocols give valid codes for arbitrary values', () => {
  for (const name of Object.keys(IRDB_PROTOCOLS)) {
    for (const [d, s, f] of [[0, -1, 0], [1, 2, 3], [5, 7, 63], [15, 15, 127]]) {
      const result = encodeIrdb(name, d, s, f);
      assert.ok(result, name);
      const { code } = result;
      assert.ok(['nec', 'rc5', 'raw'].includes(code.type), name);
      assert.ok(code.carrierHz > 20000 && code.carrierHz < 60000, name);
      assert.ok(Number.isInteger(code.gap) && code.gap >= 5000, `${name}: gap ${code.gap}`);
      const timings = toTimings(code);
      assert.equal(timings.length % 2, 1, `${name}: must end with a mark`);
      assert.ok(timings.every((t) => Number.isInteger(t) && t > 0), name);
      if (code.repeatTimings) {
        assert.equal(code.repeatTimings.length % 2, 1, `${name}: the repeat must end with a mark`);
      }
    }
  }
});

test('irdb encoders vs. independent signals from Flipper-IRDB', async (t) => {
  const seen = new Set();
  for (const c of fixtures.captures) {
    await t.test(`${c.protocol} ${c.device},${c.subdevice},${c.function} vs. ${c.flipperFile} "${c.signal}"`, () => {
      const result = encodeIrdb(c.protocol, c.device, c.subdevice, c.function);
      assert.ok(result, 'the protocol must be supported');
      assertMatchesCapture(firstFrame(toTimings(result.code)), firstFrame(c.data), c.protocol);
      seen.add(c.protocol);
    });
  }
  // Every protocol marked as verified must have at least one point of comparison
  // (here or in the tests below).
  const elsewhere = new Set(['NECx1', 'NECx2', 'Sony15', 'Sony20', 'NEC1-y1']);
  const aliases = { NEC: 'NEC1', 'Tivo unit=0': 'Tivo' };
  const covered = new Set([...seen].map((p) => aliases[p] || p));
  for (const [name, def] of Object.entries(IRDB_PROTOCOLS)) {
    if (def.verified) assert.ok(covered.has(name) || elsewhere.has(name), `${name} is marked verified without reference data`);
  }
});

test('Flipper "parsed" encoders vs. the firmware\'s own recordings', async (t) => {
  const seen = new Set();
  for (const f of fixtures.firmware) {
    await t.test(`${f.protocol} ${f.address.toString(16)}/${f.command.toString(16)} (${f.file} ${f.input})`, () => {
      const result = encodeFlipperParsed(f.protocol, f.address, f.command);
      assert.ok(result, 'the protocol must be supported');
      assertMatchesCapture(firstFrame(toTimings(result.code), 9000), f.data, f.protocol);
      seen.add(f.protocol);
    });
  }
  for (const [name, def] of Object.entries(FLIPPER_PROTOCOLS)) {
    if (def.verified) assert.ok(seen.has(name), `${name} is marked verified without reference data`);
  }
});

// The same button on the same device in the two databases: irdb's (protocol, device,
// subdevice, function) and Flipper's decoding of the real remote
// must give exactly the same signal.
const SAME_BUTTON = [
  { irdb: ['NECx2', 7, 7, 4], irdbFile: 'Samsung/TV/7,7.csv "1"', flipper: ['Samsung32', 7, 4], flipperFile: 'Blu-Ray/Samsung/Samsung_B59-01301A.ir "1"' },
  { irdb: ['NECx1', 45, 45, 59], irdbFile: 'LG/Blu-Ray/45,45.csv "1"', flipper: ['Samsung32', 45, 59], flipperFile: 'Blu-Ray/LG/LG_AKB73495301.ir "1"' },
  { irdb: ['Sony12', 16, -1, 37], irdbFile: 'Sony/Pre-Amplifier/16,-1.csv "CD"', flipper: ['SIRC', 16, 37], flipperFile: 'Audio_and_Video_Receivers/Sony/Sony_CMT-EH10.ir "CD"' },
  { irdb: ['Sony15', 48, -1, 20], irdbFile: 'Sony/Receiver/48,-1.csv "MUTE"', flipper: ['SIRC15', 48, 20], flipperFile: 'Audio_and_Video_Receivers/Sony/Sony_Amp.ir "Mute"' },
  { irdb: ['Sony20', 26, 226, 21], irdbFile: 'Sony/Bluray player/26,226.csv "Power"', flipper: ['SIRC20', 7258, 21], flipperFile: 'Blu-Ray/Sony/RMT_VB201U.ir "POWER"' },
  { irdb: ['NEC1-y1', 122, -1, 31], irdbFile: 'Yamaha/Receiver/122,-1.csv "INPUT +"', flipper: ['NECext', 34170, 24607], flipperFile: 'Audio_and_Video_Receivers/Yamaha/Yamaha_ZP45780.ir "Input +"' },
];

test('the same button in irdb and in Flipper-IRDB gives the same signal', async (t) => {
  for (const pair of SAME_BUTTON) {
    await t.test(`${pair.irdbFile} = ${pair.flipperFile}`, () => {
      const a = encodeIrdb(...pair.irdb);
      const b = encodeFlipperParsed(...pair.flipper);
      assert.deepEqual(toTimings(a.code), toTimings(b.code));
      assert.equal(a.code.carrierHz, b.code.carrierHz);
    });
  }
});
