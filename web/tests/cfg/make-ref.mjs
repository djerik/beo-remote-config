// Makes extra reference files with B&O's own serializer from designs that the
// design model can express in full. The test in refcompare.test.mjs requires
// compileDesign to produce exactly the same file.
//
//   node web/tests/cfg/make-ref.mjs
//
// The design (modelDesign) is translated here into the XML B&O's tool would save
// for the same content, and analysis/cfg_refrun.py serializes it. Only B&O's
// serializer library is run (no USB, no network). The working files go in
// vendor/work/cfg, which is outside git:
//   vendor/work/cfg/<name>.xml                 (modeltest, pagetest, imagetest, keytest, digitstest, botest)
//   vendor/work/cfg/ref_beo5_<name>.bin
//   vendor/work/cfg/tool/Images/ref-<name>-<image>.bmp   (the design's images as 24-bit BMP)

// The captions and names in the designs below are test data baked into the
// reference files: changing them requires regenerating the references.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { layoutButtons, layoutSources, layoutZones, SCREEN_GRID, parseConfig } from '../../js/cfg/index.js';
import { BEO_TABLE as SOURCES_BEO } from '../../js/sources/beo.js';
import { boItems, buildBoProductSources, buildBoSource } from '../../js/editor/bo-source.js';
import { ROOT, BEO_TABLE as SMALL_BEO_TABLE, T9_CYRILLIC_FONT } from './helpers.mjs';

/** The full B&O table (names as in B&O's Commands.txt), for designs built by the "B&O source" guide. */
const FULL_BEO_TABLE = SOURCES_BEO.table;
/** For checking names in the XML: the large table contains the small one. */
const BEO_TABLE = FULL_BEO_TABLE;
for (const part of ['addresses', 'commands']) {
  for (const [name, value] of Object.entries(SMALL_BEO_TABLE[part])) {
    if (FULL_BEO_TABLE[part][name] !== value) throw new Error(`the test table and js/sources/beo.js disagree about ${name}`);
  }
}

const WORK = path.join(ROOT, 'vendor', 'work', 'cfg');
const TOOL = path.join(WORK, 'tool');
const XML_TEMPLATE = path.join(TOOL, 'XMLFileDefault.xml');

const beo = (address, command, extra = {}) => ({ type: 'beo', format: 'F0', link: false, address, command, ...extra });
const nec = (bits, extra = {}) => ({
  type: 'nec', carrierHz: 38000, mark: 560, space0: 565, space1: 1690, preMark: 9000, preSpace: 4500, bits, gap: 40000, ...extra,
});

/** A design that uses everything the model can express (without images). */
export function modelDesign() {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const button = (label, events, extra = {}) => ({ id: id('b'), label, events, ...extra });

  const tv = {
    id: id('s'), name: 'TV', kind: 'video', select: [beo('TV', 'TV')],
    buttons: [
      button('Menu', { short: [beo('TV', 'CIFFER_1')], hold: [beo('TV', 'STEP_UP')], long: [beo('TV', 'CIFFER_2')] }, { color: '#ff8000' }),
      button('NEC', { short: [nec('10100101010110101111000000001111')] }),
      button('NEC gentag', { short: [nec('1010010101011010000011110000', { repeat: 'nec-repeat' })] }),
      button('RC5', { short: [{ type: 'rc5', carrierHz: 36000, address: 5, command: 53, gap: 89000 }] }),
      button('RC5 udvidet', { short: [{ type: 'rc5', carrierHz: 36000, address: 20, command: 100, gap: 89000 }] }),
      button('RAW', { short: [{ type: 'raw', carrierHz: 40000, timings: [2400, 600, 1200, 600, 600, 600, 1200], gap: 25000 }] }),
      button('RAW gentag', { short: [{ type: 'raw', carrierHz: 38000, timings: [900, 450, 900], repeatTimings: [900, 450, 900], gap: 30000 }] }),
      button('RAW andet', { short: [{ type: 'raw', carrierHz: 38000, timings: [500, 500, 1000, 500], repeatTimings: [9000, 2250, 560], gap: 30000 }] }),
      button('Makro', { short: [beo('TV', 'TV'), { type: 'pause', ms: 250 }, beo('TV', 'CIFFER_2'), beo('RADIO', 'CD', { link: true })] }, { position: { page: 1, row: 4, column: 3 } }),
      button('Sluk alt', { short: [beo('TV', 'STANDBY')] }),
      button('Mere…', {}, {
        children: [
          button('Lys 3', { short: [{ type: 'beo', format: 'F1', link: false, address: 'LIGHT', unit: 3, command: 'LIGHT' }] }),
          button('Ud', { short: [beo('TV', 'EXIT')] }, { position: { page: 1, row: 4, column: 2 } }),
        ],
      }),
    ],
    hardKeys: {
      Up: { short: [beo('TV', 'STEP_UP')], hold: [beo('TV', 'STEP_UP')] },
      Back: { short: [beo('TV', 'EXIT')], long: [beo('TV', 'STANDBY')] },
    },
  };
  const radio = {
    id: id('s'), name: 'Radio æøå', kind: 'audio', select: [beo('RADIO', 'CD'), beo('RADIO', 'CIFFER_1')],
    buttons: Array.from({ length: 26 }, (_, i) => button(`P${i + 1}`, { short: [beo('RADIO', 'CIFFER_1'), beo('RADIO', i % 2 ? 'CIFFER_2' : 'CD')] })),
    hardKeys: { Ok: { short: [beo('RADIO', 'CD')] } },
  };
  const lights = {
    id: id('s'), name: 'Lys', kind: 'other', select: [], buttons: [button('Tænd', { short: [beo('LIGHT', 'LIGHT')] })],
    // The NEC key is on a source without a submenu: B&O's tool does not share codes with lists
    // (NEC, RAW), so a repeated key would give two code records there and one in ours.
    hardKeys: { WheelLeftFast: { short: [nec('11110000')] } },
  };
  return {
    format: 'beo-design',
    version: 1,
    name: 'modeltest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [
      { id: id('z'), name: 'Stue', sources: [tv, radio, lights] },
      { id: id('z'), name: 'Køkken', sources: [] },
    ],
    images: {},
    modified: '2026-11-28T00:00:00.000Z',
  };
}

/** A design where the zone list, a zone's source list and a submenu all take more than one page. */
export function pageDesign() {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const source = (name, kind, buttons = []) => ({ id: id('s'), name, kind, select: [beo('TV', 'TV')], buttons, hardKeys: {} });
  const sub = {
    id: id('b'), label: 'Kanaler', events: { short: [beo('TV', 'CIFFER_1')] },
    children: Array.from({ length: 14 }, (_, i) => ({ id: id('b'), label: `Kanal ${i + 1}`, events: { short: [beo('TV', i % 2 ? 'CIFFER_1' : 'CIFFER_2')] } })),
  };
  const first = source('Kilde 1', 'video', [sub]);
  first.hardKeys = { Stop: { short: [beo('TV', 'EXIT')] } };
  const sources = [first, ...Array.from({ length: 13 }, (_, i) => source(`Kilde ${i + 2}`, i % 3 === 0 ? 'audio' : i % 3 === 1 ? 'other' : 'video'))];
  return {
    format: 'beo-design',
    version: 1,
    name: 'pagetest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [{ id: id('z'), name: 'Rum 1', sources }, ...Array.from({ length: 13 }, (_, i) => ({ id: id('z'), name: `Rum ${i + 2}`, sources: [] }))],
    images: {},
    modified: '2026-11-28T00:00:00.000Z',
  };
}

/**
 * Pixels for one of the test designs' images (ImageAsset with the extra field `pattern`).
 * Used both as decodeImage in the test and for the BMP file B&O's serializer reads.
 * The widths are divisible by 4: otherwise B&O's tool counts padding bytes as pixels
 * (see encodeBmp, toolQuirks), and the files cannot match.
 */
export function fixtureImage(asset) {
  const { width, height, pattern } = asset;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let color;
      if (pattern === 'logo') {
        // Three colours in wide fields and a frame: long runs and a few changes.
        const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
        color = edge ? [255, 255, 255] : x < width / 3 ? [200, 0, 30] : x < (2 * width) / 3 ? [0, 0, 0] : [20, 60, 160];
      } else if (pattern === 'icon') {
        // Checkered middle in grey tones: many short runs ("absolute" blocks in RLE8).
        const inside = x >= 2 && x < width - 2 && y >= 2 && y < height - 2;
        const level = [255, 170, 85][(x + 2 * y) % 3];
        color = inside && (x + y) % 2 === 0 ? [level, level, level] : [0, 0, 0];
      } else {
        throw new Error(`unknown test pattern "${pattern}"`);
      }
      rgba.set([...color, 255], 4 * (y * width + x));
    }
  }
  return { width, height, rgba };
}

/**
 * The test images. On the Beo6 the image is stored rotated (the height becomes the BMP
 * file's width), so here the height must be divisible by 4 for the same reason as the width on the Beo5.
 */
const fixtureImages = (model = 'beo5') => (model === 'beo6'
  ? {
    logo: { id: 'logo', name: 'Logo', width: 92, height: 20, dataUrl: '', pattern: 'logo' },
    icon: { id: 'icon', name: 'Ikon', width: 15, height: 16, dataUrl: '', pattern: 'icon' },
  }
  : {
    logo: { id: 'logo', name: 'Logo', width: 92, height: 21, dataUrl: '', pattern: 'logo' },
    icon: { id: 'icon', name: 'Ikon', width: 16, height: 15, dataUrl: '', pattern: 'icon' },
  });

/** Images: image only, image left and right of the text, in a submenu and on pages. */
export function imageDesign(model = 'beo5') {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const button = (label, extra = {}) => ({ id: id('b'), label, events: { short: [beo('TV', 'CIFFER_1')] }, ...extra });
  const tv = {
    id: id('s'), name: 'TV', kind: 'video', imageId: 'logo', select: [beo('TV', 'TV')],
    buttons: [
      button('Venstre', { imageId: 'icon', imagePosition: 'left' }),
      button('Højre', { imageId: 'icon', imagePosition: 'right' }),
      button('Kun billede', { imageId: 'logo' }),
      button('Kun (angivet)', { imageId: 'icon', imagePosition: 'only' }),
      // Placement without an image: the bits are not set.
      button('Uden billede', { imagePosition: 'left' }),
      button('Farvet', { imageId: 'icon', imagePosition: 'right', color: '#ff8000' }),
      button('Mere', {
        imageId: 'icon',
        imagePosition: 'left',
        children: [button('Under højre', { imageId: 'logo', imagePosition: 'right' }), button('Under')],
      }),
      // Submenu on two pages: the page records inherit image and placement.
      button('Kanaler', {
        imageId: 'logo',
        imagePosition: 'right',
        children: Array.from({ length: 13 }, (_, i) => button(`Kanal ${i + 1}`, i === 12 ? { imageId: 'icon', imagePosition: 'left' } : {})),
      }),
    ],
    hardKeys: { Ok: { short: [beo('TV', 'TV')] } },
  };
  return {
    format: 'beo-design',
    version: 1,
    name: 'imagetest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [{ id: id('z'), name: 'Stue', sources: [tv] }],
    images: fixtureImages(model),
    modified: '2026-11-28T00:00:00.000Z',
  };
}

/** The zone's keys (zone.hardKeys), the source's own on top, and the keys repeated in submenus. */
export function keyDesign() {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const button = (label, extra = {}) => ({ id: id('b'), label, events: { short: [beo('TV', 'CIFFER_1')] }, ...extra });
  // Codes without lists (B&O and RC5), because B&O's tool does not share NEC and RAW codes;
  // sharing those is tested in compile.test.mjs.
  const volumeUp = { type: 'rc5', carrierHz: 36000, address: 16, command: 16, gap: 89000 };
  const volumeDown = { type: 'rc5', carrierHz: 36000, address: 16, command: 17, gap: 89000 };
  const zoneKeys = {
    WheelRight: { short: [volumeUp], hold: [volumeUp] },
    WheelLeft: { short: [volumeDown], hold: [volumeDown] },
    Ok: { short: [beo('TV', 'CIFFER_2')] },
    StandBy: { short: [beo('TV', 'STANDBY')] },
  };
  // Source with its own keys: Ok overrides the zone's, Up is the source's only.
  const tv = {
    id: id('s'), name: 'TV', kind: 'video', select: [beo('TV', 'TV')],
    buttons: [
      button('A'),
      button('Menu', { children: [button('M1'), button('M2', { events: { short: [beo('TV', 'EXIT')] } })] }),
      button('Liste', { children: Array.from({ length: 14 }, (_, i) => button(`L${i + 1}`)) }),
    ],
    hardKeys: {
      Up: { short: [beo('TV', 'STEP_UP')], hold: [beo('TV', 'STEP_UP')] },
      Ok: { short: [beo('TV', 'EXIT')], long: [beo('TV', 'STANDBY')] },
    },
  };
  // Source without its own keys and with two pages: the zone's keys on each page.
  const radio = {
    id: id('s'), name: 'Radio', kind: 'audio', select: [beo('RADIO', 'CD')],
    buttons: [...Array.from({ length: 13 }, (_, i) => button(`P${i + 1}`)), button('Under', { children: [button('U1')] })],
    hardKeys: {},
  };
  // Source that overrides all the zone's keys (one of them with an empty key).
  const lights = {
    id: id('s'), name: 'Lys', kind: 'other', select: [],
    buttons: [button('Tænd', { events: { short: [beo('LIGHT', 'LIGHT')] } })],
    hardKeys: {
      StandBy: {},
      WheelLeft: { short: [beo('LIGHT', 'CIFFER_1')] },
      WheelRight: { short: [beo('LIGHT', 'CIFFER_2')] },
      Ok: { short: [beo('LIGHT', 'LIGHT')] },
    },
  };
  // Two sources with identical content: B&O's tool shares identical records (the button "A",
  // which is also in TV, the submenu "Mere" and the key Stop), and so must the compiler.
  const twin = (name) => ({
    id: id('s'), name, kind: 'audio', select: [beo('RADIO', 'CD')],
    buttons: [button('A'), button('Mere', { children: [button('X')] })],
    hardKeys: { Stop: { short: [beo('RADIO', 'EXIT')] } },
  });
  return {
    format: 'beo-design',
    version: 1,
    name: 'keytest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [
      { id: id('z'), name: 'Stue', sources: [tv, radio, lights], hardKeys: zoneKeys },
      // Zone without its own keys.
      { id: id('z'), name: 'Køkken', sources: [twin('CD'), twin('N.Radio')] },
      // Zone with keys but without sources: the keys are not used.
      { id: id('z'), name: 'Bad', sources: [], hardKeys: { Play: { short: [beo('RADIO', 'CD')] } } },
    ],
    images: {},
    modified: '2026-11-28T00:00:00.000Z',
  };
}

/**
 * B&O sources as the "B&O source" guide builds them (js/editor/bo-source.js): selecting
 * the source with a fixed address, buttons that follow the active source (flags 1 and 2),
 * macros of those, link versions and LIGHT with its own keys. Shows that what the guide
 * makes is something B&O's own serializer can write, and that we write it identically.
 */
export function boDesign() {
  const all = (kind) => boItems(kind).map((item) => item.id);
  const livingRoom = [
    buildBoSource({ kind: 'TV', items: all('TV') }),
    buildBoSource({ kind: 'V.MEM' }),
    buildBoSource({ kind: 'DTV', receiver: 'audio' }),
    buildBoSource({ kind: 'CD', items: all('CD') }),
    buildBoSource({ kind: 'RADIO', receiver: 'video' }),
    buildBoSource({ kind: 'N.MUSIC' }),
    buildBoSource({ kind: 'A.AUX' }),
    buildBoSource({ kind: 'LIGHT' }),
    buildBoSource({ kind: 'CONTROL' }),
  ];
  const link = [
    buildBoSource({ kind: 'TV', link: true, name: 'Link TV' }),
    buildBoSource({ kind: 'V.MEM', link: true }),
    buildBoSource({ kind: 'CD', link: true, items: all('CD') }),
    buildBoSource({ kind: 'LIGHT', link: true }),
    ...buildBoProductSources({ product: 'BeoCenter 2' }),
  ];
  // The button captions follow the tool's language; here they get fixed names, so the
  // reference is the same whatever language the test runs in.
  let n = 0;
  const rename = (buttons) => buttons.forEach((b) => {
    b.label = `B${(n += 1)}`;
    rename(b.children || []);
  });
  for (const s of [...livingRoom, ...link]) rename(s.buttons);
  return {
    format: 'beo-design',
    version: 1,
    name: 'botest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [{ id: 'z1', name: 'Stue', sources: livingRoom }, { id: 'z2', name: 'Køkken', sources: link }],
    images: {},
    modified: '2026-11-29T00:00:00.000Z',
  };
}

/**
 * The source's own digit page, Standby with third-party codes and the zone's keys on
 * the zone's own screen. The codes are RC5 (without lists), because B&O's tool does
 * not share NEC and RAW codes.
 */
export function digitsDesign() {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const rc5 = (command, address = 8) => ({ type: 'rc5', carrierHz: 36000, address, command, gap: 89000 });
  const button = (label, command, extra = {}) => ({ id: id('b'), label, events: { short: [rc5(command)] }, ...extra });
  const KEYPAD = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 1], 5: [2, 2], 6: [2, 3], 7: [3, 1], 8: [3, 2], 9: [3, 3], 0: [4, 2] };
  const keypad = (page, base = 0) => ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => (
    button(d, base + Number(d), { position: { page, row: KEYPAD[d][0], column: KEYPAD[d][1] } })));
  const powerOff = rc5(12);

  // Keypad on the first page (the guide's default); two ordinary buttons fill the gaps in
  // the bottom row and come along on the digit page, the rest are on page 2. Own Standby.
  const box = {
    id: id('s'), name: 'Boks', kind: 'video', select: [rc5(63)],
    buttons: [...keypad(1), button('Guide', 20), button('Info', 21), ...Array.from({ length: 5 }, (_, i) => button(`F${i + 1}`, 30 + i)),
      button('Mere', 40, { children: [button('M1', 41)] })],
    hardKeys: { StandBy: { short: [powerOff], long: [powerOff, { type: 'pause', ms: 300 }, rc5(13)] }, Up: { short: [rc5(16)], hold: [rc5(16)] } },
  };
  // Keypad in a submenu (with two extra buttons in the keypad's empty places).
  const pad = keypad(1, 64);
  const player = {
    id: id('s'), name: 'Afspiller', kind: 'video', select: [],
    buttons: [button('Play', 50), { id: id('b'), label: 'Cifre', events: {}, children: [...pad, button('-/--', 60, { position: { page: 1, row: 4, column: 1 } }), button('Enter', 61, { position: { page: 1, row: 4, column: 3 } })] }],
    hardKeys: {},
  };
  // Keypad on page 2 ("on a page of its own after the other buttons"), nine digits.
  const tuner = {
    id: id('s'), name: 'Tuner', kind: 'audio', select: [rc5(62, 17)],
    buttons: [...keypad(2, 100).slice(0, 9), ...Array.from({ length: 3 }, (_, i) => button(`T${i + 1}`, 90 + i))],
    hardKeys: { StandBy: { short: [rc5(12, 17)] } },
  };
  // Not a keypad: digits with B&O codes (the remote's own digit page has those), and too few digits.
  const bo = {
    id: id('s'), name: 'B&O', kind: 'video', select: [beo('TV', 'TV')],
    buttons: [...['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => ({ id: id('b'), label: d, events: { short: [beo('TV', 'CIFFER_1')] } }))],
    hardKeys: {},
  };
  const few = {
    id: id('s'), name: 'Få', kind: 'other', select: [],
    buttons: ['1', '2', '3', '4', '5', '6', '7'].map((d) => button(d, 110 + Number(d))),
    hardKeys: {},
  };
  const volumeUp = rc5(16, 16);
  const volumeDown = rc5(17, 16);
  return {
    format: 'beo-design',
    version: 1,
    name: 'digitstest',
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [
      {
        id: id('z'), name: 'Stue', sources: [box, player, tuner, bo, few],
        hardKeys: { WheelRight: { short: [volumeUp], hold: [volumeUp] }, WheelLeft: { short: [volumeDown], hold: [volumeDown] }, StandBy: { short: [rc5(12, 16)] } },
      },
      // Zone with keys and so many sources that the source list takes two pages: the keys on each page.
      {
        id: id('z'), name: 'Mange', hardKeys: { WheelRight: { short: [volumeUp] }, Ok: { short: [beo('TV', 'CIFFER_2')] } },
        sources: Array.from({ length: 13 }, (_, i) => ({ id: id('s'), name: `K${i + 1}`, kind: 'video', select: [beo('TV', 'TV')], buttons: [], hardKeys: {} })),
      },
    ],
    images: {},
    modified: '2026-11-29T00:00:00.000Z',
  };
}

/**
 * Texts with characters outside the Beo6 base file's glyphs (U+007F-U+03FF): Cyrillic,
 * which B&O's tool takes from Fonts\font_t9_beofont_cyr.xml, and a character (★) that none
 * of the font files used by the reference run has; it is left out both by B&O and here.
 * Greek and Latin-1 are already in the base file.
 */
export function glyphDesign() {
  let n = 0;
  const id = (p) => `${p}${(n += 1)}`;
  const button = (label) => ({ id: id('b'), label, events: { short: [beo('TV', 'CIFFER_1')] } });
  return {
    format: 'beo-design',
    version: 1,
    name: 'glyphtest',
    remote: { model: 'beo6', hardwareRevision: null },
    zones: [{
      id: id('z'),
      name: 'Гостиная',
      sources: [{
        id: id('s'), name: 'Телевизор', kind: 'video', select: [beo('TV', 'TV')],
        buttons: [button('Привет'), button('Ёж ★'), button('Ωμέγα'), button('Smørrebrød')],
        hardKeys: {},
      }],
    }],
    images: {},
    modified: '2026-12-06T00:00:00.000Z',
  };
}

/**
 * The reference files this file makes: name, design and path to B&O's binary file.
 * `beoTable` is the B&O numbers the design is compiled with (default: the tests' small table).
 */
/** The same design for Beo6: the model is switched, and the name gets "6" appended (the name is part of the image names). */
const asBeo6 = (make) => () => {
  const design = make('beo6');
  design.remote = { ...design.remote, model: 'beo6' };
  design.name = `${design.name}6`;
  return design;
};

export const FIXTURES = Object.freeze([
  { name: 'modeltest', model: 'beo5', design: modelDesign, ref: path.join(WORK, 'ref_beo5_modeltest.bin') },
  { name: 'pagetest', model: 'beo5', design: pageDesign, ref: path.join(WORK, 'ref_beo5_pagetest.bin') },
  { name: 'imagetest', model: 'beo5', design: imageDesign, ref: path.join(WORK, 'ref_beo5_imagetest.bin') },
  { name: 'keytest', model: 'beo5', design: keyDesign, ref: path.join(WORK, 'ref_beo5_keytest.bin') },
  { name: 'digitstest', model: 'beo5', design: digitsDesign, ref: path.join(WORK, 'ref_beo5_digitstest.bin') },
  { name: 'botest', model: 'beo5', design: boDesign, ref: path.join(WORK, 'ref_beo5_botest.bin'), beoTable: FULL_BEO_TABLE },
  // Beo6 ("T9"): the same designs, serialized with B&O's T9 serializer (cfg_refrun.py --t9).
  { name: 'modeltest6', model: 'beo6', design: asBeo6(modelDesign), ref: path.join(WORK, 'ref_beo6_modeltest.bin') },
  { name: 'pagetest6', model: 'beo6', design: asBeo6(pageDesign), ref: path.join(WORK, 'ref_beo6_pagetest.bin') },
  { name: 'imagetest6', model: 'beo6', design: asBeo6(imageDesign), ref: path.join(WORK, 'ref_beo6_imagetest.bin') },
  { name: 'keytest6', model: 'beo6', design: asBeo6(keyDesign), ref: path.join(WORK, 'ref_beo6_keytest.bin') },
  { name: 'digitstest6', model: 'beo6', design: asBeo6(digitsDesign), ref: path.join(WORK, 'ref_beo6_digitstest.bin') },
  { name: 'botest6', model: 'beo6', design: asBeo6(boDesign), ref: path.join(WORK, 'ref_beo6_botest.bin'), beoTable: FULL_BEO_TABLE },
  { name: 'glyphtest6', model: 'beo6', design: glyphDesign, ref: path.join(WORK, 'ref_beo6_glyphtest.bin'), glyphs: T9_CYRILLIC_FONT },
]);

// --- Design -> B&O's XML ---------------------------------------------------

const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const names = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [v, k]));

/** A code in B&O's text form (stIR). */
function irText(code) {
  switch (code.type) {
    case 'beo': {
      if (!(code.address in BEO_TABLE.addresses) || !(code.command in BEO_TABLE.commands)) throw new Error('unknown name');
      const head = `${code.link ? 'L_' : ''}${code.format}:${code.address}`;
      return code.format === 'F1' ? `${head}:U_${code.unit}:${code.command}` : `${head}:${code.command}`;
    }
    case 'pause':
      return `Delay: ${code.ms}ms`;
    case 'rc5':
      return `RC5:GlobalManual=1#CODE=${code.command}#ADDRESS=${code.address}#Carrier=${code.carrierHz}#Pause1=${code.gap}#Pause2=${code.gap}#`;
    case 'nec': {
      const repeat = code.repeat === 'nec-repeat';
      return `NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=${code.bits}#ALTBIT=#MARKFLANK=${code.mark}#SPACEFLANK=${code.space0}`
        + `#SPACE2FLANK=${code.space1}#PRESIGNALHI=${code.preMark}#PRESIGNALLO=${code.preSpace}`
        + `${repeat ? `#ALTPRESIGNALLO=${Math.round(code.preSpace / 2)}` : ''}`
        + `#Pause1=${code.gap}#Pause2=${code.gap}#Carrier=${code.carrierHz}`
        + `${repeat ? '#REPEATSIGNAL=#AltSigWhenRepeat=1#' : '#REPEATSIGNAL=0#'}`;
    }
    case 'raw': {
      const hex = (list) => list.map((v) => `$${v.toString(16).toUpperCase().padStart(4, '0')}`).join(',');
      const alt = code.repeatTimings;
      const same = alt && alt.length === code.timings.length && alt.every((v, i) => v === code.timings[i]);
      return `RAW:GlobalManual=1#ListOfFlanks=${hex(code.timings)}#IRSEQUENCE=RAW#Carrier=${code.carrierHz}#Pause1=${code.gap}#Pause2=${code.gap}`
        + `${!alt ? '#REPEATSIGNAL=0#' : same ? `#REPEATSIGNAL=1#ALTListOfFlanks=${hex(alt)}#` : `#REPEATSIGNAL=0#AltSigWhenRepeat=1#ALTListOfFlanks=${hex(alt)}#`}`;
    }
    default:
      throw new Error(`unknown code type ${code.type}`);
  }
}

/**
 * An event with at least one code that follows the active source (BeoCode.follow 1-6).
 * B&O's XML writes it as two parallel lists (BUTTON_T.BuildIrString):
 * stIR="2" + stShortPressCommand="MENU" gives F0:TV:MENU with flag 2; a fixed code
 * in the same list is written as prefix + command ("F0:VTR:" + "RECORD").
 */
function followParts(list) {
  const ir = [];
  const commands = [];
  for (const code of list) {
    if (code.type !== 'beo') throw new Error('a list with "follow the source" can only contain B&O codes here');
    if (!(code.address in BEO_TABLE.addresses) || !(code.command in BEO_TABLE.commands)) throw new Error(`unknown name ${code.address}/${code.command}`);
    if (code.follow) {
      // The serializer prepends "F0:TV:" itself; the design must therefore use the same placeholder.
      if (code.address !== 'TV' || code.format !== 'F0' || code.link) throw new Error('"follow the source" must be written with F0, the address TV and no link');
      ir.push(String(code.follow));
    } else {
      const head = `${code.link ? 'L_' : ''}${code.format}:${code.address}:`;
      ir.push(code.format === 'F1' ? `${head}U_${code.unit}:` : head);
    }
    commands.push(code.command);
  }
  return { ir: ir.join('+'), commands: commands.join('+') };
}

function irAttributes(events) {
  const out = [];
  const add = (attribute, commandAttribute, list) => {
    if (!list || !list.length) return;
    if (list.some((code) => code.type === 'beo' && code.follow)) {
      const parts = followParts(list);
      out.push(`${attribute}="${esc(parts.ir)}"`, `${commandAttribute}="${esc(parts.commands)}"`);
    } else {
      out.push(`${attribute}="${esc(list.map(irText).join('+'))}"`);
    }
  };
  add('stIR', 'stShortPressCommand', events.short);
  add('stIRContinuous', 'stContinuousPressCommand', events.hold);
  add('stIRLong', 'stLongPressCommand', events.long);
  if (events.release && events.release.length) throw new Error('"release" does not exist in B&O\'s XML');
  if (events.short && events.short.length && events.long && events.long.length) {
    out.push('nActionOnKeyRelease="1"', 'nLongPressTimeout="1500"');
  }
  return out.join(' ');
}

/**
 * The screen's dimensions in B&O's XML for the model being translated to (set by designToXml).
 *
 * Beo6: B&O's ScreenPositions for "T9" (Common\ScreenPositions.cs,
 * AddBeo5CoordonatesToScreenPosition6X3_T9 and AddLastRow_T9), written independently
 * of the compiler: cells of 98×44 at x = 6, 111, 216 and y = 30, 79, 128, 177;
 * the soft keys in row 5 at 98×14 at y = 226. The rule engine (ApplyRules.
 * AddImagesForSoftKeys) gives the soft keys and the scene the icons "ImageUpBack",
 * "ImageScene" and "ImageDigits" (Images\UpBackT9.bmp etc.); it does so for both
 * models, but only the Beo6 translation includes them, so the Beo5 references
 * are unchanged.
 */
let geo = null;
const GEOMETRY = Object.freeze({
  beo5: {
    t9: false,
    cell: (p) => ({ x: Math.floor((SCREEN_GRID.screenWidth * (p.column - 1)) / 3), y: SCREEN_GRID.firstRowTop + SCREEN_GRID.cellHeight * (p.row - 1), w: 213, h: 25 }),
    soft: () => '',
    digitsRect: 'nX="0" nY="127" nWidth="213" nHeight="25"',
    sceneRect: 'nX="426" nY="127" nWidth="213" nHeight="25"',
    zoneLinkRect: 'nX="426" nY="95" nWidth="213" nHeight="25"',
  },
  beo6: {
    t9: true,
    cell: (p) => ({ x: [6, 111, 216][p.column - 1], y: [30, 79, 128, 177][p.row - 1], w: 98, h: 44 }),
    soft: (column, image) => ` nX="${[6, 111, 216][column]}" nY="226" nWidth="98" nHeight="14" stImage="${image}"`,
    digitsRect: 'nX="6" nY="226" nWidth="98" nHeight="14" stImage="ImageDigits"',
    sceneRect: 'nX="216" nY="226" nWidth="98" nHeight="14" stImage="ImageScene"',
    zoneLinkRect: 'nX="216" nY="177" nWidth="98" nHeight="44"',
  },
});

function placeAttributes(p) {
  const c = geo.cell(p);
  return `nPage="${p.page}" nX="${c.x}" nY="${c.y}" nWidth="${c.w}" nHeight="${c.h}" nRowFinal="${p.row}" nColumnFinal="${p.column - 1}"`;
}

/** B&O's name for the image with a given id (stName on <image>, stImage on the button). */
const imageName = (design, imageId) => `ref-${design.name}-${imageId}`;

/**
 * Image attributes as B&O's XML has them: stImage is the image's name, and
 * nImagePosition is 1 (image left of the text) or 2 (right of it);
 * without the attribute only the image is shown (BUTTON_T.ParseImagePosition).
 */
function imageAttributes(design, item) {
  const out = [];
  if (item.imageId) out.push(` stImage="${esc(imageName(design, item.imageId))}"`);
  if (item.imagePosition === 'left') out.push(' nImagePosition="1"');
  if (item.imagePosition === 'right') out.push(' nImagePosition="2"');
  return out.join('');
}

/**
 * The keys that apply in a source: the zone's, with the source's own on top. Written
 * separately here (not borrowed from the compiler), so the test also checks the order.
 */
function effectiveKeys(zone, source) {
  const zoneKeys = zone.hardKeys || {};
  const own = source.hardKeys || {};
  const out = [];
  for (const [key, events] of Object.entries(zoneKeys)) out.push([key, key in own ? own[key] : events]);
  for (const [key, events] of Object.entries(own)) if (!(key in zoneKeys)) out.push([key, events]);
  return out;
}

/** Standby goes back to the zone, like all B&O's own StandBy keys; the rest stay on the page. */
const keyLeave = (key) => (key === 'StandBy' ? 'stLeave="LAST zone" stLeaveLong="LAST zone"' : 'stLeave="Rel 1"');

const keysXml = (keys, parentName, indent) => keys.map(([key, events]) => (
  `${indent}<hardKey stName="${esc(`${parentName}\\${key}`)}" ${keyLeave(key)} ${irAttributes(events)} />`)).join('\n');

/**
 * The source's own keypad, written separately here (not borrowed from the compiler):
 * at least 8 different digit buttons without B&O codes, either on one page among
 * the source's buttons or in one submenu. Returns the buttons with places on page 1.
 */
function keypadOf(source) {
  const digit = (b) => /^[0-9]$/.test(b.label) && !(b.children && b.children.length) && b.events.short && b.events.short.length > 0
    && Object.values(b.events).every((list) => list.every((c) => c.type !== 'beo'));
  const count = (list) => new Set(list.filter(digit).map((b) => b.label)).size;
  const top = layoutButtons(source.buttons).positions;
  for (const page of [...new Set(top.map((p) => p.page))].sort((a, b) => a - b)) {
    const here = source.buttons.map((b, i) => [b, top[i]]).filter(([, p]) => p.page === page);
    if (count(here.map(([b]) => b)) >= 8) return here.map(([b, p]) => [b, { ...p, page: 1 }]);
  }
  for (const parent of source.buttons) {
    const kids = parent.children || [];
    if (count(kids) < 8) continue;
    const places = layoutButtons(kids).positions;
    if (new Set(places.map((p) => p.page)).size === 1) return kids.map((b, i) => [b, { ...places[i], page: 1 }]);
  }
  return null;
}

/**
 * The soft key "Digits" with the source's own keypad, as B&O's ConfigurationDefault.xml
 * writes it (e.g. zones\Standard\BeoVision7-40\TV\Av\CD\Track\Digits): the digits as
 * source_item, and the two inner soft keys with stLeave="Back 2".
 */
function digitsXml(design, source, sName, indent, keys) {
  const keypad = keypadOf(source);
  if (!keypad) return '';
  const name = `${sName}\\Digits`;
  const soft = `nRowFinal="5" nColumnFinal="0" ${geo.digitsRect} stButtonType="softKey"`;
  const items = keypad.map(([b, p]) => buttonXml(design, b, p, name, 'source_item', `${indent} `, keys)).join('\n');
  return `\n${indent}<hardKey ${soft} stCaption="Digits" stMenuCaption="Digits" stScreenType="0" stName="${esc(name)}">\n${items}\n`
    + `${keysXml(keys, name, `${indent} `)}\n`
    + `${indent} <hardKey stName="${esc(`${name}\\Digits`)}" ${soft} stLeave="Back 2" />\n`
    + `${indent} <hardKey stName="${esc(`${name}\\UPBack`)}" stButtonType="softKey" nRowFinal="5" nColumnFinal="1"${geo.soft(1, 'ImageUpBack')} stLeave="Back 2" />\n`
    + `${indent}</hardKey>`;
}

/** One button with its submenu, if any. `keys` are repeated in the submenu, as B&O's rule engine does (ApplyRules.AddHardKeys). */
function buttonXml(design, b, position, parentName, element, indent, keys) {
  // The name follows the place, so B&O's comparison of identical records (which also looks
  // at the name's last part) amounts to a comparison of the record's content.
  const name = `${parentName}\\k${position.page}_${position.row}_${position.column}`;
  const color = b.color ? ` stTextColor="${parseInt(b.color.slice(1, 3), 16)}:${parseInt(b.color.slice(3, 5), 16)}:${parseInt(b.color.slice(5, 7), 16)}"` : '';
  const head = `${indent}<${element} stName="${esc(name)}" stCaption="${esc(b.label)}"${color}${imageAttributes(design, b)} ${irAttributes(b.events)} ${placeAttributes(position)}`;
  if (!b.children || b.children.length === 0) return `${head} stLeave="Rel 1" />`;
  return `${head}>\n${buttonsXml(design, b.children, name, 'source_subItem', `${indent} `, keys)}\n${keysXml(keys, name, `${indent} `)}\n${upBackXml(name, `${indent} `)}\n${indent}</${element}>`;
}

/**
 * The soft key "Back" (UPBack) on a source or submenu: row 5, column 1,
 * stLeave="Back 2" like B&O's own submenus (e.g. zones\Standard\BeoVision7-40\TV\Av\CD\Track\UPBack).
 * The zone gets stLeave="LAST source" (GlobalKeySpecification "UPBackForZone").
 */
function upBackXml(parentName, indent, leave = 'Back 2') {
  return `${indent}<hardKey stName="${esc(`${parentName}\\UPBack`)}" stCaption="UPBack" stMenuCaption="UPBack" nRowFinal="5" nColumnFinal="1"${geo.soft(1, 'ImageUpBack')} stButtonType="softKey" stLeave="${leave}" />`;
}

/**
 * The zone's scene, as B&O's tool makes it for a new zone (ZoneBL.AddZone: NewScene =
 * GlobalKeySpecification "SceneDefault", after ApplyRules.CalculateScene and placement):
 * "Zone..." (stLeave="Abs zones"), fast zone switching and the scene key with stLeave="Back 2".
 */
function sceneXml(zName, indent) {
  const n = `${zName}\\Scene`;
  return `${indent}<scene stName="${esc(n)}" stCaption="Scene" stMenuCaption="Scene" stScreenType="0" nRowFinal="5" nColumnFinal="2" ${geo.sceneRect}>\n`
    + `${indent} <source_item stName="${esc(`${n}\\Zone`)}" stCaption="Zone..." stMenuCaption="Zone" stLeave="Abs zones" stScreenType="0" nPage="1" ${geo.zoneLinkRect} nRowFinal="4" nColumnFinal="2" />\n`
    + `${indent} <source_item stName="${esc(`${n}\\FastZoneSwitching`)}" stCaption="" stLeave="Rel 1" />\n`
    + `${indent} <hardKey stName="${esc(`${n}\\Scene`)}" stButtonType="softKey" nRowFinal="5" nColumnFinal="2"${geo.soft(2, 'ImageScene')} stLeave="Back 2" />\n`
    + `${indent}</scene>`;
}

function buttonsXml(design, buttons, parentName, element, indent, keys) {
  const { positions } = layoutButtons(buttons);
  return buttons.map((b, i) => buttonXml(design, b, positions[i], parentName, element, indent, keys)).join('\n');
}


export function designToXml(design) {
  geo = GEOMETRY[design.remote && design.remote.model === 'beo6' ? 'beo6' : 'beo5'];
  const zonePlaces = layoutZones(design.zones.length);
  return design.zones.map((zone, zi) => {
    const zName = `zones\\z${zi + 1}`;
    const places = layoutSources(zone.sources);
    const sources = zone.sources.map((s, si) => {
      const sName = `${zName}\\q${places[si].page}_${places[si].row}_${places[si].column}`;
      const type = s.kind === 'video' || s.kind === 'audio' ? ` stSourceType="${s.kind}"` : '';
      const keys = effectiveKeys(zone, s);
      return `     <source stName="${esc(sName)}" stCaption="${esc(s.name)}"${type}${imageAttributes(design, s)} ${irAttributes({ short: s.select })} ${placeAttributes(places[si])}>\n`
        + `${buttonsXml(design, s.buttons, sName, 'source_item', '      ', keys)}\n${keysXml(keys, sName, '      ')}${digitsXml(design, s, sName, '      ', keys)}\n${upBackXml(sName, '      ', `ABSD ${zName} ${zName}`)}\n     </source>`;
    }).join('\n');
    // The zone's keys are also on the zone itself (the screen where the source is selected), after the sources.
    const zoneKeys = keysXml(Object.entries(zone.hardKeys || {}), zName, '     ');
    // The zone's own UPBack comes first, where ZoneBL.AddZone puts it (XmlParser.NewZone), and
    // the scene follows; the serializer makes the scene the soft key on every screen in the zone.
    return `    <zone stName="${esc(zName)}" stCaption="${esc(zone.name)}" ${placeAttributes(zonePlaces[zi])}>\n${upBackXml(zName, '     ', 'LAST source')}\n${sceneXml(zName, '     ')}\n${sources}\n${zoneKeys}\n    </zone>`;
  }).join('\n');
}

/** The design's images in the order they are first used (the source before its buttons). */
function usedImages(design) {
  const ids = [];
  const add = (imageId) => {
    if (imageId && !ids.includes(imageId)) ids.push(imageId);
  };
  const walk = (buttons) => {
    for (const b of buttons || []) {
      add(b.imageId);
      walk(b.children);
    }
  };
  for (const zone of design.zones) {
    for (const s of zone.sources) {
      add(s.imageId);
      walk(s.buttons);
    }
  }
  return ids;
}

/**
 * Uncompressed 24-bit BMP with the same header fields encodeBmp writes. B&O's
 * tool reuses the file's header when it makes its 8-bit RLE version.
 */
function bmp24({ width, height, rgba }) {
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + rowBytes * height);
  out.write('BM', 0, 'latin1');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(rowBytes * height, 34);
  out.writeInt32LE(3780, 38);
  out.writeInt32LE(3780, 42);
  for (let y = 0; y < height; y += 1) {
    const row = 54 + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const i = 4 * (y * width + x);
      out[row + 3 * x] = rgba[i + 2];
      out[row + 3 * x + 1] = rgba[i + 1];
      out[row + 3 * x + 2] = rgba[i];
    }
  }
  return out;
}

/** Writes the design's images as BMP files and returns the <image> elements for <resource>. */
function imagesXml(design) {
  return usedImages(design).map((imageId) => {
    const file = `${imageName(design, imageId)}.bmp`;
    mkdirSync(path.join(TOOL, 'Images'), { recursive: true });
    writeFileSync(path.join(TOOL, 'Images', file), bmp24(fixtureImage(design.images[imageId])));
    return `    <image stName="${esc(imageName(design, imageId))}" stFile="Images\\${file}" />\n`;
  }).join('');
}

/** Does a Beo6 reference have exactly the base file's images (without GDI+ noise)? */
function cleanBeo6BaseImages(file) {
  const base = parseConfig(new Uint8Array(readFileSync(path.join(WORK, 'ref_beo6_default.bin'))), { allowBeo6: true }).images;
  const ref = parseConfig(new Uint8Array(readFileSync(file)), { allowBeo6: true }).images;
  return base.every((img, i) => ref[i] && ref[i].data.length === img.data.length && ref[i].data.every((v, k) => v === img.data[k]));
}

function main() {
  if (!existsSync(XML_TEMPLATE)) {
    console.error(`${XML_TEMPLATE} is missing. First run: python -I analysis/cfg_refrun.py default`);
    process.exit(1);
  }
  // Check that the test table matches the names in the XML (no duplicates).
  if (Object.keys(names(SMALL_BEO_TABLE.commands)).length !== Object.keys(SMALL_BEO_TABLE.commands).length) throw new Error('duplicates in the test table');
  const template = readFileSync(XML_TEMPLATE, 'utf8').replace(/^﻿/, '');
  const at = template.indexOf('</zones>');
  const resourceEnd = template.indexOf('  </resource>');
  if (at < 0 || resourceEnd < 0 || resourceEnd > at) throw new Error('unexpected structure of XMLFileDefault.xml');
  let failed = false;
  // Optional: only the named references (e.g. `node web/tests/cfg/make-ref.mjs modeltest6`).
  const only = process.argv.slice(2);
  for (const fixture of FIXTURES) {
    if (only.length > 0 && !only.includes(fixture.name)) continue;
    const xmlFile = path.join(WORK, `${fixture.name}.xml`);
    const design = fixture.design();
    // The images are declared in <resource>, the zones go last in <zones>.
    const xml = `${template.slice(0, resourceEnd)}${imagesXml(design)}${template.slice(resourceEnd, at)}${designToXml(design).replaceAll('…', '...')}
  ${template.slice(at)}`;
    writeFileSync(xmlFile, xml, 'utf8');
    const args = ['-I', path.join(ROOT, 'analysis', 'cfg_refrun.py'), 'run', xmlFile, fixture.ref, ...(fixture.model === 'beo6' ? ['--t9'] : [])];
    // Beo6: B&O's T9 serializer rotates the images with GDI+, whose 24-bit file has
    // uninitialized padding bytes that the tool reads as a pixel (see
    // beo6BaseImageNoise in refcompare.test.mjs). The base file's images can therefore come
    // out with an extra palette colour. A few attempts are made to get a clean run.
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const r = spawnSync('python', args, { encoding: 'utf8' });
      process.stdout.write(`${r.stdout || ''}${r.stderr || ''}`);
      if (fixture.model !== 'beo6' || !existsSync(fixture.ref) || cleanBeo6BaseImages(fixture.ref)) break;
      console.log(`${fixture.name}: the base file's images have GDI+ noise (attempt ${attempt}); ${attempt < 4 ? 'trying again' : 'giving up; the test normalizes them'}`);
    }
    if (!existsSync(fixture.ref)) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
