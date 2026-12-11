// Reads a Beo5Cfg file into tables and writes tables back out.
//
// The tables are plain JS objects without pointers: buttons refer to strings,
// images, codes and other buttons by index. writeConfig lays everything out in the
// order B&O's serializer uses, and computes pointers, size and CRC.
//
// Beo5 (format version 0.46, 84 bytes per button record) and Beo6/"T9" (format version
// 0.23, 104 bytes per container record, action table, static/dynamic part). A Beo6
// table has `model: 'beo6'`; its records also have `id` (not always equal to
// the index), `containerClass`, `subclass`, `dynamic`, `actions` and `opened`.

import {
  START_ADDRESS, HEADER_SIZE, BUTTON_SIZE, IMAGE_ENTRY_SIZE, CODE_ENTRY_SIZE, MAGIC,
  HEADER_SIZE_BEO6, CONTAINER_SIZE_BEO6, ACTION_ENTRY_SIZE, CONTAINER_CLASS,
  PROTOCOL, crc32Beo, align, ByteWriter,
} from './binary.js';
import { t } from '../i18n.js';

/** Error in a configuration file's structure. */
export class ConfigFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigFormatError';
  }
}

/**
 * Where in a third-party code's data block the pointers to lists in the heap are.
 * `count` and `ptr` are word indexes; `kind` is 'bits' (bit count, MSB first, padded
 * to whole bytes) or 'u32' (count of 32-bit words).
 */
export const CODE_LISTS = Object.freeze({
  [PROTOCOL.NEC]: [{ count: 16, ptr: 17, kind: 'bits' }, { count: 18, ptr: 19, kind: 'bits' }],
  [PROTOCOL.BITSTREAM]: [{ count: 14, ptr: 15, kind: 'bits' }, { count: 16, ptr: 17, kind: 'bits' }],
  [PROTOCOL.RAW]: [{ count: 4, ptr: 5, kind: 'u32' }, { count: 6, ptr: 7, kind: 'u32' }],
});

/**
 * @typedef {Object} ButtonRecord
 * @property {number} left @property {number} top @property {number} width @property {number} height
 * @property {number} row @property {number} column
 * @property {number} caption        string index
 * @property {number} captionColor   B<<16 | G<<8 | R
 * @property {number} leave @property {number} leave2 @property {number} leaveLong
 * @property {number} disablePattern
 * @property {number} pagesNumber @property {number} currentPage
 * @property {number} menuCaption    string index
 * @property {number[]} images       image ids
 * @property {number} hideGroup @property {number} channel @property {number} channelGroup
 * @property {number} irPowerMode @property {number} alignType
 * @property {{event:number, code:number}[]} ir
 * @property {number} type           bit mask, see TYPE in binary.js
 * @property {number} animationType
 * @property {number} actionOnKeyRelease @property {number} longPressTimeout
 * @property {number[]} children     button ids
 * @property {number} channelDelay @property {number} zeroesBeforeChannel
 *
 * @typedef {Object} CodeRecord
 * @property {number} protocol
 * @property {number} flags
 * @property {number[]} words        the data block as 32-bit words; pointer words are 0
 * @property {{word:number, kind:('bits'|'u32'), bytes:Uint8Array}[]} lists
 *           lists in the heap that word `word` points to
 *
 * @typedef {Object} ConfigTables
 * @property {Object} header
 * @property {ButtonRecord[]} buttons
 * @property {string[]} strings      as stored in the file (UTF-16 code units)
 * @property {{type:number, width:number, height:number, data:Uint8Array}[]} images
 * @property {CodeRecord[]} codes
 * @property {{height:number, glyphs:{unicode:number, width:number, pixels:Uint8Array}[]}} font
 */

/** An empty button record with B&O's default values. */
export function emptyButton() {
  return {
    left: 0, top: 0, width: 0, height: 0, row: 0, column: 0,
    caption: 0, captionColor: 0xffffff,
    leave: 0, leave2: 0, leaveLong: 0, disablePattern: 0,
    pagesNumber: 0, currentPage: 0, menuCaption: 0,
    images: [], hideGroup: 0, channel: 0, channelGroup: 0,
    irPowerMode: 255, alignType: 0,
    ir: [], type: 0, animationType: 0,
    actionOnKeyRelease: 0, longPressTimeout: 0,
    children: [], channelDelay: 0, zeroesBeforeChannel: 0,
  };
}

/**
 * Reads a Beo5Cfg file. Throws ConfigFormatError if the file cannot be read.
 * The CRC is not checked here; use validateConfig for that.
 *
 * A Beo6 file is rejected as before unless the caller asks for it
 * (`allowBeo6: true`); then the tables come with `model: 'beo6'`. Code that only
 * knows the Beo5 tables (e.g. the import) therefore still gets a clear error.
 * @param {Uint8Array} bytes
 * @param {{allowBeo6?: boolean}} [options]
 * @returns {ConfigTables}
 */
export function parseConfig(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array)) throw new ConfigFormatError(t('The configuration must be a Uint8Array.'));
  if (bytes.length < HEADER_SIZE) throw new ConfigFormatError(t('The file is too short to be a configuration.'));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => dv.getUint16(o, true);
  const u32 = (o) => dv.getUint32(o, true);

  for (let i = 0; i < MAGIC.length; i += 1) {
    if (bytes[8 + i] !== MAGIC.charCodeAt(i)) throw new ConfigFormatError(t('The file is missing the "Beo5Cfg" signature.'));
  }
  const size = u32(4);
  if (size !== bytes.length) {
    throw new ConfigFormatError(t('The file\'s length ({length}) does not match the size field ({size}).', { length: bytes.length, size }));
  }
  const header = {
    major: u16(0x10),
    minor: u16(0x12),
    startAddress: u32(0x14),
    screenHeight: u16(0x18),
    screenWidth: u16(0x1a),
    screenLines: u16(0x1c),
    screenColumns: u16(0x1e),
    touchMode: u16(0x20),
    languages: u16(0x22),
    startButtonId: u16(0x24),
    beo4StartButtonId: u16(0x26),
    beo5StartButtonId: u16(0x28),
  };
  const beo6 = header.screenWidth === 320;
  if (beo6 && options.allowBeo6 !== true) throw new ConfigFormatError(t('This is a Beo6 configuration; only Beo5 is supported.'));
  if (beo6 && bytes.length < HEADER_SIZE_BEO6) throw new ConfigFormatError(t('The file is too short to be a configuration.'));
  // Field positions after the common part of the header (see analysis/02-config-format.md).
  const at = beo6
    ? { buttons: 0x34, strings: 0x38, images: 0x40, codes: 0x48, actions: 0x50, font: 0x58, fontPtrs: 0x60 }
    : { buttons: 0x30, strings: 0x34, images: 0x3c, codes: 0x44, actions: -1, font: 0x4c, fontPtrs: 0x54 };
  if (beo6) {
    header.staticButtonsCount = u16(0x30);
    header.dynamicButtonsOffset = u16(0x32);
  }

  const start = header.startAddress;
  // `what` says what is being read; it is a text or a function returning
  // the text (so it is only built when there actually is an error to report).
  const say = (what) => (typeof what === 'function' ? what() : what);
  const off = (ptr, what) => {
    const o = ptr - start;
    if (!(o >= 0 && o < bytes.length)) {
      throw new ConfigFormatError(t('The pointer to {what} (0x{pointer}) points outside the file.', { what: say(what), pointer: (ptr >>> 0).toString(16) }));
    }
    return o;
  };
  const need = (o, n, what) => {
    if (o + n > bytes.length) throw new ConfigFormatError(t('{what} extends beyond the end of the file.', { what: say(what) }));
  };
  const u16list = (ptr, n, what) => {
    if (n === 0) return [];
    const o = off(ptr, what);
    need(o, 2 * n, what);
    const out = new Array(n);
    for (let i = 0; i < n; i += 1) out[i] = u16(o + 2 * i);
    return out;
  };

  const buttonsCount = u32(0x2c);
  const buttonsPtr = u32(at.buttons);
  const stringsCount = u32(at.strings);
  const stringsPtr = u32(at.strings + 4);
  const imagesCount = u32(at.images);
  const imagesPtr = u32(at.images + 4);
  const codesCount = u32(at.codes);
  const codesPtr = u32(at.codes + 4);
  const fontCount = u16(at.font);
  const fontHeight = bytes[at.font + 2];

  // Buttons
  const buttons = [];
  const bBase = buttonsCount ? off(buttonsPtr, () => t('the button table')) : 0;
  need(bBase, buttonsCount * (beo6 ? CONTAINER_SIZE_BEO6 : BUTTON_SIZE), () => t('The button table'));
  for (let i = 0; beo6 && i < buttonsCount; i += 1) {
    const o = bBase + i * CONTAINER_SIZE_BEO6;
    const cls = u16(o + 2);
    const nActions = u32(o + 0x14);
    const actionIds = u16list(u32(o + 0x18), nActions, () => t('the action list in container {i}', { i }));
    const actionEvents = u16list(u32(o + 0x1c), nActions, () => t('the action list in container {i}', { i }));
    const record = {
      ...emptyButton(),
      id: u16(o),
      containerClass: cls & 0x7f,
      subclass: (cls >>> 7) & 0xff,
      dynamic: cls >>> 15,
      left: u16(o + 0x04),
      top: u16(o + 0x06),
      width: u16(o + 0x08),
      height: u16(o + 0x0a),
      row: bytes[o + 0x0c],
      column: bytes[o + 0x0d],
      caption: u16(o + 0x0e),
      captionColor: u32(o + 0x10),
      actions: actionIds.map((action, k) => ({ event: actionEvents[k], action })),
      opened: { left: 0, top: 0, width: 0, height: 0 },
    };
    if (record.containerClass !== CONTAINER_CLASS.BUTTON) {
      // Text field, list and text box have no button fields; the text box has only the alignment.
      record.irPowerMode = 0;
      record.alignType = record.containerClass === CONTAINER_CLASS.TEXTBOX ? bytes[o + 0x20] : 0;
      buttons.push(record);
      continue;
    }
    const b = o + 0x0c; // the button fields sit 0x0c further on than on Beo5
    const nImages = u32(b + 0x24);
    const nIr = u32(b + 0x34);
    const nChildren = u32(b + 0x48);
    const irCodes = u16list(u32(b + 0x38), nIr, () => t('the code list in button {i}', { i }));
    const irEvents = u16list(u32(b + 0x3c), nIr, () => t('the event list in button {i}', { i }));
    const lp = u16(b + 0x46);
    Object.assign(record, {
      leave: u16(b + 0x14),
      leave2: u16(b + 0x16),
      leaveLong: u16(b + 0x18),
      disablePattern: u16(b + 0x1a),
      pagesNumber: u16(b + 0x1c),
      currentPage: u16(b + 0x1e),
      menuCaption: u16(b + 0x20),
      images: u16list(u32(b + 0x28), nImages, () => t('the image list in button {i}', { i })),
      hideGroup: u16(b + 0x2c),
      channel: u16(b + 0x2e),
      channelGroup: u16(b + 0x30),
      irPowerMode: bytes[b + 0x32],
      alignType: bytes[b + 0x33],
      ir: irCodes.map((code, k) => ({ event: irEvents[k], code })),
      type: u32(b + 0x40),
      animationType: u16(b + 0x44),
      actionOnKeyRelease: lp >>> 15,
      longPressTimeout: lp & 0x7fff,
      children: u16list(u32(b + 0x4c), nChildren, () => t('the child list in button {i}', { i })),
      channelDelay: u16(b + 0x50),
      zeroesBeforeChannel: u16(b + 0x52),
      opened: { left: u16(o + 0x60), top: u16(o + 0x62), width: u16(o + 0x64), height: u16(o + 0x66) },
    });
    buttons.push(record);
  }
  for (let i = 0; !beo6 && i < buttonsCount; i += 1) {
    const o = bBase + i * BUTTON_SIZE;
    const id = u16(o);
    if (id !== i) throw new ConfigFormatError(t('Button record {i} has id {id}; the id must equal the index.', { i, id }));
    const nImages = u32(o + 0x24);
    const nIr = u32(o + 0x34);
    const nChildren = u32(o + 0x48);
    const irCodes = u16list(u32(o + 0x38), nIr, () => t('the code list in button {i}', { i }));
    const irEvents = u16list(u32(o + 0x3c), nIr, () => t('the event list in button {i}', { i }));
    const lp = u16(o + 0x46);
    buttons.push({
      left: u16(o + 0x02),
      top: u16(o + 0x04),
      width: u16(o + 0x06),
      height: u16(o + 0x08),
      row: bytes[o + 0x0a],
      column: bytes[o + 0x0b],
      caption: u16(o + 0x0c),
      captionColor: u32(o + 0x10),
      leave: u16(o + 0x14),
      leave2: u16(o + 0x16),
      leaveLong: u16(o + 0x18),
      disablePattern: u16(o + 0x1a),
      pagesNumber: u16(o + 0x1c),
      currentPage: u16(o + 0x1e),
      menuCaption: u16(o + 0x20),
      images: u16list(u32(o + 0x28), nImages, () => t('the image list in button {i}', { i })),
      hideGroup: u16(o + 0x2c),
      channel: u16(o + 0x2e),
      channelGroup: u16(o + 0x30),
      irPowerMode: bytes[o + 0x32],
      alignType: bytes[o + 0x33],
      ir: irCodes.map((code, k) => ({ event: irEvents[k], code })),
      type: u32(o + 0x40),
      animationType: u16(o + 0x44),
      actionOnKeyRelease: lp >>> 15,
      longPressTimeout: lp & 0x7fff,
      children: u16list(u32(o + 0x4c), nChildren, () => t('the child list in button {i}', { i })),
      channelDelay: u16(o + 0x50),
      zeroesBeforeChannel: u16(o + 0x52),
    });
  }

  // Strings
  const strings = [];
  const sBase = stringsCount ? off(stringsPtr, () => t('the string index')) : 0;
  need(sBase, stringsCount * 4, () => t('The string index'));
  for (let i = 0; i < stringsCount; i += 1) {
    let o = off(u32(sBase + 4 * i), () => t('text {i}', { i }));
    let s = '';
    for (;;) {
      need(o, 2, () => t('Text {i}', { i }));
      const c = u16(o);
      if (c === 0) break;
      s += String.fromCharCode(c);
      o += 2;
    }
    strings.push(s);
  }

  // Images
  const images = [];
  const iBase = imagesCount ? off(imagesPtr, () => t('the image table')) : 0;
  need(iBase, imagesCount * IMAGE_ENTRY_SIZE, () => t('The image table'));
  for (let i = 0; i < imagesCount; i += 1) {
    const o = iBase + i * IMAGE_ENTRY_SIZE;
    if (u16(o) !== i) throw new ConfigFormatError(t('Image record {i} has id {id}.', { i, id: u16(o) }));
    const len = u32(o + 8);
    const d = off(u32(o + 12), () => t('image {i}', { i }));
    need(d, len, () => t('Image {i}', { i }));
    images.push({ type: u16(o + 2), width: u16(o + 4), height: u16(o + 6), data: bytes.slice(d, d + len) });
  }

  // IR codes
  const codes = [];
  const cBase = codesCount ? off(codesPtr, () => t('the code table')) : 0;
  need(cBase, codesCount * CODE_ENTRY_SIZE, () => t('The code table'));
  for (let i = 0; i < codesCount; i += 1) {
    const o = cBase + i * CODE_ENTRY_SIZE;
    if (u16(o) !== i) throw new ConfigFormatError(t('Code record {i} has id {id}.', { i, id: u16(o) }));
    const protocol = bytes[o + 2];
    const flags = bytes[o + 3];
    const len = u32(o + 4);
    if (len % 4 !== 0) throw new ConfigFormatError(t('Code {i} has a data block that is not a whole number of 32-bit words.', { i }));
    const d = len ? off(u32(o + 8), () => t('the data block in code {i}', { i })) : 0;
    need(d, len, () => t('The data block in code {i}', { i }));
    const words = [];
    for (let k = 0; k < len / 4; k += 1) words.push(u32(d + 4 * k));
    const lists = [];
    for (const spec of CODE_LISTS[protocol] || []) {
      if (spec.ptr >= words.length) throw new ConfigFormatError(t('Code {i} is shorter than the protocol requires.', { i }));
      const n = words[spec.count];
      const ptr = words[spec.ptr];
      if (n === 0 && ptr === 0) continue; // RAW without an alternative list: 0, 0
      const byteLen = spec.kind === 'bits' ? Math.ceil(n / 8) : n * 4;
      let data = new Uint8Array(0);
      if (byteLen > 0) {
        const lo = off(ptr, () => t('a list in code {i}', { i }));
        need(lo, byteLen, () => t('A list in code {i}', { i }));
        data = bytes.slice(lo, lo + byteLen);
      }
      lists.push({ word: spec.ptr, kind: spec.kind, bytes: data });
      words[spec.ptr] = 0;
    }
    codes.push({ protocol, flags, words, lists });
  }

  // Beo6 actions (12 bytes per record, the parameters are u16 in the structure part)
  const actions = [];
  if (beo6) {
    const actionsCount = u32(at.actions);
    const aBase = actionsCount ? off(u32(at.actions + 4), () => t('the action table')) : 0;
    need(aBase, actionsCount * ACTION_ENTRY_SIZE, () => t('The action table'));
    for (let i = 0; i < actionsCount; i += 1) {
      const o = aBase + i * ACTION_ENTRY_SIZE;
      if (u16(o) !== i) throw new ConfigFormatError(t('Action record {i} has id {id}.', { i, id: u16(o) }));
      const n = u32(o + 4);
      actions.push({ type: u16(o + 2), params: n ? u16list(u32(o + 8), n, () => t('the parameters of action {i}', { i })) : [] });
    }
  }

  // Font (extra glyphs only; the firmware has the common characters itself)
  const glyphs = [];
  if (fontCount) {
    const uBase = off(u32(at.fontPtrs), () => t('the font\'s Unicode table'));
    const gBase = off(u32(at.fontPtrs + 4), () => t('the font\'s glyph data'));
    const wBase = off(u32(at.fontPtrs + 8), () => t('the font\'s width table'));
    const oBase = off(u32(at.fontPtrs + 12), () => t('the font\'s offset table'));
    need(uBase, 2 * fontCount, () => t('The font\'s Unicode table'));
    need(wBase, fontCount, () => t('The font\'s width table'));
    need(oBase, 4 * fontCount, () => t('The font\'s offset table'));
    for (let i = 0; i < fontCount; i += 1) {
      const width = bytes[wBase + i];
      const g = gBase + u32(oBase + 4 * i);
      need(g, width * fontHeight, () => t('Glyph {i}', { i }));
      glyphs.push({ unicode: u16(uBase + 2 * i), width, pixels: bytes.slice(g, g + width * fontHeight) });
    }
  }

  if (beo6) return { model: 'beo6', header, buttons, strings, images, codes, actions, font: { height: fontHeight, glyphs } };
  return { header, buttons, strings, images, codes, font: { height: fontHeight, glyphs } };
}

/**
 * Writes tables out as a complete Beo5Cfg file with pointers, size and CRC.
 *
 * The order follows B&O's serializer: header, button records, string index,
 * image table + image data, code table, font, and finally the heap with
 * (1) the third-party codes' bit and edge lists, (2) the buttons' id lists,
 * (3) the strings and (4) the codes' data blocks.
 * @param {ConfigTables} tables
 * @returns {Uint8Array}
 */
export function writeConfig(tables) {
  if (tables.model === 'beo6') return writeConfigBeo6(tables);
  const h = tables.header;
  const start = h.startAddress >>> 0;
  const nb = tables.buttons.length;
  const ns = tables.strings.length;
  const ni = tables.images.length;
  const nc = tables.codes.length;
  const ng = tables.font.glyphs.length;
  const fontHeight = tables.font.height;

  // The structure part's layout can be computed up front; the heap starts right after.
  let o = HEADER_SIZE + nb * BUTTON_SIZE;
  o = align(o, 4);
  const stringsOff = o;
  o += 4 * ns;
  o = align(o, 4);
  const imagesOff = o;
  o += IMAGE_ENTRY_SIZE * ni;
  const imageDataOff = [];
  for (const img of tables.images) {
    o = align(o, 4);
    imageDataOff.push(o);
    o += img.data.length;
  }
  o = align(o, 4);
  const codesOff = o;
  o += CODE_ENTRY_SIZE * nc;
  o = align(o, 4);
  const fontUnicodesOff = o;
  o += 2 * ng;
  const fontBytesOff = o;
  for (const g of tables.font.glyphs) {
    if (g.pixels.length !== g.width * fontHeight) {
      throw new ConfigFormatError(t('The glyph U+{code} has {actual} bytes; expected {expected}.', { code: g.unicode.toString(16), actual: g.pixels.length, expected: g.width * fontHeight }));
    }
    o += g.pixels.length;
  }
  const fontWidthsOff = o;
  o += ng;
  o = align(o, 4);
  const fontOffsetsOff = o;
  o += 4 * ng;
  o = align(o, 4);
  const heapStart = o;
  const heapPtr = (heapOffset) => (start + heapStart + heapOffset) >>> 0;

  // Heap
  const heap = new ByteWriter(4096);
  const u16array = (list) => {
    let first = -1; // empty list: the pointer ends up at heap start - 1, as with B&O
    for (const v of list) {
      heap.u16(v);
      if (first === -1) first = heap.length - 2;
    }
    return first;
  };
  const blob = (data, alignment) => {
    if (data.length > 0) heap.pad(alignment);
    const at = heap.length;
    heap.bytes(data);
    return at;
  };

  // (1) Lists for third-party codes, in code order.
  const codeWords = tables.codes.map((code) => {
    const words = code.words.slice();
    for (const list of code.lists || []) {
      words[list.word] = heapPtr(blob(list.bytes, list.kind === 'u32' ? 4 : 1));
    }
    return words;
  });
  // (2) The buttons' lists.
  const buttonLists = tables.buttons.map((b) => ({
    images: u16array(b.images),
    irCodes: u16array(b.ir.map((x) => x.code)),
    irEvents: u16array(b.ir.map((x) => x.event)),
    children: u16array(b.children),
  }));
  // (3) Strings as zero-terminated UTF-16LE.
  const stringOffsets = tables.strings.map((s) => {
    heap.pad(2);
    const at = heap.length;
    for (let i = 0; i < s.length; i += 1) heap.u16(s.charCodeAt(i));
    heap.u16(0);
    return at;
  });
  // (4) The codes' data blocks.
  const codeOffsets = codeWords.map((words) => {
    if (words.length > 0) heap.pad(4);
    const at = heap.length;
    for (const w of words) heap.u32(w);
    return at;
  });

  // Structure part
  const w = new ByteWriter(heapStart + heap.length);
  w.u32(0); // crc
  w.u32(0); // size
  for (let i = 0; i < MAGIC.length; i += 1) w.u8(MAGIC.charCodeAt(i));
  w.u16(h.major);
  w.u16(h.minor);
  w.u32(start);
  w.u16(h.screenHeight);
  w.u16(h.screenWidth);
  w.u16(h.screenLines);
  w.u16(h.screenColumns);
  w.u16(h.touchMode);
  w.u16(h.languages);
  w.u16(h.startButtonId);
  w.u16(h.beo4StartButtonId);
  w.u16(h.beo5StartButtonId);
  w.u32(nb);
  w.u32(start + HEADER_SIZE);
  w.u32(ns);
  w.u32(start + stringsOff);
  w.u32(ni);
  w.u32(ni ? start + imagesOff : start);
  w.u32(nc);
  w.u32(nc ? start + codesOff : start);
  w.u16(ng);
  w.u8(fontHeight);
  w.u16(ng ? tables.font.glyphs[0].unicode : 0);
  w.u16(ng ? tables.font.glyphs[ng - 1].unicode : 0);
  w.u32(start + fontUnicodesOff);
  w.u32(start + fontBytesOff);
  w.u32(start + fontWidthsOff);
  w.u32(start + fontOffsetsOff);
  w.pad(4);
  if (w.length !== HEADER_SIZE) throw new ConfigFormatError(t('Internal error: the header got an unexpected length.'));

  tables.buttons.forEach((b, id) => {
    const lists = buttonLists[id];
    w.u16(id);
    w.u16(b.left);
    w.u16(b.top);
    w.u16(b.width);
    w.u16(b.height);
    w.u8(b.row);
    w.u8(b.column);
    w.u16(b.caption);
    w.u32(b.captionColor);
    w.u16(b.leave);
    w.u16(b.leave2);
    w.u16(b.leaveLong);
    w.u16(b.disablePattern);
    w.u16(b.pagesNumber);
    w.u16(b.currentPage);
    w.u16(b.menuCaption);
    w.u32(b.images.length);
    w.u32(heapPtr(lists.images));
    w.u16(b.hideGroup);
    w.u16(b.channel);
    w.u16(b.channelGroup);
    w.u8(b.irPowerMode);
    w.u8(b.alignType);
    w.u32(b.ir.length);
    w.u32(heapPtr(lists.irCodes));
    w.u32(heapPtr(lists.irEvents));
    w.u32(b.type);
    w.u16(b.animationType);
    w.u16(((b.actionOnKeyRelease & 1) << 15) | (b.longPressTimeout & 0x7fff));
    w.u32(b.children.length);
    w.u32(heapPtr(lists.children));
    w.u16(b.channelDelay);
    w.u16(b.zeroesBeforeChannel);
  });
  w.pad(4);
  for (const at of stringOffsets) w.u32(heapPtr(at));
  w.pad(4);
  tables.images.forEach((img, id) => {
    w.u16(id);
    w.u16(img.type);
    w.u16(img.width);
    w.u16(img.height);
    w.u32(img.data.length);
    w.u32(start + imageDataOff[id]);
  });
  for (const img of tables.images) {
    w.pad(4);
    w.bytes(img.data);
  }
  w.pad(4);
  tables.codes.forEach((code, id) => {
    w.u16(id);
    w.u8(code.protocol);
    w.u8(code.flags);
    w.u32(code.words.length * 4);
    w.u32(heapPtr(codeOffsets[id]));
  });
  w.pad(4);
  for (const g of tables.font.glyphs) w.u16(g.unicode);
  for (const g of tables.font.glyphs) w.bytes(g.pixels);
  for (const g of tables.font.glyphs) w.u8(g.width);
  w.pad(4);
  let glyphOffset = 0;
  for (const g of tables.font.glyphs) {
    w.u32(glyphOffset);
    glyphOffset += g.pixels.length;
  }
  w.pad(4);
  if (w.length !== heapStart) throw new ConfigFormatError(t('Internal error: the structure part got an unexpected length.'));
  w.bytes(heap.buf.subarray(0, heap.length));

  const out = w.toUint8Array();
  const dv = new DataView(out.buffer);
  dv.setUint32(4, out.length, true);
  dv.setUint32(0, crc32Beo(out), true);
  return out;
}

/**
 * Writes Beo6 tables out (format version 0.23). The order follows B&O's
 * serializer (Beo5Config.SerializeStructure with Beo5Config_T9's additions):
 * header (0x70 bytes), container records (104 bytes), string index, images,
 * code table, action table + action parameters, font and finally the heap with
 * (1) the third-party codes' lists, (2) each container's action lists and (for
 * buttons) image, code, event and child lists, (3) the strings and
 * (4) the codes' data blocks.
 * @param {ConfigTables & {model:'beo6', actions:{type:number, params:number[]}[]}} tables
 * @returns {Uint8Array}
 */
function writeConfigBeo6(tables) {
  const h = tables.header;
  const start = h.startAddress >>> 0;
  const nb = tables.buttons.length;
  const ns = tables.strings.length;
  const ni = tables.images.length;
  const nc = tables.codes.length;
  const na = tables.actions.length;
  const ng = tables.font.glyphs.length;
  const fontHeight = tables.font.height;

  let o = HEADER_SIZE_BEO6 + nb * CONTAINER_SIZE_BEO6;
  o = align(o, 4);
  const stringsOff = o;
  o += 4 * ns;
  o = align(o, 4);
  const imagesOff = o;
  o += IMAGE_ENTRY_SIZE * ni;
  const imageDataOff = [];
  for (const img of tables.images) {
    o = align(o, 4);
    imageDataOff.push(o);
    o += img.data.length;
  }
  o = align(o, 4);
  const codesOff = o;
  o += CODE_ENTRY_SIZE * nc;
  o = align(o, 4);
  const actionsOff = o;
  o += ACTION_ENTRY_SIZE * na;
  o = align(o, 4);
  const paramsOff = tables.actions.map((a) => {
    o = align(o, 4);
    const at = o;
    o += 2 * a.params.length;
    return at;
  });
  o = align(o, 4);
  const fontUnicodesOff = o;
  o += 2 * ng;
  const fontBytesOff = o;
  for (const g of tables.font.glyphs) {
    if (g.pixels.length !== g.width * fontHeight) {
      throw new ConfigFormatError(t('The glyph U+{code} has {actual} bytes; expected {expected}.', { code: g.unicode.toString(16), actual: g.pixels.length, expected: g.width * fontHeight }));
    }
    o += g.pixels.length;
  }
  const fontWidthsOff = o;
  o += ng;
  o = align(o, 4);
  const fontOffsetsOff = o;
  o += 4 * ng;
  o = align(o, 4);
  const heapStart = o;
  const heapPtr = (heapOffset) => (start + heapStart + heapOffset) >>> 0;

  const heap = new ByteWriter(4096);
  const u16array = (list) => {
    let first = -1;
    for (const v of list) {
      heap.u16(v);
      if (first === -1) first = heap.length - 2;
    }
    return first;
  };
  const blob = (data, alignment) => {
    if (data.length > 0) heap.pad(alignment);
    const at = heap.length;
    heap.bytes(data);
    return at;
  };
  const codeWords = tables.codes.map((code) => {
    const words = code.words.slice();
    for (const list of code.lists || []) {
      words[list.word] = heapPtr(blob(list.bytes, list.kind === 'u32' ? 4 : 1));
    }
    return words;
  });
  const lists = tables.buttons.map((b) => {
    const out = {
      actionIds: u16array(b.actions.map((x) => x.action)),
      actionEvents: u16array(b.actions.map((x) => x.event)),
    };
    if (b.containerClass === CONTAINER_CLASS.BUTTON) {
      out.images = u16array(b.images);
      out.irCodes = u16array(b.ir.map((x) => x.code));
      out.irEvents = u16array(b.ir.map((x) => x.event));
      out.children = u16array(b.children);
    }
    return out;
  });
  const stringOffsets = tables.strings.map((s) => {
    heap.pad(2);
    const at = heap.length;
    for (let i = 0; i < s.length; i += 1) heap.u16(s.charCodeAt(i));
    heap.u16(0);
    return at;
  });
  const codeOffsets = codeWords.map((words) => {
    if (words.length > 0) heap.pad(4);
    const at = heap.length;
    for (const word of words) heap.u32(word);
    return at;
  });

  const w = new ByteWriter(heapStart + heap.length);
  w.u32(0);
  w.u32(0);
  for (let i = 0; i < MAGIC.length; i += 1) w.u8(MAGIC.charCodeAt(i));
  w.u16(h.major);
  w.u16(h.minor);
  w.u32(start);
  w.u16(h.screenHeight);
  w.u16(h.screenWidth);
  w.u16(h.screenLines);
  w.u16(h.screenColumns);
  w.u16(h.touchMode);
  w.u16(h.languages);
  w.u16(h.startButtonId);
  w.u16(h.beo4StartButtonId);
  w.u16(h.beo5StartButtonId);
  w.u32(nb);
  w.u16(h.staticButtonsCount);
  w.u16(h.dynamicButtonsOffset);
  w.u32(start + HEADER_SIZE_BEO6);
  w.u32(ns);
  w.u32(start + stringsOff);
  w.u32(ni);
  w.u32(ni ? start + imagesOff : start);
  w.u32(nc);
  w.u32(nc ? start + codesOff : start);
  w.u32(na);
  w.u32(na ? start + actionsOff : start);
  w.u16(ng);
  w.u8(fontHeight);
  w.u16(ng ? tables.font.glyphs[0].unicode : 0);
  w.u16(ng ? tables.font.glyphs[ng - 1].unicode : 0);
  w.u32(start + fontUnicodesOff);
  w.u32(start + fontBytesOff);
  w.u32(start + fontWidthsOff);
  w.u32(start + fontOffsetsOff);
  w.pad(4);
  if (w.length !== HEADER_SIZE_BEO6) throw new ConfigFormatError(t('Internal error: the header got an unexpected length.'));

  tables.buttons.forEach((b, index) => {
    const l = lists[index];
    const recordStart = w.length;
    w.u16(b.id);
    w.u16(((b.dynamic & 1) << 15) | ((b.subclass & 0xff) << 7) | (b.containerClass & 0x7f));
    w.u16(b.left);
    w.u16(b.top);
    w.u16(b.width);
    w.u16(b.height);
    w.u8(b.row);
    w.u8(b.column);
    w.u16(b.caption);
    w.u32(b.captionColor);
    w.u32(b.actions.length);
    w.u32(heapPtr(l.actionIds));
    w.u32(heapPtr(l.actionEvents));
    if (b.containerClass === CONTAINER_CLASS.BUTTON) {
      w.u16(b.leave);
      w.u16(b.leave2);
      w.u16(b.leaveLong);
      w.u16(b.disablePattern);
      w.u16(b.pagesNumber);
      w.u16(b.currentPage);
      w.u16(b.menuCaption);
      w.u32(b.images.length);
      w.u32(heapPtr(l.images));
      w.u16(b.hideGroup);
      w.u16(b.channel);
      w.u16(b.channelGroup);
      w.u8(b.irPowerMode);
      w.u8(b.alignType);
      w.u32(b.ir.length);
      w.u32(heapPtr(l.irCodes));
      w.u32(heapPtr(l.irEvents));
      w.u32(b.type);
      w.u16(b.animationType);
      w.u16(((b.actionOnKeyRelease & 1) << 15) | (b.longPressTimeout & 0x7fff));
      w.u32(b.children.length);
      w.u32(heapPtr(l.children));
      w.u16(b.channelDelay);
      w.u16(b.zeroesBeforeChannel);
      w.u16(b.opened.left);
      w.u16(b.opened.top);
      w.u16(b.opened.width);
      w.u16(b.opened.height);
    } else if (b.containerClass === CONTAINER_CLASS.TEXTBOX) {
      w.u8(b.alignType);
    }
    while (w.length < recordStart + CONTAINER_SIZE_BEO6) w.u8(0);
  });
  w.pad(4);
  for (const at of stringOffsets) w.u32(heapPtr(at));
  w.pad(4);
  tables.images.forEach((img, id) => {
    w.u16(id);
    w.u16(img.type);
    w.u16(img.width);
    w.u16(img.height);
    w.u32(img.data.length);
    w.u32(start + imageDataOff[id]);
  });
  for (const img of tables.images) {
    w.pad(4);
    w.bytes(img.data);
  }
  w.pad(4);
  tables.codes.forEach((code, id) => {
    w.u16(id);
    w.u8(code.protocol);
    w.u8(code.flags);
    w.u32(code.words.length * 4);
    w.u32(heapPtr(codeOffsets[id]));
  });
  w.pad(4);
  tables.actions.forEach((a, id) => {
    w.u16(id);
    w.u16(a.type);
    w.u32(a.params.length);
    w.u32(start + paramsOff[id]);
  });
  w.pad(4);
  for (const a of tables.actions) {
    w.pad(4);
    for (const p of a.params) w.u16(p);
  }
  w.pad(4);
  for (const g of tables.font.glyphs) w.u16(g.unicode);
  for (const g of tables.font.glyphs) w.bytes(g.pixels);
  for (const g of tables.font.glyphs) w.u8(g.width);
  w.pad(4);
  let glyphOffset = 0;
  for (const g of tables.font.glyphs) {
    w.u32(glyphOffset);
    glyphOffset += g.pixels.length;
  }
  w.pad(4);
  if (w.length !== heapStart) throw new ConfigFormatError(t('Internal error: the structure part got an unexpected length.'));
  w.bytes(heap.buf.subarray(0, heap.length));

  const out = w.toUint8Array();
  const dv = new DataView(out.buffer);
  dv.setUint32(4, out.length, true);
  dv.setUint32(0, crc32Beo(out), true);
  return out;
}
