// File types, .ctx packages, images and the report - and B&O's own bundled XML files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { compileDesign, validateConfig, loadBase } from '../../js/cfg/index.js';
import { assertDesign, allCodes } from '../../js/design/model.js';
import {
  importFile, detectFileType, ImportError, parseXml, XmlError, readZip, readCtx, encodePng, assetFromImageBytes,
} from '../../js/import/index.js';
import {
  WORK, TOOL_DIR, FULL_TABLE, read, skipWork, skipTool, companionImages, decodeAsset, decodePng, makeZip,
} from './helpers.mjs';

const utf8 = (text) => new TextEncoder().encode(text);

/** A small configuration, as the tool would save it. */
const xmlConfig = (zones, resource = '') => `<?xml version="1.0" encoding="utf-8" ?>
<root stLanguageUser="en" stVersion="2.7">
  <resource>${resource}</resource>
  <zones stName="zones" stCaption="Zones">
${zones}
  </zones>
  <restoreData />
</root>`;

const SIMPLE = xmlConfig(`
    <zone stName="zones\\Stue" stCaption="Stue" nPage="1" nRowFinal="4" nColumnFinal="0">
      <source stName="zones\\Stue\\TV" stCaption="TV" stSourceType="video" stIR="F0:TV:TV" nPage="1" nRowFinal="1" nColumnFinal="0">
        <source_item stName="zones\\Stue\\TV\\Menu" stCaption="Menu" stIR="F0:TV:MENU" stLeave="Rel 1" stImage="logo" nImagePosition="1" nPage="1" nRowFinal="1" nColumnFinal="0" />
        <source_item stName="zones\\Stue\\TV\\Tekst" stCaption="Tekst &amp;amp; mere" stIR="F0:TV:TEXT" stLeave="rel 1" stTextColor="255:128:0" nPage="2" nRowFinal="3" nColumnFinal="2" />
        <hardKey stName="zones\\Stue\\TV\\Up" stLeave="Rel 1" stIR="1" stShortPressCommand="STEP_UP" />
      </source>
    </zone>`, '<image stName="logo" stFile="Images\\Logos\\Mit Logo.BMP" />');

/** 2×2 BMP, 24-bit: red, green / blue, white (top row first). */
function tinyBmp() {
  const b = Buffer.alloc(54 + 16);
  b.write('BM', 0, 'latin1');
  b.writeUInt32LE(b.length, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(2, 18);
  b.writeInt32LE(2, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  // bottom row first: blue, white
  b.set([255, 0, 0, 255, 255, 255, 0, 0], 54);
  // top row: red, green
  b.set([0, 0, 255, 0, 255, 0, 0, 0], 62);
  return new Uint8Array(b);
}

test('the file type is decided by the content, not the name', { skip: skipWork }, () => {
  assert.equal(detectFileType(read(path.join(WORK, 'ref_beo5_irtest.bin'))), 'bin');
  assert.equal(detectFileType(read(path.join(WORK, 'irtest.xml'))), 'xml');
});

test('file types outside vendor/: XML with and without BOM, UTF-16, ZIP, design JSON, unknown', () => {
  assert.equal(detectFileType(utf8(SIMPLE)), 'xml');
  assert.equal(detectFileType(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(SIMPLE)])), 'xml');
  const utf16 = new Uint8Array(2 + SIMPLE.length * 2);
  utf16.set([0xff, 0xfe]);
  for (let i = 0; i < SIMPLE.length; i += 1) new DataView(utf16.buffer).setUint16(2 + 2 * i, SIMPLE.charCodeAt(i), true);
  assert.equal(detectFileType(utf16), 'xml');
  assert.equal(detectFileType(makeZip([{ name: 'a.xml', bytes: utf8(SIMPLE) }])), 'zip');
  assert.equal(detectFileType(utf8('{"format":"beo-design","version":1}')), 'design');
  assert.equal(detectFileType(utf8('hej')), 'unknown');
  assert.equal(detectFileType(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])), 'ole');
});

test('errors are reported as ImportError with a message for the user', async () => {
  await assert.rejects(importFile(utf8('hej med dig')), ImportError);
  await assert.rejects(importFile(utf8('{"format":"beo-design","version":1,"zones":[]}')), ImportError);
  await assert.rejects(importFile(utf8('<root><zones><zone></root>')), ImportError);
  await assert.rejects(importFile(utf8('<root stVersion="1.0"><resource/><channel stName="TV"/></root>')), ImportError);
  await assert.rejects(importFile(utf8('<html><body/></html>')), ImportError);
  const broken = new Uint8Array(200);
  broken.set(utf8('Beo5Cfg'), 8);
  await assert.rejects(importFile(broken), ImportError);
  await assert.rejects(importFile(makeZip([{ name: 'readme.txt', bytes: utf8('x') }])), ImportError);
});

test('the XML reader: entities, comments, CDATA and errors with line number', () => {
  const root = parseXml('\uFEFF<?xml version="1.0"?><!-- k --><a x="1 &amp; 2" y=\'&#229;&#x41;\'><b/><![CDATA[<rå>]]><c>t</c></a>');
  assert.equal(root.name, 'a');
  assert.deepEqual(root.attrs, { x: '1 & 2', y: 'åA' });
  assert.deepEqual(root.children.map((c) => c.name), ['b', 'c']);
  assert.equal(root.text, '<rå>');
  assert.throws(() => parseXml('<a>\n<b>\n</a>'), XmlError);
  assert.throws(() => parseXml(''), XmlError);
});

test('XML: zones, sources, buttons, colour, pages, follow-source key and missing image', async () => {
  const { design, report, type } = await importFile(utf8(SIMPLE), { fileName: 'C:\\x\\Min stue.xml', beoTable: FULL_TABLE });
  assert.equal(type, 'xml');
  assertDesign(design);
  assert.equal(design.name, 'Min stue');
  const source = design.zones[0].sources[0];
  assert.equal(design.zones[0].name, 'Stue');
  assert.deepEqual([source.name, source.kind], ['TV', 'video']);
  assert.deepEqual(source.select, [{ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'TV' }]);
  const [menu, textButton] = source.buttons;
  assert.equal(menu.position, undefined); // first slot: follows from the order
  assert.deepEqual(textButton.position, { page: 2, row: 3, column: 3 });
  assert.equal(textButton.color, '#ff8000');
  assert.equal(textButton.label, 'Tekst & mere'); // the tool decodes entities twice
  assert.deepEqual(source.hardKeys.Up, { short: [{ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'STEP_UP', follow: 1 }] });
  // The image was not supplied: the button has no image, and the name is in the report.
  assert.equal(menu.imageId, undefined);
  assert.deepEqual(report.missingImages, [{ name: 'logo', file: 'Images\\Logos\\Mit Logo.BMP', usedBy: ['Stue › TV › Menu'] }]);
  assert.equal(report.items.filter((i) => i.kind === 'image-missing').length, 1);
  assert.deepEqual(report.counts, { zones: 1, sources: 1, buttons: 2, keys: 1, codes: 4, images: 0 });
  const out = await compileDesign(design, await loadBase('beo5'), { beoTable: FULL_TABLE });
  assert.equal(validateConfig(out.bytes).ok, true);
});

test('XML: image files chosen together with the XML file are used (the name is compared without folder and case-insensitively)', async () => {
  const { design, report } = await importFile(utf8(SIMPLE), { companions: [{ name: 'mit logo.bmp', bytes: tinyBmp() }], beoTable: FULL_TABLE });
  assert.deepEqual(report.missingImages, []);
  const menu = design.zones[0].sources[0].buttons[0];
  const asset = design.images[menu.imageId];
  assert.deepEqual([asset.name, asset.width, asset.height], ['logo', 2, 2]);
  assert.equal(menu.imagePosition, 'left');
  assert.match(asset.dataUrl, /^data:image\/png;base64,/);
  const decoded = await decodeAsset(asset);
  assert.deepEqual(Array.from(decoded.rgba), [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
});

test('the PNG encoder: RGB and RGBA can be read by an independent decoder', async () => {
  const rgba = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 128, 13, 14, 15, 0, 16, 17, 18, 255]);
  assert.deepEqual(Array.from(decodePng(await encodePng({ width: 3, height: 2, rgba })).rgba), Array.from(rgba));
  const opaque = rgba.map((v, i) => (i % 4 === 3 ? 255 : v));
  assert.deepEqual(Array.from(decodePng(await encodePng({ width: 2, height: 3, rgba: opaque })).rgba), Array.from(opaque));
  // PNG in gives the same PNG out; unknown formats are rejected with a message.
  const png = await encodePng({ width: 3, height: 2, rgba });
  const asset = await assetFromImageBytes(png, { id: 'x', name: 'x' });
  assert.deepEqual([asset.width, asset.height], [3, 2]);
  await assert.rejects(assetFromImageBytes(new Uint8Array(100), { id: 'x', name: 'x' }));
});

// --- .ctx ----------------------------------------------------------------------

const METADATA = `<?xml version="1.0" encoding="utf-8"?>
<CtxFileProperties xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <ReleaseType>Customized</ReleaseType>
  <Version>2.7</Version>
  <Type>Configuration</Type>
  <Description>Stuen hos os</Description>
  <CreatedBy>Save</CreatedBy>
</CtxFileProperties>`;

/** A package as ImportExportBL.Export makes it: paths with "\", lower case in the image path. */
const ctxFiles = (type = 'Configuration') => [
  { name: 'images\\logos\\custom\\mit logo.bmp', bytes: tinyBmp() },
  { name: 'Clients\\12345\\Stue.xml', bytes: utf8(SIMPLE) },
  { name: 'metadata.mtx', bytes: utf8(METADATA.replace('Configuration', type)) },
  { name: 'Cl.xml', bytes: utf8('<root><Client><BEO5ID>12345</BEO5ID><Comment>x</Comment></Client></root>') },
];

test('.ctx: ZIP with configuration, images and metadata.mtx', async () => {
  for (const method of [8, 0]) {
    const bytes = makeZip(ctxFiles(), { method });
    assert.deepEqual(readZip(bytes).map((e) => e.name), ['images/logos/custom/mit logo.bmp', 'Clients/12345/Stue.xml', 'metadata.mtx', 'Cl.xml']);
    const ctx = await readCtx(bytes);
    assert.deepEqual(ctx.metadata, { type: 'Configuration', typeText: ctx.metadata.typeText, version: '2.7', description: 'Stuen hos os', createdBy: 'Save', releaseType: 'Customized' });
    assert.deepEqual([...ctx.files.keys()], ['mit logo.bmp']);
    assert.deepEqual(ctx.xmlFiles.map((x) => x.name), ['Clients/12345/Stue.xml']);

    const { design, report, type } = await importFile(bytes, { fileName: 'Eksport.ctx', beoTable: FULL_TABLE });
    assert.equal(type, 'ctx');
    assert.equal(report.source.type, 'ctx');
    assert.equal(design.name, 'Eksport');
    // The image in the package is included in the design.
    assert.deepEqual(report.missingImages, []);
    assert.equal(Object.keys(design.images).length, 1);
    assert.equal(report.counts.images, 1);
    assert.ok(report.items.some((i) => i.kind === 'general' && i.text.includes('Stuen hos os')));
  }
});

test('.ctx: a template package without a configuration is rejected with the package type', async () => {
  const files = [{ name: 'metadata.mtx', bytes: utf8(METADATA.replace('Configuration', 'Logo_template')) }, { name: 'Logos\\x.xml', bytes: utf8('<root stVersion="1.0"><resource/><channel stName="TV"/></root>') }];
  await assert.rejects(importFile(makeZip(files)), ImportError);
});

test('.ctx: damaged archive', async () => {
  const bytes = makeZip(ctxFiles());
  await assert.rejects(importFile(bytes.slice(0, bytes.length - 30)), ImportError);
});

// --- What the model cannot express -------------------------------------------

test('everything the model cannot express is in the report for the element it concerns', async () => {
  const xml = xmlConfig(`
    <hardKey stName="zones\\Up" stLeave="Rel 1" stIR="F0:TV:STEP_UP" />
    <zone stName="zones\\Stue" stCaption="Stue" stMenuCaption="STUEN" nPage="1" nRowFinal="1" nColumnFinal="2">
      <scene stName="zones\\Stue\\Scene" stCaption="Scene">
        <source_item stName="zones\\Stue\\Scene\\Film" stCaption="Film" stIR="F0:TV:TV" />
      </scene>
      <product stName="zones\\Stue\\BV" stCaption="BeoVision" stProductType="video" stOption="1">
        <options stName="x" />
        <source stName="zones\\Stue\\BV\\TV" stCaption="TV" stSourceType="video" stIR="F0:TV:TV" nPage="1" nRowFinal="3" nColumnFinal="1">
          <source_item stName="a\\Skjult" stCaption="Skjult" nHidden="1" stIR="F0:TV:MENU" nPage="1" nRowFinal="1" nColumnFinal="0" />
          <source_item stName="a\\Variant" stCaption="Variant" nNoDisplay="1" stIR="F0:TV:MENU" />
          <source_item stName="a\\Ude" stCaption="Ude" stIR="F0:TV:MENU" stLeave="BACK 2" stHiddenId="gruppe" nPage="1" nRowFinal="5" nColumnFinal="0" />
          <source_item stName="a\\Kanal" stCaption="DR1" stIR="2" nChannelNumber="07" stLeave="Rel 1" nPage="1" nRowFinal="1" nColumnFinal="1" />
          <source_item stName="a\\Tid" stCaption="Tid" stIR="F0:TV:GOTO" stIR2="F0:TV:CIFFER_0" stIRDelay="PANEL_OFF" stIRDelayTimer="24000" stLeave="Rel 1" nPage="1" nRowFinal="2" nColumnFinal="0" />
          <source_item stName="a\\F20" stCaption="F20" stIR="F20:IRA1:1:0:U_1:TV+F0:TV:TV" stLeave="Rel 1" nPage="1" nRowFinal="2" nColumnFinal="1" />
          <source_item stName="a\\Menu" stCaption="Menu..." stMenuCaption="Menu" nPage="1" nRowFinal="3" nColumnFinal="0">
            <source_subItem stName="a\\Menu\\Dyb" stCaption="Dyb" nPage="1" nRowFinal="1" nColumnFinal="0">
              <source_subSubItem stName="a\\Menu\\Dyb\\Bund" stCaption="Bund" stIR="F0:TV:TEXT" stLeave="Rel 1" nPage="1" nRowFinal="1" nColumnFinal="0" />
            </source_subItem>
            <source stName="a\\Menu\\Radio" stCaption="Radio" stSourceType="audio" stIR="F0:RADIO:RADIO" nPage="1" nRowFinal="2" nColumnFinal="0">
              <source_item stName="a\\Menu\\Radio\\P1" stCaption="P1" stIR="F0:RADIO:CIFFER_1" />
            </source>
            <hardKey stName="a\\Menu\\Ok" stLeave="Rel 1" stIR="F0:TV:MENU" />
          </source_item>
          <hardKey stName="a\\Back" stLeave="Rel 1" stIR="F0:TV:EXIT" stIRLong="F0:TV:STANDBY" />
          <hardKey stName="a\\StandBy" stLeave="Rel 1" stIR="F0:TV:STANDBY" />
          <hardKey stName="a\\UPBack" stButtonType="softKey" stLeave="Back 3" />
        </source>
      </product>
      <source_item stName="zones\\Stue\\Lys" stCaption="Lys" stIR="F0:LIGHT:LIGHT" nPage="1" nRowFinal="2" nColumnFinal="0" />
    </zone>`);
  const { design, report } = await importFile(utf8(xml), { beoTable: FULL_TABLE, baseBytes: await loadBase('beo5') });
  assertDesign(design);
  const kindsAt = (...path) => report.at(path).map((i) => `${i.level}:${i.kind}`).sort();
  const has = (kind, ...path) => assert.ok(report.at(path, kind).length > 0, `missing ${kind} for ${path.join(' › ')}\n${report.toText()}`);

  has('menu-caption', 'Stue');
  has('position', 'Stue'); // the zone is not where the model places it
  has('scene', 'Stue', 'Scene');
  has('product', 'Stue');
  has('unknown-element', 'Stue', 'BeoVision');
  has('position', 'Stue', 'TV');
  has('hidden', 'Stue', 'TV', 'Skjult');
  has('no-display', 'Stue', 'TV', 'Variant');
  has('position', 'Stue', 'TV', 'Ude'); // row 5 does not exist in the grid
  has('leave', 'Stue', 'TV', 'Ude');
  has('attributes', 'Stue', 'TV', 'Ude'); // hide group
  has('channel', 'Stue', 'TV', 'DR1');
  has('event', 'Stue', 'TV', 'Tid'); // stIR2 and stIRDelay
  assert.equal(report.at(['Stue', 'TV', 'Tid'], 'event').length, 2);
  has('code-unsupported', 'Stue', 'TV', 'F20');
  has('menu-caption', 'Stue', 'TV', 'Menu...');
  has('deep-menu', 'Stue', 'TV', 'Menu...', 'Dyb');
  has('nested-source', 'Stue', 'TV', 'Menu...', 'Radio');
  has('submenu-keys', 'Stue', 'TV', 'Menu...');
  has('soft-key', 'Stue', 'TV');
  has('zone-item', 'Stue', 'Lys');
  assert.ok(report.items.some((i) => i.kind === 'long-press'), 'long press without nActionOnKeyRelease');
  assert.ok(report.items.some((i) => i.kind === 'leave' && i.path.length === 3 && i.text.includes('Standby')), 'Standby with "Rel 1"');
  assert.ok(report.items.some((i) => i.path.length === 0 && (i.kind === 'zone-key' || i.kind === 'base-keys')), 'the zone list key');
  assert.deepEqual(kindsAt('Stue', 'TV', 'Skjult'), ['dropped:hidden']);

  // What was included:
  const [tv, light] = design.zones[0].sources;
  assert.deepEqual(tv.buttons.map((b) => b.label), ['Ude', 'DR1', 'Tid', 'F20', 'Menu...']);
  const byLabel = Object.fromEntries(tv.buttons.map((b) => [b.label, b]));
  // Channel 07: the digits as a macro that follows the source.
  assert.deepEqual(byLabel.DR1.events.short.map((c) => [c.command, c.follow]), [['CIFFER_0', 2], ['CIFFER_7', 2]]);
  assert.deepEqual(byLabel.Tid.events, { short: [{ type: 'beo', format: 'F0', link: false, address: 'TV', command: 'GOTO' }] });
  assert.equal(byLabel.F20.events.short.length, 1); // the F20 code is dropped, the rest of the macro is kept
  // The third level is lifted into the submenu, and the source in the menu is a button.
  assert.deepEqual(byLabel['Menu...'].children.map((b) => b.label), ['Dyb', 'Bund', 'Radio']);
  assert.equal(byLabel['Menu...'].children[2].children, undefined);
  assert.deepEqual(Object.keys(tv.hardKeys), ['Back', 'StandBy']);
  assert.deepEqual([light.name, light.kind, light.select.length, light.buttons.length], ['Lys', 'other', 1, 0]);

  // With hidden items included:
  const withHidden = await importFile(utf8(xml), { beoTable: FULL_TABLE, hidden: 'include' });
  assert.ok(withHidden.design.zones[0].sources[0].buttons.some((b) => b.label === 'Skjult'));
  assert.deepEqual(withHidden.report.at(['Stue', 'TV', 'Skjult']).map((i) => `${i.level}:${i.kind}`), ['approx:hidden']);

  // The result can be built.
  const out = await compileDesign(design, await loadBase('beo5'), { beoTable: FULL_TABLE });
  assert.equal(validateConfig(out.bytes).ok, true);
  // The report can be shown: groups with a title, dropped before approximated before info.
  const groups = report.groups();
  assert.ok(groups.every((g) => g.title && g.items.length > 0));
  assert.deepEqual([...new Set(groups.map((g) => g.level))], ['dropped', 'approx', 'info']);
});

// --- B&O's own bundled XML files -----------------------------------------------

test('B&O\'s ConfigurationDefault.xml (the "Standard" zone): is imported, can be built, and the rest is in the report', { skip: skipTool }, async (t) => {
  const base = await loadBase('beo5');
  for (const hidden of ['skip', 'include']) {
    const { design, report } = await importFile(read(path.join(TOOL_DIR, 'ConfigurationDefault.xml')), { fileName: 'ConfigurationDefault.xml', beoTable: FULL_TABLE, baseBytes: base, hidden });
    assertDesign(design);
    const totals = report.totals();
    t.diagnostic(`hidden ${hidden === 'skip' ? 'dropped' : 'included'}: ${JSON.stringify(report.counts)}; dropped ${totals.dropped}, approximated ${totals.approx}, info ${totals.info}`);
    for (const g of report.groups()) t.diagnostic(`  ${g.level} · ${g.title}: ${g.items.length}`);
    assert.equal(design.zones.length, 1);
    assert.equal(design.zones[0].name, 'Standard');
    assert.ok(design.zones[0].sources.length >= 4);
    assert.ok([...allCodes(design)].length > 50);
    const kinds = new Set(report.items.map((i) => i.kind));
    for (const kind of ['scene', 'product', 'hidden', 'no-display', 'event', 'nested-source', 'menu-caption', 'unknown-element']) assert.ok(kinds.has(kind), `missing ${kind}`);
    const out = await compileDesign(design, base, { beoTable: FULL_TABLE });
    assert.equal(validateConfig(out.bytes).ok, true);
  }
});

test('B&O\'s empty XMLFileDefault.xml gives an empty design without omissions', { skip: skipTool }, async () => {
  const { design, report } = await importFile(read(path.join(TOOL_DIR, 'XMLFileDefault.xml')), { beoTable: FULL_TABLE, baseBytes: await loadBase('beo5') });
  assert.equal(design.zones.length, 0);
  assert.deepEqual(report.totals(), { approx: 0, dropped: 0, info: 1 });
});

test('B&O\'s auxiliary files (History, Favorites, templates) are rejected as "not a configuration"', { skip: skipTool }, async (t) => {
  const files = ['History/History.xml', 'History/History684.xml', 'Favorites/favoritesButtons.xml', 'Favorites/favoritesProfiles.xml', 'DefaultButton.xml', 'DefaultChannel.xml', 'Toolbox.xml']
    .map((f) => path.join(TOOL_DIR, f)).filter((f) => existsSync(f));
  for (const file of files) await assert.rejects(importFile(read(file), { fileName: file }), ImportError, file);
  t.diagnostic(`${files.length} files rejected`);
});

test('every third-party code in B&O\'s "Home Automation" files can be read', { skip: skipTool }, async (t) => {
  const dir = path.join(TOOL_DIR, 'ThirdParties', 'Home Automation');
  if (!existsSync(dir)) return t.skip('the folder does not exist');
  const { codeFromText, thirdPartyProtocol } = await import('../../js/import/index.js');
  const seen = { NEC: 0, BITSTREAM: 0, RC5: 0, RAW: 0 };
  const failed = [];
  let exact = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.xml'))) {
    const text = readFileSync(path.join(dir, file), 'utf8');
    for (const m of text.matchAll(/="([^"]*#[^"]*)"/g)) {
      const value = m[1].replaceAll('&amp;', '&');
      for (const part of value.split('+')) {
        const protocol = thirdPartyProtocol(part.trim());
        if (!protocol || !part.includes('=')) continue;
        seen[protocol] += 1;
        const r = codeFromText(part.trim());
        if (!r.code) failed.push(`${file}: ${r.dropped}`);
        else if (r.notes.length === 0) exact += 1;
      }
    }
  }
  const total = Object.values(seen).reduce((a, b) => a + b, 0);
  t.diagnostic(`${total} codes: ${JSON.stringify(seen)}; ${exact} without notes, ${total - exact - failed.length} with notes, ${failed.length} could not be read`);
  for (const f of failed.slice(0, 10)) t.diagnostic(`  ${f}`);
  assert.ok(total > 500);
  assert.ok(failed.length <= total * 0.02, `${failed.length} of ${total} could not be read`);
});
