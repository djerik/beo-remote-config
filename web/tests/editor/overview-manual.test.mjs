import test from 'node:test';
import assert from 'node:assert/strict';

import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { FOLLOW_OPTIONS, NEC_PRESETS, makeNecCode, makeRc5Code, necBits } from '../../js/editor/manual-codes.js';
import { describeDesign, overviewText, plainCode, plainCodes } from '../../js/editor/overview-data.js';
import { encodeIrCode } from '../../js/cfg/index.js';
import { encodeIrdb } from '../../js/sources/index.js';

const rc5 = (label) => ({ type: 'rc5', carrierHz: 36000, address: 1, command: 2, gap: 89108, label });

function sample() {
  const design = createDesign('Home');
  const zone = createZone('Stue');
  zone.hardKeys = { WheelRight: { short: [rc5('Denon: volume up')], hold: [rc5('Denon: volume up')] } };
  const tv = createSource('TV', 'video');
  tv.select = [rc5('Samsung: power on'), { type: 'pause', ms: 2500 }, { type: 'beo', format: 'F0', link: false, address: 'TV', command: 'TV', follow: 0 }];
  tv.devices = [{ id: 'd1', label: 'Samsung TV', ref: 'x', role: 'screen' }];
  tv.hardKeys = { Up: { short: [rc5('Samsung: up')] }, WheelLeft: { short: [rc5('Samsung: volume down')] } };
  const menu = createButton('Menu');
  menu.events = { short: [rc5('Samsung: menu')], long: [rc5('Samsung: home'), { type: 'pause', ms: 300 }, rc5('Samsung: ok')] };
  const more = createButton('More');
  const child = createButton('Teletext');
  child.events = { short: [{ type: 'beo', format: 'F0', link: true, address: 'TV', command: 'TEXT', follow: 1, label: 'B&O: text' }] };
  more.children = [child];
  const empty = createButton('');
  empty.position = { page: 2, row: 1, column: 1 };
  tv.buttons = [menu, more, empty];
  zone.sources.push(tv, createSource('Radio', 'audio'));
  design.zones.push(zone);
  return design;
}

test('plainCode: codes as plain text', () => {
  assert.equal(plainCode(rc5('Samsung: power on')), 'Samsung: power on');
  assert.equal(plainCode({ type: 'pause', ms: 300 }), 'wait 300 ms');
  assert.equal(plainCode({ type: 'pause', ms: 2500 }), 'wait 2.5 sec.');
  assert.equal(plainCode({ type: 'beo', address: 'TV', command: 'STANDBY', follow: 0 }), 'B&O TV / STANDBY');
  assert.equal(plainCode({ type: 'beo', address: 'TV', command: 'TEXT', follow: 1, link: true, label: 'B&O: text' }), 'B&O: text (link room) (to the selected source)');
  assert.equal(plainCode({ type: 'raw' }), 'unnamed IR code');
  assert.equal(plainCodes([rc5('a'), { type: 'pause', ms: 100 }, rc5('b')]), 'a, then wait 100 ms, then b');
  assert.equal(plainCodes([]), '');
});

test('describeDesign: zones, sources, pages, submenus and where the keys come from', () => {
  const data = describeDesign(sample());
  assert.equal(data.name, 'Home');
  const zone = data.zones[0];
  assert.deepEqual(zone.keys.map((k) => k.label), ['Wheel clockwise (volume up)']);
  assert.deepEqual(zone.keys[0].sends.map((s) => s.event), ['short', 'hold']);

  const tv = zone.sources[0];
  assert.equal(tv.kind, 'video');
  assert.deepEqual(tv.devices, ['Samsung TV (screen)']);
  assert.equal(tv.select, 'Samsung: power on, then wait 2.5 sec., then B&O TV / TV');
  assert.deepEqual(tv.pages.map((p) => [p.page, p.buttons.map((b) => b.label)]), [[1, ['Menu', 'More']], [2, ['(no text)']]]);
  assert.deepEqual(tv.pages[0].buttons[0].sends, [
    { event: 'short', label: 'Short press', text: 'Samsung: menu' },
    { event: 'long', label: 'Long press', text: 'Samsung: home, then wait 300 ms, then Samsung: ok' },
  ]);
  assert.equal(tv.pages[0].buttons[1].submenu[0].buttons[0].label, 'Teletext');
  assert.deepEqual(tv.pages[0].buttons[1].sends, []);
  // The source's own keys and those from the zone; the rest are default.
  assert.deepEqual(tv.keys.map((k) => [k.label, k.from]), [
    ['Arrow up', 'source'],
    ['Wheel clockwise (volume up)', 'zone'],
    ['Wheel anticlockwise (volume down)', 'source'],
  ]);
  assert.equal(tv.defaultKeys.length, 21 - 3);

  const radio = zone.sources[1];
  assert.deepEqual(radio.pages, []);
  assert.deepEqual(radio.keys.map((k) => k.from), ['zone']);
  assert.equal(radio.select, '');
});

test('overviewText: the whole overview as text', () => {
  const text = overviewText(sample());
  assert.match(text, /^Home\n/);
  assert.match(text, /ZONE: Stue/);
  assert.match(text, /For the whole room – Wheel clockwise \(volume up\): short press: Denon: volume up; held \(repeats\): Denon: volume up/);
  assert.match(text, /SOURCE: TV \(video\)/);
  assert.match(text, /Devices: Samsung TV \(screen\)/);
  assert.match(text, /When the source is selected: Samsung: power on, then wait 2\.5 sec\./);
  assert.match(text, /More: opens a submenu/);
  assert.match(text, /Teletext: short press: B&O: text \(link room\)/);
  assert.match(text, /\(no text\): sends nothing/);
  assert.match(text, /Wheel clockwise \(volume up\) \(from the zone\): short press: Denon: volume up/);
  assert.match(text, /SOURCE: Radio \(audio\)/);
  // An empty design still gives a valid overview.
  assert.equal(overviewText(createDesign('Empty')).trim(), 'Empty');
});

// --- Codes entered by hand ----------------------------------------------------------------

test('necBits: least significant bit first, the command\'s complement last', () => {
  assert.equal(necBits(0x07, 0x07, 0x02), '11100000' + '11100000' + '01000000' + '10111111');
  assert.equal(necBits(0x04, null, 0x08), '00100000' + '11011111' + '00010000' + '11101111');
});

test('makeNecCode: address and command give the same bits as the lookup module\'s NEC1', () => {
  for (const [D, S, F] of [[4, -1, 8], [7, 7, 2], [128, 99, 255], [0, -1, 0]]) {
    const mine = makeNecCode({ preset: 'nec', address: D, subAddress: S < 0 ? '' : S, command: F });
    const theirs = encodeIrdb('NEC1', D, S, F).code;
    assert.equal(mine.bits, theirs.bits, `NEC1 ${D}.${S}:${F}`);
    assert.equal(mine.repeat, 'nec-repeat');
    assert.equal(mine.type, 'nec');
    // The whole frame lasts 108 ms.
    const length = mine.preMark + mine.preSpace + mine.mark + [...mine.bits].reduce((sum, bit) => sum + mine.mark + (bit === '1' ? mine.space1 : mine.space0), 0);
    assert.equal(length + mine.gap, 108000);
    assert.doesNotThrow(() => encodeIrCode(mine));
  }
});

test('makeNecCode: Samsung sends the address twice; the known power on/off code comes out', () => {
  const code = makeNecCode({ preset: 'samsung', address: '7', command: '0x02', label: 'Samsung: power on/off' });
  assert.equal(code.bits, '11100000111000000100000010111111'); // 0xE0E040BF
  assert.equal(code.preMark, 4500);
  assert.equal(code.repeat, 'none');
  assert.equal(code.label, 'Samsung: power on/off');
  assert.equal(code.origin.db, 'manual');
  assert.equal(code.bits, encodeIrdb('NECx2', 7, 7, 2).code.bits);
});

test('makeNecCode: custom bits, hex numbers and error messages', () => {
  const raw = makeNecCode({ preset: 'nec', bits: '1110 0000 1110_0000', carrierHz: '40000' });
  assert.equal(raw.bits, '1110000011100000');
  assert.equal(raw.carrierHz, 40000);
  assert.match(raw.label, /16 bits/);
  assert.equal(makeNecCode({ preset: 'nec', address: '0x1F', command: '10' }).bits, necBits(31, null, 10));
  assert.throws(() => makeNecCode({ preset: 'nec', bits: '10201' }), /may only contain 0 and 1/);
  assert.throws(() => makeNecCode({ preset: 'nec', bits: '1'.repeat(65) }), /at most 64/);
  assert.throws(() => makeNecCode({ preset: 'nec', address: '256', command: '1' }), /The address must be an integer from 0 to 255/);
  assert.throws(() => makeNecCode({ preset: 'nec', address: '1', command: '' }), /The command/);
  assert.throws(() => makeNecCode({ preset: 'nec', address: '1', command: '1', carrierHz: '5' }), /The carrier frequency/);
  assert.throws(() => makeNecCode({ preset: 'does-not-exist', address: 1, command: 1 }), /timing set/);
  assert.equal(NEC_PRESETS.length, 2);
});

test('makeRc5Code: address and command, extended RC5 too', () => {
  const code = makeRc5Code({ address: '16', command: '17', label: '' });
  assert.deepEqual({ type: code.type, carrierHz: code.carrierHz, address: code.address, command: code.command }, { type: 'rc5', carrierHz: 36000, address: 16, command: 17 });
  assert.equal(code.gap, encodeIrdb('RC5', 16, -1, 17).code.gap);
  assert.equal(code.label, 'RC5: address 16, command 17');
  assert.doesNotThrow(() => encodeIrCode(code));
  assert.equal(makeRc5Code({ address: 0, command: 127 }).command, 127);
  assert.throws(() => makeRc5Code({ address: 32, command: 1 }), /The RC5 address must be an integer from 0 to 31/);
  assert.throws(() => makeRc5Code({ address: 1, command: 128 }), /The RC5 command/);
  assert.throws(() => makeRc5Code({ address: 'x', command: 1 }), /The RC5 address/);
});

test('the explanation of "follow active source" covers 0-6', () => {
  assert.deepEqual(FOLLOW_OPTIONS.map((o) => o.value), [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(FOLLOW_OPTIONS.every((o) => o.label && o.text.length > 20));
  assert.match(FOLLOW_OPTIONS[3].text, /TV/);
  assert.match(FOLLOW_OPTIONS[4].text, /RADIO/);
  assert.match(FOLLOW_OPTIONS[5].text, /link room/);
});
