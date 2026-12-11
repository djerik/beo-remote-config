// Trial design: a picture gallery on Beo5, and whether 16-colour (4-bit) images work.
//
// Usage: node analysis/trial_gallery.mjs
// Writes designs/trial-gallery.json (open it under Design) and
// designs/trial-gallery.bin (can be sent directly under the Remote tab).
//
// Four drawn pictures of 320 × 200 pixels (the whole screen below the title bar), each
// cut into 4 × 3 pieces of 107 × 50 pixels as in trial_room_picture.mjs. One page per
// picture, so the arrows in the title bar corners switch to the previous and next picture.
// The design sends NO IR codes, and the pictures have no submenus.
//
// Three sources in the room "Gallery", with the same four pictures:
//
//   256 colours    each picture reduced to at most 252 colours with error diffusion
//                 (Floyd-Steinberg); stored as 8-bit BMP with RLE, as B&O's tool does
//   16 colours     the same pictures reduced to 16 colours per picture (median cut and
//                 error diffusion); stored as 4-bit BMP. EXPERIMENT: B&O's tool never
//                 writes 4-bit, and it has not been shown that the firmware can draw it
//   16 in 8-bit   the same 16-colour pictures stored as ordinary 8-bit BMP, so you can
//                 see what 16 colours look like, even if 4-bit does not work
//
// Questions the trial should answer:
//   1. Do photo-like pictures look good with 252 colours?
//   2. Does the firmware draw 4-bit BMP ("16 colours") correctly? If not: what is shown (black,
//      noise, shifted, restart)? "16 in 8-bit" shows what it should look like.
//   3. Do the arrows in the title bar switch between the pictures?
//
// Possible risk with question 2: if the firmware does not draw 4-bit and crashes instead, it
// will restart (watchdog after about 10 seconds) and start on the zone screen, not in
// the gallery. Sending over USB still works, so a new file can be sent afterwards.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileDesign, loadBase, validateConfig, parseConfig, IMAGE_SLOTS, SCREEN_GRID } from '../web/js/cfg/index.js';
import { createButton, createDesign, createSource, createZone, newId } from '../web/js/design/model.js';
import { encodePng, toBase64 } from '../web/js/import/images.js';
import { createEmulator } from '../web/js/emulator/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'designs');
const W = 320;
const H = 200;
const COLUMN_X = [0, 106, 213]; // the columns start at 0, 106.5 and 213 pixels

// --- Drawing (floating-point RGB 0-255) ---------------------------------------------

function blank() {
  return { width: W, height: H, px: new Float32Array(W * H * 3) };
}
function set(img, x, y, [r, g, b]) {
  const i = (y * W + x) * 3;
  img.px[i] = r; img.px[i + 1] = g; img.px[i + 2] = b;
}
function get(img, x, y) {
  const i = (y * W + x) * 3;
  return [img.px[i], img.px[i + 1], img.px[i + 2]];
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, t)));

function hsv(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

/** Sunset over mountains and a lake (as in the room picture trial, but smooth). */
function landscape() {
  const img = blank();
  const horizon = 120;
  const ridge = (x, base, amp, f1, f2) => base - amp * (0.6 * Math.sin(x * f1) + 0.4 * Math.sin(x * f2 + 1.3));
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let c;
      if (y < horizon) {
        c = mix([24, 40, 110], [250, 160, 90], y / horizon);
        const d = Math.hypot(x - 230, y - 62);
        if (d < 22) c = [255, 236, 150];
        else if (d < 40) c = mix([255, 220, 140], c, (d - 22) / 18);
        if (y > ridge(x, 98, 22, 0.031, 0.077)) c = mix([70, 60, 110], [40, 40, 70], (y - 70) / 50);
        if (y > ridge(x, 112, 14, 0.052, 0.019)) c = mix([30, 70, 50], [20, 45, 35], (y - 90) / 30);
      } else {
        const my = 2 * horizon - y - 1;
        c = mix(get(img, x, Math.max(0, my)), [20, 50, 90], 0.35 + 0.4 * ((y - horizon) / (H - horizon)));
        if ((y + Math.floor(x / 7)) % 9 === 0) c = mix(c, [255, 255, 255], 0.18);
      }
      set(img, x, y, c);
    }
  }
  return img;
}

/** Test card: colour wheel band, grey scale and skin tones - good for judging the colours. */
function testChart() {
  const img = blank();
  const skin = [[255, 224, 196], [241, 194, 158], [224, 172, 128], [198, 134, 92], [141, 85, 54], [98, 60, 40]];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let c;
      if (y < 100) c = hsv((x / W) * 360, 0.25 + 0.75 * (y / 100), 1 - 0.15 * (y / 100));
      else if (y < 140) c = mix([0, 0, 0], [255, 255, 255], x / (W - 1));
      else c = skin[Math.min(skin.length - 1, Math.floor((x / W) * skin.length))].map((v) => v * (0.85 + 0.15 * Math.sin(y / 9)));
      set(img, x, y, c);
    }
  }
  return img;
}

/** Three shiny spheres on a soft background (smooth light and shadow). */
function spheres() {
  const img = blank();
  const balls = [[90, 115, 55, [220, 60, 60]], [190, 95, 45, [60, 150, 230]], [260, 140, 35, [240, 200, 60]]];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let c = mix([40, 42, 55], [130, 120, 110], y / H);
      for (const [cx, cy, r, col] of balls) {
        const sh = Math.hypot(x - cx - r * 0.35, y - (cy + r * 0.9)) / (r * 1.1);
        if (sh < 1 && y > cy) c = mix(c, [20, 20, 25], 0.5 * (1 - sh));
      }
      for (const [cx, cy, r, col] of balls) {
        const dx = (x - cx) / r; const dy = (y - cy) / r; const d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          const nz = Math.sqrt(1 - d2);
          const light = Math.max(0, -0.5 * dx - 0.6 * dy + 0.62 * nz);
          const spec = Math.pow(Math.max(0, light), 24);
          c = mix(col.map((v) => v * (0.25 + 0.75 * light)), [255, 255, 255], spec);
        }
      }
      set(img, x, y, c);
    }
  }
  return img;
}

/** Clouds: smooth "value noise" at several scales, like a soft photo of a sky. */
function clouds() {
  const img = blank();
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const grids = [8, 16, 32, 64].map((cells) => ({ cells, v: Array.from({ length: (cells + 1) * (cells + 1) }, rnd) }));
  const noise = (g, u, v) => {
    const x = u * g.cells; const y = v * g.cells; const x0 = Math.floor(x); const y0 = Math.floor(y);
    const fx = x - x0; const fy = y - y0; const s = (t) => t * t * (3 - 2 * t);
    const at = (i, j) => g.v[Math.min(g.cells, j) * (g.cells + 1) + Math.min(g.cells, i)];
    return at(x0, y0) * (1 - s(fx)) * (1 - s(fy)) + at(x0 + 1, y0) * s(fx) * (1 - s(fy)) + at(x0, y0 + 1) * (1 - s(fx)) * s(fy) + at(x0 + 1, y0 + 1) * s(fx) * s(fy);
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const n = grids.reduce((sum, g, k) => sum + noise(g, x / W, (y / H) * 0.625) / 2 ** k, 0) / 1.875;
      const sky = mix([40, 90, 190], [120, 170, 230], y / H);
      set(img, x, y, mix(sky, [250, 250, 255], Math.max(0, (n - 0.45) * 2.4)));
    }
  }
  return img;
}

// --- Colour reduction with error diffusion (Floyd-Steinberg) -----------------------

function dither(img, nearest) {
  const px = Float32Array.from(img.px);
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      const old = [px[i], px[i + 1], px[i + 2]].map((v) => Math.max(0, Math.min(255, v)));
      const q = nearest(old);
      rgba.set([q[0], q[1], q[2], 255], (y * W + x) * 4);
      const err = old.map((v, k) => v - q[k]);
      const spread = (dx, dy, f) => {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || xx >= W || yy >= H) return;
        const j = (yy * W + xx) * 3;
        for (let k = 0; k < 3; k += 1) px[j + k] += err[k] * f;
      };
      spread(1, 0, 7 / 16); spread(-1, 1, 3 / 16); spread(0, 1, 5 / 16); spread(1, 1, 1 / 16);
    }
  }
  return { width: W, height: H, rgba };
}

/** 6 × 7 × 6 = 252 fixed colours (at most 255 per piece, so 8-bit BMP is used). */
function to252(img) {
  const level = (v, n) => Math.round((Math.round((v / 255) * (n - 1)) * 255) / (n - 1));
  return dither(img, ([r, g, b]) => [level(r, 6), level(g, 7), level(b, 6)]);
}

/** 16 colours chosen for the picture (median cut). */
function to16(img) {
  let boxes = [[]];
  for (let i = 0; i < W * H; i += 4) boxes[0].push([img.px[i * 3], img.px[i * 3 + 1], img.px[i * 3 + 2]]);
  while (boxes.length < 16) {
    boxes.sort((a, b) => b.length - a.length);
    const box = boxes.shift();
    const ranges = [0, 1, 2].map((k) => Math.max(...box.map((p) => p[k])) - Math.min(...box.map((p) => p[k])));
    const k = ranges.indexOf(Math.max(...ranges));
    box.sort((a, b) => a[k] - b[k]);
    boxes.push(box.slice(0, box.length >> 1), box.slice(box.length >> 1));
  }
  const palette = boxes.filter((b) => b.length).map((b) => [0, 1, 2].map((k) => Math.round(b.reduce((s, p) => s + p[k], 0) / b.length)));
  return dither(img, (c) => {
    let best = palette[0]; let dist = Infinity;
    for (const p of palette) { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < dist) { dist = d; best = p; } }
    return best;
  });
}

function crop(image, x, y, w, h) {
  const rgba = new Uint8Array(w * h * 4);
  for (let yy = 0; yy < h; yy += 1) {
    rgba.set(image.rgba.subarray(((y + yy) * image.width + x) * 4, ((y + yy) * image.width + x + w) * 4), yy * w * 4);
  }
  return { width: w, height: h, rgba };
}

// --- Design ------------------------------------------------------------------

const decoded = new Map();
async function asset(name, image) {
  const id = newId('img');
  decoded.set(id, image);
  const png = await encodePng(image);
  return { id, name, width: image.width, height: image.height, dataUrl: `data:image/png;base64,${toBase64(png)}`, origin: { db: 'manual', label: 'Trial image drawn by analysis/trial_gallery.mjs' } };
}

const pictures = [['Landscape', landscape()], ['Test card', testChart()], ['Spheres', spheres()], ['Clouds', clouds()]];
const design = createDesign('Trial: gallery and 16 colours');
const zone = createZone('Gallery');
const { width: CW, height: CH } = IMAGE_SLOTS.cell;
const variants = [
  { name: '256 colours', prefix: 'G256', reduce: to252 },
  { name: '16 colours', prefix: 'G16', reduce: to16 },
  { name: '16 in 8-bit', prefix: 'G16x8', reduce: null }, // reuses the 16-colour pictures
];
const reduced16 = new Map();
for (const variant of variants) {
  const source = createSource(variant.name, 'other');
  for (const [p, [title, picture]] of pictures.entries()) {
    let image;
    if (variant.prefix === 'G16') { image = to16(picture); reduced16.set(title, image); } else if (variant.prefix === 'G16x8') image = reduced16.get(title);
    else image = variant.reduce(picture);
    for (let row = 0; row < SCREEN_GRID.rows; row += 1) {
      for (let col = 0; col < SCREEN_GRID.columns; col += 1) {
        const n = row * SCREEN_GRID.columns + col + 1;
        const a = await asset(`${variant.prefix} ${title} ${n}`, crop(image, COLUMN_X[col], row * CH, CW, CH));
        design.images[a.id] = a;
        const button = createButton(`${title} ${n}`);
        button.imageId = a.id;
        button.imagePosition = 'only';
        button.position = { page: p + 1, row: row + 1, column: col + 1 };
        source.buttons.push(button);
      }
    }
  }
  zone.sources.push(source);
}
design.zones.push(zone);

const result = await compileDesign(design, await loadBase('beo5'), {
  decodeImage: async (a) => decoded.get(a.id),
  experimentalBmp4: (a) => a.name.startsWith('G16 '),
});
const check = validateConfig(result.bytes);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'trial-gallery.json'), `${JSON.stringify(design, null, 2)}\n`);
writeFileSync(join(OUT, 'trial-gallery.bin'), result.bytes);

const tables = parseConfig(result.bytes);
const byBits = {};
for (const image of tables.images) {
  const bits = image.data[28] | (image.data[29] << 8);
  byBits[bits] = byBits[bits] || { count: 0, bytes: 0 };
  byBits[bits].count += 1;
  byBits[bits].bytes += image.data.length;
}
console.log(`Built: ${result.bytes.length} bytes (limit 2 097 152), validation: ${check.ok ? 'passed' : `FAILED ${check.errors.join('; ')}`}`);
for (const [bits, s] of Object.entries(byBits)) console.log(`  ${bits}-bit: ${s.count} pieces, ${s.bytes} bytes, ${Math.round(s.bytes / s.count)} bytes per piece, approx. ${Math.round((s.bytes / s.count) * 12 / 1024)} KB per picture`);
for (const w of result.warnings) console.log(`  warning: ${w}`);

const emu = createEmulator(result.bytes);
const press = (caption) => { const id = emu.findButton(caption); if (id == null) throw new Error(`missing ${caption}`); emu.pressSoft(id, 'short'); };
press('Gallery');
console.log(`The zone shows: ${emu.screen.buttons.map((b) => b.caption).join(', ')}`);
for (const variant of variants) {
  emu.reset(); press('Gallery'); press(variant.name);
  const seen = [];
  for (let i = 0; i < pictures.length + 1; i += 1) {
    seen.push(`${emu.screen.page?.index}:${emu.screen.buttons[0].caption.replace(/ \d+$/, '')}`);
    emu.pressSoft(emu.screen.nav.right, 'short');
  }
  console.log(`${variant.name}: "->" shows ${seen.join(' → ')}`);
}
console.log(`IR codes sent: ${emu.log.filter((e) => e.kind === 'ir').length}`);
