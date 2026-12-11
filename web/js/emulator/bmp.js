// Decodes the BMP images stored in the configuration file to RGBA.
//
// B&O's tool embeds two kinds: 8-bit palette images with RLE8 and
// uncompressed 24-bit images. Uncompressed 8-bit and 32-bit are handled just in
// case. A pure function without DOM, so it can also be tested in Node.

import { t } from '../i18n.js';

/** The image cannot be decoded. The message is in the selected language. */
export class BmpDecodeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BmpDecodeError';
  }
}

const MAX_PIXELS = 4096 * 4096;

/**
 * @param {Uint8Array} data  a complete BMP file ("BM...")
 * @returns {{width:number, height:number, rgba:Uint8ClampedArray}}  top row first
 */
export function decodeBmp(data) {
  if (!(data instanceof Uint8Array) || data.length < 54) throw new BmpDecodeError(t('The image is too short to be a BMP file.'));
  if (data[0] !== 0x42 || data[1] !== 0x4d) throw new BmpDecodeError(t('The image does not begin with "BM".'));
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const offBits = dv.getUint32(10, true);
  const infoSize = dv.getUint32(14, true);
  if (infoSize < 40) throw new BmpDecodeError(t('The BMP header is of a type that is not supported.'));
  const width = dv.getInt32(18, true);
  const rawHeight = dv.getInt32(22, true);
  const bitCount = dv.getUint16(28, true);
  const compression = dv.getUint32(30, true);
  let clrUsed = dv.getUint32(46, true);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) {
    throw new BmpDecodeError(t('The BMP image has invalid dimensions ({width}×{height}).', { width, height: rawHeight }));
  }
  if (offBits > data.length) throw new BmpDecodeError(t('The BMP image\'s pixel data lies outside the file.'));

  const rgba = new Uint8ClampedArray(width * height * 4);
  /** Output row for the file's row `y` (BMP normally stores the bottom row first). */
  const outRow = (y) => (topDown ? y : height - 1 - y);
  const put = (x, y, r, g, b) => {
    const o = 4 * (outRow(y) * width + x);
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  };

  if (bitCount === 4) {
    // 4-bit, uncompressed (BI_RGB). Not something B&O's tool writes; used only by
    // the compiler's experiment (options.experimentalBmp4).
    if (compression !== 0) {
      throw new BmpDecodeError(t('BMP compression {compression} is not supported for {bits}-bit images.', { compression, bits: 4 }));
    }
    const paletteAt = 14 + infoSize;
    if (clrUsed === 0 || clrUsed > 16) clrUsed = 16;
    const rowBytes = Math.ceil(width / 8) * 4;
    if (offBits + rowBytes * height > data.length) throw new BmpDecodeError(t('The BMP image is truncated.'));
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const byte = data[offBits + y * rowBytes + (x >> 1)];
        const index = x % 2 === 0 ? byte >> 4 : byte & 0x0f;
        if (index < clrUsed) {
          const p = paletteAt + 4 * index;
          put(x, y, data[p + 2], data[p + 1], data[p]);
        } else {
          put(x, y, 0, 0, 0);
        }
      }
    }
  } else if (bitCount === 8) {
    const paletteAt = 14 + infoSize;
    if (clrUsed === 0 || clrUsed > 256) clrUsed = 256;
    clrUsed = Math.min(clrUsed, Math.max(0, Math.floor((offBits - paletteAt) / 4)));
    const putIndex = (x, y, index) => {
      if (x >= width || y >= height) return; // tolerate runs that extend past the line
      if (index < clrUsed) {
        const p = paletteAt + 4 * index;
        put(x, y, data[p + 2], data[p + 1], data[p]);
      } else {
        put(x, y, 0, 0, 0);
      }
    };
    if (compression === 0) {
      const rowBytes = Math.ceil(width / 4) * 4;
      if (offBits + rowBytes * height > data.length) throw new BmpDecodeError(t('The BMP image is truncated.'));
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) putIndex(x, y, data[offBits + y * rowBytes + x]);
      }
    } else if (compression === 1) {
      // RLE8: (count, index) | (0, 0) end of line | (0, 1) end | (0, 2, dx, dy) delta |
      // (0, n >= 3) n raw indices, padded to an even number of bytes.
      for (let i = 0; i < width * height; i += 1) rgba[4 * i + 3] = 255; // untouched pixels are black
      let p = offBits;
      let x = 0;
      let y = 0;
      while (p + 1 < data.length && y < height) {
        const count = data[p];
        const value = data[p + 1];
        p += 2;
        if (count > 0) {
          for (let k = 0; k < count; k += 1) putIndex(x + k, y, value);
          x += count;
        } else if (value === 0) {
          x = 0;
          y += 1;
        } else if (value === 1) {
          break;
        } else if (value === 2) {
          if (p + 1 >= data.length) break;
          x += data[p];
          y += data[p + 1];
          p += 2;
        } else {
          if (p + value > data.length) throw new BmpDecodeError(t('The BMP image\'s RLE data is truncated.'));
          for (let k = 0; k < value; k += 1) putIndex(x + k, y, data[p + k]);
          x += value;
          p += value + (value & 1);
        }
      }
    } else {
      throw new BmpDecodeError(t('BMP compression {compression} is not supported for {bits}-bit images.', { compression, bits: 8 }));
    }
  } else if (bitCount === 24 || bitCount === 32) {
    if (compression !== 0 && !(bitCount === 32 && compression === 3)) {
      throw new BmpDecodeError(t('BMP compression {compression} is not supported for {bits}-bit images.', { compression, bits: bitCount }));
    }
    const bytesPerPixel = bitCount / 8;
    const rowBytes = Math.ceil((width * bytesPerPixel) / 4) * 4;
    if (offBits + rowBytes * (height - 1) + width * bytesPerPixel > data.length) {
      throw new BmpDecodeError(t('The BMP image is truncated.'));
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = offBits + y * rowBytes + x * bytesPerPixel;
        put(x, y, data[p + 2], data[p + 1], data[p]);
      }
    }
  } else {
    throw new BmpDecodeError(t('BMP images with {bits} bits per pixel are not supported.', { bits: bitCount }));
  }
  return { width, height, rgba };
}
