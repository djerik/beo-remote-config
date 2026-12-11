// Tests of the emulator's state machine against the reference files.
// Run with: node --test web/tests/emulator/

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createEmulator, EmulatorError, HARD_KEY_CODES } from '../../js/emulator/index.js';
import { parseConfig, writeConfig } from '../../js/cfg/format.js';
import { TYPE } from '../../js/cfg/binary.js';
import {
  FILES, skipUnless, read, beoTable, SMALL_TABLE, parseXmlElements, expectedCodes, sentCodes, crawl, go,
} from './helpers.mjs';

const texts = (result) => result.emitted.filter((e) => e.kind === 'ir' || e.kind === 'pause').map((e) => e.text);

/** Screens in the user's tree that must be reachable: zones, sources, submenus and pages. */
function expectedScreens(tables) {
  const B = tables.buttons;
  const out = new Set();
  const skip = TYPE.HARD_KEY | TYPE.SOFT_KEY | TYPE.NAV_LEFT | TYPE.NAV_RIGHT | TYPE.HIDDEN;
  const walk = (id) => {
    const b = B[id];
    const isWrapper = (b.type & TYPE.LEAVE_MASK) === TYPE.LEAVE_ABSOLUTE && b.leave !== 0 && b.children.includes(b.leave);
    if (isWrapper) {
      b.children.forEach(walk);
      return;
    }
    if (out.has(id)) return;
    out.add(id);
    for (const c of b.children) {
      const k = B[c];
      if ((k.type & skip) !== 0 || (k.type & TYPE.DISPLAYABLE) === 0) continue;
      if (k.children.length > 0 || (k.type & TYPE.DEST_MASK) !== 0) walk(c);
    }
  };
  walk(tables.header.startButtonId);
  return out;
}

/** The zone's screen: its Back key has leave type LAST ("LAST source"). */
function isZoneScreen(emu) {
  const back = emu.screen.softKeys.find((k) => k.slot === 'UPBack');
  return !!back && back.id !== null && (emu.tables.buttons[back.id].type & TYPE.LEAVE_MASK) === TYPE.LEAVE_LAST;
}

/** The Scene soft key (⌓) and from there "Zone..." to the zone list, as on B&O's zone screen. */
function toZoneList(emu) {
  const scene = emu.screen.softKeys.find((k) => k.slot === 'Scene');
  assert.ok(scene && scene.id !== null, `the screen «${emu.screen.path.join(' › ')}» has no scene key`);
  emu.pressSoft(scene.id);
  go(emu, 'Zone...');
}

for (const name of ['modeltest', 'pagetest', 'irtest', 'base']) {
  test(`${name}: every screen can be reached, no path fails, and you can get back`, { skip: skipUnless(name) }, () => {
    // irtest and the base file have no soft keys of their own (hand-written XML without B&O's rules);
    // they run with the old assumptions (fixed records, no reset on source selection),
    // so navigation is still exercised.
    const own = name === 'modeltest' || name === 'pagetest';
    const emu = createEmulator(read(name), own ? {} : { softKeyFallback: true, sourceResetsStack: false });
    const want = expectedScreens(emu.tables);
    const result = crawl(emu);
    assert.deepEqual(result.errors, []);
    assert.equal(result.capped, false, 'the walk was cut off before every state was visited');
    const missing = [...want].filter((id) => !result.screens.has(id));
    assert.deepEqual(missing, [], 'screens in the user\'s tree that were not reached');
    // From any state the Back soft key leads up to the zone's screen (or the start screen).
    // The zone's own Back goes, as with B&O, to the last source ("LAST source"); the way
    // on to the zone list is the scene and its "Zone...".
    for (const snap of result.snapshots) {
      emu.restore(snap);
      for (let i = 0; i < 20 && (emu.stack.length > 1 || emu.setupMode); i += 1) {
        const keyOf = (slot) => emu.screen.softKeys.find((k) => k.slot === slot && k.id !== null);
        if (own && !emu.setupMode && isZoneScreen(emu)) toZoneList(emu);
        // The scene's own screen has no Back; the scene key (stLeave="Back 2") closes it.
        else if (own && !emu.setupMode && !keyOf('UPBack') && keyOf('Scene')) emu.pressSoft(keyOf('Scene').id);
        else emu.back();
      }
      assert.equal(emu.setupMode, false);
      assert.equal(emu.stack.length, 1, `could not get back from ${snap}`);
    }
    // The setup and service menus: the same walk with the menu open.
    for (const open of ['enterSetup', 'enterService']) {
      emu.reset();
      emu[open]();
      const menu = crawl(emu);
      assert.deepEqual(menu.errors, []);
      assert.equal(menu.capped, false);
      assert.ok(menu.states > 3);
    }
  });
}

test('pagetest: multi-page zone list, source list and submenu', { skip: skipUnless('pagetest') }, () => {
  const emu = createEmulator(read('pagetest'));
  const start = emu.screen;
  assert.equal(start.title, 'Zones');
  assert.deepEqual(start.page, { index: 1, count: 2 });
  assert.equal(start.buttons.length, 12);
  assert.ok(start.nav.left !== null && start.nav.right !== null);
  emu.pressSoft(start.nav.right);
  assert.deepEqual(emu.screen.page, { index: 2, count: 2 });
  assert.deepEqual(emu.screen.buttons.map((b) => b.caption), ['Rum 13', 'Rum 14']);
  assert.equal(emu.stack.length, 1, 'changing page pushes nothing on the stack');
  emu.pressSoft(emu.screen.nav.right);
  assert.deepEqual(emu.screen.page, { index: 1, count: 2 }, 'the pages wrap around');
  emu.pressSoft(emu.screen.nav.left);
  assert.deepEqual(emu.screen.page, { index: 2, count: 2 });

  // Every multi-page menu: all pages can be reached in both directions, and Back from any page goes one level up.
  const multi = crawl(createEmulator(read('pagetest'))).snapshots;
  let checked = 0;
  for (const snap of multi) {
    emu.restore(snap);
    const s = emu.screen;
    if (!s.page || s.page.index !== 1) continue;
    checked += 1;
    const depth = emu.stack.length;
    const seen = [s.id];
    for (let i = 1; i < s.page.count; i += 1) {
      emu.pressSoft(emu.screen.nav.right);
      assert.equal(emu.screen.page.index, i + 1);
      assert.equal(emu.stack.length, depth);
      seen.push(emu.screen.id);
    }
    assert.equal(new Set(seen).size, s.page.count);
    emu.pressSoft(emu.screen.nav.right);
    assert.equal(emu.screen.id, s.id);
    emu.pressSoft(emu.screen.nav.left);
    assert.equal(emu.screen.id, seen[seen.length - 1]);
    if (depth > 2) {
      emu.back();
      assert.equal(emu.stack.length, depth - 1);
    } else if (depth === 2) {
      // A multi-page zone: Back is "LAST source"; with no source selected nothing happens.
      emu.back();
      assert.equal(emu.stack.length, depth);
    }
  }
  assert.ok(checked >= 3, `expected at least three multi-page menus, found ${checked}`);
});

test('modeltest: the screen content follows the file', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'), { beoTable: SMALL_TABLE });
  assert.deepEqual(emu.screen.buttons.map((b) => [b.caption, b.row, b.column, b.kind]), [['Stue', 4, 0, 'zone'], ['Køkken', 4, 1, 'zone']]);
  assert.deepEqual(emu.screen.softKeys.map((k) => [k.slot, k.origin]), [['Digits', 'screen'], ['UPBack', 'screen'], ['Scene', 'screen']]);
  go(emu, 'Stue', 'TV');
  const s = emu.screen;
  assert.equal(s.title, 'TV');
  assert.deepEqual(s.path, ['Zones', 'Stue', 'TV']);
  assert.equal(s.buttons.length, 11);
  const menu = s.buttons.find((b) => b.caption === 'Menu');
  assert.equal(menu.color, '#ff8000');
  assert.deepEqual(menu.rect, { left: 0, top: 20, width: 213, height: 25 });
  assert.equal(menu.align, 'left');
  assert.equal(s.buttons.find((b) => b.caption === 'Makro').align, 'right');
  assert.equal(s.buttons.find((b) => b.caption === 'Mere...').kind, 'menu');
  // The source has its own Back and the zone's scene; Digits is fixed record 1.
  assert.deepEqual(s.softKeys.map((k) => k.origin), ['default', 'screen', 'screen']);
  assert.deepEqual(emu.activeSource, { id: s.id, name: 'TV', mode: 'video', address: 0, addressName: 'TV', link: false });
  testFixedDigits(emu);
  // A screen without its own Back (the zone list in a file without B&O's soft keys) has none,
  // unless the old assumption is switched on.
  const bare = (fallback) => createEmulator(read('irtest'), fallback ? { softKeyFallback: true } : {});
  const noBack = bare(false);
  noBack.pressSoft(noBack.screen.buttons[0].id);
  assert.equal(noBack.screen.softKeys.find((k) => k.slot === 'UPBack').id, null);
  assert.equal(noBack.back().navigated, false);
  const withBack = bare(true);
  withBack.pressSoft(withBack.screen.buttons[0].id);
  assert.equal(withBack.screen.softKeys.find((k) => k.slot === 'UPBack').origin, 'default');
  assert.equal(withBack.back().navigated, true);
  emu.reset();
  // An empty zone can be opened and left: Back ("LAST source") does nothing without a selected source,
  // the scene's "Zone..." leads to the zone list.
  emu.reset();
  go(emu, 'Køkken');
  assert.equal(emu.screen.title, 'Køkken');
  assert.equal(emu.screen.buttons.length, 0);
  assert.equal(emu.back().navigated, false);
  toZoneList(emu);
  assert.equal(emu.screen.title, 'Zones');
  // From the submenu back to the source ("Back 2"), from the source to the zone ("ABSD <zone> <zone>"),
  // and the zone's Back ("LAST source") goes to the source again.
  go(emu, 'Stue', 'TV', 'Mere...');
  emu.back();
  assert.equal(emu.screen.title, 'TV');
  const tvBack = emu.tables.buttons[emu.screen.softKeys.find((k) => k.slot === 'UPBack').id];
  assert.equal(tvBack.type & TYPE.LEAVE_MASK, TYPE.LEAVE_ABSD);
  // "Back 2" does nothing on a source screen, because selecting the source resets the stack (seen on a
  // real Beo5). Tried on irtest, where the source only has fixed record 2 ("Back 2").
  for (const [reset, moves] of [[true, false], [false, true]]) {
    const ir = createEmulator(read('irtest'), { softKeyFallback: true, sourceResetsStack: reset });
    ir.pressSoft(ir.screen.buttons[0].id);
    ir.pressSoft(ir.screen.buttons[0].id);
    assert.notEqual(ir.activeSource, null);
    assert.equal(ir.back().navigated, moves);
  }
  emu.back();
  assert.equal(emu.screen.title, 'Stue');
  assert.deepEqual(emu.screen.path, ['Zones', 'Stue']);
  emu.back();
  assert.equal(emu.screen.title, 'TV');
});

function testFixedDigits(emu) {
  const s = emu.screen;
  // The digits page has no positions in the file; the emulator lays the digits out as a keypad.
  emu.pressSoft(s.softKeys[0].id);
  assert.equal(emu.screen.title, 'Digits');
  assert.deepEqual(emu.screen.buttons.filter((b) => b.row === 1).map((b) => b.caption).sort(), ['7', '8', '9']);
  assert.ok(emu.screen.buttons.every((b) => b.synthetic));
  assert.deepEqual(texts(emu.pressSoft(emu.findButton('1'))), ['B&O F0: TV / CIFFER_1']);
  emu.back();
  assert.equal(emu.screen.title, 'TV');
}

test('modeltest: every button and key sends the codes modeltest.xml specifies', { skip: skipUnless('modeltest', 'modeltestXml') || (beoTable() ? false : 'B&O\'s Commands.txt is missing') }, () => {
  const table = beoTable();
  const bytes = read('modeltest');
  const elements = parseXmlElements(readFileSync(FILES.modeltestXml, 'utf8')).filter((e) => (e.attrs.stName || '').startsWith('zones\\'));
  const captionOf = new Map(elements.map((e) => [e.attrs.stName, e.attrs.stCaption]));
  let presses = 0;
  let checkedElements = 0;

  /** Opens the screen for the element named `parent` ("zones", "zones\Digits", "zones\z1\q1" ...). */
  const open = (parent) => {
    const emu = createEmulator(bytes, { beoTable: table });
    const parts = parent.split('\\');
    for (let i = 2; i <= parts.length; i += 1) {
      const name = parts.slice(0, i).join('\\');
      if (name === 'zones\\Digits') emu.pressSoft(emu.screen.softKeys.find((k) => k.slot === 'Digits').id);
      else go(emu, captionOf.get(name));
    }
    emu.clearLog();
    return emu;
  };

  for (const el of elements) {
    const a = el.attrs;
    const name = a.stName;
    const parent = name.slice(0, name.lastIndexOf('\\'));
    const last = name.slice(name.lastIndexOf('\\') + 1);
    if (a.stButtonType === 'softKey') continue;
    if (/\\Scene$/.test(parent)) continue; // the zone's scene (Zone..., quick zone change) sends no codes
    const isKey = el.tag === 'hardKey';
    if (isKey && !(last in HARD_KEY_CODES)) continue;
    if (!isKey && !['zone', 'source', 'source_item', 'source_subItem'].includes(el.tag)) continue;
    checkedElements += 1;
    const short = expectedCodes(a.stIR, table);
    const long = expectedCodes(a.stIRLong, table);
    const hold = expectedCodes(a.stIRContinuous, table);
    const atDown = a.nActionOnKeyRelease === '1' ? [] : short;
    const cases = [['short', short]];
    if (a.stIRLong) cases.push(['long', [...atDown, ...long]]);
    if (a.stIRContinuous) cases.push(['hold', [...atDown, ...hold]]);
    for (const [kind, want] of cases) {
      const emu = open(parent);
      let result;
      if (isKey) {
        assert.equal(emu.describe(last).origin, 'screen', `${name}: the key must exist on the screen`);
        result = emu.pressHard(last, kind);
      } else {
        const id = emu.findButton(a.stCaption);
        assert.notEqual(id, null, `${name}: no button "${a.stCaption}"`);
        result = emu.pressSoft(id, kind);
      }
      assert.deepEqual(sentCodes(result.emitted), want, `${name} (${kind})`);
      assert.ok(result.emitted.every((e) => e.kind !== 'error'), `${name} (${kind})`);
      presses += 1;
    }
  }
  // 2 zones + 3 sources + 40 buttons + 45 keys in the file; a drop here means the test has stopped seeing them.
  assert.ok(checkedElements >= 85, `only ${checkedElements} elements were checked`);
  assert.ok(presses >= 120, `only ${presses} presses were checked`);
});

test('modeltest: macro, third-party codes and B&O codes are described', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'), { beoTable: SMALL_TABLE });
  go(emu, 'Stue', 'TV');
  const press = (caption, kind = 'short') => emu.pressSoft(emu.findButton(caption), kind);
  assert.deepEqual(texts(press('Makro')), ['B&O F0: TV / TV', 'Pause 250 ms', 'B&O F0: TV / CIFFER_2', 'B&O F0 (link): RADIO / CD']);
  assert.deepEqual(press('Makro').emitted.map((e) => e.kind), ['ir', 'pause', 'ir', 'ir']);
  assert.deepEqual(texts(press('NEC')), ['NEC 38 kHz, 32 bits: 0xA55AF00F']);
  assert.deepEqual(texts(press('NEC gentag')), ['NEC 38 kHz, 28 bits: 0xA55A0F0']);
  assert.match(press('NEC gentag').emitted[0].detail, /repeat/);
  assert.deepEqual(texts(press('RC5')), ['RC5 address 5 command 53']);
  assert.deepEqual(texts(press('RC5 udvidet')), ['RC5 address 20 command 100']);
  assert.deepEqual(texts(press('RAW')), ['RAW 40 kHz, 7 edges']);
  // Menu: a short press is performed on release (nActionOnKeyRelease), so a long press sends only the long code.
  assert.deepEqual(texts(press('Menu')), ['B&O F0: TV / CIFFER_1']);
  assert.deepEqual(texts(press('Menu', 'long')), ['B&O F0: TV / CIFFER_2']);
  const held = press('Menu', 'hold');
  assert.deepEqual(texts(held), ['B&O F0: TV / STEP_UP']);
  assert.equal(held.emitted[0].repeats, true);
  assert.equal(held.emitted[0].event, 'hold');
  assert.deepEqual(texts(press('Menu', 'release')), []);
  go(emu, 'Mere...');
  const light = press('Lys 3');
  assert.deepEqual(texts(light), ['B&O F1: LIGHT unit 3 / LIGHT']);
  // The raw fields come along.
  const e = light.emitted[0];
  assert.equal(e.protocol, 1);
  assert.deepEqual(e.words, [0x1db9b000]);
  assert.deepEqual({ a: e.fields.address, u: e.fields.unit, c: e.fields.command }, { a: 27, u: 3, c: 0x9b });
  assert.equal(e.trigger.label, 'On-screen button «Lys 3»');

  // Without a table, numbers are shown.
  const plain = createEmulator(read('modeltest'));
  assert.deepEqual(texts(go(plain, 'Stue', 'TV')), ['B&O F0: address 0 / command 0x80']);
});

test('modeltest: default keys follow the active source', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'), { beoTable: { addresses: SMALL_TABLE.addresses, commands: { ...SMALL_TABLE.commands, PLAY: 0x35 } } });
  go(emu, 'Stue');
  // In the zone no source is selected: the default key has flag 1 and sends nothing.
  assert.equal(emu.describe('Play').origin, 'default');
  let r = emu.pressHard('Play');
  assert.deepEqual(texts(r), []);
  assert.equal(r.emitted[0].kind, 'info');
  assert.match(r.emitted[0].text, /no source is selected/);

  go(emu, 'TV');
  assert.equal(emu.describe('Up').origin, 'screen');
  assert.equal(emu.describe('Play').origin, 'default');
  r = emu.pressHard('Play');
  assert.deepEqual(texts(r), ['B&O F0: TV / PLAY']);
  assert.deepEqual(r.emitted[0].words, [0x001a8000]);
  assert.deepEqual(r.emitted[0].storedWords, [0x001a8000]);
  assert.equal(r.emitted[0].flags, 1);
  assert.match(r.emitted[0].detail, /active source «TV»/);

  // In the submenu the source's own keys also apply: the reference file has them repeated
  // on the submenu's record (as B&O's rule engine places them), so they exist on the
  // shown screen without inheriting - regardless of hardKeyScope.
  go(emu, 'Mere...');
  assert.equal(emu.describe('Back').origin, 'screen');
  assert.deepEqual(texts(emu.pressHard('Back', 'long')), ['B&O F0: TV / STANDBY']);
  assert.equal(emu.describe('Play').origin, 'default');
  const inherit = createEmulator(read('modeltest'), { beoTable: SMALL_TABLE, hardKeyScope: 'stack' });
  go(inherit, 'Stue', 'TV', 'Mere...');
  assert.equal(inherit.describe('Back').origin, 'screen');
  assert.deepEqual(texts(inherit.pressHard('Back', 'long')), ['B&O F0: TV / STANDBY']);

  // Radio: the address changes with the source, also on page 2.
  emu.reset();
  go(emu, 'Stue', 'Radio æøå');
  emu.pressSoft(emu.screen.nav.right);
  assert.equal(emu.activeSource.name, 'Radio æøå');
  assert.deepEqual(texts(emu.pressHard('Play')), ['B&O F0: RADIO / PLAY']);
  assert.equal(emu.describe('Ok').origin, 'screen', 'the source\'s own key is repeated on every page');
  assert.deepEqual(texts(emu.pressHard('Ok')), ['B&O F0: RADIO / CD']);

  // A source without a B&O code gives no address.
  emu.reset();
  go(emu, 'Stue', 'Lys');
  assert.equal(emu.activeSource.address, null);
  assert.deepEqual(texts(emu.pressHard('Play')), []);

  // Standby: short code on key down, long code afterwards; back to the zone, no active source.
  emu.reset();
  go(emu, 'Stue', 'TV', 'Mere...');
  r = emu.pressHard('StandBy', 'long');
  assert.deepEqual(texts(r), ['B&O F0: TV / STANDBY', 'B&O F0: ALL / STANDBY']);
  assert.deepEqual(r.emitted.map((e) => e.event), ['short', 'long']);
  assert.equal(emu.screen.title, 'Stue');
  assert.equal(emu.activeSource, null);
});

test('base: start screen and setup menu', { skip: skipUnless('base') }, () => {
  const emu = createEmulator(read('base'));
  assert.equal(emu.screen.title, 'Zones');
  assert.equal(emu.screen.buttons.length, 0);
  assert.equal(emu.screen.softKeys.length, 3);
  emu.enterSetup();
  assert.equal(emu.setupMode, true);
  assert.equal(emu.screen.title, 'SETUP');
  assert.deepEqual(emu.screen.buttons.map((b) => b.caption), ['Edit', 'Settings', 'Option Pgm', 'Config', 'Info']);
  go(emu, 'Settings', 'Restore');
  assert.deepEqual(emu.screen.path, ['SETUP', 'Settings', 'Restore']);
  go(emu, 'No');
  assert.deepEqual(emu.screen.path, ['SETUP', 'Settings'], '"No" goes up to Settings');
  go(emu, 'Backlight', 'Store');
  assert.deepEqual(emu.screen.path, ['SETUP', 'Settings']);
  emu.back();
  assert.deepEqual(emu.screen.path, ['SETUP']);
  // A function the firmware performs itself does nothing here.
  const edit = go(emu, 'Edit');
  assert.equal(edit.navigated, false);
  assert.equal(edit.emitted[0].kind, 'info');
  // Option programming has codes in the file.
  go(emu, 'Option Pgm', 'Video');
  const opt = go(emu, '1');
  assert.equal(opt.emitted.filter((e) => e.kind === 'ir').length, 1);
  emu.back();
  emu.back();
  emu.back();
  assert.equal(emu.setupMode, false, 'Back from the setup menu\'s root leaves setup');
  assert.equal(emu.screen.title, 'Zones');
  emu.enterService();
  assert.equal(emu.screen.title, 'Service Menu');
  go(emu, 'Counters');
  assert.deepEqual(emu.screen.page, { index: 1, count: 5 });
  emu.exitSetup();
  assert.equal(emu.screen.title, 'Zones');
});

test('setup remembers the screen you came from', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'));
  go(emu, 'Stue', 'TV');
  const before = emu.stack;
  emu.enterSetup();
  go(emu, 'Config');
  emu.back();
  emu.back();
  assert.deepEqual(emu.stack, before);
  assert.equal(emu.activeSource.name, 'TV');
  emu.reset();
  assert.equal(emu.stack.length, 1);
  assert.equal(emu.activeSource, null);
});

test('wrong use and errors in the file', { skip: skipUnless('modeltest') }, () => {
  const emu = createEmulator(read('modeltest'));
  assert.throws(() => emu.pressSoft(529), EmulatorError, 'TV is not on the start screen');
  assert.throws(() => emu.pressHard('Volume'), EmulatorError);
  assert.throws(() => emu.pressHard('Play', 'double'), EmulatorError);
  assert.throws(() => emu.pressSoft(emu.screen.buttons[0].id, 'double'), EmulatorError);
  assert.equal(emu.findButton('does not exist'), null);

  // A button that points to a record outside the table, and one that refers to a code that does not exist:
  // the emulator reports the error in the log and stays where it is.
  const t = parseConfig(read('modeltest'));
  const livingRoom = t.buttons.findIndex((b) => t.strings[b.caption] === 'Stue');
  t.buttons[livingRoom].type = ((t.buttons[livingRoom].type & ~TYPE.LEAVE_MASK) | TYPE.LEAVE_ABSOLUTE) >>> 0;
  t.buttons[livingRoom].leave = 9999;
  t.buttons[livingRoom].ir = [{ event: 0, code: 5000 }];
  const broken = createEmulator(writeConfig(t));
  const r = broken.pressSoft(broken.findButton('Stue'));
  assert.equal(r.navigated, false);
  assert.deepEqual(r.emitted.map((e) => e.kind), ['error', 'error']);
  assert.match(r.emitted[0].text, /code 5000/);
  assert.match(r.emitted[1].text, /record 9999/);
  assert.equal(broken.screen.title, 'Zones');
});
