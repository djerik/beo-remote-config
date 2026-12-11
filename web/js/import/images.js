// Images from B&O's files to the design's images (PNG as a data URL).
//
// B&O's tool uses BMP files; in a compiled file they are stored as 8-bit RLE
// or 24-bit BMP. They are decoded with the emulator's BMP reader and packed as PNG.
// The PNG encoder here is written in-house (no libraries): RGB or RGBA, 8 bits,
// no filter; the zlib stream is made with the platform's CompressionStream, and if
// that does not exist, uncompressed blocks are used.

import { decodeBmp } from '../emulator/bmp.js';
import { t } from '../i18n.js';

let crcTable = null;
function crc32(bytes, crc = 0xffffffff) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let c = crc;
  for (let i = 0; i < bytes.length; i += 1) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c >>> 0;
}

/** CRC-32 as in ZIP and PNG. */
export function crc32Zip(bytes) {
  return (crc32(bytes) ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** Reads a whole stream into one Uint8Array. */
export async function streamBytes(readable) {
  const reader = readable.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Sends bytes through a (De)CompressionStream. */
export async function pipeThrough(bytes, transform) {
  const writer = transform.writable.getWriter();
  // Write errors also show up on the reading side; avoid an unhandled rejection here.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return streamBytes(transform.readable);
}

async function zlib(data) {
  if (typeof CompressionStream === 'function') {
    try {
      return await pipeThrough(data, new CompressionStream('deflate'));
    } catch {
      // Falls back to uncompressed blocks.
    }
  }
  const blocks = Math.max(1, Math.ceil(data.length / 0xffff));
  const out = new Uint8Array(2 + data.length + 5 * blocks + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  for (let i = 0; i < blocks; i += 1) {
    const part = data.subarray(i * 0xffff, Math.min(data.length, (i + 1) * 0xffff));
    out[at] = i === blocks - 1 ? 1 : 0;
    out[at + 1] = part.length & 0xff;
    out[at + 2] = part.length >>> 8;
    out[at + 3] = ~part.length & 0xff;
    out[at + 4] = (~part.length >>> 8) & 0xff;
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  new DataView(out.buffer).setUint32(at, adler32(data));
  return out;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32Zip(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Encodes RGBA as PNG. If all pixels are opaque, RGB is written without an alpha channel.
 * @param {{width:number, height:number, rgba:(Uint8Array|Uint8ClampedArray)}} image
 * @returns {Promise<Uint8Array>}
 */
export async function encodePng({ width, height, rgba }) {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      opaque = false;
      break;
    }
  }
  const bpp = opaque ? 3 : 4;
  const raw = new Uint8Array(height * (1 + width * bpp));
  let at = 0;
  for (let y = 0; y < height; y += 1) {
    raw[at] = 0; // filter: none
    at += 1;
    for (let x = 0; x < width; x += 1) {
      const p = 4 * (y * width + x);
      raw[at] = rgba[p];
      raw[at + 1] = rgba[p + 1];
      raw[at + 2] = rgba[p + 2];
      if (!opaque) raw[at + 3] = rgba[p + 3];
      at += bpp;
    }
  }
  const header = new Uint8Array(13);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  header[8] = 8;
  header[9] = opaque ? 2 : 6;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Bytes as base64 (works in both the browser and Node). */
export function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const isPng = (b) => b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isBmp = (b) => b.length > 54 && b[0] === 0x42 && b[1] === 0x4d;

/**
 * Makes an image for the design from an image file's bytes.
 *
 * BMP is decoded and packed as PNG; PNG is used as it is. Other formats (JPEG,
 * GIF) need a browser: pass `convert`, which decodes to RGBA.
 *
 * @param {Uint8Array} bytes
 * @param {{id:string, name:string, label?:string, convert?:(bytes:Uint8Array)=>Promise<{width:number,height:number,rgba:Uint8Array|Uint8ClampedArray}>}} o
 * @returns {Promise<import('../design/model.js').ImageAsset>}
 * @throws {Error} with text in the chosen language
 */
export async function assetFromImageBytes(bytes, { id, name, label, convert }) {
  let width;
  let height;
  let png;
  if (isPng(bytes)) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    width = dv.getUint32(16);
    height = dv.getUint32(20);
    png = bytes;
  } else {
    let decoded;
    if (isBmp(bytes)) decoded = decodeBmp(bytes);
    else if (typeof convert === 'function') decoded = await convert(bytes);
    else throw new Error(t('The image format cannot be read here (only BMP and PNG).'));
    ({ width, height } = decoded);
    png = await encodePng(decoded);
  }
  return {
    id,
    name,
    width,
    height,
    dataUrl: `data:image/png;base64,${toBase64(png)}`,
    origin: { db: 'bo-tool', label: label ?? t('Imported from B&O’s tool') },
  };
}
