// compileDesign: comparison with ref_beo5_irtest.bin and checks of the records
// a design turns into.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileDesign, CompileError, parseConfig, validateConfig, IMAGE_SLOTS, SCREEN_GRID, UNTESTED_WARNING,
  layoutButtons, layoutSources, layoutZones, loadBase, TYPE, PROTOCOL,
} from '../../js/cfg/index.js';
import { createDesign, createZone, createSource, createButton, HARD_KEYS, GRID } from '../../js/design/model.js';
import { REF_DEFAULT, REF_IRTEST, read, skipRefs, pythonParse, BEO_TABLE, decodeBmp } from './helpers.mjs';

const options = { beoTable: BEO_TABLE };
const beo = (address, command, extra = {}) => ({ type: 'beo', format: 'F0', link: false, address, command, ...extra });
const RAW_TIMINGS = [884, 952, 1792, 952, 888, 1856, 1820, 1856, 1820];

/** Checks a finished file with both validateConfig and the strict Python parser. */
function checkOutput(t, bytes) {
  const v = validateConfig(bytes);
  assert.deepEqual(v.errors, []);
  const r = pythonParse(bytes);
  if (r.skipped) t.diagnostic('python is not available; the Python parser was not run');
  else assert.equal(r.ok, true, r.output);
}

/** A record with texts, codes and children looked up, so two files can be compared without ids. */
function describe(tables, id, firstOwnId) {
  const b = tables.buttons[id];
  return {
    ...b,
    caption: tables.strings[b.caption],
    menuCaption: tables.strings[b.menuCaption],
    ir: b.ir.map((x) => ({ event: x.event, code: tables.codes[x.code] })),
    images: b.images.map((i) => tables.images[i]),
    children: b.children.map((c) => (c < firstOwnId ? c : describe(tables, c, firstOwnId))),
  };
}

/** The design matching vendor/work/cfg/irtest.xml, as far as the model reaches. */
function irtestDesign() {
  const design = createDesign('irtest');
  const zone = createZone('Test');
  const source = createSource('Srcæł', 'video');
  source.select = [beo('TV', 'TV')];
  const add = (label, row, column, codes) => {
    const b = createButton(label);
    b.position = { page: 1, row, column };
    b.events = { short: codes };
    source.buttons.push(b);
  };
  add('F0', 1, 1, [beo('TV', 'TV')]);
  add('LF0', 1, 2, [beo('RADIO', 'CD', { link: true })]);
  add('F1', 1, 3, [{ type: 'beo', format: 'F1', link: false, address: 'LIGHT', unit: 3, command: 'LIGHT' }]);
  add('Delay', 2, 1, [{ type: 'pause', ms: 1500 }]);
  add('NEC', 2, 2, [{
    type: 'nec', carrierHz: 38000, mark: 538, space0: 571, space1: 1708, preMark: 8980, preSpace: 4531,
    bits: '1110001101111000111001000010011111011000001', gap: 68980,
  }]);
  add('RC5', 2, 3, [{ type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 89825 }]);
  add('RC5ext', 3, 1, [{ type: 'rc5', carrierHz: 38000, address: 27, command: 94, gap: 89825 }]);
  // The model cannot express the button "BITSTREAM" (row 3, column 2).
  add('RAW', 3, 3, [{ type: 'raw', carrierHz: 39000, timings: RAW_TIMINGS, repeatTimings: RAW_TIMINGS, gap: 38420 }]);
  add('Macro', 4, 1, [beo('TV', 'TV'), beo('TV', 'CIFFER_1'), beo('TV', 'CIFFER_2')]);
  zone.sources.push(source);
  design.zones.push(zone);
  return design;
}

test('an empty design gives exactly the base file', { skip: skipRefs }, async (t) => {
  const base = read(REF_DEFAULT);
  const out = await compileDesign(createDesign(), base, options);
  assert.deepEqual(out.bytes, base);
  assert.equal(out.warnings[0], UNTESTED_WARNING);
  assert.deepEqual(out.stats, { buttons: 515, strings: 192, images: 4, codes: 167, size: 55448 });
  checkOutput(t, out.bytes);
});

test('irtest: the same records and code blocks as B&O\'s serializer, apart from what the model cannot express', { skip: skipRefs }, async (t) => {
  const ref = parseConfig(read(REF_IRTEST));
  // The firmware does not have the character "ł" (U+0142) itself; the glyph is borrowed from the reference file.
  const glyph = ref.font.glyphs[0];
  assert.equal(glyph.unicode, 0x142);
  // The irtest reference is a hand-written zone without B&O's soft keys and scene; they are turned off here.
  const out = await compileDesign(irtestDesign(), read(REF_DEFAULT), {
    ...options,
    softKeys: false,
    glyphs: { 0x142: { width: glyph.width, pixels: glyph.pixels } },
  });
  assert.deepEqual(out.warnings, [UNTESTED_WARNING]);
  checkOutput(t, out.bytes);
  const ours = parseConfig(out.bytes);

  // Everything before the user's tree is unchanged, and the header points to the new root.
  assert.deepEqual(ours.buttons.slice(0, 513), ref.buttons.slice(0, 513));
  assert.deepEqual(ours.font, ref.font);
  assert.deepEqual(ours.images, ref.images);
  assert.equal(ours.header.startButtonId, ours.buttons.length - 2);
  assert.equal(ours.header.beo5StartButtonId, ours.buttons.length - 2);
  assert.equal(ref.header.beo5StartButtonId, ref.buttons.length - 2);

  // Expected differences (the model cannot express them); they are applied to the
  // description of B&O's file, after which the rest must match field by field.
  const expected = describe(ref, ref.buttons.length - 1, 513);
  const refSource = expected.children[0].children.at(-1).children[0];
  assert.equal(refSource.caption, 'Srcæł');
  // 1. The source has stMenuCaption="Src"; the model has only one name.
  assert.equal(refSource.menuCaption, 'Src');
  refSource.menuCaption = 'Srcæł';
  // 2. The BITSTREAM button does not exist in the model.
  const bitstream = refSource.children.findIndex((c) => c.caption === 'BITSTREAM');
  assert.equal(refSource.children[bitstream].ir[0].code.protocol, PROTOCOL.BITSTREAM);
  refSource.children.splice(bitstream, 1);
  // 3. In the XML, "Delay" is stIRDelayTimer (event 4); the model's pause is a code in the short press (event 0).
  const delay = refSource.children.find((c) => c.caption === 'Delay');
  assert.deepEqual(delay.ir.map((x) => x.event), [4]);
  delay.ir[0].event = 0;
  // 4. NEC: Pause2 (38980) cannot be specified; the model's "gap" is used for both pauses.
  const nec = refSource.children.find((c) => c.caption === 'NEC');
  assert.equal(nec.ir[0].code.words[15], 38980);
  nec.ir[0].code.words[15] = 68980;

  const actual = describe(ours, ours.buttons.length - 1, 513);
  assert.deepEqual(actual, expected);

  // The tables as a whole: two texts and one code fewer than B&O's.
  assert.deepEqual(ours.strings, ref.strings.filter((s) => s !== 'Src' && s !== 'BITSTREAM'));
  assert.equal(ours.codes.length, ref.codes.length - 1);
  assert.equal(ours.buttons.length, ref.buttons.length - 1);
  assert.deepEqual(out.stats, {
    buttons: ours.buttons.length, strings: ours.strings.length, images: 4, codes: ours.codes.length, size: out.bytes.length,
  });
});

test('characters without glyphs give a warning', { skip: skipRefs }, async () => {
  const out = await compileDesign(irtestDesign(), read(REF_DEFAULT), options);
  assert.equal(out.warnings.length, 2);
  assert.match(out.warnings[1], /"ł" \(U\+0142\)/);
  assert.equal(parseConfig(out.bytes).font.glyphs.length, 0);
});

test('hard keys, long press, colour and submenu', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'TV')];
  const menu = createButton('Menu');
  menu.color = '#ff8000';
  menu.events = { short: [beo('TV', 'CIFFER_1')], long: [beo('TV', 'CIFFER_2')], hold: [beo('TV', 'STEP_UP')] };
  const more = createButton('More');
  more.events = {};
  const sub1 = createButton('A');
  sub1.events = { short: [beo('TV', 'CIFFER_1')] };
  const sub2 = createButton('Off');
  sub2.events = { short: [beo('TV', 'STANDBY')] };
  more.children = [sub1, sub2];
  tv.buttons.push(menu, more);
  tv.hardKeys = {
    Up: { short: [beo('TV', 'STEP_UP')], hold: [beo('TV', 'STEP_UP')] },
    StandBy: { short: [beo('TV', 'STANDBY')] },
  };
  const radio = createSource('Radio', 'audio');
  const aux = createSource('Lights', 'other');
  zone.sources.push(tv, radio, aux);
  design.zones.push(zone, createZone('Kitchen'));

  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  assert.ok(out.warnings.some((w) => /Zone "Kitchen": the zone has no sources/.test(w)));
  const c = parseConfig(out.bytes);
  const str = (i) => c.strings[i];
  const root = c.buttons[c.header.beo5StartButtonId];
  assert.equal(root.type, 0x1406);
  assert.equal(root.pagesNumber, 1);
  const zones = root.children.filter((id) => id >= 513).map((id) => c.buttons[id]);
  assert.deepEqual(zones.map((z) => str(z.caption)), ['Living room', 'Kitchen']);
  // Zones: bottom left and then to the right, as in B&O's tool.
  assert.deepEqual(zones.map((z) => [z.left, z.top, z.row, z.column]), [[0, 95, 4, 0], [213, 95, 4, 1]]);
  assert.ok(zones.every((z) => z.type === 0x806 && z.animationType === 6 && z.width === 213 && z.height === 25));
  assert.equal(zones[1].pagesNumber, 0);

  // The zone: its own "Back" (LAST source) first, then the sources, last the zone's scene.
  assert.deepEqual(zones[0].children.map((id) => str(c.buttons[id].caption)), ['UPBack', 'TV', 'Radio', 'Lights', 'Scene']);
  const zoneBack = c.buttons[zones[0].children[0]];
  assert.equal(zoneBack.type, TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_LAST | TYPE.SETUP_ONLY_BACK);
  assert.deepEqual([zoneBack.leave, zoneBack.row, zoneBack.column], [TYPE.IS_SOURCE, 5, 1]);
  const sceneId = zones[0].children.at(-1);
  const scene = c.buttons[sceneId];
  assert.equal(scene.type, TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.IS_SCENE);
  assert.deepEqual([scene.row, scene.column], [5, 2]);
  assert.deepEqual(scene.children.map((id) => str(c.buttons[id].caption)), ['Zone...', '', '']);
  assert.equal(scene.children[2], 5);
  assert.equal(c.buttons[scene.children[0]].leave, c.header.beo5StartButtonId); // "Abs zones"
  // The zone without sources also has "Back" and the same (shared) scene.
  assert.equal(zones[1].children.at(-1), sceneId);
  const sources = zones[0].children.slice(1, -1).map((id) => c.buttons[id]);
  assert.deepEqual(sources.map((s) => str(s.caption)), ['TV', 'Radio', 'Lights']);
  assert.deepEqual(sources.map((s) => s.type), [0x02000406, 0x04000406, 0x00000406]);
  // Video in the left column, audio in the right, other in the middle; all in the top row.
  assert.deepEqual(sources.map((s) => [s.left, s.top, s.row, s.column]), [[0, 20, 1, 0], [426, 20, 1, 2], [213, 20, 1, 1]]);
  assert.deepEqual(sources[0].ir, [{ event: 0, code: 76 }]);

  const kids = sources[0].children.map((id) => c.buttons[id]);
  assert.deepEqual(kids.map((k) => str(k.caption)), ['Menu', 'More', '\t', '\b', 'UPBack', 'Scene']);
  const [menuRec, moreRec, upRec, standbyRec, backRec] = kids;
  // The source's "Back": "ABSD <zone> <zone>" in the soft-key row, column 1 (like B&O's AV sources).
  assert.equal(backRec.type, TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_ABSD);
  assert.deepEqual([backRec.leave, backRec.leave2, backRec.row, backRec.column], [root.children.find((id) => id >= 513), root.children.find((id) => id >= 513), 5, 1]);
  // The submenu's "Back" is "Back 2".
  const subBack = c.buttons[moreRec.children.at(-2)];
  assert.equal(subBack.type, TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_BACK);
  assert.deepEqual([subBack.leave, subBack.row, subBack.column], [1, 5, 1]);
  assert.equal(sources[0].children.at(-1), sceneId);
  assert.equal(menuRec.type, 0x6006);
  assert.equal(menuRec.captionColor, 0x0080ff); // B<<16 | G<<8 | R
  assert.deepEqual(menuRec.ir.map((x) => x.event), [0, 2, 1]); // short, hold, long
  assert.equal(menuRec.actionOnKeyRelease, 1);
  assert.equal(menuRec.longPressTimeout, 1500);
  assert.deepEqual([menuRec.left, menuRec.top, menuRec.row, menuRec.column, menuRec.currentPage], [0, 20, 1, 0, 1]);

  assert.equal(moreRec.type, 0x0006); // submenu: no jump
  assert.equal(moreRec.pagesNumber, 1);
  assert.deepEqual([moreRec.left, moreRec.row, moreRec.column], [213, 1, 1]);
  const subs = moreRec.children.map((id) => c.buttons[id]);
  // The submenu gets the source's keys too (the same records as on the source).
  assert.deepEqual(subs.map((s) => str(s.caption)), ['A', 'Off', '\t', '\b', 'UPBack', 'Scene']);
  // Same keys and scene as the source; only "Back" is a different record (Back 2 instead of ABSD).
  assert.deepEqual(moreRec.children.slice(2, 4), sources[0].children.slice(2, 4));
  assert.equal(moreRec.children.at(-1), sources[0].children.at(-1));
  assert.notEqual(moreRec.children.at(-2), sources[0].children.at(-2));
  assert.equal(subs[0].type, 0x6006);
  assert.equal(subs[1].type, 0x206006); // STANDBY sets SENDS_PANEL_OFF

  assert.equal(upRec.type, 0x6001);
  assert.deepEqual(upRec.ir.map((x) => x.event), [0, 2]);
  assert.deepEqual([upRec.left, upRec.top, upRec.width, upRec.height, upRec.currentPage, upRec.animationType], [0, 0, 0, 0, 0, 5]);
  assert.equal(upRec.menuCaption, upRec.caption);
  // Standby: SENDS_PANEL_OFF (the B&O command STANDBY) and "LAST zone" for short and long press,
  // like the remote's own Standby key (fixed record 10).
  assert.equal(standbyRec.type, 0x1208001);
  assert.deepEqual([standbyRec.leave, standbyRec.leaveLong], [TYPE.IS_ZONE, TYPE.IS_ZONE]);
  assert.equal(c.buttons[10].type & ~TYPE.SENDS_PANEL_OFF, standbyRec.type & ~TYPE.SENDS_PANEL_OFF);
  assert.deepEqual([c.buttons[10].leave, c.buttons[10].leaveLong], [standbyRec.leave, standbyRec.leaveLong]);
});

test('every key name in the model can be used', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  for (const key of HARD_KEYS) tv.hardKeys[key.name] = { short: [beo('TV', 'TV')] };
  zone.sources.push(tv);
  design.zones.push(zone);
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const c = parseConfig(out.bytes);
  const source = c.buttons.find((b) => c.strings[b.caption] === 'TV' && (b.type & TYPE.DEST_MASK) === TYPE.IS_SOURCE && b.children.length === HARD_KEYS.length + 2);
  const keyIds = source.children.filter((id) => (c.buttons[id].type & TYPE.HARD_KEY) !== 0);
  assert.equal(keyIds.length, HARD_KEYS.length);
  const captions = keyIds.map((id) => c.strings[c.buttons[id].caption].charCodeAt(0));
  assert.equal(new Set(captions).size, HARD_KEYS.length);
  // The same control characters that B&O's fixed keys (records 7-27) use.
  const fixed = new Set(c.buttons.slice(7, 28).map((b) => c.strings[b.caption].charCodeAt(0)));
  assert.ok(captions.every((ch) => fixed.has(ch)));
});

test('several pages: page records and paging buttons as in B&O\'s tool', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'TV')];
  for (let i = 1; i <= 26; i += 1) {
    const b = createButton(`K${i}`);
    b.events = { short: [beo('TV', 'CIFFER_1')] };
    tv.buttons.push(b);
  }
  tv.hardKeys = { Ok: { short: [beo('TV', 'TV')] } };
  zone.sources.push(tv);
  design.zones.push(zone);
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const c = parseConfig(out.bytes);
  const str = (i) => c.strings[i];
  const zoneRec = c.buttons[c.buttons[c.header.beo5StartButtonId].children.at(-1)];
  const source = c.buttons[zoneRec.children[1]];
  assert.equal(str(source.caption), 'TV');
  assert.equal(source.pagesNumber, 3);
  assert.equal(source.type, 0x02006406); // source + jump to the first page
  assert.equal(source.children.length, 3);
  assert.equal(source.leave, source.children[0]);
  assert.deepEqual(source.ir, [{ event: 0, code: 76 }]);
  const pages = source.children.map((id) => c.buttons[id]);
  const okKey = c.buttons.findIndex((b) => b.type === 0x6001 && str(b.caption) === '\x11' && b.ir.length === 1 && b.ir[0].code === 76);
  pages.forEach((page, i) => {
    assert.equal(page.type, 0x02000406);
    assert.equal(page.pagesNumber, 3);
    assert.equal(page.currentPage, i + 1);
    assert.deepEqual(page.ir, []);
    assert.deepEqual([page.left, page.top, page.row, page.column], [source.left, source.top, source.row, source.column]);
    const [left, right] = page.children.slice(0, 2).map((id) => c.buttons[id]);
    assert.equal(left.type, 0x460a4);
    assert.equal(right.type, 0x860a4);
    assert.deepEqual([str(left.caption), str(left.menuCaption)], ['<-', 'TV']);
    assert.deepEqual([str(right.caption), str(right.menuCaption)], ['->', 'TV']);
    assert.deepEqual([left.left, left.top, left.width, left.height, left.row, left.column, left.animationType], [0, 0, 212, 21, 0, 0, 3]);
    assert.deepEqual([right.left, right.top, right.width, right.height, right.row, right.column, right.animationType], [426, 0, 212, 21, 0, 2, 2]);
    assert.equal(left.leave, source.children[(i + 2) % 3]);
    assert.equal(right.leave, source.children[(i + 1) % 3]);
    assert.deepEqual([left.pagesNumber, left.currentPage], [3, i + 1]);
    // The page's buttons, then the zone's scene, then the global ones: the hard key and "Back".
    assert.equal(page.children.at(-3), zoneRec.children.at(-1));
    assert.equal(page.children.at(-2), okKey);
    assert.equal(str(c.buttons[page.children.at(-1)].caption), 'UPBack');
    const items = page.children.slice(2, -3).map((id) => c.buttons[id]);
    assert.equal(items.length, i < 2 ? 12 : 2);
    assert.ok(items.every((b) => b.currentPage === i + 1));
  });
  // Reading order: K1 top left, K4 in the next row, K13 first on page 2.
  const byName = (name) => c.buttons.find((b) => str(b.caption) === name);
  assert.deepEqual([byName('K1').row, byName('K1').column, byName('K1').top], [1, 0, 20]);
  assert.deepEqual([byName('K3').row, byName('K3').column, byName('K3').left], [1, 2, 426]);
  assert.deepEqual([byName('K4').row, byName('K4').column, byName('K4').top], [2, 0, 45]);
  assert.deepEqual([byName('K12').row, byName('K12').column, byName('K12').top], [4, 2, 95]);
  assert.deepEqual([byName('K13').row, byName('K13').column, byName('K13').currentPage], [1, 0, 2]);
});

test('many zones: the root gets pages, and the fixed keys come along on every page', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  for (let i = 1; i <= 14; i += 1) design.zones.push(createZone(`Room ${i}`));
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  checkOutput(t, out.bytes);
  const c = parseConfig(out.bytes);
  const base = parseConfig(read(REF_DEFAULT));
  const root = c.buttons[c.header.startButtonId];
  assert.equal(root.type, 0x7406); // IS_ZONES + jump to the first page
  assert.equal(root.pagesNumber, 2);
  assert.equal(root.children.length, 2);
  assert.equal(root.leave, root.children[0]);
  assert.deepEqual(c.buttons.at(-1).children, [c.header.startButtonId]);
  const [p1, p2] = root.children.map((id) => c.buttons[id]);
  assert.equal(p1.type, 0x06);
  assert.equal(p1.animationType, 6);
  assert.deepEqual([p1.row, p1.column], [4, 0]);
  const globals = base.buttons[513].children;
  assert.deepEqual(p1.children.slice(-globals.length), globals);
  assert.deepEqual(p2.children.slice(-globals.length), globals);
  assert.equal(p1.children.length, 2 + 12 + globals.length);
  assert.equal(p2.children.length, 2 + 2 + globals.length);
});

test('images: decoded, encoded as BMP and attached to the button', { skip: skipRefs }, async (t) => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  const b1 = createButton('DR1');
  b1.imageId = 'logo';
  const b2 = createButton('DR1 again');
  b2.imageId = 'logo';
  tv.buttons.push(b1, b2);
  zone.sources.push(tv);
  design.zones.push(zone);
  design.images.logo = { id: 'logo', name: 'DR1', width: 92, height: 21, dataUrl: 'data:image/png;base64,' };
  const rgba = new Uint8Array(92 * 21 * 4);
  for (let i = 0; i < 92 * 21; i += 1) rgba.set([i % 92 < 46 ? 200 : 0, 0, 30, 255], 4 * i);
  let calls = 0;
  const decodeImage = async (asset) => {
    calls += 1;
    assert.equal(asset.id, 'logo');
    return { width: 92, height: 21, rgba };
  };
  const out = await compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage });
  checkOutput(t, out.bytes);
  assert.equal(calls, 1);
  assert.equal(out.stats.images, 5);
  const c = parseConfig(out.bytes);
  const image = c.images[4];
  assert.deepEqual([image.type, image.width, image.height], [0, 92, 21]);
  assert.deepEqual(decodeBmp(image.data).rgba, rgba);
  const withImage = c.buttons.filter((b) => b.images.includes(4)).map((b) => c.strings[b.caption]);
  assert.deepEqual(withImage, ['DR1', 'DR1 again']);

  // Larger than a button (107×50 pixels on the screen) in width or height: an error, because
  // the remote does not crop the image (seen on a real Beo5). Exactly one button is fine.
  for (const [width, height] of [[108, 10], [10, 51], [213, 25], [640, 120]]) {
    const big = { width, height, rgba: new Uint8Array(width * height * 4) };
    await assert.rejects(compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage: async () => big }),
      (e) => e instanceof CompileError && e.issues.length === 1 && /larger than a button \(107×50/.test(e.issues[0]), `${width}×${height}`);
  }
  const cell = { width: 107, height: 50, rgba: new Uint8Array(107 * 50 * 4) };
  const out2 = await compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage: async () => cell });
  assert.deepEqual(out2.warnings, [UNTESTED_WARNING]);

  await assert.rejects(compileDesign(design, read(REF_DEFAULT), options), (e) => e instanceof CompileError && /decodeImage is missing/.test(e.issues[0]));
  b2.imageId = 'missing';
  await assert.rejects(
    compileDesign(design, read(REF_DEFAULT), { ...options, decodeImage }),
    (e) => e instanceof CompileError && e.issues.length === 1 && /the image "missing" does not exist/.test(e.issues[0]),
  );
});

test('positions: invalid and duplicate positions are moved with a warning', { skip: skipRefs }, async () => {
  const mk = (label, position) => ({ ...createButton(label), position });
  const buttons = [mk('A', { page: 1, row: 1, column: 1 }), mk('B', { page: 1, row: 1, column: 1 }), mk('C', { page: 1, row: 5, column: 1 }), createButton('D')];
  const { positions, moved } = layoutButtons(buttons);
  assert.deepEqual(positions, [
    { page: 1, row: 1, column: 1 }, { page: 1, row: 1, column: 2 }, { page: 1, row: 1, column: 3 }, { page: 1, row: 2, column: 1 },
  ]);
  assert.deepEqual(moved.map((m) => m.index), [1, 2]);

  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  tv.buttons.push(...buttons);
  zone.sources.push(tv);
  design.zones.push(zone);
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  const moves = out.warnings.filter((w) => /moved/.test(w));
  assert.equal(moves.length, 2);
  assert.match(moves[1], /button "C".*the screen has 4 rows and 3 columns/);
});

test('placement of sources and zones follows B&O\'s rules', () => {
  const kinds = (list) => list.map((kind) => ({ kind }));
  // Five video sources: down the left column, then the middle.
  assert.deepEqual(layoutSources(kinds(['video', 'video', 'video', 'video', 'video'])).map((p) => `${p.page}/${p.row}/${p.column}`),
    ['1/1/1', '1/2/1', '1/3/1', '1/4/1', '1/1/2']);
  // Six sources of kind "other": down the middle, then the right column from the top
  // (ApplyRules.GetNextPreferedPositionSourceSelection). No two in the same place. On the
  // real Beo5 (IMG_5413) the fifth was in the right column, row 1; its long text
  // ("Billede 640x120", right-aligned and wider than the cell's 106 pixels) ran over
  // the middle column's "Rumbillede A". So the places were right; the text was too long.
  const other = layoutSources(kinds(new Array(6).fill('other'))).map((p) => `${p.page}/${p.row}/${p.column}`);
  assert.deepEqual(other, ['1/1/2', '1/2/2', '1/3/2', '1/4/2', '1/1/3', '1/2/3']);
  assert.equal(new Set(other).size, other.length);
  // 13 audio sources: right, middle, left, then page 2.
  const audio = layoutSources(kinds(new Array(13).fill('audio')));
  assert.deepEqual([audio[0], audio[4], audio[8], audio[12]], [
    { page: 1, row: 1, column: 3 }, { page: 1, row: 1, column: 2 }, { page: 1, row: 1, column: 1 }, { page: 2, row: 1, column: 3 },
  ]);
  const zones = layoutZones(14);
  assert.deepEqual([zones[0], zones[2], zones[3], zones[11], zones[12]], [
    { page: 1, row: 4, column: 1 }, { page: 1, row: 4, column: 3 }, { page: 1, row: 3, column: 1 }, { page: 1, row: 1, column: 3 }, { page: 2, row: 4, column: 1 },
  ]);
});

test('errors in the design are collected in CompileError.issues', { skip: skipRefs }, async () => {
  const base = read(REF_DEFAULT);
  // A Beo6 design cannot be compiled with the Beo5 base file (and vice versa), and an unknown model is rejected.
  const beo6 = createDesign();
  beo6.remote.model = 'beo6';
  await assert.rejects(compileDesign(beo6, base, options), (e) => e instanceof CompileError && /base file cannot be read|different remote/.test(e.message));
  await assert.rejects(compileDesign(createDesign(), await loadBase('beo6'), options), (e) => e instanceof CompileError && /different remote/.test(e.message));
  const beo7 = createDesign();
  beo7.remote.model = 'beo7';
  await assert.rejects(compileDesign(beo7, base, options), (e) => e instanceof CompileError && /Unknown remote model "beo7"/.test(e.message));

  await assert.rejects(compileDesign(createDesign(), null, options), /base file is missing/);
  await assert.rejects(compileDesign(createDesign(), new Uint8Array(300), options), /base file cannot be read/);
  await assert.rejects(compileDesign({}, base, options), CompileError);

  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'FLYV')];
  const b = createButton('Button');
  b.color = 'rød';
  b.events = { short: [beo('LOFT', 'TV'), { type: 'rc5', carrierHz: 36000, address: 99, command: 1, gap: 1 }], double: [] };
  tv.buttons.push(b);
  tv.hardKeys = { Wheel: { short: [] } };
  zone.sources.push(tv);
  design.zones.push(zone);
  await assert.rejects(compileDesign(design, base, options), (e) => {
    assert.ok(e instanceof CompileError);
    assert.equal(e.issues.length, 6);
    const all = e.issues.join('\n');
    assert.match(all, /Zone "Living room" › source "TV" › selecting the source, code 1: Unknown B&O command "FLYV"\./);
    assert.match(all, /button "Button", code 1: Unknown B&O address "LOFT"\./);
    assert.match(all, /RC5 address \(99\)/);
    assert.match(all, /unknown event "double"/);
    assert.match(all, /colour "rød"/);
    assert.match(all, /unknown key "Wheel"/);
    assert.match(e.message, /6 problems/);
    return true;
  });

  // Without a code table the name is still mentioned.
  tv.select = [beo('TV', 'TV')];
  tv.buttons.length = 0;
  tv.hardKeys = {};
  await assert.rejects(compileDesign(design, base, {}), (e) => e instanceof CompileError && /Unknown B&O address "TV"/.test(e.message));
});

test('submenus two levels deep are rejected', { skip: skipRefs }, async () => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  const a = createButton('A');
  const b = createButton('B');
  const cc = createButton('C');
  b.children = [cc];
  a.children = [b];
  tv.buttons.push(a);
  zone.sources.push(tv);
  design.zones.push(zone);
  await assert.rejects(compileDesign(design, read(REF_DEFAULT), options), /at most one level/);
});

test('identical codes are shared, and macros keep their order', { skip: skipRefs }, async () => {
  const design = createDesign();
  const zone = createZone('Living room');
  const tv = createSource('TV', 'video');
  const nec = { type: 'nec', carrierHz: 38000, mark: 560, space0: 560, space1: 1690, preMark: 9000, preSpace: 4500, bits: '10100101', gap: 40000, repeat: 'nec-repeat' };
  for (const label of ['A', 'B']) {
    const b = createButton(label);
    b.events = { short: [nec, { type: 'pause', ms: 250 }, { ...nec, bits: '11110000' }] };
    tv.buttons.push(b);
  }
  zone.sources.push(tv);
  design.zones.push(zone);
  const out = await compileDesign(design, read(REF_DEFAULT), options);
  assert.equal(out.stats.codes, 167 + 3);
  const c = parseConfig(out.bytes);
  const [a, b] = ['A', 'B'].map((label) => c.buttons.find((x) => c.strings[x.caption] === label));
  assert.deepEqual(a.ir, b.ir);
  assert.deepEqual(a.ir.map((x) => c.codes[x.code].protocol), [PROTOCOL.NEC, PROTOCOL.DELAY, PROTOCOL.NEC]);
  assert.deepEqual(a.ir.map((x) => x.event), [0, 0, 0]);
});

test('constants and loadBase', async () => {
  assert.deepEqual(IMAGE_SLOTS.buttonLogo, { width: 92, height: 21 });
  assert.deepEqual(IMAGE_SLOTS.buttonIcon, { width: 15, height: 15 });
  assert.deepEqual(IMAGE_SLOTS.cell, { width: 107, height: 50 });
  assert.equal(SCREEN_GRID.rows * SCREEN_GRID.columns, 12);
  // The contract (model.js) and the compiler must agree on the grid.
  assert.equal(GRID.rows, SCREEN_GRID.rows);
  assert.equal(GRID.columns, SCREEN_GRID.columns);
  // The Beo5 base file is in the source code and needs no page to fetch from.
  const base = await loadBase();
  assert.equal(base.length, 55448);
  assert.equal(validateConfig(base).ok, true);
  // The Beo6 base file is in the source code too.
  const base6 = await loadBase('beo6');
  assert.equal(base6.length, 292692);
  assert.equal(validateConfig(base6).ok, true);
  // Other models are fetched from data/, which does not exist in Node.
  assert.equal(await loadBase('beo7'), null);
});
