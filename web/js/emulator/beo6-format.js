// Reads a Beo6 configuration ("Beo5Cfg" version 0.23, 104 bytes per record) into
// the same tables that js/cfg/format.js gives for a Beo5, plus what only exists
// on the Beo6: container class, actions and the "opened" rectangle.
//
// For the emulator only: reads, does not write. The format is described in
// analysis/02-config-format.md ("Container record, Beo6", "Beo6 actions",
// "Images", "Font"); every field position there is marked [V-ref], i.e. checked
// against B&O's own serializer (vendor/work/cfg/ref_beo6_*.bin).
//
// Nothing here has been compared with a real Beo6.

import { CODE_LISTS, ConfigFormatError } from '../cfg/format.js';
import { t } from '../i18n.js';

/** The format version the Beo6 firmware 3.40a requires (T9.bin; analysis/02, "The firmware's validation"). */
export const BEO6_VERSION = Object.freeze({ major: 0, minor: 23 });
export const BEO6_RECORD_SIZE = 104;
export const BEO6_HEADER_SIZE = 0x70;

/** container_class in the Beo6 record. [FORMAT] */
export const CONTAINER_CLASS = Object.freeze({ BUTTON: 0, TEXTEDIT: 1, LISTVIEW: 2, TEXTBOX: 3 });

/** ACTION_ID (Beo5_Config_Tool.Serializer.ACTION_ID). [FORMAT] for the numbers; the meaning is guessed from the name. */
export const ACTION_NAMES = Object.freeze({
  0x0000: 'NONE',
  0x0101: 'ADD_KEYBOARD_KEY',
  0x0102: 'REMOVE_KEYBOARD_KEY',
  0x0103: 'HOOVER_KEYBOARD_KEY',
  0x0104: 'KB_GO_KEY',
  0x0201: 'NAV_TO_PAGE',
  0x0202: 'THROW_APP_EVENT',
  0x0203: 'EXECUTE_ERROR_SCREEN',
  0x0204: 'NAV_TO_PAGE_ABSD',
  0x0205: 'NAV_TO_PAGE_LAST',
  0x0301: 'WIFI_SCAN',
  0x0302: 'WIFI_CLEAR_FULL_WIFI_DATA',
  0x0303: 'WIFI_SEARCH_LIST_ITEM_SELECTED',
  0x0304: 'WIFI_MANUAL_CONNECTION',
  0x0305: 'EXEC_SERVER_IP_PAGE',
  0x0306: 'WIFI_TRIGGER_START',
  0x0307: 'WIFI_TRIGGER_SHUTDOWN',
  0x0308: 'WIFI_SET_SECURITY_MODE',
  0x0309: 'WIFI_RESET_MANUAL_DATA',
  0x030a: 'WIFI_ROAMING_LIST',
  0x030b: 'WIFI_ROAMING_LIST_REMOVE_ITEM',
  0x030c: 'WIFI_ENABLE_WIRELESS',
  0x030d: 'WIFI_DISABLE_WIRELESS',
  0x030e: 'WIFI_START_WPS',
  0x030f: 'WAIT_TO_RECONNECT',
  0x0310: 'WIFI_RESTORE_CONNECTION',
  0x0311: 'WIFI_START_RSSI',
  0x0312: 'WIFI_SET_POWER',
  0x0313: 'WIFI_STORE_POWER',
  0x0314: 'WIFI_ENTER_POWER',
  0x0401: 'OVERWRITE_QUERY_STRING',
  0x0402: 'CONCAT_QUERY_STRING',
  0x0403: 'EXEC_QUERY_STRING',
  0x0404: 'CONCAT_LISTBOX_STRING',
  0x0405: 'INSERT_IMAGE_ITEM',
  0x0406: 'INSERT_STRING_ITEM',
  0x0407: 'ADD_INDEX_LETTER',
  0x0408: 'CHECK_AND_PROCESS_INDEX_LETTER',
  0x0409: 'FREE_QUERY_STRING',
  0x040a: 'INSERT_MOTS_ITEM',
  0x040b: 'RESET_INDEX_LETTER',
  0x040c: 'RP_REQUEST_STATUS_UPDATE',
  0x040e: 'LISTVIEW_IS_SELECTED_FIRST_ITEM',
  0x040f: 'RR_REQUEST_STATUS_UPDATE',
  0x0410: 'STORE_LAST_PRESS_CONTAINER',
  0x0501: 'FREE_DYNAMIC_CONTAINER',
  0x0502: 'CHANGE_MENU_CAPTION',
  0x0503: 'LISTVIEW_REMOVE_ALL_ITEMS',
  0x0504: 'INHIBIT_MENU_CAPTION',
  0x0601: 'POWER_MANAGEMENT',
});
export const ACTION = Object.freeze({ NAV_TO_PAGE: 0x0201 });

const u16le = (b, o) => b[o] | (b[o + 1] << 8);
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/**
 * Which model a configuration file is for, judging by the header. Beo6 files have
 * a 320×240 screen in the header and format version 0.23 [FORMAT]; Beo5 640×120 and 0.46.
 * @param {Uint8Array} bytes
 * @returns {('beo5'|'beo6'|null)} null if the file is too short or lacks the signature
 */
export function detectModel(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 0x20) return null;
  if (String.fromCharCode(...bytes.subarray(8, 15)) !== 'Beo5Cfg') return null;
  const minor = u16le(bytes, 0x12);
  const width = u16le(bytes, 0x1a);
  if (width === 320 || minor === BEO6_VERSION.minor) return 'beo6';
  return 'beo5';
}

/**
 * Reads a Beo6 configuration. Throws ConfigFormatError if the file cannot be read.
 * The CRC is not checked (the remote and js/protocol.js do that).
 *
 * The buttons have the same fields as the Beo5 records from js/cfg/format.js, plus:
 *   recordId        the id field as stored (not always equal to the index on Beo6)
 *   containerClass  0 button, 1 text field (TEXTEDIT), 2 list (LISTVIEW), 3 text box (TEXTBOX)
 *   subclass, dynamic
 *   actions         [{ event, action }]   (event, action id)
 *   opened          {left, top, width, height}   (buttons only)
 *   textAlign       nAlignType for text boxes
 * The images are stored rotated (transposed, see uprightImage).
 *
 * @param {Uint8Array} bytes
 */
export function parseBeo6Config(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new ConfigFormatError(t('The configuration must be a Uint8Array.'));
  if (bytes.length < BEO6_HEADER_SIZE) throw new ConfigFormatError(t('The file is too short to be a configuration.'));
  if (String.fromCharCode(...bytes.subarray(8, 15)) !== 'Beo5Cfg') throw new ConfigFormatError(t('The file is missing the "Beo5Cfg" signature.'));
  const size = u32le(bytes, 4);
  if (size !== bytes.length) {
    throw new ConfigFormatError(t('The file\'s length ({length}) does not match the size field ({size}).', { length: bytes.length, size }));
  }
  const u16 = (o) => u16le(bytes, o);
  const u32 = (o) => u32le(bytes, o);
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
    staticButtonsCount: u16(0x30),
    dynamicButtonsOffset: u16(0x32),
  };
  const start = header.startAddress;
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
  const buttonsPtr = u32(0x34);
  const stringsCount = u32(0x38);
  const stringsPtr = u32(0x3c);
  const imagesCount = u32(0x40);
  const imagesPtr = u32(0x44);
  const codesCount = u32(0x48);
  const codesPtr = u32(0x4c);
  const actionsCount = u32(0x50);
  const actionsPtr = u32(0x54);
  const fontCount = u16(0x58);
  const fontHeight = bytes[0x5a];
  header.fontFirst = u16(0x5c);
  header.fontLast = u16(0x5e);

  // Containers
  const buttons = [];
  const bBase = buttonsCount ? off(buttonsPtr, () => t('the button table')) : 0;
  need(bBase, buttonsCount * BEO6_RECORD_SIZE, () => t('The button table'));
  for (let i = 0; i < buttonsCount; i += 1) {
    const o = bBase + i * BEO6_RECORD_SIZE;
    const cls = u16(o + 2);
    const nActions = u32(o + 0x14);
    const actionIds = u16list(u32(o + 0x18), nActions, () => t('the action list in record {i}', { i }));
    const actionEvents = u16list(u32(o + 0x1c), nActions, () => t('the action list in record {i}', { i }));
    const b = {
      recordId: u16(o),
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
      // The fields from the Beo5 record; for text fields, lists and text boxes they are zero.
      leave: 0, leave2: 0, leaveLong: 0, disablePattern: 0, pagesNumber: 0, currentPage: 0, menuCaption: 0,
      images: [], hideGroup: 0, channel: 0, channelGroup: 0, irPowerMode: 255, alignType: 0,
      ir: [], type: 0, animationType: 0, actionOnKeyRelease: 0, longPressTimeout: 0,
      children: [], channelDelay: 0, zeroesBeforeChannel: 0,
      opened: null,
      textAlign: 0,
    };
    if (b.containerClass === CONTAINER_CLASS.BUTTON) {
      const q = o + 0x20; // = the Beo5 record's 0x14
      const nImages = u32(q + 0x10);
      const nIr = u32(q + 0x20);
      const nChildren = u32(q + 0x34);
      const irCodes = u16list(u32(q + 0x24), nIr, () => t('the code list in button {i}', { i }));
      const irEvents = u16list(u32(q + 0x28), nIr, () => t('the event list in button {i}', { i }));
      const lp = u16(q + 0x32);
      Object.assign(b, {
        leave: u16(q),
        leave2: u16(q + 0x02),
        leaveLong: u16(q + 0x04),
        disablePattern: u16(q + 0x06),
        pagesNumber: u16(q + 0x08),
        currentPage: u16(q + 0x0a),
        menuCaption: u16(q + 0x0c),
        images: u16list(u32(q + 0x14), nImages, () => t('the image list in button {i}', { i })),
        hideGroup: u16(q + 0x18),
        channel: u16(q + 0x1a),
        channelGroup: u16(q + 0x1c),
        irPowerMode: bytes[q + 0x1e],
        alignType: bytes[q + 0x1f],
        ir: irCodes.map((code, k) => ({ event: irEvents[k], code })),
        type: u32(q + 0x2c),
        animationType: u16(q + 0x30),
        actionOnKeyRelease: lp >>> 15,
        longPressTimeout: lp & 0x7fff,
        children: u16list(u32(q + 0x38), nChildren, () => t('the child list in button {i}', { i })),
        channelDelay: u16(q + 0x3c),
        zeroesBeforeChannel: u16(q + 0x3e),
        opened: { left: u16(o + 0x60), top: u16(o + 0x62), width: u16(o + 0x64), height: u16(o + 0x66) },
      });
    } else if (b.containerClass === CONTAINER_CLASS.TEXTBOX) {
      b.textAlign = bytes[o + 0x20];
    }
    buttons.push(b);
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

  // Images (16 bytes per record; the data is a BMP file, stored rotated)
  const images = [];
  const iBase = imagesCount ? off(imagesPtr, () => t('the image table')) : 0;
  need(iBase, imagesCount * 16, () => t('The image table'));
  for (let i = 0; i < imagesCount; i += 1) {
    const o = iBase + i * 16;
    const len = u32(o + 8);
    const d = off(u32(o + 12), () => t('image {i}', { i }));
    need(d, len, () => t('Image {i}', { i }));
    images.push({ type: u16(o + 2), width: u16(o + 4), height: u16(o + 6), data: bytes.slice(d, d + len), stored: 'transposed' });
  }

  // IR codes (as on Beo5)
  const codes = [];
  const cBase = codesCount ? off(codesPtr, () => t('the code table')) : 0;
  need(cBase, codesCount * 12, () => t('The code table'));
  for (let i = 0; i < codesCount; i += 1) {
    const o = cBase + i * 12;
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
      if (n === 0 && ptr === 0) continue;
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

  // Actions (12 bytes per record: id, type, parameter count, pointer to u16 parameters)
  const actions = [];
  const aBase = actionsCount ? off(actionsPtr, () => t('the action table')) : 0;
  need(aBase, actionsCount * 12, () => t('The action table'));
  for (let i = 0; i < actionsCount; i += 1) {
    const o = aBase + i * 12;
    actions.push({
      id: u16(o),
      type: u16(o + 2),
      params: u16list(u32(o + 8), u32(o + 4), () => t('the parameters of action {i}', { i })),
    });
  }

  // Font: on Beo6 always U+007F–U+03FF plus any characters used above that. [FORMAT]
  const glyphs = [];
  if (fontCount) {
    const uBase = off(u32(0x60), () => t('the font\'s Unicode table'));
    const gBase = off(u32(0x64), () => t('the font\'s glyph data'));
    const wBase = off(u32(0x68), () => t('the font\'s width table'));
    const oBase = off(u32(0x6c), () => t('the font\'s offset table'));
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

  return { model: 'beo6', header, buttons, strings, images, codes, actions, font: { height: fontHeight, glyphs } };
}

/**
 * Turns a Beo6 image the right way up. B&O's tool stores the images rotated
 * (BitmapUtilities.RotateImage: 270° followed by Rotate180FlipX), which together
 * amount to a transposition: stored (x, y) = original (y, x). Transposition is its
 * own inverse, so the same operation gives the image back. [FORMAT] (code read;
 * that the screen shows the original image is [ASSUMED])
 * @param {{width:number, height:number, rgba:Uint8ClampedArray}} img  as decodeBmp returns it
 * @returns {{width:number, height:number, rgba:Uint8ClampedArray}}
 */
export function uprightImage(img) {
  const { width: w, height: h, rgba } = img;
  const out = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const from = (y * w + x) * 4;
      const to = (x * h + y) * 4;
      out[to] = rgba[from];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from + 2];
      out[to + 3] = rgba[from + 3];
    }
  }
  return { width: h, height: w, rgba: out };
}
