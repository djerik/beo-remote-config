// B&O sources (js/editor/bo-source.js) and what goes with them in the compiler:
// the source's own digit page, Standby with third-party codes and the zone's keys on
// the zone's own screen. Everything is tried in the emulator on the compiled file.
// The byte-exact comparisons with B&O's serializer are in
// web/tests/cfg/refcompare.test.mjs (the references botest and digitstest).

import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDesign, loadBase, parseConfig, validateConfig, TYPE } from '../../js/cfg/index.js';
import { findKeypad } from '../../js/cfg/digits.js';
import { layoutButtons } from '../../js/cfg/compile.js';
import { createDesign, createSource, createZone, assertDesign, HARD_KEYS } from '../../js/design/model.js';
import { createEmulator } from '../../js/emulator/index.js';
import { BEO_TABLE } from '../../js/sources/beo.js';
import { BO_KINDS, BO_PRODUCTS, boAddress, boItems, boProduct, boSelectText, buildBoProductSources, buildBoSource } from '../../js/editor/bo-source.js';
import { buildDeviceSource, mappingToInput, proposeMapping } from '../../js/editor/keymap.js';
import { fixture, fakeCode } from './helpers.mjs';

const beoTable = BEO_TABLE.table;
const sent = (result) => result.emitted.filter((e) => e.kind === 'ir' || e.kind === 'pause').map((e) => e.text);

async function build(design, options = {}) {
  const out = await compileDesign(assertDesign(design), await loadBase('beo5'), { beoTable, ...options });
  assert.equal(validateConfig(out.bytes).ok, true);
  return { ...out, emu: createEmulator(out.bytes, { beoTable }) };
}

function go(emu, ...captions) {
  for (const caption of captions) {
    const id = emu.findButton(caption);
    assert.notEqual(id, null, `the button "${caption}" is not on the screen (${emu.screen.buttons.map((b) => b.caption).join(', ')})`);
    emu.pressSoft(id);
  }
}
const soft = (emu, slot) => emu.screen.softKeys.find((k) => k.slot === slot);

function room(sources, hardKeys) {
  const design = createDesign('Test');
  const zone = createZone('Stue');
  zone.sources.push(...sources);
  if (hardKeys) zone.hardKeys = hardKeys;
  design.zones.push(zone);
  return design;
}

function deviceSource(needle, digits, name) {
  const device = fixture(needle);
  const mapping = proposeMapping(device.functions);
  return buildDeviceSource({ name, kind: 'video', entry: device.entry, functions: device.functions, mapping: mappingToInput(mapping), options: { digits } });
}

test('selecting the source: command and address as in B&O\'s definitions, for each receiver and in a link room', () => {
  // [source, auto, TV alone, music system alone] = stIRVideoOp2/AudioOp2, stIRVideoOp1, stIRAudioOp1 + stShortPressCommand
  const expected = [
    ['TV', 'F0:TV:TV', 'F0:TV:TV', 'F0:RADIO:TV'],
    ['DTV', 'F0:TV:V_SAT', 'F0:TV:V_SAT', 'F0:RADIO:V_SAT'],
    ['V.MEM', 'F0:VTR:VTR', 'F0:VTR:VTR', 'F0:RADIO:VTR'],
    ['DVD', 'F0:TV:CDV', 'F0:TV:CDV', 'F0:RADIO:CDV'],
    ['PC', 'F0:TV:PC', 'F0:TV:PC', 'F0:RADIO:PC'],
    ['CAMERA', 'F0:TV:CAMCORDER', 'F0:TV:CAMCORDER', 'F0:RADIO:CAMCORDER'],
    ['V.AUX', 'F0:TV:AUX_V', 'F0:TV:AUX_V', 'F0:RADIO:AUX_V'],
    ['RADIO', 'F0:RADIO:RADIO', 'F0:TV:RADIO', 'F0:RADIO:RADIO'],
    ['CD', 'F0:RADIO:CD', 'F0:TV:CD', 'F0:RADIO:CD'],
    ['A.MEM', 'F0:RADIO:TP1', 'F0:TV:TP1', 'F0:RADIO:TP1'],
    ['N.MUSIC', 'F0:RADIO:TP2', 'F0:TV:TP2', 'F0:RADIO:TP2'],
    ['N.RADIO', 'F0:RADIO:PH', 'F0:TV:PH', 'F0:RADIO:PH'],
    ['A.AUX', 'F0:RADIO:AUX_A', 'F0:TV:AUX_A', 'F0:RADIO:AUX_A'],
  ];
  for (const [kind, auto, video, audio] of expected) {
    assert.equal(boSelectText(kind), auto);
    assert.equal(boSelectText(kind, { receiver: 'video' }), video);
    assert.equal(boSelectText(kind, { receiver: 'audio' }), audio);
    assert.equal(boSelectText(kind, { link: true }), `L_${auto}`);
    for (const [receiver, text] of [['auto', auto], ['video', video], ['audio', audio]]) {
      for (const link of [false, true]) {
        const source = buildBoSource({ kind, receiver, link });
        assert.equal(source.select.length, 1);
        const code = source.select[0];
        assert.equal(`${code.link ? 'L_' : ''}${code.format}:${code.address}:${code.command}`, `${link ? 'L_' : ''}${text}`);
        assert.equal(code.follow, undefined);
        assert.equal(code.address, boAddress(kind, receiver));
        // No physical keys: the remote's default keys follow the source.
        assert.deepEqual(source.hardKeys, {});
        assert.equal(source.kind, BO_KINDS.find((k) => k.id === kind).type);
      }
    }
  }
  assert.equal(expected.length + 2, BO_KINDS.length);
  assert.equal(boSelectText('LIGHT'), '');
  assert.throws(() => buildBoSource({ kind: 'TELEVISION' }));
  assert.throws(() => buildBoSource({ kind: 'TV', receiver: 'x' }));
  assert.throws(() => buildBoSource({ kind: 'TV', items: ['random'] }));
});

test('screen buttons: the preselected ones follow the source or have B&O\'s fixed address', () => {
  const describe = (b) => Object.fromEntries(Object.entries(b.events).map(([event, list]) => [event, list.map((c) => (
    c.follow ? `${c.follow}:${c.command}` : `${c.link ? 'L_' : ''}${c.format}:${c.address}:${c.command}`))]));
  const tv = buildBoSource({ kind: 'TV' });
  assert.deepEqual(tv.buttons.map(describe), [
    { short: ['2:MENU'], hold: ['2:CONTINUE'] },
    { short: ['F0:TV:TEXT'] },
    { short: ['2:SHOW_CLOCK'] },
    { short: ['1:CIFFER_0'] },
    { short: ['F0:VTR:RECORD'] },
  ]);
  // Codes that follow the source are always written with the placeholder TV without link (as B&O's serializer does).
  for (const b of tv.buttons) for (const c of Object.values(b.events).flat()) if (c.follow) assert.deepEqual([c.address, c.link, c.format], ['TV', false, 'F0']);
  const linkTv = buildBoSource({ kind: 'TV', link: true });
  assert.deepEqual(linkTv.buttons.map(describe).map((e) => e.short[0]), ['2:MENU', 'L_F0:TV:TEXT', '2:SHOW_CLOCK', '1:CIFFER_0', 'L_F0:VTR:RECORD']);

  const cd = buildBoSource({ kind: 'CD' });
  assert.equal(cd.buttons.length, 5);
  assert.deepEqual(describe(cd.buttons[2]), { short: ['F0:RADIO:RECORD'] });
  assert.deepEqual(cd.buttons[3].children.map(describe), [{ short: ['1:CNTL_1'] }, { short: ['1:CNTL_1', '1:STEP_DW'] }]);
  assert.deepEqual(cd.buttons[4].children.map(describe), [{ short: ['1:CNTL_3'] }, { short: ['1:CNTL_3', '1:STEP_DW'] }]);
  // CD on a TV that stands alone: the recorder is the TV's (VTR).
  assert.deepEqual(describe(buildBoSource({ kind: 'CD', receiver: 'video' }).buttons[2]), { short: ['F0:VTR:RECORD'] });

  // Options: picture format and speakers as submenus with the whole sequence.
  const all = buildBoSource({ kind: 'DTV', items: boItems('DTV').map((i) => i.id) });
  const format = all.buttons.find((b) => b.children?.length === 3);
  assert.deepEqual(format.children.map(describe).map((e) => e.short), [1, 2, 3].map((n) => ['F0:TV:PICTURE_FORMAT', `F0:TV:CIFFER_${n}`]));
  const speaker = all.buttons.find((b) => b.children?.length === 5);
  assert.deepEqual(describe(speaker.children[4]), { short: ['F0:TV:SOUND', 'F0:TV:CIFFER_5'] });
  // The offer follows the kind: no teletext on an audio source, no random order on a video source.
  assert.ok(!boItems('CD').some((i) => i.id === 'text' || i.id === 'format'));
  assert.ok(!boItems('TV').some((i) => i.id === 'random' || i.id === 'mots'));
  assert.deepEqual(boItems('TV').filter((i) => i.selected).map((i) => i.id), ['menu', 'text', 'clock', 'previous', 'record']);
  assert.deepEqual(boItems('LIGHT'), []);
});

test('LIGHT and CONTROL: own keys with a fixed address', () => {
  const light = buildBoSource({ kind: 'LIGHT' });
  assert.equal(light.kind, 'other');
  assert.deepEqual(light.select, []);
  assert.equal(light.buttons.length, 11);
  assert.deepEqual(light.buttons[2].events.short.map((c) => `${c.address}:${c.command}`), ['LIGHT:LIGHT', 'LIGHT:CIFFER_3']);
  assert.deepEqual(light.buttons[10].events.short.map((c) => c.command), ['LIGHT', 'STOP']);
  assert.equal(Object.keys(light.hardKeys).length, 15);
  assert.deepEqual(light.hardKeys.Up.short.map((c) => c.command), ['LIGHT', 'STEP_UP']);
  assert.deepEqual(light.hardKeys.Up.hold.map((c) => c.command), ['C_STEP_UP']);
  assert.equal(light.hardKeys.Ok.hold, undefined);
  for (const key of ['WheelRight', 'WheelLeft', 'StandBy', 'Back']) assert.equal(light.hardKeys[key], undefined);
  const control = buildBoSource({ kind: 'CONTROL', link: true });
  assert.deepEqual(control.buttons.map((b) => b.events.short.map((c) => `${c.link}:${c.address}:${c.command}`)), Array.from({ length: 9 }, (_, i) => [`true:CONTROL:CIFFER_${i + 1}`]));
  assert.deepEqual(control.hardKeys.Green.short.map((c) => c.command), ['CNTL_REWIND']);
  for (const key of Object.keys(light.hardKeys)) assert.ok(HARD_KEYS.some((k) => k.name === key));
});

test('product families: sources, receiver and products with a newer code format', () => {
  assert.ok(BO_PRODUCTS.length >= 40);
  assert.equal(new Set(BO_PRODUCTS.map((p) => p.name)).size, BO_PRODUCTS.length);
  const kinds = new Set(BO_KINDS.map((k) => k.id));
  for (const p of BO_PRODUCTS) {
    for (const id of [...p.shown, ...p.hidden]) assert.ok(kinds.has(id), `${p.name}: ${id}`);
    assert.equal(p.shown.filter((id) => p.hidden.includes(id)).length, 0);
  }
  const bv7 = boProduct('BeoVision 7');
  assert.deepEqual([bv7.type, bv7.receiver, bv7.supported, bv7.shown], ['video', 'video', true, ['TV', 'DVD']]);
  const sources = buildBoProductSources({ product: 'BeoVision 7' });
  assert.deepEqual(sources.map((s) => `${s.name}=${s.select[0].address}:${s.select[0].command}`), ['TV=TV:TV', 'DVD=TV:CDV']);
  assert.match(sources[0].devices[0].label, /^BeoVision 7: TV/);
  // BeoCenter 2 is a music system with DVD: alone it receives all sources on the audio address (stIRAudioOp1).
  assert.deepEqual(buildBoProductSources({ product: 'BeoCenter 2' }).map((s) => `${s.select[0].address}:${s.select[0].command}`), ['RADIO:CDV', 'RADIO:RADIO', 'RADIO:CD']);
  // BeoCenter 6 is a TV with radio: alone it receives the radio on the TV address (stIRVideoOp1).
  assert.deepEqual(buildBoProductSources({ product: 'BeoCenter 6' }).map((s) => `${s.select[0].address}:${s.select[0].command}`), ['TV:TV', 'TV:RADIO']);
  assert.deepEqual(buildBoProductSources({ product: 'BeoCenter 6', receiver: 'auto', link: true, kinds: ['RADIO', 'V.MEM'] })
    .map((s) => `${s.select[0].link}:${s.select[0].address}:${s.select[0].command}`), ['true:RADIO:RADIO', 'true:VTR:VTR']);
  const bv11 = boProduct('BeoVision 11');
  assert.equal(bv11.supported, false);
  assert.throws(() => buildBoProductSources({ product: 'BeoVision 11' }));
  assert.throws(() => buildBoProductSources({ product: 'BeoVision 99' }));
});

test('in the emulator: B&O sources are selected with the right code, and keys, wheel, digits and Standby follow the source', async () => {
  const design = room([
    buildBoSource({ kind: 'TV' }),
    buildBoSource({ kind: 'CD' }),
    buildBoSource({ kind: 'V.MEM' }),
    buildBoSource({ kind: 'RADIO', link: true, name: 'Link radio' }),
  ]);
  const { emu, bytes } = await build(design);
  // No own physical keys in the file; as soft keys only back and scene,
  // which the compiler puts on every screen (found on a real Beo5 2026-12-06).
  const c = parseConfig(bytes);
  const sources = c.buttons.filter((b) => (b.type & TYPE.DEST_MASK) === TYPE.IS_SOURCE && b.currentPage === 1 && c.buttons.indexOf(b) >= 515);
  assert.equal(sources.length, 4);
  for (const s of sources) {
    assert.ok(s.children.every((id) => (c.buttons[id].type & TYPE.HARD_KEY) === 0));
    const softKeys = s.children.filter((id) => (c.buttons[id].type & TYPE.SOFT_KEY) !== 0);
    assert.equal(softKeys.length, 2, 'back and scene');
    assert.ok(softKeys.some((id) => c.buttons[id].column === 1 && (c.buttons[id].type & TYPE.LEAVE_MASK) === TYPE.LEAVE_ABSD), 'a back key in the middle');
  }

  const digit = (caption) => {
    emu.pressSoft(soft(emu, 'Digits').id);
    const hit = emu.screen.buttons.find((b) => b.caption === caption);
    const out = sent(emu.pressSoft(hit.id));
    emu.back();
    return out;
  };

  go(emu, 'Stue');
  let r = emu.pressSoft(emu.findButton('TV'));
  assert.deepEqual(sent(r), ['B&O F0: TV / TV']);
  assert.deepEqual([emu.activeSource.addressName, emu.activeSource.mode, emu.activeSource.link], ['TV', 'video', false]);
  for (const key of HARD_KEYS) assert.equal(emu.describe(key.name).origin, 'default', key.name);
  assert.equal(soft(emu, 'Digits').origin, 'default');
  assert.deepEqual(sent(emu.pressHard('Up')), ['B&O F0: TV / STEP_UP']);
  assert.deepEqual(sent(emu.pressHard('Play')), ['B&O F0: TV / PLAY']);
  assert.deepEqual(sent(emu.pressHard('WheelRight')), ['B&O F0: TV / ANALOG_UP_1']);
  assert.deepEqual(sent(emu.pressHard('Green')), ['B&O F0: TV / CNTL_REWIND']);
  assert.deepEqual(digit('7'), ['B&O F0: TV / CIFFER_7']);
  assert.deepEqual(sent(emu.pressSoft(emu.findButton(emu.screen.buttons[0].caption))), ['B&O F0: TV / MENU']);
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[1].id)), ['B&O F0: TV / TEXT']);
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[4].id)), ['B&O F0: VTR / RECORD']);
  // Standby: STANDBY to the source, back to the room, no active source.
  r = emu.pressHard('StandBy');
  assert.deepEqual(sent(r), ['B&O F0: TV / STANDBY']);
  assert.equal(emu.screen.title, 'Stue');
  assert.equal(emu.activeSource, null);

  r = emu.pressSoft(emu.findButton('CD'));
  assert.deepEqual(sent(r), ['B&O F0: RADIO / CD']);
  assert.equal(emu.activeSource.mode, 'audio');
  assert.deepEqual(sent(emu.pressHard('StepUp')), ['B&O F0: RADIO / STEP_UP']);
  assert.deepEqual(sent(emu.pressHard('WheelLeft', 'hold')), ['B&O F0: RADIO / ANALOG_DW_1', 'B&O F0: RADIO / ANALOG_DW_1']);
  assert.deepEqual(digit('0'), ['B&O F0: RADIO / CIFFER_0']);
  // Menu follows the source (flag 2), also while held; Random › Off is a macro that follows the source.
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[0].id, 'hold')), ['B&O F0: RADIO / MENU', 'B&O F0: RADIO / CONTINUE']);
  emu.pressSoft(emu.screen.buttons[3].id);
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[1].id)), ['B&O F0: RADIO / CNTL_1', 'B&O F0: RADIO / STEP_DW']);
  // In the submenu the default keys still apply to the source.
  assert.deepEqual(sent(emu.pressHard('Stop')), ['B&O F0: RADIO / STOP']);
  emu.back();
  assert.deepEqual(sent(emu.pressHard('StandBy', 'long')), ['B&O F0: RADIO / STANDBY', 'B&O F0: ALL / STANDBY']);
  assert.equal(emu.screen.title, 'Stue');

  // V.MEM: selected on the address VTR; the keys follow it, the wheel goes to the TV (flag 2: VTR is replaced by TV).
  r = emu.pressSoft(emu.findButton('V.MEM'));
  assert.deepEqual(sent(r), ['B&O F0: VTR / VTR']);
  assert.deepEqual(sent(emu.pressHard('Wind')), ['B&O F0: VTR / WIND']);
  assert.deepEqual(sent(emu.pressHard('WheelRight')), ['B&O F0: TV / ANALOG_UP_1']);
  assert.deepEqual(digit('3'), ['B&O F0: TV / CIFFER_3']);
  emu.back();

  // Link room: the link version of the selection, and keys, digits and Standby follow with the link bit.
  r = emu.pressSoft(emu.findButton('Link radio'));
  assert.deepEqual(sent(r), ['B&O F0 (link): RADIO / RADIO']);
  assert.equal(emu.activeSource.link, true);
  assert.deepEqual(sent(emu.pressHard('StepDown')), ['B&O F0 (link): RADIO / STEP_DW']);
  assert.deepEqual(digit('5'), ['B&O F0 (link): RADIO / CIFFER_5']);
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[3].id)), ['B&O F0 (link): RADIO / RECORD']);
  assert.deepEqual(sent(emu.pressHard('StandBy')), ['B&O F0 (link): RADIO / STANDBY']);
  assert.equal(emu.screen.title, 'Stue');
});

test('in the emulator: LIGHT sends LIGHT + command on the keys', async () => {
  const { emu } = await build(room([buildBoSource({ kind: 'LIGHT' })]));
  go(emu, 'Stue', 'LIGHT');
  assert.deepEqual(sent(emu.pressHard('Up')), ['B&O F0: LIGHT / LIGHT', 'B&O F0: LIGHT / STEP_UP']);
  assert.deepEqual(sent(emu.pressHard('Up', 'hold')), ['B&O F0: LIGHT / LIGHT', 'B&O F0: LIGHT / STEP_UP', 'B&O F0: LIGHT / C_STEP_UP']);
  assert.deepEqual(sent(emu.pressSoft(emu.screen.buttons[0].id)), ['B&O F0: LIGHT / LIGHT', 'B&O F0: LIGHT / CIFFER_1']);
  assert.equal(emu.describe('WheelRight').origin, 'default');
});

test('digits for a device without B&O codes: the source\'s own keypad is on the Digits soft key', async () => {
  for (const placement of ['first', 'last', 'submenu']) {
    const box = deviceSource('Humax/HDTV Tuner/0,16', placement, 'Box');
    const keypad = findKeypad(box, layoutButtons);
    assert.ok(keypad, placement);
    assert.equal(keypad.where, placement === 'submenu' ? 'submenu' : 'page');
    assert.ok(keypad.items.every((x) => x.position.page === 1));
    const digits = keypad.items.filter((x) => /^[0-9]$/.test(x.button.label));
    assert.equal(digits.length, 10);

    const design = room([buildBoSource({ kind: 'TV' }), box]);
    const { emu, bytes } = await build(design);
    go(emu, 'Stue', 'Box');
    const key = soft(emu, 'Digits');
    assert.equal(key.origin, 'screen', placement);
    const before = emu.screen.id;
    emu.pressSoft(key.id);
    assert.equal(emu.screen.title, 'Digits');
    const shown = emu.screen.buttons.filter((b) => /^[0-9]$/.test(b.caption));
    assert.equal(shown.length, 10);
    // The digits are laid out as on the source's keypad (1 2 3 at the top), not as B&O's (7 8 9 at the top).
    const one = shown.find((b) => b.caption === '1');
    assert.deepEqual([one.row, one.column, one.synthetic], [1, 0, false]);
    const five = keypad.items.find((x) => x.button.label === '5').button.events.short[0];
    const r = emu.pressSoft(shown.find((b) => b.caption === '5').id);
    assert.equal(r.emitted.length, 1);
    assert.equal(r.emitted[0].protocolName, 'RC5');
    assert.deepEqual(r.emitted[0].words[1] & 0x7ff, (five.address << 6) | (five.command & 0x3f));
    // The source's own keys also apply on the digit page.
    assert.equal(emu.describe('StandBy').origin, 'screen');
    // Both soft keys lead back to the source; Digits again opens the page again.
    emu.pressSoft(soft(emu, 'Digits').id);
    assert.equal(emu.screen.id, before);
    emu.pressSoft(soft(emu, 'Digits').id);
    emu.back();
    assert.equal(emu.screen.id, before);
    // The B&O source next to it still uses the remote's fixed digit page.
    emu.back();
    go(emu, 'TV');
    assert.equal(soft(emu, 'Digits').origin, 'default');

    // Turned off: the file has no own digit key, and the buttons stay unchanged in the source.
    const off = await build(design, { ownDigitPages: false });
    go(off.emu, 'Stue', 'Box');
    assert.equal(soft(off.emu, 'Digits').origin, 'default');
    assert.ok(off.bytes.length < bytes.length);
  }
  // 'none': no digits, no own digit page.
  const none = deviceSource('Humax/HDTV Tuner/0,16', 'none', 'Box');
  assert.equal(findKeypad(none, layoutButtons), null);
});

test('keypad detection is narrow', () => {
  const digit = (label, code = fakeCode(Number(label) + 1)) => ({ id: `b${label}`, label, events: { short: [code] } });
  const source = (buttons) => ({ ...createSource('X', 'video'), buttons });
  const ten = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  assert.ok(findKeypad(source(ten.map((d) => digit(d))), layoutButtons));
  assert.ok(findKeypad(source(ten.slice(0, 8).map((d) => digit(d))), layoutButtons));
  // Too few digits, identical digits, B&O codes, empty buttons and digits with a submenu do not count.
  assert.equal(findKeypad(source(ten.slice(0, 7).map((d) => digit(d))), layoutButtons), null);
  assert.equal(findKeypad(source(ten.map(() => digit('1'))), layoutButtons), null);
  assert.equal(findKeypad(source(ten.map((d) => digit(d, { type: 'beo', format: 'F0', link: false, address: 'TV', command: `CIFFER_${d}` }))), layoutButtons), null);
  assert.equal(findKeypad(source(ten.map((d) => ({ ...digit(d), events: { short: [] } }))), layoutButtons), null);
  assert.equal(findKeypad(source(ten.map((d) => ({ ...digit(d), children: [digit('1')] }))), layoutButtons), null);
  // Digits spread over two pages are not one keypad.
  const spread = ten.map((d, i) => ({ ...digit(d), position: { page: i < 5 ? 1 : 2, row: 1 + (i % 4), column: 1 + (i % 3) } }));
  assert.equal(findKeypad(source(spread), layoutButtons), null);
  // Second level: only submenus directly under the source.
  const nested = source([{ id: 'p', label: 'Mere', events: {}, children: ten.map((d) => digit(d)) }]);
  assert.equal(findKeypad(nested, layoutButtons).where, 'submenu');
  assert.equal(findKeypad(source([]), layoutButtons), null);
  assert.equal(findKeypad(null, layoutButtons), null);
});

test('Standby with third-party codes: the codes are sent, and the remote goes back to the room', async () => {
  const box = deviceSource('Humax/HDTV Tuner/0,16', 'submenu', 'Box');
  assert.ok(box.hardKeys.StandBy, 'the device has a power-off code on Standby');
  assert.ok(box.hardKeys.StandBy.short.every((c) => c.type !== 'beo'));
  const { emu, bytes } = await build(room([buildBoSource({ kind: 'TV' }), box]));
  const c = parseConfig(bytes);
  const standby = c.buttons.filter((b, i) => i >= 515 && (b.type & TYPE.HARD_KEY) && c.strings[b.caption] === '\b');
  assert.equal(standby.length, 1);
  // Same navigation as the remote's own Standby (record 10): LAST zone for short and long press.
  assert.equal(standby[0].type & TYPE.LEAVE_MASK, TYPE.LEAVE_LAST);
  assert.equal((standby[0].type & TYPE.LEAVE_LONG_MASK) >>> 9, TYPE.LEAVE_LAST);
  assert.deepEqual([standby[0].leave, standby[0].leaveLong], [TYPE.IS_ZONE, TYPE.IS_ZONE]);
  // SENDS_PANEL_OFF is only set by the B&O commands PANEL_OFF, EXIT and STANDBY (as B&O's serializer does).
  assert.equal(standby[0].type & TYPE.SENDS_PANEL_OFF, 0);
  assert.notEqual(c.buttons[10].type & TYPE.SENDS_PANEL_OFF, 0);

  go(emu, 'Stue', 'Box');
  let r = emu.pressHard('StandBy');
  assert.ok(r.emitted.length >= 1 && r.emitted.every((e) => e.protocolName === 'RC5'));
  assert.equal(r.navigated, true);
  assert.equal(emu.screen.title, 'Stue');
  assert.equal(emu.activeSource, null);
  // Also from the source's submenu and from the digit page.
  go(emu, 'Box');
  emu.pressSoft(soft(emu, 'Digits').id);
  r = emu.pressHard('StandBy', 'long');
  assert.equal(emu.screen.title, 'Stue');
  // The B&O source: unchanged default key.
  go(emu, 'TV');
  assert.equal(emu.describe('StandBy').origin, 'default');
  assert.deepEqual(sent(emu.pressHard('StandBy')), ['B&O F0: TV / STANDBY']);
  assert.equal(emu.screen.title, 'Stue');
});

test('the zone\'s keys also apply on the zone\'s own screen', async () => {
  const up = { type: 'rc5', carrierHz: 36000, address: 16, command: 16, gap: 89000 };
  const off = { type: 'rc5', carrierHz: 36000, address: 16, command: 12, gap: 89000 };
  const keys = { WheelRight: { short: [up], hold: [up] }, StandBy: { short: [off] } };
  const sources = [buildBoSource({ kind: 'TV' }), ...Array.from({ length: 13 }, (_, i) => buildBoSource({ kind: 'DTV', name: `K${i + 1}`, items: [] }))];
  const { emu } = await build(room(sources, keys));
  go(emu, 'Stue');
  assert.equal(emu.screen.page.count, 2);
  for (let page = 0; page < 2; page += 1) {
    assert.equal(emu.describe('WheelRight').origin, 'screen');
    assert.equal(emu.pressHard('WheelRight').emitted[0].protocolName, 'RC5');
    assert.equal(emu.describe('WheelLeft').origin, 'default');
    // Standby on the zone's screen: the code is sent, and you stay in the room.
    const r = emu.pressHard('StandBy');
    assert.equal(r.emitted[0].protocolName, 'RC5');
    assert.equal(emu.screen.title, 'Stue');
    emu.pressSoft(emu.screen.nav.right);
  }
  // In the source the same keys apply (the same records).
  const onZone = emu.describe('WheelRight').id;
  go(emu, 'TV');
  assert.equal(emu.describe('WheelRight').id, onZone);
  emu.pressHard('StandBy');
  assert.equal(emu.screen.title, 'Stue');
});
