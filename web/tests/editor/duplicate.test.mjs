import test from 'node:test';
import assert from 'node:assert/strict';

import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { allIds, cloneButton, cloneSource, cloneZone, copyName, copySourceTo, duplicateSource, duplicateZone, moveSource } from '../../js/editor/duplicate.js';
import { applyFavourites, favouriteNumber } from '../../js/editor/favourites.js';

const code = (n) => ({ type: 'rc5', carrierHz: 36000, address: 1, command: n, gap: 89108, label: `code ${n}` });

function sampleDesign() {
  const design = createDesign('Test');
  const livingRoom = createZone('Stue');
  livingRoom.hardKeys = { WheelRight: { short: [code(60)] } };
  const tv = createSource('TV', 'video');
  tv.select = [code(1)];
  tv.imageId = 'img-1';
  tv.hardKeys = { Up: { short: [code(2)], hold: [code(2)] } };
  const menu = createButton('Menu');
  menu.events = { short: [code(3)] };
  menu.position = { page: 1, row: 2, column: 2 };
  const more = createButton('Mere');
  const child = createButton('Info');
  child.events = { short: [code(4)] };
  child.position = { page: 1, row: 1, column: 3 };
  more.children = [child, createButton('Tekst')];
  tv.buttons = [menu, more];
  tv.devices = [{ id: 'd-1', label: 'Samsung TV', ref: 'irdb:Samsung/TV/7,7.csv' }];
  applyFavourites(tv, [{ name: 'DR1', number: '1' }], { 1: [code(11)] });
  const radio = createSource('Radio', 'audio');
  livingRoom.sources.push(tv, radio);
  const kitchen = createZone('Køkken');
  design.zones.push(livingRoom, kitchen);
  design.images['img-1'] = { id: 'img-1', name: 'x', width: 1, height: 1, dataUrl: 'data:,' };
  return { design, livingRoom, kitchen, tv, radio, menu, more };
}

/** The content without ids, for comparing copy and original. */
const withoutIds = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'id' ? undefined : v)));
const unique = (design) => {
  const ids = allIds(design);
  assert.equal(new Set(ids).size, ids.length, 'all ids are distinct');
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0));
};

test('cloneButton: new ids in the submenu too; a fixed position is only removed at the top level', () => {
  const { menu, more } = sampleDesign();
  const copy = cloneButton(menu);
  assert.notEqual(copy.id, menu.id);
  assert.equal(copy.position, undefined);
  assert.deepEqual(copy.events, menu.events);
  assert.notEqual(copy.events.short[0], menu.events.short[0]);
  assert.deepEqual(cloneButton(menu, { keepPosition: true }).position, menu.position);

  const deep = cloneButton(more);
  assert.equal(deep.children.length, 2);
  assert.ok(deep.children.every((c, i) => c.id !== more.children[i].id));
  assert.deepEqual(deep.children[0].position, { page: 1, row: 1, column: 3 });
  assert.deepEqual(withoutIds(deep), withoutIds(more));
});

test('cloneButton: a copy of a favourite is an ordinary button', () => {
  const { tv } = sampleDesign();
  const fav = tv.buttons.find((b) => favouriteNumber(b) !== null);
  assert.equal(favouriteNumber(cloneButton(fav)), null);
});

test('copyName gives a name that is not in use', () => {
  assert.equal(copyName('TV', ['TV']), 'TV (copy)');
  assert.equal(copyName('TV', ['TV', 'TV (copy)']), 'TV (copy 2)');
  assert.equal(copyName('TV (copy)', ['TV', 'TV (copy)']), 'TV (copy 2)');
  assert.equal(copyName('TV (copy 2)', ['TV', 'TV (copy)', 'TV (copy 2)']), 'TV (copy 3)');
  assert.equal(copyName('', []), 'Untitled (copy)');
});

test('duplicateSource: the copy comes right after the original with a new name and new ids', () => {
  const { design, livingRoom, tv } = sampleDesign();
  const before = JSON.stringify(tv);
  const copy = duplicateSource(design, livingRoom.id, tv.id);
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['TV', 'TV (copy)', 'Radio']);
  assert.equal(livingRoom.sources[1], copy);
  assert.equal(JSON.stringify(tv), before, 'the original is unchanged');
  assert.deepEqual(withoutIds({ ...copy, name: 'TV' }), withoutIds(tv));
  assert.equal(copy.imageId, 'img-1', 'the image is shared');
  assert.notEqual(copy.devices[0].id, tv.devices[0].id);
  // The copy's favourites are still favourites, so they can be rebuilt in the copy.
  assert.deepEqual(copy.buttons.map(favouriteNumber), [null, null, '1']);
  // The copy shares no objects with the original.
  copy.buttons[0].events.short[0].command = 99;
  copy.hardKeys.Up.short.push(code(5));
  assert.equal(JSON.stringify(tv), before);
  unique(design);

  duplicateSource(design, livingRoom.id, tv.id);
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['TV', 'TV (copy 2)', 'TV (copy)', 'Radio']);
  unique(design);
  assert.throws(() => duplicateSource(design, livingRoom.id, 'does-not-exist'), /no longer exists/);
});

test('duplicateZone: all sources and the zone\'s keys come along', () => {
  const { design, livingRoom } = sampleDesign();
  const copy = duplicateZone(design, livingRoom.id);
  assert.deepEqual(design.zones.map((z) => z.name), ['Stue', 'Stue (copy)', 'Køkken']);
  assert.deepEqual(withoutIds({ ...copy, name: 'Stue' }), withoutIds(livingRoom));
  assert.deepEqual(copy.hardKeys, livingRoom.hardKeys);
  assert.notEqual(copy.hardKeys.WheelRight, livingRoom.hardKeys.WheelRight);
  assert.deepEqual(copy.sources.map((s) => s.name), ['TV', 'Radio'], 'the sources keep their names in the new zone');
  unique(design);
  assert.throws(() => duplicateZone(design, 'does-not-exist'), /no longer exists/);
  // cloneZone without a name keeps the name.
  assert.equal(cloneZone(livingRoom).name, 'Stue');
});

test('moveSource: the source moves with the same id; the zone\'s keys do not come along', () => {
  const { design, livingRoom, kitchen, tv } = sampleDesign();
  const moved = moveSource(design, livingRoom.id, tv.id, kitchen.id);
  assert.equal(moved, tv);
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['Radio']);
  assert.deepEqual(kitchen.sources.map((s) => s.id), [tv.id]);
  assert.equal(kitchen.hardKeys, undefined);
  assert.deepEqual(Object.keys(tv.hardKeys), ['Up']);
  unique(design);
  // Moving to the same zone does nothing.
  moveSource(design, kitchen.id, tv.id, kitchen.id);
  assert.equal(kitchen.sources.length, 1);
  assert.throws(() => moveSource(design, livingRoom.id, tv.id, kitchen.id), /no longer exists/);
  assert.throws(() => moveSource(design, kitchen.id, tv.id, 'does-not-exist'), /no longer exists/);
});

test('copySourceTo: copy into another zone; the name changes only on a clash', () => {
  const { design, livingRoom, kitchen, tv } = sampleDesign();
  const first = copySourceTo(design, livingRoom.id, tv.id, kitchen.id);
  assert.equal(first.name, 'TV');
  assert.notEqual(first.id, tv.id);
  assert.equal(livingRoom.sources.length, 2, 'the original stays');
  const second = copySourceTo(design, livingRoom.id, tv.id, kitchen.id);
  assert.equal(second.name, 'TV (copy)');
  assert.deepEqual(withoutIds({ ...second, name: 'TV' }), withoutIds(tv));
  unique(design);
  assert.equal(cloneSource(tv).name, 'TV');
});
