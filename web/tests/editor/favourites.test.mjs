import test from 'node:test';
import assert from 'node:assert/strict';

import { createButton, createSource } from '../../js/design/model.js';
import { applyFavourites, channelMacro, favouriteNumber, findDigitCodes, neededDigits, parseChannelList, readFavourites } from '../../js/editor/favourites.js';
import { buildDeviceSource, mappingToInput, proposeMapping } from '../../js/editor/keymap.js';
import { fixture, fnName } from './helpers.mjs';

const digit = (d) => [{ type: 'rc5', carrierHz: 36000, address: 0, command: Number(d), gap: 89108, label: `Digit ${d}` }];
const DIGITS = Object.fromEntries('0123456789'.split('').map((d) => [d, digit(d)]));
const show = (codes) => codes.map((c) => (c.type === 'pause' ? `p${c.ms}` : c.label)).join(' ');

test('parseChannelList: number first or last, various separators', () => {
  const text = ['1 DR1', '2. TV 2', '3) TV3', 'DR2 4', 'TV 2 Charlie;12', 'Kanal 5\t5', '  ', '10: Discovery', 'TV 2 News - 23', '7,DR Ramasjang'].join('\n');
  assert.deepEqual(parseChannelList(text), {
    channels: [
      { number: '1', name: 'DR1' },
      { number: '2', name: 'TV 2' },
      { number: '3', name: 'TV3' },
      { number: '4', name: 'DR2' },
      { number: '12', name: 'TV 2 Charlie' },
      { number: '5', name: 'Kanal 5' },
      { number: '10', name: 'Discovery' },
      { number: '23', name: 'TV 2 News' },
      { number: '7', name: 'DR Ramasjang' },
    ],
    errors: [],
  });
  const bad = parseChannelList('DR1\n42\n3 TV3');
  assert.deepEqual(bad.channels, [{ number: '3', name: 'TV3' }]);
  assert.equal(bad.errors.length, 2);
  assert.match(bad.errors[0], /Line 1/);
  assert.deepEqual(parseChannelList(''), { channels: [], errors: [] });
});

test('channelMacro: digits in order with a pause between and an optional terminator', () => {
  assert.equal(show(channelMacro('7', DIGITS)), 'Digit 7');
  assert.equal(show(channelMacro('12', DIGITS)), 'Digit 1 p200 Digit 2');
  assert.equal(show(channelMacro('105', DIGITS, { pauseMs: 350 })), 'Digit 1 p350 Digit 0 p350 Digit 5');
  assert.equal(show(channelMacro('12', DIGITS, { pauseMs: 0 })), 'Digit 1 Digit 2');
  const ok = [{ type: 'rc5', label: 'OK' }];
  assert.equal(show(channelMacro('12', DIGITS, { enter: ok })), 'Digit 1 p200 Digit 2 p200 OK');
  // The codes are copies, so a later edit in one button does not hit the digit button.
  const made = channelMacro('1', DIGITS);
  assert.notEqual(made[0], DIGITS['1'][0]);
  assert.deepEqual(made[0], DIGITS['1'][0]);
  assert.throws(() => channelMacro('1a', DIGITS), /is not a channel number/);
  assert.throws(() => channelMacro('12', { 1: digit(1) }), /the digit 2/);
  assert.deepEqual(neededDigits([{ number: '12' }, { number: '21' }, { number: '105' }]), ['0', '1', '2', '5']);
});

test('findDigitCodes: the source\'s digit buttons, also in a submenu, and OK from the GO key', () => {
  const tv = fixture('Samsung/TV/7,7');
  const mapping = mappingToInput(proposeMapping(tv.functions));
  for (const placement of ['first', 'last', 'submenu']) {
    const source = buildDeviceSource({ name: 'TV', kind: 'video', entry: tv.entry, functions: tv.functions, mapping, options: { digits: placement } });
    const found = findDigitCodes(source);
    assert.deepEqual(found.missing, [], placement);
    assert.equal(fnName(found.digits['7'][0]), '7');
    assert.equal(fnName(found.enter[0]), 'ENTER');
  }
  const empty = findDigitCodes(createSource('Radio', 'audio'));
  assert.equal(empty.missing.length, 10);
  assert.equal(empty.enter, null);
});

test('applyFavourites: creates, and can be run again without duplicates', () => {
  const source = createSource('TV', 'video');
  const other = createButton('Menu');
  source.buttons.push(other);

  const first = applyFavourites(source, [{ name: 'DR1', number: '1' }, { name: 'TV 2', number: '2' }, { name: 'TV 2 Charlie', number: '12' }], DIGITS);
  assert.deepEqual(first, { added: 3, updated: 0, removed: 0 });
  assert.deepEqual(source.buttons.map((b) => b.label), ['Menu', 'DR1', 'TV 2', 'TV 2 Charlie']);
  assert.deepEqual(source.buttons.slice(1).map(favouriteNumber), ['1', '2', '12']);
  assert.equal(favouriteNumber(other), null);
  assert.equal(show(source.buttons[3].events.short), 'Digit 1 p200 Digit 2');
  assert.deepEqual(readFavourites(source), [
    { name: 'DR1', number: '1', imageId: null },
    { name: 'TV 2', number: '2', imageId: null },
    { name: 'TV 2 Charlie', number: '12', imageId: null },
  ]);

  // The user moves and colours a favourite and gives it a logo; then the list is rebuilt.
  const dr1 = source.buttons[1];
  dr1.position = { page: 2, row: 1, column: 1 };
  dr1.color = '#ff0000';
  dr1.imageId = 'img-dr1';
  const idsBefore = source.buttons.map((b) => b.id);
  const again = applyFavourites(source, [{ name: 'DR1', number: '1' }, { name: 'TV 2', number: '2' }, { name: 'TV 2 Charlie', number: '12' }], DIGITS);
  assert.deepEqual(again, { added: 0, updated: 3, removed: 0 });
  assert.deepEqual(source.buttons.map((b) => b.id), idsBefore, 'no duplicates and the same buttons');
  assert.deepEqual(source.buttons[1].position, { page: 2, row: 1, column: 1 });
  assert.equal(source.buttons[1].color, '#ff0000');
  assert.equal(source.buttons[1].imageId, 'img-dr1');

  // Rename, remove, add, new pause and terminate with OK.
  const ok = [{ type: 'rc5', label: 'OK' }];
  const third = applyFavourites(
    source,
    [{ name: 'DR 1 HD', number: '1' }, { name: 'TV3', number: '3', imageId: 'img-tv3' }, { name: 'TV 2 Charlie', number: '12', imageId: null }],
    DIGITS,
    { pauseMs: 300, enter: ok },
  );
  assert.deepEqual(third, { added: 1, updated: 2, removed: 1 });
  assert.deepEqual(source.buttons.map((b) => b.label), ['Menu', 'DR 1 HD', 'TV 2 Charlie', 'TV3']);
  assert.equal(source.buttons[1].imageId, 'img-dr1', 'the logo is kept when the list does not name one');
  assert.equal(source.buttons[3].imageId, 'img-tv3');
  assert.equal(show(source.buttons[2].events.short), 'Digit 1 p300 Digit 2 p300 OK');
  assert.equal(source.buttons[0], other, 'other buttons are not touched');

  // The same number twice in the list gives only one button.
  const dup = applyFavourites(source, [{ name: 'A', number: '9' }, { name: 'B', number: '9' }], DIGITS);
  assert.deepEqual(dup, { added: 1, updated: 0, removed: 3 });
  assert.deepEqual(source.buttons.map((b) => b.label), ['Menu', 'A']);

  // An empty list removes the favourites and nothing else.
  assert.deepEqual(applyFavourites(source, [], DIGITS), { added: 0, updated: 0, removed: 1 });
  assert.deepEqual(source.buttons, [other]);
});

test('applyFavourites: if a digit is missing, the source is not changed', () => {
  const source = createSource('TV', 'video');
  applyFavourites(source, [{ name: 'DR1', number: '1' }], DIGITS);
  const before = JSON.stringify(source);
  // (store.update() rolls back by itself on errors; here we only check that the error is reported.)
  assert.throws(() => applyFavourites(structuredClone(source), [{ name: 'X', number: '25' }], { 2: digit(2) }), /the digit 5/);
  assert.equal(JSON.stringify(source), before);
});

test('favourite buttons are not themselves digit buttons', () => {
  const source = createSource('TV', 'video');
  for (const d of '0123456789') {
    const b = createButton(d);
    b.events = { short: digit(d) };
    source.buttons.push(b);
  }
  // A channel named "5" must not be taken for the digit 5.
  applyFavourites(source, [{ name: '5', number: '55' }], DIGITS);
  const found = findDigitCodes(source);
  assert.equal(found.digits['5'].length, 1);
  assert.equal(found.digits['5'][0].label, 'Digit 5');
});
