// The configuration date: fixed record 78, which the remote reports in its version info.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDesign, configurationDateText, loadBase, parseConfig, validateConfig } from '../../js/cfg/index.js';

const design = (model) => ({
  version: 1, remote: { model }, images: {},
  zones: [{ id: 'z', name: 'Living room', sources: [{ id: 's', name: 'TV', kind: 'video', select: [], buttons: [] }] }],
});

test('configurationDateText writes dd/mm/yyyy like B&O', () => {
  assert.equal(configurationDateText(new Date(2026, 11, 10)), '10/12/2026');
  assert.equal(configurationDateText(new Date(2027, 0, 3)), '03/01/2027');
});

for (const model of ['beo5', 'beo6']) {
  test(`${model}: options.configurationDate is set on record 78`, async () => {
    const base = await loadBase(model);
    const plain = parseConfig((await compileDesign(design(model), base)).bytes, { allowBeo6: true });
    assert.equal(plain.strings[plain.buttons[78].caption], '01/01/2008');
    const out = await compileDesign(design(model), base, { configurationDate: '10/12/2026' });
    assert.equal(validateConfig(out.bytes).ok, true);
    const dated = parseConfig(out.bytes, { allowBeo6: true });
    assert.equal(dated.strings[dated.buttons[78].caption], '10/12/2026');
  });
}
