// Image encoder: RGBA -> BMP, as the configuration file expects.
//
// B&O's tool embeds images as complete BMP files. If the image has at most
// 255 colours, it makes an 8-bit palette BMP with RLE8 compression; otherwise an
// uncompressed 24-bit BMP. The header fields are set the way the tool sets them (e.g.
// biSizeImage = file length minus 54, i.e. including the palette).

import { t } from '../i18n.js';

const FILE_HEADER = 14;
const INFO_HEADER = 40;
const HEADERS = FILE_HEADER + INFO_HEADER;
/** 96 dpi in pixels per metre, as in B&O's own images. */
const PIXELS_PER_METER = 3780;
const MAX_PALETTE = 255;

function header(width, height, bitCount, compression, clrUsed) {
  const h = new Uint8Array(HEADERS);
  const dv = new DataView(h.buffer);
  h[0] = 0x42; // 'B'
  h[1] = 0x4d; // 'M'
  dv.setUint32(14, INFO_HEADER, true);
  dv.setInt32(18, width, true);
  dv.setInt32(22, height, true); // positive height: bottom row first
  dv.setUint16(26, 1, true);
  dv.setUint16(28, bitCount, true);
  dv.setUint32(30, compression, true);
  dv.setInt32(38, PIXELS_PER_METER, true);
  dv.setInt32(42, PIXELS_PER_METER, true);
  dv.setUint32(46, clrUsed, true);
  return h;
}

/** The colour at (x, y) as 0xRRGGBB, composited onto black by the alpha channel. */
function pixel(rgba, width, x, y) {
  const i = 4 * (y * width + x);
  const a = rgba[i + 3];
  if (a === 255) return (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
  const mix = (c) => Math.round((c * a) / 255);
  return (mix(rgba[i]) << 16) | (mix(rgba[i + 1]) << 8) | mix(rgba[i + 2]);
}

/**
 * Mirrors an RGBA image across the diagonal: pixel (x, y) becomes (y, x), and width and
 * height swap. This is the rotation B&O's tool applies to Beo6 images
 * before saving them (BitmapUtilities.RotateImage: 270° followed by Rotate180FlipX).
 * @param {{width:number, height:number, rgba:(Uint8Array|Uint8ClampedArray)}} image
 * @returns {{width:number, height:number, rgba:Uint8Array}}
 */
export function transposeImage({ width, height, rgba }) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = 4 * (y * width + x);
      const to = 4 * (x * height + y);
      out[to] = rgba[from];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from + 2];
      out[to + 3] = rgba[from + 3];
    }
  }
  return { width: height, height: width, rgba: out };
}

/**
 * RLE8 using the same method as B&O's tool: runs of equal indexes as
 * (count, index), at least three different ones in a row as an "absolute" block
 * (0, count, index..., optional pad byte), otherwise single pixels as (1, index);
 * (0, 0) after each line and (0, 1) at the end.
 *
 * `rowLength` is the number of indexes per line in `indexes`, `width` the number of
 * real pixels. In `toolQuirks` mode the tool's handling of padding pixels
 * is mimicked (see encodeBmp).
 */
function rle8(indexes, width, rowLength, toolQuirks) {
  const out = [];
  const pad = rowLength - width;
  const leftOnLine = (offset) => width - (offset % rowLength);
  const runLength = (startAt) => {
    let i = startAt + 1;
    while (i < indexes.length && indexes[i] === indexes[i - 1]) i += 1;
    return Math.min(i - startAt, leftOnLine(startAt), 255);
  };
  const literalLength = (startAt) => {
    let i = startAt + 1;
    while (i < indexes.length && indexes[i] !== indexes[i - 1]) i += 1;
    return Math.min(i - startAt - 1, leftOnLine(startAt), 255);
  };
  let pos = 0;
  while (pos < indexes.length) {
    let n = runLength(pos);
    if (n > 1) {
      out.push(n, indexes[pos]);
      pos += n;
    } else {
      n = literalLength(pos);
      if (n >= 3) {
        out.push(0, n);
        for (let i = pos; i < pos + n; i += 1) out.push(indexes[i]);
        if (n % 2 !== 0) out.push(0);
        pos += n;
      } else {
        out.push(1, indexes[pos]);
        pos += 1;
      }
    }
    if (pos % rowLength === 0) {
      out.push(0, 0);
      if (toolQuirks) pos += pad;
    }
  }
  out.push(0, 1);
  return out;
}

/**
 * Encodes an RGBA image as a BMP for the configuration file.
 *
 * @param {{width:number, height:number, rgba:(Uint8Array|Uint8ClampedArray)}} image
 *        `rgba` is row by row from the top-left corner, 4 bytes per pixel.
 *        Transparent pixels are composited onto black (the screen background).
 * @param {{toolQuirks?: boolean, gdiplus?: boolean, bits4?: boolean}} [options]
 *        `toolQuirks: true` mimics B&O's tool byte for byte, including
 *        its bug: a padding pixel per line is counted as an image pixel, and the first
 *        pixel of every following line is skipped when the width is not
 *        divisible by 4. Used only to compare against reference files.
 *        `gdiplus: true` gives the 24-bit file the header GDI+ writes (biSizeImage = 0),
 *        as in B&O's Beo6 files, where the image is rotated and saved with GDI+.
 * @returns {{data: Uint8Array, width: number, height: number, bitCount: (8|24), colors: number}}
 */
export function encodeBmp(image, options = {}) {
  const { width, height, rgba } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(t('The image must be at least 1 pixel wide and 1 pixel high.'));
  }
  if (!rgba || rgba.length !== width * height * 4) {
    throw new Error(t('The image\'s pixel data is {actual} bytes; expected {expected}.', { actual: rgba ? rgba.length : 0, expected: width * height * 4 }));
  }
  const toolQuirks = !!options.toolQuirks;
  // The tool reads the 24-bit file's padding bytes as (black) pixels too.
  const pad = toolQuirks && width % 4 !== 0 ? 4 - (width % 4) : 0;
  const rowLength = width + pad;

  // Palette in the order the colours occur in the BMP file (bottom row first).
  const palette = new Map();
  const indexes = new Uint8Array(rowLength * height);
  let fits = true;
  let at = 0;
  const indexOf = (color) => {
    let idx = palette.get(color);
    if (idx === undefined) {
      idx = palette.size;
      palette.set(color, idx);
    }
    return idx;
  };
  for (let y = height - 1; y >= 0 && fits; y -= 1) {
    for (let x = 0; x < rowLength; x += 1) {
      const idx = indexOf(x < width ? pixel(rgba, width, x, y) : 0);
      if (palette.size > MAX_PALETTE) {
        fits = false;
        break;
      }
      indexes[at] = idx;
      at += 1;
    }
  }

  // EXPERIMENT: a 4-bit BMP (16 colours, uncompressed, BI_RGB) is half the size of
  // 8-bit. B&O's tool never writes it, and it is not shown that the firmware can
  // draw it; so only when the caller asks for it (options.bits4).
  if (fits && options.bits4 && palette.size <= 16 && !toolQuirks) {
    const rowBytes = Math.ceil(width / 8) * 4;
    const offBits = HEADERS + 4 * 16;
    const out = new Uint8Array(offBits + rowBytes * height);
    out.set(header(width, height, 4, 0, palette.size));
    const dv = new DataView(out.buffer);
    dv.setUint32(2, out.length, true);
    dv.setUint32(10, offBits, true);
    dv.setUint32(34, rowBytes * height, true);
    for (const [color, idx] of palette) {
      const p = HEADERS + 4 * idx;
      out[p] = color & 0xff;
      out[p + 1] = (color >> 8) & 0xff;
      out[p + 2] = (color >> 16) & 0xff;
    }
    // `indexes` is already ordered bottom row first, like the BMP file.
    for (let row = 0; row < height; row += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = indexes[row * rowLength + x];
        const at = offBits + row * rowBytes + (x >> 1);
        out[at] |= x % 2 === 0 ? idx << 4 : idx;
      }
    }
    return { data: out, width, height, bitCount: 4, colors: palette.size };
  }

  if (fits) {
    const data = rle8(indexes, width, rowLength, toolQuirks);
    const offBits = HEADERS + 4 * palette.size;
    const out = new Uint8Array(offBits + data.length);
    out.set(header(width, height, 8, 1, palette.size));
    const dv = new DataView(out.buffer);
    dv.setUint32(2, out.length, true);
    dv.setUint32(10, offBits, true);
    dv.setUint32(34, out.length - HEADERS, true);
    for (const [color, idx] of palette) {
      const p = HEADERS + 4 * idx;
      out[p] = color & 0xff; // blue
      out[p + 1] = (color >> 8) & 0xff; // green
      out[p + 2] = (color >> 16) & 0xff; // red
    }
    out.set(data, offBits);
    return { data: out, width, height, bitCount: 8, colors: palette.size };
  }

  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(HEADERS + rowBytes * height);
  out.set(header(width, height, 24, 0, 0));
  const dv = new DataView(out.buffer);
  dv.setUint32(2, out.length, true);
  dv.setUint32(10, HEADERS, true);
  // GDI+ (which B&O's tool uses for the Beo6 images) writes 0 here; that is allowed for BI_RGB.
  dv.setUint32(34, options.gdiplus ? 0 : rowBytes * height, true);
  let p = HEADERS;
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = 0; x < width; x += 1) {
      const color = pixel(rgba, width, x, y);
      out[p + 3 * x] = color & 0xff;
      out[p + 3 * x + 1] = (color >> 8) & 0xff;
      out[p + 3 * x + 2] = (color >> 16) & 0xff;
    }
    p += rowBytes;
  }
  return { data: out, width, height, bitCount: 24, colors: 0 };
}
