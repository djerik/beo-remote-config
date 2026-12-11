// Round trip against B&O's own serializer.
//
//   node --test "web/tests/import/*.test.mjs"
//
// For each sample XML in vendor/work/cfg with a reference binary (made by B&O's
// serializer from the same XML):
//   XML  -> design -> compileDesign   compared with the reference
//   .bin -> design -> compileDesign   compared with the same reference
// If the model can express everything (the report has no approximations or
// omissions that affect the built file), the result must be byte-identical.
// Otherwise the user's subtree is compared entry by entry, and every difference
// must be explained by an import report entry for the same place.

import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDesign, validateConfig } from '../../js/cfg/index.js';
import { assertDesign } from '../../js/design/model.js';
import { importFile } from '../../js/import/index.js';
import {
  REF_DEFAULT, FULL_TABLE, read, skipWork, referencePairs, companionImages, decodeAsset, diffUserTrees, explainedBy,
} from './helpers.mjs';

/** Report kinds that do not change the built file (only the editor's later behaviour). */
const HARMLESS = new Set(['empty-key']);

/** Samples the model can express fully: these must give a byte-identical file. */
const EXPECT_IDENTICAL = new Set(['modeltest', 'pagetest', 'imagetest', 'keytest', 'digitstest', 'botest']);

const pairs = referencePairs();

test('there are samples to test', { skip: skipWork }, () => {
  assert.ok(pairs.length >= 1, 'no XML with a reference binary in vendor/work/cfg');
});

async function roundTrip(t, name, input, fileName, ref, expectIdentical, allowReordered = false) {
  const base = read(REF_DEFAULT);
  const { design, report } = await importFile(input, { fileName, companions: companionImages(), beoTable: FULL_TABLE, baseBytes: base });
  assertDesign(design);
  assert.equal(report.missingImages.length, 0, `missing images: ${report.missingImages.map((m) => m.name).join(', ')}`);
  const out = await compileDesign(design, base, { beoTable: FULL_TABLE, decodeImage: decodeAsset });
  assert.equal(validateConfig(out.bytes).ok, true);
  const touching = report.items.filter((i) => i.level !== 'info' && !HARMLESS.has(i.kind));
  const identical = Buffer.compare(Buffer.from(out.bytes), Buffer.from(ref)) === 0;
  const diffs = diffUserTrees(out.bytes, ref);
  if (identical) {
    t.diagnostic(`${name}: byte-identical (${out.bytes.length} bytes)`);
    assert.equal(touching.length, 0, `the file is identical, but the report lists deviations:\n${report.toText()}`);
    return;
  }
  t.diagnostic(`${name}: not byte-identical; ${diffs.length} differences in the user's subtree, ${touching.length} report entries`);
  for (const d of diffs) t.diagnostic(`  ${d.path.join(' › ')}: ${d.what}`);
  if (diffs.length === 0 && touching.length === 0 && allowReordered) {
    // A compiled file does not keep the buttons' original order, only their slots.
    // The subtree matches entry by entry; only the order of the tables in the file differs.
    t.diagnostic(`${name}: same subtree, different table order`);
    return;
  }
  assert.equal(expectIdentical, false, `${name} should be byte-identical.\n${diffs.map((d) => `${d.path.join(' › ')}: ${d.what}`).join('\n')}\n${report.toText()}`);
  // Every difference in the subtree must be found in the report.
  const unexplained = diffs.filter((d) => !explainedBy(report, d));
  assert.deepEqual(unexplained, [], `differences without a report entry:\n${report.toText()}`);
  // And conversely: if the report lists something, the file must actually differ.
  assert.ok(touching.length > 0, 'the file differs, but the report lists nothing');
}

for (const pair of pairs) {
  const expectIdentical = EXPECT_IDENTICAL.has(pair.name);
  test(`${pair.name}: XML -> design -> compiled file vs B&O's serializer`, { skip: skipWork }, async (t) => {
    await roundTrip(t, `${pair.name}.xml`, read(pair.xml), `${pair.name}.xml`, read(pair.ref), expectIdentical);
  });
  test(`${pair.name}: .bin -> design -> compiled file vs the same .bin`, { skip: skipWork }, async (t) => {
    await roundTrip(t, `ref_beo5_${pair.name}.bin`, read(pair.ref), `${pair.name}.bin`, read(pair.ref), expectIdentical, true);
  });
}

test('empty configuration: .bin -> empty design -> same file', { skip: skipWork }, async () => {
  const base = read(REF_DEFAULT);
  const { design, report } = await importFile(base, { fileName: 'default.bin', beoTable: FULL_TABLE, baseBytes: base });
  assert.equal(design.zones.length, 0);
  assert.equal(report.totals().dropped, 0);
  const out = await compileDesign(design, base, { beoTable: FULL_TABLE });
  assert.deepEqual(out.bytes, base);
});

test('XML and .bin of the same configuration build the same subtree', { skip: skipWork }, async (t) => {
  const base = read(REF_DEFAULT);
  let compared = 0;
  for (const pair of pairs) {
    const options = { companions: companionImages(), beoTable: FULL_TABLE, baseBytes: base };
    const a = await importFile(read(pair.xml), options);
    const b = await importFile(read(pair.ref), options);
    const build = async (design) => (await compileDesign(design, base, { beoTable: FULL_TABLE, decodeImage: decodeAsset })).bytes;
    assert.deepEqual(diffUserTrees(await build(b.design), await build(a.design)), [], pair.name);
    assert.deepEqual(b.report.items.filter((i) => i.level !== 'info').map((i) => [i.kind, i.path]), a.report.items.filter((i) => i.level !== 'info').map((i) => [i.kind, i.path]), pair.name);
    compared += 1;
  }
  t.diagnostic(`${compared} configurations compared`);
});
