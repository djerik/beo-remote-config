// Beo6 ("T9"): format, the firmware's checks and what is Beo6-specific in compilation.
// Byte identity with B&O's T9 serializer is tested in refcompare.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseConfig, writeConfig, validateConfig, compileDesign, CompileError, loadBase, transposeImage,
  formatFor, SCREEN_GRID_BEO6, IMAGE_SLOTS_BEO6, TYPE, crc32Beo,
} from '../../js/cfg/index.js';
import { createDesign, createZone, createSource, createButton } from '../../js/design/model.js';
import { MODELS } from '../../js/design/models.js';
import { REF_BEO6_DEFAULT, REF_BEO6_IRTEST, read, skipRefsBeo6, BEO_TABLE, decodeBmp } from './helpers.mjs';

const beo = (address, command) => ({ type: 'beo', format: 'F0', link: false, address, command });

for (const [name, file] of [['default', REF_BEO6_DEFAULT], ['irtest', REF_BEO6_IRTEST]]) {
  test(`Beo6 round trip: writeConfig(parseConfig(${name})) is byte-identical, and the file passes validation`, { skip: skipRefsBeo6 }, () => {
    const bytes = read(file);
    const t = parseConfig(bytes, { allowBeo6: true });
    assert.equal(t.model, 'beo6');
    assert.deepEqual(writeConfig(t), bytes);
    const v = validateConfig(bytes);
    assert.equal(v.ok, true, v.errors.join('\n'));
    assert.equal(v.info.model, 'beo6');
  });
}

test('Beo6: parseConfig rejects Beo6 files unless the caller asks for them', { skip: skipRefsBeo6 }, () => {
  assert.throws(() => parseConfig(read(REF_BEO6_DEFAULT)), /Beo6 configuration/);
});

test('Beo6 base file: tables, dynamic part and B&O\'s id quirk in record 141', { skip: skipRefsBeo6 }, async () => {
  const t = parseConfig(await loadBase('beo6'), { allowBeo6: true });
  assert.equal(t.buttons.length, 826);
  assert.equal(t.header.staticButtonsCount, 805);
  assert.equal(t.header.dynamicButtonsOffset, 805);
  assert.equal(t.header.beo5StartButtonId, 803);
  assert.equal(t.actions.length, 55);
  assert.equal(t.font.height, 24);
  assert.equal(t.font.glyphs.length, 0x3ff - 0x7f + 1);
  assert.equal(t.buttons[141].id, 808);
  // The soft-key icons (UpBackT9, DigitsT9, SceneT9) are 24×14, stored rotated as 14×24.
  for (const i of [13, 14, 15]) assert.deepEqual([t.images[i].width, t.images[i].height], [14, 24]);
});

test('Beo6: the design\'s records go before the dynamic ones, and references to those are shifted', { skip: skipRefsBeo6 }, async () => {
  const design = createDesign();
  design.remote.model = 'beo6';
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'TV')];
  const b = createButton('A');
  b.events = { short: [beo('TV', 'CIFFER_1')] };
  tv.buttons.push(b);
  zone.sources.push(tv);
  design.zones.push(zone);
  const base = parseConfig(await loadBase('beo6'), { allowBeo6: true });
  const out = await compileDesign(design, await loadBase('beo6'), { beoTable: BEO_TABLE });
  const t = parseConfig(out.bytes, { allowBeo6: true });
  const delta = t.header.staticButtonsCount - base.header.staticButtonsCount;
  assert.ok(delta > 0);
  assert.equal(t.buttons.length - t.header.staticButtonsCount, base.buttons.length - base.header.staticButtonsCount);
  assert.equal(t.buttons[141].id, 808 + delta);
  // NAV_TO_PAGE to a dynamic record (action 25) is shifted; to a static one (action 26) it is not.
  assert.deepEqual(t.actions[25].params, [base.actions[25].params[0] + delta]);
  assert.deepEqual(t.actions[26].params, base.actions[26].params);
  // The dynamic records are unchanged apart from ids.
  base.buttons.slice(805).forEach((r, k) => assert.equal(t.buttons[t.header.staticButtonsCount + k].caption, r.caption));
  // Screens without their own soft keys get the fixed records 1-3; the button is aligned by column.
  const src = t.buttons.findLast((x) => t.strings[x.caption] === 'TV' && (x.type & TYPE.DEST_MASK) === TYPE.IS_SOURCE);
  assert.deepEqual(src.children.slice(-2), [1, 3]); // the source has its own "Back" (ABSD)
  const btn = t.buttons.findLast((x) => t.strings[x.caption] === 'A');
  assert.deepEqual([btn.left, btn.top, btn.width, btn.height, btn.alignType], [6, 30, 98, 44, 1]);
  assert.equal(validateConfig(out.bytes).ok, true);
});

test('Beo6: images are rotated (mirrored in the diagonal), and images that are too large are rejected', { skip: skipRefsBeo6 }, async () => {
  const img = { width: 3, height: 2, rgba: Uint8Array.from([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255]) };
  const r = transposeImage(img);
  assert.deepEqual([r.width, r.height], [2, 3]);
  assert.deepEqual([...r.rgba].filter((_, i) => i % 4 === 0), [1, 4, 2, 5, 3, 6]);

  const make = (width, height) => {
    const design = createDesign();
    design.remote.model = 'beo6';
    const zone = createZone('Living room');
    const tv = createSource('TV', 'video');
    tv.imageId = 'p';
    zone.sources.push(tv);
    design.zones.push(zone);
    design.images.p = { id: 'p', name: 'P', width, height, dataUrl: '' };
    return design;
  };
  const decodeImage = async ({ width, height }) => {
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) rgba.set([(i * 7) & 255, i & 1 ? 255 : 0, 0, 255], 4 * i);
    return { width, height, rgba };
  };
  const out = await compileDesign(make(98, 44), await loadBase('beo6'), { decodeImage });
  const t = parseConfig(out.bytes, { allowBeo6: true });
  const stored = t.images[t.images.length - 1];
  assert.deepEqual([stored.width, stored.height], [44, 98]);
  const decoded = decodeBmp(stored.data);
  assert.deepEqual([decoded.width, decoded.height], [44, 98]);
  const original = await decodeImage({ width: 98, height: 44 });
  for (const [x, y] of [[0, 0], [97, 0], [0, 43], [50, 20]]) {
    const from = 4 * (y * 98 + x);
    const to = 4 * (x * 44 + y);
    assert.deepEqual([...decoded.rgba.slice(to, to + 3)], [...original.rgba.slice(from, from + 3)]);
  }
  await assert.rejects(compileDesign(make(99, 44), await loadBase('beo6'), { decodeImage }), (e) => e instanceof CompileError && /98×44 pixels on the Beo6/.test(e.message));
});

test('Beo6: characters above U+03FF without glyphs give a warning; Greek and Latin-1 do not', { skip: skipRefsBeo6 }, async () => {
  const design = createDesign();
  design.remote.model = 'beo6';
  const zone = createZone('Ωμέγα æøå');
  design.zones.push(zone);
  let out = await compileDesign(design, await loadBase('beo6'));
  assert.equal(out.warnings.some((w) => /U\+/.test(w)), false);
  zone.name = 'Дом';
  out = await compileDesign(design, await loadBase('beo6'));
  assert.ok(out.warnings.some((w) => /U\+0414/.test(w)));
  const glyph = { width: 2, pixels: new Uint8Array(48) };
  out = await compileDesign(design, await loadBase('beo6'), { glyphs: { 0x414: glyph, 0x43e: glyph, 0x43c: glyph } });
  assert.equal(out.warnings.some((w) => /U\+/.test(w)), false);
  const t = parseConfig(out.bytes, { allowBeo6: true });
  assert.equal(t.font.glyphs.length, 897 + 3);
});

test('Beo6: validateConfig mimics the T9 firmware\'s checks', { skip: skipRefsBeo6 }, () => {
  const good = read(REF_BEO6_DEFAULT);
  const fix = (b) => {
    const dv = new DataView(b.buffer);
    dv.setUint32(0, crc32Beo(b), true);
    return b;
  };
  let b = good.slice();
  new DataView(b.buffer).setUint16(0x12, 46, true);
  assert.match(validateConfig(fix(b)).errors[0], /the Beo6 firmware requires exactly 0\.23/);
  b = good.slice();
  b[100] ^= 1;
  assert.match(validateConfig(b).errors[0], /checksum/);
  b = good.slice();
  new DataView(b.buffer).setUint32(0x2c, 30001, true);
  assert.ok(validateConfig(fix(b)).errors.some((e) => /Too many buttons|outside the file/.test(e)));
  // A button that jumps to itself (record 7: fixed key with leave type ABS).
  b = good.slice();
  const o = 0x70 + 7 * 104;
  new DataView(b.buffer).setUint16(o + 0x20, 7, true);
  assert.ok(validateConfig(fix(b)).errors.some((e) => /jumps to itself/.test(e)));
  // An image that is not a BMP.
  b = good.slice();
  const t = parseConfig(good, { allowBeo6: true });
  const imgPtr = new DataView(b.buffer).getUint32(new DataView(b.buffer).getUint32(0x44, true) - t.header.startAddress + 12, true);
  b[imgPtr - t.header.startAddress] = 0x58;
  assert.ok(validateConfig(fix(b)).errors.some((e) => /BMP/.test(e)));
});

test('Beo6: the model\'s dimensions match the compiler', () => {
  const m = MODELS.beo6;
  assert.equal(m.supported, true);
  assert.equal(m.confirmed, false);
  assert.deepEqual([m.grid.rows, m.grid.columns], [SCREEN_GRID_BEO6.rows, SCREEN_GRID_BEO6.columns]);
  assert.deepEqual(m.cellPx, IMAGE_SLOTS_BEO6.cell);
  assert.deepEqual(m.columnPx, [...SCREEN_GRID_BEO6.columnLeft]);
  assert.deepEqual(m.rowPx, [...SCREEN_GRID_BEO6.rowTop]);
  assert.deepEqual(m.screenUnits, { width: SCREEN_GRID_BEO6.screenWidth, height: SCREEN_GRID_BEO6.screenHeight });
  assert.equal(m.maxConfigBytes, formatFor('beo6').maxFileSize);
  assert.equal(formatFor('beo5').maxFileSize, MODELS.beo5.maxConfigBytes);
  assert.equal(formatFor('beo6').imageStoredRotated, true);
});
