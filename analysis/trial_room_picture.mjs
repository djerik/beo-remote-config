// Trial design: room picture, touch cells, pages and the soft keys on a real Beo5.
//
// Usage: node analysis/trial_room_picture.mjs
// Writes designs/trial-room-picture.json (open it under Design) and
// designs/trial-room-picture.bin (can be sent directly under Remote).
//
// The design sends NO IR codes. Pressing a cell in the room picture or a
// text button opens a submenu with one button ("Cell N OK" / "SN OK"), so you can see
// which cell was hit. Four sources in the room "Trial" (all of kind "other",
// i.e. down the middle column):
//
//   Room picture  a drawn room of 320 × 200 pixels cut into 4 × 3 pieces of 107 × 50
//                 (one cell), one per button (image only), without borders or numbers, so it
//                 shows as one continuous picture
//   Large picture one large picture (landscape with smooth colour gradients) cut the same
//                 way; shows what a picture with many colours looks like on the screen
//   Text cells    the same 12 cells as ordinary text buttons
//   Pages         15 text buttons "S1"-"S15" on two pages, so the compiler creates
//                 the page buttons "<-" and "->" in the title bar
//
// The screen is 320 × 240 pixels: the title bar is 40 pixels, and the grid is 4 rows of 50
// pixels. The columns start at 0, 106.5 and 213 pixels, so the pieces are taken from the picture
// at x = 0, 106 and 213 (107 pixels wide; the left and middle ones overlap by one pixel).
//
// The first version (sent 2026-12-06, photos in designs/fotos/) answered:
//   - Pieces of 213 × 25 are drawn at full pixel size; the firmware does not clip images.
//   - Pieces of 106 × 48 almost filled the screen; a close-up showed about 2 pixels between
//     the rows, i.e. a row is 50 pixels. The cell is therefore now 107 × 50.
//   - All 12 touch cells match their picture (pressing cell N opens "Cell N").
// Second and third versions: Back works in submenus ("Back 2") and now also on
// source screens (absolute jump to the zone); the page buttons in the title bar corners
// change page, and the middle of the title bar does nothing.
//
// This version should answer:
//   1. Do the room picture and the large picture look fully continuous, with no lines between
//      the cells?
//   2. What do smooth colour gradients look like with the screen's 256 colours?

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileDesign, loadBase, validateConfig, SCREEN_GRID, IMAGE_SLOTS } from '../web/js/cfg/index.js';
import { createButton, createDesign, createSource, createZone, newId } from '../web/js/design/model.js';
import { encodePng, toBase64 } from '../web/js/import/images.js';
import { createEmulator } from '../web/js/emulator/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'designs');

// --- A very small drawing program ---------------------------------------------

function canvas(width, height, color = [0, 0, 0]) {
  const rgba = new Uint8Array(width * height * 4);
  const c = { width, height, rgba };
  rect(c, 0, 0, width, height, color);
  return c;
}

function rect(c, x, y, w, h, [r, g, b]) {
  for (let yy = Math.max(0, y); yy < Math.min(c.height, y + h); yy += 1) {
    for (let xx = Math.max(0, x); xx < Math.min(c.width, x + w); xx += 1) {
      const i = (yy * c.width + xx) * 4;
      c.rgba[i] = r; c.rgba[i + 1] = g; c.rgba[i + 2] = b; c.rgba[i + 3] = 255;
    }
  }
}

function crop(c, x, y, w, h) {
  const out = canvas(w, h);
  for (let yy = 0; yy < h; yy += 1) {
    const from = ((y + yy) * c.width + x) * 4;
    out.rgba.set(c.rgba.subarray(from, from + w * 4), yy * w * 4);
  }
  return out;
}

// Colours close to a 3-3-2 palette, so 256 colours do not spoil them.
const C = {
  wall: [73, 73, 85], floor: [109, 73, 36], window: [36, 109, 170], frameWhite: [219, 219, 219],
  sofa: [146, 36, 36], cushion: [182, 73, 73], tv: [0, 0, 0], tvFrame: [109, 109, 109],
  lampShade: [255, 219, 85], lampPole: [182, 182, 182], light: [255, 255, 170], plant: [36, 146, 36],
};

// The room is drawn at 639 × 100 (3 × 213 and 4 × 25 = the grid's cells), so each object
// falls in its own cell: lamp in cell 1, window in cell 2, TV in cell 3 and so on.
function drawRoom() {
  const { cellWidth: W, cellHeight: H } = SCREEN_GRID;
  const room = canvas(3 * W, 4 * H, C.wall);
  rect(room, 0, 3 * H, 3 * W, H, C.floor);
  // Lamp (cells 1-4, left column)
  rect(room, 80, 6, 50, 14, C.lampShade);
  rect(room, 100, 20, 8, 60, C.lampPole);
  rect(room, 85, 78, 38, 6, C.lampPole);
  // Window (middle column, top)
  rect(room, W + 40, 4, 130, 40, C.frameWhite);
  rect(room, W + 44, 8, 59, 32, C.window);
  rect(room, W + 107, 8, 59, 32, C.window);
  // Sofa (middle column, bottom)
  rect(room, W + 20, 55, 170, 35, C.sofa);
  rect(room, W + 30, 50, 70, 15, C.cushion);
  rect(room, W + 110, 50, 70, 15, C.cushion);
  // TV (right column)
  rect(room, 2 * W + 40, 10, 130, 55, C.tvFrame);
  rect(room, 2 * W + 45, 14, 120, 47, C.tv);
  rect(room, 2 * W + 95, 65, 20, 12, C.tvFrame);
  // Plant (right column, bottom)
  rect(room, 2 * W + 170, 82, 18, 16, C.floor);
  rect(room, 2 * W + 165, 66, 28, 18, C.plant);
  return room;
}

// Scale with nearest neighbour (no smoothing, so the colours stay few).
function resize(c, width, height) {
  const out = canvas(width, height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(c.height - 1, Math.floor((y * c.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(c.width - 1, Math.floor((x * c.width) / width));
      out.rgba.set(c.rgba.subarray((sy * c.width + sx) * 4, (sy * c.width + sx) * 4 + 4), (y * width + x) * 4);
    }
  }
  return out;
}

// The screen grid in pixels (confirmed on a real Beo5 2026-12-06).
const SCREEN_PX = { width: 320, height: 200 };
const COLUMN_X = [0, 106, 213];

/** A 320 × 200 picture cut into 4 × 3 pieces of one cell each, without border or number. */
function cutIntoCells(picture) {
  const { rows, columns } = SCREEN_GRID;
  const { width: W, height: H } = IMAGE_SLOTS.cell;
  const tiles = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      tiles.push({ n: row * columns + col + 1, row: row + 1, column: col + 1, image: crop(picture, COLUMN_X[col], row * H, W, H) });
    }
  }
  return tiles;
}

/** A landscape with smooth gradients: sky, sun, mountains, a lake with reflection, trees. */
function drawLandscape() {
  const { width: w, height: h } = SCREEN_PX;
  const c = canvas(w, h);
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const set = (x, y, col) => { const i = (y * w + x) * 4; c.rgba[i] = col[0]; c.rgba[i + 1] = col[1]; c.rgba[i + 2] = col[2]; c.rgba[i + 3] = 255; };
  const horizon = 120;
  const sun = { x: 230, y: 62, r: 22 };
  const ridge = (x, base, amp, f1, f2) => base - amp * (0.6 * Math.sin(x * f1) + 0.4 * Math.sin(x * f2 + 1.3));
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let col;
      if (y < horizon) {
        col = mix([24, 40, 110], [250, 160, 90], y / horizon);
        const d = Math.hypot(x - sun.x, y - sun.y);
        if (d < sun.r) col = [255, 236, 150];
        else if (d < sun.r + 18) col = mix([255, 220, 140], col, (d - sun.r) / 18);
        if (y > ridge(x, 98, 22, 0.031, 0.077)) col = mix([70, 60, 110], [40, 40, 70], (y - 70) / 50);
        if (y > ridge(x, 112, 14, 0.052, 0.019)) col = mix([30, 70, 50], [20, 45, 35], (y - 90) / 30);
      } else {
        const my = horizon - (y - horizon) - 1;
        const above = my >= 0 ? (() => { const i = (my * w + x) * 4; return [c.rgba[i], c.rgba[i + 1], c.rgba[i + 2]]; })() : [20, 40, 80];
        col = mix(above, [20, 50, 90], 0.35 + 0.4 * ((y - horizon) / (h - horizon)));
        if ((y + Math.floor(x / 7)) % 9 === 0) col = mix(col, [255, 255, 255], 0.18);
      }
      set(x, y, col);
    }
  }
  for (const [tx, ty, s] of [[30, 132, 1], [52, 138, 1.3], [282, 135, 1.1], [300, 142, 1.5]]) {
    for (let k = 0; k < 30 * s; k += 1) rect(c, Math.round(tx - k / 3), Math.round(ty - 30 * s + k), Math.round((2 * k) / 3) + 1, 1, [16, 60, 34]);
    rect(c, tx - 1, ty, 3, Math.round(8 * s), [70, 45, 25]);
  }
  return c;
}

// --- Design ------------------------------------------------------------------

const decoded = new Map();
async function asset(name, image) {
  const id = newId('img');
  const png = await encodePng(image);
  decoded.set(id, image);
  return [id, { id, name, width: image.width, height: image.height, dataUrl: `data:image/png;base64,${toBase64(png)}`, origin: { db: 'manual', label: 'Trial image drawn by analysis/trial_room_picture.mjs' } }];
}

function confirmMenu(button, label) {
  const ok = createButton(`${label} OK`);
  ok.position = { page: 1, row: 2, column: 2 };
  button.children = [ok];
}

const design = createDesign('Trial: room picture, large picture, touch cells and soft keys');
const zone = createZone('Trial');

async function pictureSource(name, picture, withConfirm) {
  const source = createSource(name, 'other');
  for (const tile of cutIntoCells(picture)) {
    const [id, image] = await asset(`${name} cell ${tile.n}`, tile.image);
    design.images[id] = image;
    const button = createButton(`Cell ${tile.n}`);
    button.imageId = id;
    button.imagePosition = 'only';
    button.position = { page: 1, row: tile.row, column: tile.column };
    if (withConfirm) confirmMenu(button, `Cell ${tile.n}`);
    source.buttons.push(button);
  }
  return source;
}

// The room is drawn at 639 × 100 (grid units) and scaled to the screen's 320 × 200 pixels.
const roomSource = await pictureSource('Room picture', resize(drawRoom(), SCREEN_PX.width, SCREEN_PX.height), true);
const bigSource = await pictureSource('Large picture', drawLandscape(), false);

const textSource = createSource('Text cells', 'other');
for (let n = 1; n <= 12; n += 1) {
  const button = createButton(String(n));
  button.position = { page: 1, row: Math.ceil(n / 3), column: ((n - 1) % 3) + 1 };
  confirmMenu(button, `Cell ${n}`);
  textSource.buttons.push(button);
}

// 15 buttons: 12 on page 1 and 3 on page 2 (placed automatically in reading order).
const pageSource = createSource('Pages', 'other');
for (let n = 1; n <= 15; n += 1) {
  const button = createButton(`S${n}`);
  confirmMenu(button, `S${n}`);
  pageSource.buttons.push(button);
}

zone.sources.push(roomSource, bigSource, textSource, pageSource);
design.zones.push(zone);

// --- Compile, check, write ---------------------------------------------

const base = await loadBase('beo5');
const result = await compileDesign(design, base, {
  decodeImage: async (a) => decoded.get(a.id),
});
const check = validateConfig(result.bytes);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'trial-room-picture.json'), `${JSON.stringify(design, null, 2)}\n`);
writeFileSync(join(OUT, 'trial-room-picture.bin'), result.bytes);
for (const [id, image] of Object.entries(design.images)) {
  writeFileSync(join(OUT, `trial-${image.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`), Buffer.from(image.dataUrl.split(',')[1], 'base64'));
}

console.log(`Built: ${result.bytes.length} bytes, validation: ${check.ok ? 'passed' : `FAILED ${check.errors.join('; ')}`}`);
console.log(`Buttons ${result.stats.buttons}, images ${result.stats.images}, codes ${result.stats.codes}`);
for (const w of result.warnings) console.log(`  warning: ${w}`);

// --- Emulator: walk through the trial as it would look --------------------------

const emu = createEmulator(result.bytes);
const press = (caption) => {
  const id = emu.findButton(caption);
  if (id == null) throw new Error(`Button "${caption}" was not found in the emulator`);
  return emu.pressSoft(id, 'short');
};
const titles = () => emu.screen.path.join(' › ');
const softKey = (slot) => {
  const key = emu.screen.softKeys.find((k) => k.slot === slot);
  if (!key || key.id === null) throw new Error(`Screen «${titles()}» has no soft key ${slot}`);
  return key.id;
};
const back = () => emu.pressSoft(softKey('UPBack'), 'short');

for (const name of ['Room picture', 'Large picture', 'Text cells', 'Pages']) {
  emu.reset();
  press('Trial');
  press(name);
  const shown = emu.screen.buttons.map((b) => `${b.caption || '(image)'}@r${b.row}c${b.column}${b.image ? ` image ${b.image.width}x${b.image.height}` : ''}`);
  const page = emu.screen.page ? ` (page ${emu.screen.page.index} of ${emu.screen.page.count})` : '';
  console.log(`\n${name}: ${shown.length} buttons${page}`);
  console.log(`  ${shown.join(' | ')}`);
}

emu.reset();
press('Trial');
console.log(`\nThe zone shows: ${emu.screen.buttons.map((b) => `${b.caption}@r${b.row}c${b.column}`).join(', ')}`);
// The Back soft key all the way: submenu -> source -> zone -> the last selected source.
press('Room picture');
press('Cell 5');
console.log(`Press on cell 5: «${titles()}» with ${emu.screen.buttons.map((b) => b.caption).join(', ')}`);
const steps = [];
for (let i = 0; i < 3; i += 1) {
  back();
  steps.push(titles());
}
console.log(`Back three times: ${steps.join('  ->  ')}`);
if (steps.join('|') !== 'Zones › Trial › Room picture|Zones › Trial|Zones › Trial › Room picture') {
  throw new Error('The Back soft key does not work as expected in the emulator');
}
// The scene (⌓) and its "Zone..." to the zone list.
back();
emu.pressSoft(softKey('Scene'), 'short');
console.log(`Scene key from the zone: «${titles()}» with ${emu.screen.buttons.map((b) => b.caption).join(', ')}`);
press('Zone...');
console.log(`"Zone..." leads to: «${titles()}»`);
// "Pages": the page buttons in the title bar, and Back from a submenu on page 2.
emu.reset();
press('Trial');
press('Pages');
for (const id of [emu.screen.nav.left, emu.screen.nav.right]) {
  const b = emu.tables.buttons[id];
  console.log(`  page button entry ${id}: "${emu.tables.strings[b.caption]}" left ${b.left}, top ${b.top}, ${b.width}x${b.height}`);
}
emu.pressSoft(emu.screen.nav.right, 'short');
console.log(`"->" in "Pages": page ${emu.screen.page.index} of ${emu.screen.page.count}: ${emu.screen.buttons.map((b) => b.caption).join(', ')}`);
press('S14');
back();
console.log(`S14 and Back: «${titles()}», page ${emu.screen.page.index}`);
// The source's Back is an absolute jump to the zone ("ABSD <zone> <zone>"), also from page 2.
const sourceBack = emu.tables.buttons[softKey('UPBack')];
console.log(`The source's Back: leave type 0x${(sourceBack.type & 0xe000).toString(16)} (0xa000 = ABSD), leave ${sourceBack.leave}, leave2 ${sourceBack.leave2}`);
back();
console.log(`Back from "Pages" page 2: «${titles()}»`);
if (titles() !== 'Zones › Trial') throw new Error('The source\'s Back does not lead to the zone in the emulator');
console.log(`IR codes sent during the whole walkthrough: ${emu.log.filter((e) => e.kind === 'ir').length}`);
console.log(`\nFiles in ${OUT}`);
