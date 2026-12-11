// Images that fill the whole screen: "Room picture" (one photo cut into one piece per
// cell, so each piece is a button) and "Gallery" (one page per image, so the arrows
// in the title bar page between them). Same approach as the trials
// analysis/trial_room_picture.mjs and analysis/trial_gallery.mjs, which have been sent to
// a real Beo5 and work.
//
// Pure functions on RGBA images ({ width, height, rgba }); loading and
// scaling the file happens in the browser (picture-dialog.js). Tested in
// web/tests/editor/picture.test.mjs.

import { createButton, createSource } from '../design/model.js';
import { encodeBmp } from '../cfg/bmp.js';

/**
 * The picture area below the title bar in pixels: the full screen width and the grid's height.
 * @param {import('../design/models.js').RemoteModel} model
 */
export function pictureArea(model) {
  const last = model.grid.rows - 1;
  return { width: model.screenPx.width, height: rowTop(model, last) + model.cellPx.height };
}

/** The row's top edge in the picture area (pixels from the area's top). Beo6 has gaps between the rows (rowPx). */
export function rowTop(model, row) {
  if (Array.isArray(model.rowPx)) return model.rowPx[row] - model.rowPx[0];
  return row * model.cellPx.height;
}

/** The column's left edge in pixels (rounded down). */
export function columnLeft(model, column) {
  return Math.floor(model.columnPx[column] ?? column * model.cellPx.width);
}

/**
 * The crop of a w × h image that fills a W × H area without distortion
 * (like CSS object-fit: cover), centred.
 * @returns {{sx:number, sy:number, sw:number, sh:number}}
 */
export function coverRect(w, h, W, H) {
  const scale = Math.max(W / w, H / h);
  const sw = W / scale;
  const sh = H / scale;
  return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh };
}

/** The placement that shows the whole image in the area (object-fit: contain): size and offset. */
export function containRect(w, h, W, H) {
  const scale = Math.min(W / w, H / h);
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));
  return { dx: Math.round((W - dw) / 2), dy: Math.round((H - dh) / 2), dw, dh, scale };
}

/** An image of at most W × H that keeps its proportions; smaller images are kept as they are. */
export function fitWithin(w, h, W, H) {
  const scale = Math.min(1, W / w, H / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Crop of an RGBA image (no bounds checks beyond the image's own). */
export function cropImage(image, x, y, w, h) {
  const width = Math.max(0, Math.min(w, image.width - x));
  const height = Math.max(0, Math.min(h, image.height - y));
  const rgba = new Uint8Array(width * height * 4);
  for (let yy = 0; yy < height; yy += 1) {
    const from = ((y + yy) * image.width + x) * 4;
    rgba.set(image.rgba.subarray(from, from + width * 4), yy * width * 4);
  }
  return { width, height, rgba };
}

/** Number of distinct colours in an image (alpha ignored). */
export function countColours(image) {
  const seen = new Set();
  for (let i = 0; i < image.rgba.length; i += 4) seen.add((image.rgba[i] << 16) | (image.rgba[i + 1] << 8) | image.rgba[i + 2]);
  return seen.size;
}

const LEVELS = [6, 7, 6]; // 6 × 7 × 6 = 252 fixed colours
const level = (v, n) => Math.round((Math.round((v / 255) * (n - 1)) * 255) / (n - 1));

/**
 * Reduce an image to at most 252 colours with error diffusion (Floyd-Steinberg),
 * so each piece can be stored as an 8-bit BMP. Transparency is flattened onto black first.
 * @returns {{width:number, height:number, rgba:Uint8Array}}
 */
export function ditherTo252(image) {
  const { width: W, height: H } = image;
  const px = new Float32Array(W * H * 3);
  for (let i = 0, j = 0; i < W * H; i += 1, j += 4) {
    const a = image.rgba[j + 3] / 255;
    px[i * 3] = image.rgba[j] * a;
    px[i * 3 + 1] = image.rgba[j + 1] * a;
    px[i * 3 + 2] = image.rgba[j + 2] * a;
  }
  const rgba = new Uint8Array(W * H * 4);
  const spread = (x, y, err, f) => {
    if (x < 0 || x >= W || y >= H) return;
    const j = (y * W + x) * 3;
    px[j] += err[0] * f;
    px[j + 1] += err[1] * f;
    px[j + 2] += err[2] * f;
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 3;
      const old = [0, 1, 2].map((k) => Math.max(0, Math.min(255, px[i + k])));
      const q = old.map((v, k) => level(v, LEVELS[k]));
      rgba.set([q[0], q[1], q[2], 255], (y * W + x) * 4);
      const err = old.map((v, k) => v - q[k]);
      spread(x + 1, y, err, 7 / 16);
      spread(x - 1, y + 1, err, 3 / 16);
      spread(x, y + 1, err, 5 / 16);
      spread(x + 1, y + 1, err, 1 / 16);
    }
  }
  return { width: W, height: H, rgba };
}

/**
 * Cut an image the size of the picture area into one piece per cell. The pieces are taken
 * at the column and row edges and have the cell's size; on Beo5 the left and middle
 * columns overlap by one pixel, as on the screen, and on Beo6 the gaps between
 * the cells are skipped (the compiler rotates Beo6 images itself).
 * @param {{width:number,height:number,rgba:Uint8Array}} picture
 * @param {import('../design/models.js').RemoteModel} model
 * @returns {Array<{row:number, column:number, n:number, image:{width:number,height:number,rgba:Uint8Array}}>}
 */
export function cutTiles(picture, model) {
  const { rows, columns } = model.grid;
  const { width: W, height: H } = model.cellPx;
  const tiles = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = columnLeft(model, column);
      tiles.push({ row: row + 1, column: column + 1, n: row * columns + column + 1, image: cropImage(picture, x, rowTop(model, row), W, H) });
    }
  }
  return tiles;
}

/** Bytes the piece takes in the configuration (BMP as the compiler makes it). */
export function tileBytes(image) {
  return encodeBmp(image).data.length;
}

/**
 * Source with image buttons: one page per image, one piece per cell, image only
 * (no text shown), fixed positions. The buttons' text is only a name in the editor.
 * @param {Object} options
 * @param {string} options.name                the source's name
 * @param {Array<{title:string, tiles:Array<{row:number,column:number,n:number,asset:{id:string}}>}>} options.pages
 * @returns {object} the source
 */
export function buildPictureSource({ name, pages }) {
  const source = createSource(name, 'other');
  pages.forEach((page, p) => {
    for (const tile of page.tiles) {
      const button = createButton(`${page.title} ${tile.n}`);
      button.imageId = tile.asset.id;
      button.imagePosition = 'only';
      button.position = { page: p + 1, row: tile.row, column: tile.column };
      button.events = { short: [] };
      source.buttons.push(button);
    }
  });
  return source;
}
