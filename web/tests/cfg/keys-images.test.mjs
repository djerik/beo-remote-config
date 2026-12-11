// compileDesign: image placement (SoftButton.imagePosition), the zone's keys
// (Zone.hardKeys) and keys repeated in submenus. The byte-exact comparisons
// with B&O's serializer are in refcompare.test.mjs (imagetest and keytest); here
// the records are checked one by one, and the emulator's state machine is used
// to show what a press does.

import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDesign, CompileError, parseConfig, validateConfig, TYPE, PROTOCOL } from '../../js/cfg/index.js';
import { createDesign, createZone, createSource, createButton } from '../../js/design/model.js';
import { createEmulator } from '../../js/emulator/machine.js';
import { REF_DEFAULT, read, skipRefs, pythonParse, BEO_TABLE } from './helpers.mjs';

const options = { beoTable: BEO_TABLE };
const beo = (address, command, extra = {}) => ({ type: 'beo', format: 'F0', link: false, address, command, ...extra });
const nec = (bits) => ({
  type: 'nec', carrierHz: 38000, mark: 560, space0: 565, space1: 1690, preMark: 9000, preSpace: 4500, bits, gap: 40000, repeat: 'nec-repeat',
});
const FIRST_OWN = 513; // first record after the base file's fixed records

function checkOutput(t, bytes) {
  assert.deepEqual(validateConfig(bytes).errors, []);
  const r = pythonParse(bytes);
  if (r.skipped) t.diagnostic('python is not available; the Python parser was not run');
  else assert.equal(r.ok, true, r.output);
}

function button(label, extra = {}) {
  return { ...createButton(label), events: { short: [beo('TV', 'CIFFER_1')] }, ...extra };
}

/** Looks up records by text and provides small helpers for inspecting a file. */
function inspect(bytes) {
  const c = parseConfig(bytes);
  const str = (i) => c.strings[i];
  const own = c.buttons.map((b, id) => ({ ...b, id })).filter((b) => b.id >= FIRST_OWN);
  const byCaption = (text, pred = () => true) => own.filter((b) => str(b.caption) === text && pred(b));
  const keysOf = (record) => record.children.filter((id) => (c.buttons[id].type & TYPE.HARD_KEY) !== 0)
    .map((id) => ({ id, key: str(c.buttons[id].caption).charCodeAt(0), ir: c.buttons[id].ir }));
  return { c, str, own, byCaption, keysOf };
}

/** Navigates to a screen in the emulator by pressing buttons by their text. */
function go(emu, ...captions) {
  for (const caption of captions) {
    const hit = emu.screen.buttons.find((b) => b.caption === caption);
    assert.ok(hit, `the button "${caption}" is not on the screen (${emu.screen.buttons.map((b) => b.caption).join(', ')})`);
    emu.pressSoft(hit.id);
  }
}
const sent = (result) => result.emitted.filter((e) => e.kind === 'ir' || e.kind === 'pause').map((e) => e.text);

const KEY = { Up: 0x09, Ok: 0x11, WheelRight: 0x15, WheelLeft: 0x16, StandBy: 0x08, Stop: 0x06 };

// ---------------------------------------------------------------------------
// Image placement
// ---------------------------------------------------------------------------

function imageSetup() {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  zone.sources.push(tv);
  design.zones.push(zone);
  design.images.icon = { id: 'icon', name: 'Icon', width: 15, height: 15, dataUrl: 'data:image/png;base64,' };
  const rgba = new Uint8Array(15 * 15 * 4);
  for (let i = 0; i < 15 * 15; i += 1) rgba.set([255, 255, 255, i % 3 === 0 ? 255 : 0], 4 * i);
  return { design, tv, decodeImage: async () => ({ width: 15, height: 15, rgba }) };
}

test('image placement: bit 0x10000 for left and 0x20000 for right, and the text is kept', { skip: skipRefs }, async (t) => {
  const { design, tv, decodeImage } = imageSetup();
  tv.buttons.push(
    button('Only', { imageId: 'icon' }),
    button('Only explicit', { imageId: 'icon', imagePosition: 'only' }),
    button('Left', { imageId: 'icon', imagePosition: 'left' }),
    button('Right', { imageId: 'icon', imagePosition: 'right' }),
    button('No image', { imagePosition: 'left' }),
    button('Menu', { imageId: 'icon', imagePosition: 'left', events: {}, children: [button('Sub', { imageId: 'icon', imagePosition: 'right' })] }),
  );
  const out = await compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage });
  checkOutput(t, out.bytes);
  const { c, byCaption } = inspect(out.bytes);
  const one = (text) => {
    const hits = byCaption(text);
    assert.equal(hits.length, 1, text);
    return hits[0];
  };
  const POSITION = TYPE.IMAGE_LEFT_OF_TEXT | TYPE.IMAGE_RIGHT_OF_TEXT;
  assert.equal(POSITION, 0x30000);
  const image = c.images.length - 1;
  assert.equal(one('Only').type & POSITION, 0);
  assert.equal(one('Only explicit').type & POSITION, 0);
  assert.equal(one('Left').type & POSITION, 0x10000);
  assert.equal(one('Left').type, 0x16006);
  assert.equal(one('Right').type & POSITION, 0x20000);
  assert.equal(one('Right').type, 0x26006);
  // The text is in the record for every placement, and the image is attached.
  for (const text of ['Only', 'Left', 'Right']) {
    assert.deepEqual(one(text).images, [image]);
    assert.equal(c.strings[one(text).menuCaption], text);
  }
  // Without an image the bits are not set (as in B&O's tool, where they are only read together with stImage).
  assert.equal(one('No image').type & POSITION, 0);
  assert.deepEqual(one('No image').images, []);
  // A submenu and its buttons can also have an image beside the text.
  assert.equal(one('Menu').type & POSITION, 0x10000);
  assert.equal(one('Sub').type & POSITION, 0x20000);
  // The source's own image is shown alone: the contract only has placement on buttons.
  tv.imageId = 'icon';
  const out2 = await compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage });
  const source = inspect(out2.bytes).byCaption('TV')[0];
  assert.deepEqual(source.images, [image]);
  assert.equal(source.type & POSITION, 0);
});

test('image placement: page records inherit image and placement; errors and warnings', { skip: skipRefs }, async (t) => {
  const { design, tv, decodeImage } = imageSetup();
  tv.buttons.push(button('List', {
    imageId: 'icon', imagePosition: 'right', events: {}, children: Array.from({ length: 13 }, (_, i) => button(`L${i + 1}`)),
  }));
  tv.buttons.push(button('', { imageId: 'icon', imagePosition: 'left' }));
  const out = await compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage });
  checkOutput(t, out.bytes);
  const { c, byCaption } = inspect(out.bytes);
  const records = byCaption('List');
  assert.equal(records.length, 3); // two pages and the record itself
  for (const r of records) {
    assert.equal(r.type & 0x30000, 0x20000);
    assert.deepEqual(r.images, [c.images.length - 1]);
  }
  assert.ok(out.warnings.some((w) => /the image is set to sit beside the text, but the button has no text/.test(w)));

  tv.buttons[1].imagePosition = 'over';
  await assert.rejects(
    compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage }),
    (e) => e instanceof CompileError && e.issues.length === 1 && /unknown image position "over"/.test(e.issues[0]),
  );
});

// ---------------------------------------------------------------------------
// The zone's keys
// ---------------------------------------------------------------------------

function keySetup() {
  const design = createDesign();
  const zone = createZone('Living room');
  zone.hardKeys = {
    WheelRight: { short: [nec('0100000000000100')], hold: [nec('0100000000000100')] },
    WheelLeft: { short: [nec('0100000000001100')], hold: [nec('0100000000001100')] },
    Ok: { short: [beo('TV', 'CIFFER_2')] },
  };
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'TV')];
  tv.buttons.push(button('A'));
  tv.hardKeys = { Up: { short: [beo('TV', 'STEP_UP')] }, Ok: { short: [beo('TV', 'EXIT')], long: [beo('TV', 'STANDBY')] } };
  const radio = createSource('Radio', 'audio');
  radio.select = [beo('RADIO', 'CD')];
  radio.buttons.push(button('B'));
  const lights = createSource('Lights', 'other');
  lights.buttons.push(button('C'));
  zone.sources.push(tv, radio, lights);
  design.zones.push(zone);
  return { design, zone, tv, radio, lights };
}

test('the zone\'s keys apply in all the zone\'s sources; the source\'s own take precedence', { skip: skipRefs }, async (t) => {
  const { design } = keySetup();
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const { c, byCaption, keysOf } = inspect(out.bytes);
  const source = (name) => byCaption(name, (b) => (b.type & TYPE.DEST_MASK) === TYPE.IS_SOURCE)[0];
  const [tv, radio, lights] = ['TV', 'Radio', 'Lights'].map(source);

  // Order: the zone's keys (with the source's own version in the same place), then the source's others.
  assert.deepEqual(keysOf(tv).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok, KEY.Up]);
  assert.deepEqual(keysOf(radio).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok]);
  assert.deepEqual(keysOf(lights).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok]);

  // The zone's keys are the same records in all sources (identical records are shared), and
  // the NEC codes appear only once in the code table.
  assert.deepEqual(keysOf(radio).map((k) => k.id), keysOf(lights).map((k) => k.id));
  assert.deepEqual(keysOf(tv).slice(0, 2).map((k) => k.id), keysOf(radio).slice(0, 2).map((k) => k.id));
  assert.equal(c.codes.filter((x) => x.protocol === PROTOCOL.NEC).length, 2);

  // Ok: TV has its own (short + long press), the others the zone's.
  const okTv = keysOf(tv)[2];
  const okRadio = keysOf(radio)[2];
  assert.notEqual(okTv.id, okRadio.id);
  assert.deepEqual(okTv.ir.map((x) => x.event), [0, 1]);
  assert.deepEqual(okRadio.ir.map((x) => x.event), [0]);
  // The wheel: short press and hold with the same code.
  const wheel = keysOf(radio)[0];
  assert.deepEqual(wheel.ir.map((x) => x.event), [0, 2]);
  assert.equal(wheel.ir[0].code, wheel.ir[1].code);
  assert.equal(c.codes[wheel.ir[0].code].protocol, PROTOCOL.NEC);
  // The zone's own record (the screen where the source is selected) also gets the zone's keys: the same records as in the sources.
  const zoneRec = byCaption('Living room')[0];
  assert.deepEqual(keysOf(zoneRec).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok]);
  assert.deepEqual(keysOf(zoneRec).map((k) => k.id), keysOf(radio).map((k) => k.id));

  // In the emulator: the wheel sends the zone's code in every source, Ok the source's own in TV.
  const emu = createEmulator(out.bytes, { beoTable: BEO_TABLE });
  // On the zone's screen, before a source is selected: the zone's keys, not the remote's default.
  go(emu, 'Living room');
  assert.equal(emu.describe('WheelRight').origin, 'screen');
  assert.match(sent(emu.pressHard('WheelRight'))[0], /^NEC 38 kHz, 16 bit/);
  assert.deepEqual(sent(emu.pressHard('Ok')), ['B&O F0: TV / CIFFER_2']);
  assert.equal(emu.describe('Up').origin, 'default');
  go(emu, 'Radio');
  assert.equal(emu.describe('WheelRight').origin, 'screen');
  assert.match(sent(emu.pressHard('WheelRight'))[0], /^NEC 38 kHz, 16 bit/);
  assert.deepEqual(sent(emu.pressHard('Ok')), ['B&O F0: TV / CIFFER_2']);
  assert.equal(emu.describe('Up').origin, 'default');
  emu.reset();
  go(emu, 'Living room', 'TV');
  assert.match(sent(emu.pressHard('WheelRight'))[0], /^NEC 38 kHz, 16 bit/);
  assert.deepEqual(sent(emu.pressHard('Ok', 'long')), ['B&O F0: TV / STANDBY']);
  assert.equal(emu.describe('Up').origin, 'screen');
});

test('the zone\'s keys: without zone.hardKeys the file is as before, and multi-page sources get the keys on every page', { skip: skipRefs }, async (t) => {
  const { design, zone, radio } = keySetup();
  for (let i = 0; i < 13; i += 1) radio.buttons.push(button(`P${i + 1}`));
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const { byCaption, keysOf } = inspect(out.bytes);
  const pages = byCaption('Radio', (b) => b.children.length > 3);
  assert.equal(pages.length, 2);
  for (const page of pages) assert.deepEqual(keysOf(page).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok]);

  // The same design with no zone keys equals the field not existing at all.
  const { design: plain, zone: plainZone } = keySetup();
  delete plainZone.hardKeys;
  const a = await compileDesign(plain, read(REF_DEFAULT), options);
  plainZone.hardKeys = {};
  const b = await compileDesign(plain, read(REF_DEFAULT), options);
  assert.deepEqual(a.bytes, b.bytes);
  const before = inspect(a.bytes);
  assert.deepEqual(before.keysOf(before.byCaption('Radio')[0]), []);
  assert.deepEqual(before.keysOf(before.byCaption('TV')[0]).map((k) => k.key), [KEY.Up, KEY.Ok]);
  assert.ok(zone.hardKeys.Ok);
});

test('the zone\'s keys: errors are reported once, even when no source uses the key', { skip: skipRefs }, async () => {
  const { design, zone, tv, radio, lights } = keySetup();
  zone.hardKeys.Ok = { short: [beo('TV', 'FLYV')] };
  zone.hardKeys.Wheel = { short: [] };
  await assert.rejects(compileDesign(design, read(REF_DEFAULT), options), (e) => {
    assert.ok(e instanceof CompileError);
    // One message for the code (even though two sources use the key) and one for the key name.
    assert.equal(e.issues.length, 2);
    assert.deepEqual(e.issues.map((x) => x.replace(/^Zone "Living room"/, 'Z')), [
      'Z: unknown key "Wheel".',
      'Z › key Ok, code 1: Unknown B&O command "FLYV".',
    ]);
    return true;
  });
  // All sources have their own Ok: the zone's (wrong) code is not used, but is still reported.
  delete zone.hardKeys.Wheel;
  for (const s of [tv, radio, lights]) s.hardKeys.Ok = { short: [beo('TV', 'EXIT')] };
  await assert.rejects(compileDesign(design, read(REF_DEFAULT), options), (e) => e instanceof CompileError
    && e.issues.length === 1 && /key Ok, code 1: Unknown B&O command "FLYV"/.test(e.issues[0]));
  // A zone key that every source overrides still applies on the zone's own screen.
  zone.hardKeys.Ok = { short: [beo('LIGHT', 'LIGHT')] };
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  const { c, byCaption, keysOf } = inspect(out.bytes);
  const light = (27 << 23 | 0x9b << 15) >>> 0;
  const okOnZone = keysOf(byCaption('Living room')[0]).find((k) => k.key === KEY.Ok);
  assert.deepEqual(okOnZone.ir.map((x) => c.codes[x.code].words[0]), [light]);
  // A zone without sources: the keys are on the zone's screen.
  const empty = createDesign();
  const z = createZone('Empty');
  z.hardKeys = { Ok: { short: [beo('TV', 'TV')] } };
  empty.zones.push(z);
  const out2 = await compileDesign(empty, read(REF_DEFAULT), options);
  // The Ok key, the zone's "Back", the scene's three records (Zone..., the scene key, the scene) and the zone.
  assert.equal(out2.stats.buttons, 515 + 6);
  z.hardKeys = ['Ok'];
  await assert.rejects(compileDesign(empty, read(REF_DEFAULT), options), /the keys \(hardKeys\) must be an object/);
});

// ---------------------------------------------------------------------------
// Keys in submenus
// ---------------------------------------------------------------------------

function submenuSetup() {
  const { design, zone, tv, radio } = keySetup();
  tv.buttons.push(button('More', { events: {}, children: [button('M1'), button('M2')] }));
  tv.buttons.push(button('List', { events: {}, children: Array.from({ length: 14 }, (_, i) => button(`L${i + 1}`)) }));
  radio.buttons.push(button('Sub', { events: {}, children: [button('U1')] }));
  return { design, zone, tv, radio };
}

test('submenus: the source\'s effective keys are repeated on the submenu and on each of its pages', { skip: skipRefs }, async (t) => {
  const { design } = submenuSetup();
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const { byCaption, keysOf } = inspect(out.bytes);
  const tv = byCaption('TV')[0];
  const tvKeys = keysOf(tv);
  assert.deepEqual(tvKeys.map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok, KEY.Up]);
  // Submenu on one page: the same records as on the source (identical records are shared).
  const more = byCaption('More')[0];
  assert.deepEqual(keysOf(more), tvKeys);
  assert.deepEqual(more.children.length, 2 + 4 + 2); // buttons, keys, "Back" and the scene
  // Submenu on two pages: the keys are on both page records; the record itself jumps to page 1.
  const list = byCaption('List');
  assert.equal(list.length, 3);
  const [page1, page2, wrapper] = list;
  assert.deepEqual(keysOf(page1), tvKeys);
  assert.deepEqual(keysOf(page2), tvKeys);
  assert.deepEqual(wrapper.children, [page1.id, page2.id]);
  // A source without its own keys: the submenu gets the zone's.
  const under = byCaption('Sub')[0];
  assert.deepEqual(keysOf(under), keysOf(byCaption('Radio')[0]));
  assert.deepEqual(keysOf(under).map((k) => k.key), [KEY.WheelRight, KEY.WheelLeft, KEY.Ok]);
});

test('submenus: in the emulator (without inheritance, like B&O\'s) the overridden key now also applies in the submenu', { skip: skipRefs }, async () => {
  const { design } = submenuSetup();
  const press = (bytes, scope, ...path) => {
    const emu = createEmulator(bytes, { beoTable: BEO_TABLE, ...(scope ? { hardKeyScope: scope } : {}) });
    go(emu, ...path);
    return {
      ok: { origin: emu.describe('Ok').origin, sent: sent(emu.pressHard('Ok', 'long')) },
      wheel: { origin: emu.describe('WheelLeft').origin, sent: sent(emu.pressHard('WheelLeft')) },
      play: emu.describe('Play').origin,
    };
  };
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  for (const path of [['Living room', 'TV', 'More'], ['Living room', 'TV', 'List']]) {
    // The default setting (hardKeyScope 'screen'): only the shown screen and the default keys.
    const r = press(out.bytes, undefined, ...path);
    assert.deepEqual(r.ok, { origin: 'screen', sent: ['B&O F0: TV / STANDBY'] }, path.join(' › '));
    assert.equal(r.wheel.origin, 'screen');
    assert.match(r.wheel.sent[0], /^NEC 38 kHz, 16 bit/);
    assert.equal(r.play, 'default');
    // With inheritance from the screen stack the result is the same: the repetition has no effect there.
    // (There, Play is found on the root screen, which has the base file's keys as children.)
    const stacked = press(out.bytes, 'stack', ...path);
    assert.deepEqual([stacked.ok, stacked.wheel], [r.ok, r.wheel]);
  }
  // Page 2 of a multi-page submenu.
  const emu = createEmulator(out.bytes, { beoTable: BEO_TABLE });
  go(emu, 'Living room', 'TV', 'List');
  emu.pressSoft(emu.screen.nav.right);
  assert.ok(emu.screen.buttons.some((b) => b.caption === 'L13'));
  assert.equal(emu.describe('Ok').origin, 'screen');
  assert.deepEqual(sent(emu.pressHard('Ok', 'long')), ['B&O F0: TV / STANDBY']);

  // For comparison, the old behaviour (repeatKeysInSubmenus: false): the keys are
  // only on the source, so without inheritance the submenu falls back to the default key.
  const old = await compileDesign(design, read(REF_DEFAULT), { ...options, repeatKeysInSubmenus: false });
  assert.equal(validateConfig(old.bytes).ok, true);
  const before = press(old.bytes, undefined, 'Living room', 'TV', 'More');
  assert.equal(before.ok.origin, 'default');
  assert.notDeepEqual(before.ok.sent, ['B&O F0: TV / STANDBY']);
  assert.equal(before.wheel.origin, 'default');
  const inherited = press(old.bytes, 'stack', 'Living room', 'TV', 'More');
  assert.deepEqual(inherited.ok, { origin: 'stack', sent: ['B&O F0: TV / STANDBY'] });
  assert.ok(old.stats.buttons <= out.stats.buttons);
});

test('identical records are shared: the same button, submenu and key in two sources give one record', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  const zone = createZone('Living room');
  const twin = (name) => {
    const s = createSource(name, 'audio');
    s.select = [beo('RADIO', 'CD')];
    s.buttons.push(button('A'), button('More', { events: {}, children: [button('X')] }));
    s.hardKeys = { Stop: { short: [beo('RADIO', 'EXIT')] } };
    return s;
  };
  zone.sources.push(twin('CD'), twin('Radio'));
  design.zones.push(zone);
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const { byCaption, keysOf } = inspect(out.bytes);
  for (const text of ['A', 'More', 'X']) assert.equal(byCaption(text).length, 1, text);
  const [cd, radio] = [byCaption('CD')[0], byCaption('Radio')[0]];
  assert.deepEqual(cd.children, radio.children);
  assert.equal(keysOf(cd).length, 1);
  assert.equal(keysOf(cd)[0].key, KEY.Stop);
  // The emulator can still enter both sources and their shared submenu.
  const emu = createEmulator(out.bytes, { beoTable: BEO_TABLE });
  go(emu, 'Living room', 'Radio', 'More');
  assert.deepEqual(sent(emu.pressHard('Stop')), ['B&O F0: RADIO / EXIT']);
  assert.deepEqual(emu.screen.buttons.map((b) => b.caption), ['X']);
});
