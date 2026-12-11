// Tests of Beo6 in the emulator: reading the 104-byte records, screen and soft keys,
// text boxes/lists, actions, rotated images and the file's font.
// Run with: node --test "web/tests/emulator/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmulator, decodeBmp } from '../../js/emulator/index.js';
import { detectModel, parseBeo6Config, uprightImage, CONTAINER_CLASS } from '../../js/emulator/beo6-format.js';
import { TYPE } from '../../js/cfg/binary.js';
import { packBeoWord } from '../../js/emulator/ircode.js';
import { buildBeo6, bmp24 } from './beo6-builder.mjs';
import { skipUnless, read, crawl, go } from './helpers.mjs';

const S = ['', 'Zones', 'Stue', 'TV', 'Info text', 'Netværk', 'List', 'Ωmega中', 'Wifi', 'Digits', 'UPBack', 'Scene', '\u0005', 'Wireless'];
const str = (text) => {
  const i = S.indexOf(text);
  if (i < 0) throw new Error(`unknown text ${text}`);
  return i;
};
const DISPLAY = TYPE.DISPLAYABLE | TYPE.HOOVER;
/** A stored 3×2 image whose pixel (x, y) has red = 10·x + y: 2×3 after rotation. */
const STORED = bmp24(3, 2, (x, y) => [10 * x + y, 0, 200]);

function sample() {
  const buttons = [];
  const at = (i, b) => { buttons[i] = b; };
  at(0, {});
  at(1, { caption: str('Digits'), type: DISPLAY | TYPE.SOFT_KEY | TYPE.IS_DIGITS_PAGE });
  at(2, { caption: str('UPBack'), type: DISPLAY | TYPE.SOFT_KEY | TYPE.LEAVE_BACK, leave: 1 });
  at(3, { caption: str('Scene'), type: DISPLAY | TYPE.SOFT_KEY | TYPE.IS_SCENE });
  at(4, { left: 40, top: 1, width: 240, height: 28 });
  at(5, {});
  at(6, { caption: str('\u0005'), type: TYPE.HARD_KEY, ir: [{ event: 0, code: 0 }] });
  at(7, { caption: str('Zones'), menuCaption: str('Zones'), type: DISPLAY | TYPE.IS_ZONES, children: [8] });
  at(8, {
    caption: str('Stue'), menuCaption: str('Stue'), left: 6, top: 30, width: 98, height: 44, row: 1, column: 0,
    type: DISPLAY | TYPE.IS_ZONE, children: [9, 10, 11, 12, 14, 15],
  });
  at(9, {
    caption: str('TV'), left: 111, top: 30, width: 98, height: 44, row: 1, column: 1,
    type: DISPLAY | TYPE.IS_SOURCE, ir: [{ event: 0, code: 0 }, { event: 0, code: 1 }],
  });
  at(10, { cls: CONTAINER_CLASS.TEXTBOX, caption: str('Info text'), left: 6, top: 79, width: 308, height: 40, textAlign: 1 });
  at(11, { cls: CONTAINER_CLASS.LISTVIEW, caption: str('List'), left: 6, top: 128, width: 314, height: 90, dynamic: true });
  at(12, {
    caption: str('UPBack'), left: 111, top: 226, width: 98, height: 14, row: 5, column: 1,
    type: DISPLAY | TYPE.SOFT_KEY | TYPE.BACK_BTN | TYPE.LEAVE_BACK, leave: 1, images: [0],
  });
  at(13, { caption: str('Wifi'), menuCaption: str('Wireless'), type: TYPE.HIDDEN, children: [16, 17] });
  at(14, {
    caption: str('Netværk'), left: 216, top: 30, width: 98, height: 44, row: 1, column: 2, type: DISPLAY,
    actions: [{ event: 0, action: 0 }, { event: 3, action: 1 }],
  });
  at(15, { caption: str('Ωmega中'), left: 6, top: 177, width: 98, height: 44, row: 4, column: 0, type: DISPLAY });
  at(16, { cls: CONTAINER_CLASS.TEXTEDIT, caption: 0, left: 6, top: 30, width: 264, height: 27, dynamic: true });
  at(17, {
    caption: str('UPBack'), left: 111, top: 226, width: 98, height: 14, row: 5, column: 1,
    type: DISPLAY | TYPE.SOFT_KEY | TYPE.LEAVE_BACK, leave: 1, actions: [{ event: 3, action: 2 }],
  });
  return buildBeo6({
    start: 7,
    strings: S,
    buttons,
    images: [{ data: STORED, width: 3, height: 2 }],
    codes: [
      { protocol: 0, words: [packBeoWord({ format: 'F0', link: false, address: 0, command: 0x35 })] },
      { protocol: 30, words: [1, 2] }, // Wi-Fi
    ],
    actions: [
      { type: 0x0201, params: [13] }, // NAV_TO_PAGE 13
      { type: 0x0301, params: [] }, // WIFI_SCAN
      { type: 0x0201, params: [65535] }, // NAV_TO_PAGE to "previous" (not modelled)
    ],
    font: { height: 24, glyphs: [{ unicode: 0x3a9, width: 10 }, { unicode: 0xe6, width: 8 }] },
  });
}

test('Beo6: the model is determined by the file, and the records are read', () => {
  const bytes = sample();
  assert.equal(detectModel(bytes), 'beo6');
  const tables = parseBeo6Config(bytes);
  assert.equal(tables.buttons.length, 18);
  assert.equal(tables.buttons[10].containerClass, CONTAINER_CLASS.TEXTBOX);
  assert.equal(tables.buttons[10].textAlign, 1);
  assert.equal(tables.buttons[11].dynamic, 1);
  assert.deepEqual(tables.buttons[14].actions, [{ event: 0, action: 0 }, { event: 3, action: 1 }]);
  assert.deepEqual(tables.buttons[9].ir, [{ event: 0, code: 0 }, { event: 0, code: 1 }]);
  assert.deepEqual(tables.buttons[8].opened, { left: 0, top: 0, width: 320, height: 240 });
  assert.deepEqual(tables.actions[0], { id: 0, type: 0x0201, params: [13] });
  assert.equal(tables.font.height, 24);
  assert.deepEqual(tables.font.glyphs.map((g) => g.unicode), [0xe6, 0x3a9]);
  const emu = createEmulator(bytes);
  assert.equal(emu.model, 'beo6');
  assert.deepEqual(emu.screen.size, { width: 320, height: 240 });
  assert.deepEqual(emu.screen.titleRect, { left: 40, top: 1, width: 240, height: 28 });
  assert.equal(emu.screen.model, 'beo6');
});

test('Beo6: the screen, text boxes/lists and the soft keys on the screen', () => {
  const emu = createEmulator(sample());
  assert.equal(emu.screen.title, 'Zones');
  assert.deepEqual(emu.screen.buttons.map((b) => [b.caption, b.rect, b.row, b.column, b.synthetic]),
    [['Stue', { left: 6, top: 30, width: 98, height: 44 }, 1, 0, false]]);
  emu.pressSoft(8);
  const s = emu.screen;
  assert.equal(s.title, 'Stue');
  assert.deepEqual(s.buttons.map((b) => b.caption), ['TV', 'Netværk', 'Ωmega中']);
  assert.deepEqual(s.buttons.map((b) => [b.row, b.column]), [[1, 1], [1, 2], [4, 0]]);
  assert.deepEqual(s.widgets.map((w) => [w.kind, w.caption, w.align, w.dynamic]),
    [['textbox', 'Info text', 'center', false], ['listview', 'List', 'left', true]]);
  // The soft keys: own Back with an icon (the image is 2×3 when rotated), Digits and Scene from the fixed records.
  const keys = Object.fromEntries(s.softKeys.map((k) => [k.slot, k]));
  assert.equal(keys.UPBack.id, 12);
  assert.equal(keys.UPBack.origin, 'screen');
  assert.deepEqual(keys.UPBack.rect, { left: 111, top: 226, width: 98, height: 14 });
  assert.deepEqual(keys.UPBack.image, { index: 0, width: 2, height: 3 });
  assert.equal(keys.Digits.id, 1);
  assert.equal(keys.Digits.origin, 'default');
  assert.deepEqual(keys.Digits.rect, { left: 6, top: 226, width: 98, height: 14 }, 'default position when the record has none');
  assert.equal(keys.Scene.id, 3);
  // Back leads to the zone list.
  emu.back();
  assert.equal(emu.screen.title, 'Zones');
});

test('Beo6: actions are logged, NAV_TO_PAGE is performed, the rest are not', () => {
  const emu = createEmulator(sample());
  emu.pressSoft(8);
  const d = emu.describe(14);
  assert.deepEqual(d.actions, [{ event: 0, name: 'NAV_TO_PAGE', params: [13] }, { event: 3, name: 'WIFI_SCAN', params: [] }]);
  const r = emu.pressSoft(14);
  assert.equal(r.navigated, true);
  assert.deepEqual(r.emitted.map((e) => e.kind), ['action', 'action']);
  assert.match(r.emitted[0].text, /NAV_TO_PAGE/);
  assert.match(r.emitted[0].text, /Wireless/);
  assert.match(r.emitted[1].text, /WIFI_SCAN/);
  assert.match(r.emitted[1].text, /not modelled/);
  assert.equal(emu.screen.title, 'Wireless');
  assert.deepEqual(emu.screen.widgets.map((w) => [w.kind, w.caption]), [['textedit', '']]);
  // "Release" only triggers event 3; NAV_TO_PAGE 65535 is not a record id and is not performed.
  const up = emu.pressSoft(17, 'release');
  assert.deepEqual(up.emitted.map((e) => [e.kind, e.actionType, e.params]), [['action', 0x0201, [65535]]]);
  assert.equal(emu.screen.title, 'Wireless');
  // Long press on Netværk from the zone: press + release, both actions.
  emu.reset();
  emu.pressSoft(8);
  assert.equal(emu.pressSoft(14, 'hold').emitted.filter((e) => e.kind === 'action').length, 1, 'held down: only event 0');
});

test('Beo6: codes, physical keys and Wi-Fi codes', () => {
  const emu = createEmulator(sample());
  const play = emu.pressHard('Play');
  assert.deepEqual(play.emitted.map((e) => e.text), ['B&O F0: address 0 / command 0x35']);
  emu.pressSoft(8);
  const tv = emu.pressSoft(9);
  assert.deepEqual(tv.emitted.map((e) => e.protocolName), ['B&O F0', 'Wi-Fi']);
  assert.equal(emu.activeSource.name, 'TV');
});

test('Beo6: images are rotated correctly, and characters outside the font are reported', () => {
  const emu = createEmulator(sample());
  const stored = decodeBmp(emu.tables.images[0].data);
  assert.deepEqual([stored.width, stored.height], [3, 2]);
  const up = uprightImage(stored);
  assert.deepEqual([up.width, up.height], [2, 3]);
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 2; x += 1) {
      // rotated (x, y) = stored (y, x), whose red value is 10·y + x
      assert.equal(up.rgba[(y * 2 + x) * 4], 10 * y + x, `pixel ${x},${y}`);
    }
  }
  assert.deepEqual(uprightImage(up).rgba, stored.rgba, 'rotation is its own inverse');
  emu.pressSoft(8);
  const omega = emu.screen.buttons.find((b) => b.caption === 'Ωmega中');
  assert.deepEqual(omega.missingGlyphs, ['中'], 'Ω is in the file\'s font, 中 is not');
  assert.deepEqual(emu.screen.buttons.find((b) => b.caption === 'Netværk').missingGlyphs, [], 'æ is in the file\'s font');
  assert.deepEqual(emu.glyph(0x3a9) && [emu.glyph(0x3a9).width, emu.glyph(0x3a9).height], [10, 24]);
  assert.equal(emu.glyph(0x4e2d), null);
});

test('Beo5 files are unchanged: model beo5, no widgets, no actions', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'));
  assert.equal(emu.model, 'beo5');
  assert.equal(emu.screen.model, 'beo5');
  assert.deepEqual(emu.screen.widgets, []);
  assert.deepEqual(emu.screen.titleRect, { left: 50, top: 0, width: 540, height: 19 });
  assert.ok(emu.screen.softKeys.every((k) => k.rect === null && k.image === null));
  assert.ok(emu.screen.buttons.every((b) => !('missingGlyphs' in b)));
});

test('B&O\'s Beo6 default file: start screen, setup and the Wi-Fi screens', { skip: skipUnless('beo6default') }, () => {
  const emu = createEmulator(read('beo6default'));
  assert.equal(emu.model, 'beo6');
  assert.equal(emu.screen.title, 'Zones');
  assert.deepEqual(emu.screen.softKeys.map((k) => [k.slot, k.id]), [['Digits', 802], ['UPBack', 767], ['Scene', 768]]);
  assert.deepEqual(emu.screen.softKeys[0].image, { index: 14, width: 24, height: 14 }, 'the icon is 24×14 when rotated');
  emu.enterSetup();
  assert.deepEqual(emu.screen.buttons.map((b) => b.caption), ['Edit', 'Settings', 'Option Pgm', 'Config', 'Info', 'Wireless']);
  go(emu, 'Wireless');
  go(emu, 'On/Off');
  assert.deepEqual(emu.screen.widgets.map((w) => [w.kind, w.caption]), [['textbox', 'Enable or Disable Wireless?']]);
  // The setup and service menus can be walked without errors (Beo6 has many fixed screens;
  // the walk is capped to keep the test fast).
  for (const open of ['enterSetup', 'enterService']) {
    emu.reset();
    emu[open]();
    emu.clearLog();
    const result = crawl(emu, { maxStates: 150 });
    assert.deepEqual(result.errors, []);
    assert.ok(result.states > 3);
    assert.ok(emu.log.every((e) => e.kind !== 'error'), 'no error lines in the log');
  }
});

test('B&O\'s Beo6 reference file with one zone: every screen can be reached without errors', { skip: skipUnless('beo6irtest') }, () => {
  const emu = createEmulator(read('beo6irtest'));
  go(emu, 'Test');
  go(emu, 'Srcæł');
  // The reference was made from a Beo5 XML; the buttons have Beo5 positions that are not
  // within 320×240, so they are placed by row and column.
  assert.equal(emu.screen.buttons.length, 10);
  assert.ok(emu.screen.buttons.some((b) => b.synthetic));
  assert.ok(emu.screen.buttons.every((b) => b.rect.left + b.rect.width <= 320 && b.rect.top + b.rect.height <= 240));
  emu.reset();
  const result = crawl(emu);
  assert.deepEqual(result.errors, []);
  assert.equal(result.capped, false);
  assert.ok(emu.log.every((e) => e.kind !== 'error'), 'no error lines in the log');
});
