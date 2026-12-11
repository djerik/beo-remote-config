// Round trip through parseConfig/writeConfig, and checks with validateConfig.
// Run all tests: node --test "web/tests/cfg/*.test.mjs"

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, writeConfig, validateConfig, crc32Beo, ConfigFormatError } from '../../js/cfg/index.js';
import { REF_DEFAULT, REF_IRTEST, read, skipRefs, pythonParse } from './helpers.mjs';

for (const [name, file] of [['standard', REF_DEFAULT], ['irtest', REF_IRTEST]]) {
  test(`round trip: writeConfig(parseConfig(${name})) is byte-identical to B&O's file`, { skip: skipRefs }, () => {
    const original = read(file);
    const tables = parseConfig(original);
    const written = writeConfig(tables);
    assert.equal(written.length, original.length);
    assert.deepEqual(written, original);
    assert.deepEqual(parseConfig(written), tables);
  });

  test(`validateConfig accepts the reference file (${name})`, { skip: skipRefs }, () => {
    const result = validateConfig(read(file));
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
    assert.equal(result.info.version, '0.46');
  });
}

test('the tables have the expected contents (standard)', { skip: skipRefs }, () => {
  const t = parseConfig(read(REF_DEFAULT));
  assert.equal(t.buttons.length, 515);
  assert.equal(t.strings.length, 192);
  assert.equal(t.images.length, 4);
  assert.equal(t.codes.length, 167);
  assert.equal(t.font.glyphs.length, 0);
  assert.equal(t.header.beo5StartButtonId, 513);
  assert.equal(t.strings[0], '');
  assert.equal(t.strings[t.buttons[513].caption], 'Zones');
});

test('the irtest file has the same first 513 records as the standard file (base + additions)', { skip: skipRefs }, () => {
  const a = parseConfig(read(REF_DEFAULT));
  const b = parseConfig(read(REF_IRTEST));
  assert.deepEqual(b.buttons.slice(0, 513), a.buttons.slice(0, 513));
  assert.deepEqual(b.strings.slice(0, a.strings.length), a.strings);
  assert.deepEqual(b.codes.slice(0, a.codes.length), a.codes);
  assert.deepEqual(b.images, a.images);
});

test('validateConfig finds the errors the firmware would reject', { skip: skipRefs }, () => {
  const good = read(REF_DEFAULT);
  const dv = (b) => new DataView(b.buffer);
  const fixCrc = (b) => dv(b).setUint32(0, crc32Beo(b), true);

  const badCrc = good.slice();
  badCrc[200] ^= 1;
  assert.match(validateConfig(badCrc).errors.join('\n'), /checksum/);

  const badMagic = good.slice();
  badMagic[8] = 0x58;
  fixCrc(badMagic);
  assert.match(validateConfig(badMagic).errors.join('\n'), /signature/);

  const badVersion = good.slice();
  dv(badVersion).setUint16(0x12, 45, true);
  fixCrc(badVersion);
  assert.match(validateConfig(badVersion).errors.join('\n'), /format version 0\.45/);

  const truncated = good.slice(0, good.length - 4);
  assert.match(validateConfig(truncated).errors.join('\n'), /size field/);

  const tooShort = good.slice(0, 40);
  assert.equal(validateConfig(tooShort).ok, false);

  // Button 20: text index outside the table.
  const badCaption = good.slice();
  dv(badCaption).setUint16(0x64 + 20 * 84 + 0x0c, 9999, true);
  fixCrc(badCaption);
  assert.match(validateConfig(badCaption).errors.join('\n'), /Button 20: the text \(9999\) does not exist/);

  // Button 7 (LEAVE_ABS): target outside the table.
  const badLeave = good.slice();
  dv(badLeave).setUint16(0x64 + 7 * 84 + 0x14, 60000, true);
  fixCrc(badLeave);
  assert.match(validateConfig(badLeave).errors.join('\n'), /Button 7: jumps to button 60000/);

  // The first image does not begin with "BM".
  const t = parseConfig(good);
  t.images[0].data = t.images[0].data.slice();
  t.images[0].data[0] = 0x58;
  assert.match(validateConfig(writeConfig(t)).errors.join('\n'), /Image 0: the data is not a BMP file/);
});

test('parseConfig rejects files that are not Beo5 configurations', () => {
  assert.throws(() => parseConfig(new Uint8Array(10)), ConfigFormatError);
  const junk = new Uint8Array(200);
  assert.throws(() => parseConfig(junk), /signature/);
});

test('the Python parser reads a rewritten file without deviations', { skip: skipRefs }, (t) => {
  const r = pythonParse(writeConfig(parseConfig(read(REF_IRTEST))));
  if (r.skipped) return t.skip('python is not available');
  assert.equal(r.ok, true, r.output);
  return undefined;
});
