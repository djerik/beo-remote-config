import test from 'node:test';
import assert from 'node:assert/strict';

import { createDesign, createSource, createZone } from '../../js/design/model.js';
import { effectiveKey } from '../../js/editor/activity.js';
import { Store, normalise } from '../../js/editor/store.js';

const code = { type: 'rc5', carrierHz: 36000, address: 1, command: 2, gap: 89108 };

function design() {
  const d = createDesign('Test');
  const zone = createZone('Stue');
  zone.hardKeys = { WheelRight: { short: [structuredClone(code)] } };
  const source = createSource('TV', 'video');
  zone.sources.push(source);
  d.zones.push(zone);
  return { d, zone, source };
}

test('a key without codes is removed, so it falls back to the zone or the default', () => {
  const { d, zone, source } = design();
  source.hardKeys = { Up: { short: [] }, Down: {}, WheelRight: { short: [], hold: [] }, Left: { short: [structuredClone(code)], long: [] }, Right: null, Ok: { short: 'x' } };
  zone.hardKeys.WheelLeft = { short: [] };
  normalise(d);
  assert.deepEqual(Object.keys(source.hardKeys), ['Left']);
  assert.deepEqual(Object.keys(source.hardKeys.Left), ['short']);
  assert.deepEqual(Object.keys(zone.hardKeys), ['WheelRight']);
  assert.equal(effectiveKey(zone, source, 'WheelRight').from, 'zone');

  delete zone.hardKeys.WheelRight;
  normalise(d);
  assert.equal(zone.hardKeys, undefined, 'the field is left out when the zone has no keys');
});

test('Store: when the last code is removed from a key, the key\'s entry disappears', () => {
  const store = new Store();
  const { d } = design();
  store.replaceDesign(d);
  const source = () => store.design.zones[0].sources[0];
  store.update(() => void (source().hardKeys.WheelRight = { short: [structuredClone(code)], hold: [structuredClone(code)] }));
  assert.deepEqual(Object.keys(source().hardKeys.WheelRight), ['short', 'hold']);
  store.update(() => void source().hardKeys.WheelRight.short.splice(0, 1));
  assert.deepEqual(Object.keys(source().hardKeys.WheelRight), ['hold']);
  store.update(() => void source().hardKeys.WheelRight.hold.splice(0, 1));
  assert.equal('WheelRight' in source().hardKeys, false);
  // Det samme for zonens taster.
  store.update((x) => void x.zones[0].hardKeys.WheelRight.short.splice(0, 1));
  assert.equal(store.design.zones[0].hardKeys, undefined);
  store.undo();
  assert.equal(store.design.zones[0].hardKeys.WheelRight.short.length, 1);
});

test('Store: an opened design with empty keys is cleaned up on load', () => {
  const store = new Store();
  const { d, source } = design();
  source.hardKeys = { Up: { short: [] }, Down: {} };
  store.replaceDesign(d);
  assert.deepEqual(store.design.zones[0].sources[0].hardKeys, {});
});
