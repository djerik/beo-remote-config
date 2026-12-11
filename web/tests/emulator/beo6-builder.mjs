// Builds small Beo6 configurations (version 0.23, 104 bytes per record) for testing
// the emulator. The layout follows analysis/02-config-format.md and the orderings
// B&O's serializer uses; it is for tests only and does not write every field a real
// file has (e.g. the "opened" rectangle is always 0,0,320,240).

import { crc32Beo } from '../../js/cfg/binary.js';

const START = 0x08010000;
const HEADER = 0x70;
const RECORD = 104;

/** A small uncompressed 24-bit BMP. `pixel(x, y)` gives [r, g, b], top row first. */
export function bmp24(width, height, pixel) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  dv.setUint32(2, size, true);
  dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true);
  dv.setInt32(18, width, true);
  dv.setInt32(22, height, true); // bottom row first
  dv.setUint16(26, 1, true);
  dv.setUint16(28, 24, true);
  dv.setUint32(34, row * height, true);
  for (let y = 0; y < height; y += 1) {
    const o = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      out[o + 3 * x] = b; out[o + 3 * x + 1] = g; out[o + 3 * x + 2] = r;
    }
  }
  return out;
}

/**
 * @param {Object} spec
 * @param {number} spec.start                      index of the start record
 * @param {string[]} spec.strings                  string 0 must be ''
 * @param {Object[]} spec.buttons                  see below; the index is the id
 * @param {{data:Uint8Array, width:number, height:number}[]} [spec.images]  stored dimensions
 * @param {{protocol:number, flags?:number, words:number[]}[]} [spec.codes]
 * @param {{type:number, params:number[]}[]} [spec.actions]
 * @param {{height:number, glyphs:{unicode:number, width:number}[]}} [spec.font]
 */
export function buildBeo6(spec) {
  const buttons = spec.buttons;
  const strings = spec.strings;
  const images = spec.images ?? [];
  const codes = spec.codes ?? [];
  const actions = spec.actions ?? [];
  const font = spec.font ?? { height: 24, glyphs: [] };
  const fontHeight = font.height;
  const glyphs = [...font.glyphs].sort((a, b) => a.unicode - b.unicode);

  const align = (n, a) => Math.ceil(n / a) * a;
  // Fixed tables
  let pos = HEADER + buttons.length * RECORD;
  const stringsAt = pos; pos += 4 * strings.length;
  const imagesAt = align(pos, 4); pos = imagesAt + 16 * images.length;
  const imageData = images.map((img) => { pos = align(pos, 4); const at = pos; pos += img.data.length; return at; });
  pos = align(pos, 4);
  const codesAt = pos; pos += 12 * codes.length;
  const actionsAt = pos; pos += 12 * actions.length;
  const uniAt = pos; pos += 2 * glyphs.length;
  const glyphAt = pos;
  const glyphOffsets = [];
  let gsize = 0;
  for (const g of glyphs) { glyphOffsets.push(gsize); gsize += g.width * fontHeight; }
  pos += gsize;
  const widthAt = pos; pos += glyphs.length;
  pos = align(pos, 4);
  const offsetAt = pos; pos += 4 * glyphs.length;

  // Heap
  const heap = [];
  let heapPos = align(pos, 4);
  const put = (bytes, a = 2) => {
    heapPos = align(heapPos, a);
    const at = heapPos;
    heap.push([at, bytes]);
    heapPos += bytes.length;
    return START + at;
  };
  const u16s = (list) => {
    if (!list.length) return START + pos - 1;
    const b = new Uint8Array(2 * list.length);
    list.forEach((v, i) => { b[2 * i] = v & 0xff; b[2 * i + 1] = v >> 8; });
    return put(b, 2);
  };
  const stringPtrs = strings.map((text) => {
    const b = new Uint8Array(2 * text.length + 2);
    for (let i = 0; i < text.length; i += 1) { b[2 * i] = text.charCodeAt(i) & 0xff; b[2 * i + 1] = text.charCodeAt(i) >> 8; }
    return put(b, 2);
  });
  const codePtrs = codes.map((c) => {
    const b = new Uint8Array(4 * c.words.length);
    const dv = new DataView(b.buffer);
    c.words.forEach((w, i) => dv.setUint32(4 * i, w >>> 0, true));
    return put(b, 4);
  });
  const actionPtrs = actions.map((a) => u16s(a.params));
  const recordPtrs = buttons.map((b) => {
    const acts = b.actions ?? [];
    return {
      actIds: u16s(acts.map((a) => a.action)),
      actEvents: u16s(acts.map((a) => a.event)),
      images: u16s(b.images ?? []),
      irCodes: u16s((b.ir ?? []).map((x) => x.code)),
      irEvents: u16s((b.ir ?? []).map((x) => x.event)),
      children: u16s(b.children ?? []),
    };
  });
  const total = align(heapPos, 4);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  const u8 = (o, v) => { out[o] = v; };
  const u16 = (o, v) => dv.setUint16(o, v, true);
  const u32 = (o, v) => dv.setUint32(o, v >>> 0, true);

  // Header
  out.set(new TextEncoder().encode('Beo5Cfg'), 8);
  u16(0x10, 0); u16(0x12, 23); u32(0x14, START);
  u16(0x18, 240); u16(0x1a, 320); u16(0x1c, 5); u16(0x1e, 3); u16(0x20, 0); u16(0x22, 1);
  u16(0x24, spec.start); u16(0x26, spec.start); u16(0x28, spec.start);
  u32(0x2c, buttons.length); u16(0x30, buttons.length); u16(0x32, buttons.length); u32(0x34, START + HEADER);
  u32(0x38, strings.length); u32(0x3c, START + stringsAt);
  u32(0x40, images.length); u32(0x44, images.length ? START + imagesAt : START);
  u32(0x48, codes.length); u32(0x4c, codes.length ? START + codesAt : START);
  u32(0x50, actions.length); u32(0x54, actions.length ? START + actionsAt : START);
  u16(0x58, glyphs.length); u8(0x5a, fontHeight);
  u16(0x5c, glyphs.length ? glyphs[0].unicode : 0); u16(0x5e, glyphs.length ? glyphs.at(-1).unicode : 0);
  u32(0x60, START + uniAt); u32(0x64, START + glyphAt); u32(0x68, START + widthAt); u32(0x6c, START + offsetAt);

  // Records
  buttons.forEach((b, i) => {
    const o = HEADER + i * RECORD;
    const p = recordPtrs[i];
    const cls = b.cls ?? 0;
    u16(o, i);
    u16(o + 2, ((b.dynamic ? 1 : 0) << 15) | cls);
    u16(o + 4, b.left ?? 0); u16(o + 6, b.top ?? 0); u16(o + 8, b.width ?? 0); u16(o + 10, b.height ?? 0);
    u8(o + 12, b.row ?? 0); u8(o + 13, b.column ?? 0);
    u16(o + 14, b.caption ?? 0); u32(o + 16, b.color ?? 0xffffff);
    u32(o + 20, (b.actions ?? []).length); u32(o + 24, p.actIds); u32(o + 28, p.actEvents);
    if (cls === 0) {
      const q = o + 0x20;
      u16(q, b.leave ?? 0); u16(q + 2, b.leave2 ?? 0); u16(q + 4, b.leaveLong ?? 0);
      u16(q + 8, b.pagesNumber ?? 0); u16(q + 10, b.currentPage ?? 0); u16(q + 12, b.menuCaption ?? 0);
      u32(q + 0x10, (b.images ?? []).length); u32(q + 0x14, p.images);
      u8(q + 0x1e, 255);
      u32(q + 0x20, (b.ir ?? []).length); u32(q + 0x24, p.irCodes); u32(q + 0x28, p.irEvents);
      u32(q + 0x2c, b.type ?? 0);
      u32(q + 0x34, (b.children ?? []).length); u32(q + 0x38, p.children);
      u16(o + 0x64, 320); u16(o + 0x66, 240);
    } else if (cls === 3) {
      u8(o + 0x20, b.textAlign ?? 0);
    }
  });
  stringPtrs.forEach((ptr, i) => u32(stringsAt + 4 * i, ptr));
  images.forEach((img, i) => {
    const o = imagesAt + 16 * i;
    u16(o, i); u16(o + 4, img.width); u16(o + 6, img.height); u32(o + 8, img.data.length); u32(o + 12, START + imageData[i]);
    out.set(img.data, imageData[i]);
  });
  codes.forEach((c, i) => {
    const o = codesAt + 12 * i;
    u16(o, i); u8(o + 2, c.protocol); u8(o + 3, c.flags ?? 0); u32(o + 4, 4 * c.words.length); u32(o + 8, codePtrs[i]);
  });
  actions.forEach((a, i) => {
    const o = actionsAt + 12 * i;
    u16(o, i); u16(o + 2, a.type); u32(o + 4, a.params.length); u32(o + 8, actionPtrs[i]);
  });
  glyphs.forEach((g, i) => {
    u16(uniAt + 2 * i, g.unicode);
    u8(widthAt + i, g.width);
    u32(offsetAt + 4 * i, glyphOffsets[i]);
    out.fill(0x80, glyphAt + glyphOffsets[i], glyphAt + glyphOffsets[i] + g.width * fontHeight);
  });
  for (const [at, bytes] of heap) out.set(bytes, at);
  u32(4, out.length);
  u32(0, crc32Beo(out));
  return out;
}
