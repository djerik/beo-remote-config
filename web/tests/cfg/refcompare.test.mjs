// The strongest check: designs the model can express in full are translated
// to B&O's XML and serialized with B&O's own serializer (make-ref.mjs).
// compileDesign must produce exactly the same file, byte for byte. This holds for
// both Beo5 and Beo6 ("T9"); the Beo6 references are made with B&O's T9 serializer.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { compileDesign, parseConfig, writeConfig, loadBase, UNTESTED_WARNING } from '../../js/cfg/index.js';
import { assertDesign, createDesign } from '../../js/design/model.js';
import { FIXTURES, fixtureImage } from './make-ref.mjs';
import { REF_DEFAULT, REF_BEO6_DEFAULT, read, skipRefs, skipRefsBeo6, BEO_TABLE, pythonParse, readBoGlyphs } from './helpers.mjs';

/** Expands RLE8 data into a flat list of palette indexes (-1 for end of line). */
function rle8Indexes(data) {
  const offBits = data[10] | (data[11] << 8) | (data[12] << 16) | (data[13] << 24);
  const out = [];
  for (let p = offBits; p + 1 < data.length;) {
    const n = data[p];
    const v = data[p + 1];
    p += 2;
    if (n > 0) for (let k = 0; k < n; k += 1) out.push(v);
    else if (v === 0) out.push(-1);
    else if (v === 1) break;
    else {
      for (let k = 0; k < v; k += 1) out.push(data[p + k]);
      p += v + (v % 2);
    }
  }
  return out;
}

/**
 * Does B&O's version of one of the base file's images differ from the base file's
 * only by GDI+ noise? B&O's T9 serializer rotates the image and saves it as a 24-bit
 * BMP with GDI+, whose padding bytes at the end of each row are not zeroed, and reads
 * it back with the padding bytes as a pixel (IMAGE_T.CompressBitmapFile). If the
 * image's rotated width is not divisible by 4 (the base file's images 0 and 1,
 * ArrowUp/ArrowDown, are 15 wide), the result can therefore get an extra palette
 * colour from random memory. The requirement here: same dimensions, the base file's
 * palette is the start of B&O's, and every difference is on the padding pixel, i.e.
 * last on a line (at most one per line). The noise can well hit a colour the image
 * already has (seen: white).
 */
function beo6BaseImageNoise(ours, theirs) {
  if (ours.width !== theirs.width || ours.height !== theirs.height || ours.type !== theirs.type) return false;
  const a = ours.data;
  const b = theirs.data;
  if (a[28] !== 8 || b[28] !== 8) return false;
  const colorsA = a[46];
  const colorsB = b[46];
  if (colorsB < colorsA) return false;
  for (let k = 0; k < 4 * colorsA; k += 1) if (a[54 + k] !== b[54 + k]) return false;
  const x = rle8Indexes(a);
  const y = rle8Indexes(b);
  if (x.length !== y.length) return false;
  let differences = 0;
  for (let k = 0; k < x.length; k += 1) {
    if (x[k] === y[k]) continue;
    if (x[k] < 0 || y[k] < 0 || x[k + 1] !== -1) return false;
    differences += 1;
  }
  return differences > 0 && differences <= ours.height;
}

for (const fixture of FIXTURES) {
  const beo6 = fixture.model === 'beo6';
  const skip = (beo6 ? skipRefsBeo6 : skipRefs) || (existsSync(fixture.ref) ? false : `${fixture.ref} is missing (run: node web/tests/cfg/make-ref.mjs)`);
  test(`${fixture.name}: compileDesign is byte-identical to B&O's serializer`, { skip }, async (t) => {
    const design = assertDesign(fixture.design());
    const base = beo6 ? read(REF_BEO6_DEFAULT) : read(REF_DEFAULT);
    const glyphs = fixture.glyphs ? readBoGlyphs(fixture.glyphs) : undefined;
    const out = await compileDesign(design, base, { beoTable: fixture.beoTable ?? BEO_TABLE, decodeImage: async (asset) => fixtureImage(asset), glyphs });
    let ref = read(fixture.ref);
    assert.equal(out.warnings[0], UNTESTED_WARNING);
    // Table by table first, so a deviation is easy to locate.
    const ours = parseConfig(out.bytes, { allowBeo6: beo6 });
    let theirs = parseConfig(ref, { allowBeo6: beo6 });
    if (beo6) {
      // B&O's own base-file images can have GDI+ noise (see beo6BaseImageNoise); they
      // are replaced with the base file's, after checking that the difference is only noise.
      // The rest of the file must still be byte-identical.
      assert.deepEqual(writeConfig(theirs), ref, 'B&O\'s file can be rewritten byte for byte');
      const baseImages = parseConfig(base, { allowBeo6: true }).images;
      let noisy = 0;
      baseImages.forEach((img, i) => {
        if (theirs.images[i].data.length === img.data.length && theirs.images[i].data.every((v, k) => v === img.data[k])) return;
        assert.ok(beo6BaseImageNoise(img, theirs.images[i]), `base file image ${i} differs in some other way than GDI+ noise`);
        theirs.images[i] = img;
        noisy += 1;
      });
      if (noisy > 0) {
        t.diagnostic(`${noisy} of the base file's images have GDI+ noise in B&O's file and were normalized`);
        ref = writeConfig(theirs);
        theirs = parseConfig(ref, { allowBeo6: true });
      }
    }
    assert.deepEqual(ours.strings, theirs.strings);
    assert.deepEqual(ours.codes, theirs.codes);
    assert.deepEqual(ours.images, theirs.images);
    if (beo6) assert.deepEqual(ours.actions, theirs.actions);
    ours.buttons.forEach((b, i) => assert.deepEqual(b, theirs.buttons[i], `button record ${i}`));
    assert.equal(ours.buttons.length, theirs.buttons.length);
    assert.deepEqual(ours.header, theirs.header);
    assert.deepEqual(out.bytes, ref);
    const r = pythonParse(out.bytes);
    if (r.skipped) t.diagnostic('python is not available; the Python parser was not run');
    // Beo6: the Python parser reports B&O's own quirk that record 141 has a dynamic record's id.
    else if (beo6) assert.match(r.output, /problems: (none|\['button 141 has id \d+'\])\s*$/, r.output);
    else assert.equal(r.ok, true, r.output);
  });
}

test('Beo6: an empty design gives exactly B&O\'s base file, and the embedded base file is the same', { skip: skipRefsBeo6 }, async () => {
  const design = createDesign();
  design.remote.model = 'beo6';
  const ref = read(REF_BEO6_DEFAULT);
  const embedded = await loadBase('beo6');
  assert.deepEqual(embedded, ref);
  const out = await compileDesign(design, embedded);
  assert.deepEqual(out.bytes, ref);
});
