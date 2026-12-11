// Unit tests for the B&O table, makeBeoCode() and parsePronto().

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beoCommands, makeBeoCode, parsePronto, toTimings, encodeIrdb, PUBLIC_COUNTS } from '../../js/sources/index.js';

/** The code word as described in analysis/02-config-format.md section 3. */
function beoWord(code, table) {
  const address = table.addresses[code.address];
  const command = table.commands[code.command];
  if (code.format === 'F0') return (((code.link ? 1 : 0) << 31) | (address << 23) | (command << 15)) >>> 0;
  return (((code.link ? 1 : 0) << 31) | (1 << 28) | (address << 23) | (code.unit << 20) | (command << 12)) >>> 0;
}

test('B&O table: structure and uniqueness', async () => {
  const beo = await beoCommands();
  // The full table: 6 addresses and 72 commands from public sources,
  // the rest filled in from B&O's own table (beo-extra.js).
  assert.equal(PUBLIC_COUNTS.addresses, 6);
  assert.equal(PUBLIC_COUNTS.commands, 72);
  assert.equal(beo.addresses.length, 32);
  assert.equal(beo.commands.length, 243);
  assert.equal(beo.table.addresses.V_TUN, 4);
  assert.equal(beo.table.addresses.CONTROL, 28);
  assert.equal(beo.origin.db, 'beo');
  const names = new Set();
  const values = new Set();
  for (const item of beo.commands) {
    assert.match(item.name, /^[A-Z0-9_]+$/);
    assert.ok(!names.has(item.name), `duplicate name ${item.name}`);
    assert.ok(!values.has(item.value), `duplicate value ${item.value}`);
    names.add(item.name);
    values.add(item.value);
    assert.ok(item.value >= 0 && item.value <= 255);
    assert.ok(item.label && item.group && item.sources.length);
    assert.equal(beo.table.commands[item.name], item.value);
    for (const alias of item.aliases) assert.equal(beo.table.commands[alias], item.value, `alias ${alias}`);
  }
  for (const item of beo.addresses) assert.equal(beo.table.addresses[item.name], item.value);
});

test('B&O table yields the code words documented by the analysis', async () => {
  const { table } = await beoCommands();
  assert.equal(beoWord(makeBeoCode({ address: 'TV', command: 'TV' }), table), 0x00400000);
  assert.equal(beoWord(makeBeoCode({ address: 'RADIO', command: 'CD', link: true }), table), 0x80c90000);
  assert.equal(beoWord(makeBeoCode({ address: 'LIGHT', command: 'LIGHT', format: 'F1', unit: 3 }), table), 0x1db9b000);
});

test('makeBeoCode: aliases, defaults and errors', () => {
  assert.deepEqual(
    (({ label, origin, ...rest }) => rest)(makeBeoCode({ address: 'video', command: 'vol_up' })),
    { type: 'beo', format: 'F0', link: false, address: 'TV', command: 'ANALOG_UP_1' });
  const follow = makeBeoCode({ address: 'TV', command: 'STEP_UP', follow: 1 });
  assert.equal(follow.follow, 1);
  assert.equal(follow.origin.db, 'beo');
  assert.equal(makeBeoCode({ address: 'LIGHT', command: 'CIFFER_1', format: 'F1', unit: 0 }).unit, 0);
  assert.throws(() => makeBeoCode({ address: 'KITCHEN', command: 'TV' }), /Unknown B&O address/);
  assert.throws(() => makeBeoCode({ address: 'TV', command: 'FLYV' }), /Unknown B&O command/);
  assert.throws(() => makeBeoCode({ address: 'TV', command: 'TV', format: 'F1' }), /unit number/);
  assert.throws(() => makeBeoCode({ address: 'TV', command: 'TV', unit: 2 }), /only used in F1/);
  assert.throws(() => makeBeoCode({ address: 'TV', command: 'TV', follow: 9 }), /follow/);
});

// Comparison with B&O's own command file, if it is in vendor/ (it is not in
// the repository). The table is not built from the file; the test only shows
// that the public values match, and how much of B&O's list they cover.
const vendorFile = fileURLToPath(new URL(
  '../../../vendor/msi/WinRoot/Bang & Olufsen/Beo5 Configuration Tool/Commands/Commands.txt', import.meta.url));

test('B&O table matches B&O\'s own command file', { skip: !existsSync(vendorFile) && 'vendor file not found' }, async (t) => {
  const beo = await beoCommands();
  const vendor = new Map();
  for (const line of readFileSync(vendorFile, 'latin1').split(/\r?\n/)) {
    const m = /^(\S+)\s+([0-9A-Fa-f]{2})\s+H\s*$/.exec(line);
    if (m) vendor.set(m[1], parseInt(m[2], 16));
  }
  assert.ok(vendor.size > 200);
  const vendorValues = new Set(vendor.values());
  let sameName = 0;
  for (const item of beo.commands) {
    assert.ok(vendorValues.has(item.value), `0x${item.value.toString(16)} (${item.name}) does not exist at B&O`);
    assert.equal(vendor.get(item.name), item.value, `${item.name} has a different value at B&O`);
    sameName += 1;
  }
  // No name or alias may mean something different than in B&O's file.
  for (const [name, value] of Object.entries(beo.table.commands)) {
    if (vendor.has(name)) assert.equal(vendor.get(name), value, `${name} conflicts with B&O's file`);
  }
  // The full table must cover all of B&O's values and know all of B&O's names.
  assert.equal(new Set(beo.commands.map((x) => x.value)).size, vendorValues.size);
  for (const [name, value] of vendor) assert.equal(beo.table.commands[name.toUpperCase()], value, `${name} is missing`);
  t.diagnostic(`${sameName} commands have the same name and value as at B&O; `
    + `B&O's file has ${vendor.size} names for ${vendorValues.size} distinct values.`);
});

test('Pronto 0000: frequency, timings, gap and repeat', () => {
  // 0x006D = 109 → period 109 × 0.241246 µs = 26.2958 µs → 38029 Hz
  // (the same value Flipper-IRDB's converted Pronto files give for 006D).
  const code = parsePronto('0000 006D 0002 0002 0156 00AB 0016 0040 0156 0055 0016 0E3A');
  assert.equal(code.type, 'raw');
  assert.equal(code.carrierHz, 38029);
  assert.deepEqual(code.timings, [8993, 4497, 579]);
  assert.equal(code.gap, 1683);
  assert.deepEqual(code.repeatTimings, [8993, 2235, 579]);
  assert.equal(code.origin.db, 'pronto');
});

test('Pronto 0000 without a once sequence uses the repeat sequence as the signal', () => {
  const code = parsePronto('0000 0073 0000 0002 0020 0020 0040 0CA8');
  assert.equal(code.carrierHz, 36045);
  assert.deepEqual(code.timings, [888, 888, 1776]);
  assert.equal(code.gap, Math.round(0x0ca8 * 115 * 0.241246));
  assert.equal(code.repeatTimings, undefined);
});

test('Pronto: a full NEC code gives the same timings as the NEC encoder (within rounding)', () => {
  // Built from the format description: NEC1 device 4, function 8 in units of the 006D period.
  const period = 109 * 0.241246;
  const nec = toTimings(encodeIrdb('NEC1', 4, -1, 8).code);
  const words = [...nec, 40000].map((us) => Math.round(us / period).toString(16).padStart(4, '0'));
  const hex = ['0000', '006d', (words.length / 2).toString(16).padStart(4, '0'), '0000', ...words].join(' ');
  const code = parsePronto(hex);
  assert.equal(code.timings.length, nec.length);
  code.timings.forEach((t, i) => assert.ok(Math.abs(t - nec[i]) <= 14, `timing ${i}`));
});

test('Pronto 5000 and 6000', () => {
  assert.deepEqual(
    (({ origin, ...rest }) => rest)(parsePronto('5000 0073 0000 0001 001E 0033')),
    { type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 114000 - 14 * 1778 });
  const rc6 = parsePronto('6000 0073 0000 0001 0004 000C');
  assert.equal(rc6.type, 'raw');
  assert.deepEqual(rc6.timings, encodeIrdb('RC6', 4, -1, 12).code.timings);
});

test('Pronto: error messages', () => {
  assert.throws(() => parsePronto(''), /too short/);
  assert.throws(() => parsePronto('0000 006D 0001 0000 01'), /not a valid Pronto word/);
  assert.throws(() => parsePronto('0000 006D 0004 0000 0156 00AB'), /truncated/);
  assert.throws(() => parsePronto('900A 006D 0000 0001 1234 5678'), /is not supported/);
  assert.throws(() => parsePronto('0000 0000 0001 0000 0010 0010'), /frequency word 0/);
});
