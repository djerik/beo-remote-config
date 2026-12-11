// Shared helpers for the import tests.
//
// The tests use B&O's own files and reference files under vendor/, which are not in
// git. If they are missing, the affected tests are skipped.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { inflateSync, deflateRawSync, crc32 as nodeCrc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseConfig, TYPE } from '../../js/cfg/index.js';
import { BEO_TABLE } from '../../js/sources/beo.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const WORK = path.join(ROOT, 'vendor', 'work', 'cfg');
export const TOOL_DIR = path.join(ROOT, 'vendor', 'msi', 'WinRoot', 'Bang & Olufsen', 'Beo5 Configuration Tool');
export const REF_DEFAULT = path.join(WORK, 'ref_beo5_default.bin');
export const FULL_TABLE = BEO_TABLE.table;

export const read = (file) => new Uint8Array(readFileSync(file));
export const haveWork = existsSync(REF_DEFAULT);
export const skipWork = haveWork ? false : 'the reference files in vendor/work/cfg are missing (run analysis/cfg_refrun.py and web/tests/cfg/make-ref.mjs)';
export const haveTool = existsSync(path.join(TOOL_DIR, 'ConfigurationDefault.xml'));
export const skipTool = haveTool ? false : 'B&O\'s program folder under vendor/msi is missing';

/** Sample XMLs with a reference binary made by B&O's serializer: [{name, xml, ref}]. */
export function referencePairs() {
  if (!haveWork) return [];
  return readdirSync(WORK)
    .filter((f) => f.endsWith('.xml'))
    .map((f) => ({ name: f.slice(0, -4), xml: path.join(WORK, f), ref: path.join(WORK, `ref_beo5_${f.slice(0, -4)}.bin`) }))
    .filter((p) => existsSync(p.ref));
}

/** The image files the sample XMLs refer to (vendor/work/cfg/tool/Images). */
export function companionImages() {
  const dir = path.join(WORK, 'tool', 'Images');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^ref-.*\.bmp$/i.test(f)).map((f) => ({ name: f, bytes: read(path.join(dir, f)) }));
}

/** Independent PNG decoder (8-bit RGB/RGBA, all filters) for decodeImage in the tests. */
export function decodePng(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let at = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (at < bytes.length) {
    const length = dv.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (nodeCrc32(bytes.subarray(at + 4, at + 8 + length)) !== dv.getUint32(at + 8 + length)) throw new Error(`bad CRC in ${type}`);
    if (type === 'IHDR') {
      width = dv.getUint32(at + 8);
      height = dv.getUint32(at + 12);
      if (data[8] !== 8) throw new Error('8-bit only');
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + length;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!bpp) throw new Error('RGB/RGBA only');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const line = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? line[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (v + pred) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      rgba[4 * (y * width + x)] = line[x * bpp];
      rgba[4 * (y * width + x) + 1] = line[x * bpp + 1];
      rgba[4 * (y * width + x) + 2] = line[x * bpp + 2];
      rgba[4 * (y * width + x) + 3] = bpp === 4 ? line[x * bpp + 3] : 255;
    }
    prev.set(line);
  }
  return { width, height, rgba };
}

/** decodeImage for compileDesign: decodes the design's PNG data URL. */
export async function decodeAsset(asset) {
  const b64 = asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1);
  return decodePng(new Uint8Array(Buffer.from(b64, 'base64')));
}

/** Builds a ZIP archive like SharpZipLib does (deflate, "\" in names). files: [{name, bytes}] */
export function makeZip(files, { method = 8 } = {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = method === 8 ? deflateRawSync(f.bytes, { level: 9 }) : Buffer.from(f.bytes);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(nodeCrc32(f.bytes), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(f.bytes.length, 22);
    head.writeUInt16LE(name.length, 26);
    parts.push(head, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(nodeCrc32(f.bytes), 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(f.bytes.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, centralBytes, end]));
}

// --- Structural comparison of the user's part of two compiled files -----------

const codeKey = (code) => (code
  ? `${code.protocol}|${code.flags}|${code.words.join(',')}|${(code.lists || []).map((l) => `${l.word}:${Array.from(l.bytes).join('.')}`).join(';')}`
  : '?');

const NAV = TYPE.NAV_LEFT | TYPE.NAV_RIGHT;
const FIELDS = ['left', 'top', 'width', 'height', 'row', 'column', 'captionColor', 'leave2', 'disablePattern', 'pagesNumber', 'currentPage',
  'hideGroup', 'channel', 'channelGroup', 'irPowerMode', 'alignType', 'type', 'animationType', 'actionOnKeyRelease', 'longPressTimeout', 'channelDelay', 'zeroesBeforeChannel'];

/**
 * Compares the user's subtree (from header.beo5StartButtonId) in two files, entry
 * by entry and field by field. References (children, jumps to a page) are followed
 * instead of comparing ids; texts, images and codes are compared by content.
 *
 * @returns {{path:string[], what:string}[]}  the differences; `path` is the captions from the zone down
 */
export function diffUserTrees(oursBytes, theirsBytes) {
  const A = parseConfig(oursBytes);
  const B = parseConfig(theirsBytes);
  const diffs = [];
  const seen = new Set();
  const walk = (ia, ib, trail) => {
    const key = `${ia}:${ib}`;
    if (seen.has(key)) return;
    seen.add(key);
    const a = A.buttons[ia];
    const b = B.buttons[ib];
    if (!a || !b) {
      diffs.push({ path: trail, what: 'the entry exists in only one of the files' });
      return;
    }
    const caption = B.strings[b.caption] ?? '';
    const parentCaption = trail[trail.length - 1];
    const isChrome = (b.type & (NAV | TYPE.SOFT_KEY)) !== 0;
    const isKey = (b.type & TYPE.HARD_KEY) !== 0;
    const here = isChrome || isKey || caption === parentCaption || trail.length === 0 && caption === 'Zones' ? trail : [...trail, caption];
    const say = (what) => diffs.push({ path: here, what: isKey ? `key 0x${caption.charCodeAt(0).toString(16)}: ${what}` : what });
    for (const f of FIELDS) if (a[f] !== b[f]) say(`${f}: ${a[f]} != ${b[f]}`);
    if (A.strings[a.caption] !== B.strings[b.caption]) say(`caption: "${A.strings[a.caption]}" != "${B.strings[b.caption]}"`);
    if (A.strings[a.menuCaption] !== B.strings[b.menuCaption]) say(`menuCaption: "${A.strings[a.menuCaption]}" != "${B.strings[b.menuCaption]}"`);
    const irA = a.ir.map((x) => `${x.event}:${codeKey(A.codes[x.code])}`);
    const irB = b.ir.map((x) => `${x.event}:${codeKey(B.codes[x.code])}`);
    if (irA.join('\n') !== irB.join('\n')) say(`codes: ${irA.length} vs ${irB.length} (${irA.filter((x, i) => x !== irB[i]).length} differ)`);
    const imgA = a.images.map((i) => Array.from(A.images[i]?.data ?? []).join(','));
    const imgB = b.images.map((i) => Array.from(B.images[i]?.data ?? []).join(','));
    if (imgA.join('|') !== imgB.join('|')) say('images differ');
    // leave/leaveLong: the target is an entry when the type is ABSOLUTE; otherwise a number.
    const absolute = (type) => (type & TYPE.LEAVE_MASK) === TYPE.LEAVE_ABSOLUTE;
    if (absolute(a.type) && absolute(b.type) && a.leave !== 0 && b.leave !== 0) walk(a.leave, b.leave, here);
    else if (a.leave !== b.leave) say(`leave: ${a.leave} != ${b.leave}`);
    if (a.leaveLong !== b.leaveLong) say(`leaveLong: ${a.leaveLong} != ${b.leaveLong}`);
    if (a.children.length !== b.children.length) {
      say(`child count: ${a.children.length} != ${b.children.length}`);
      return;
    }
    a.children.forEach((child, i) => walk(child, b.children[i], here));
  };
  walk(A.header.beo5StartButtonId, B.header.beo5StartButtonId, []);
  return diffs;
}

/**
 * Is a difference explained by the import report? Yes, if the report has an
 * approximation or omission entry for the same place, the place above or a place below.
 */
export function explainedBy(report, diff) {
  return report.items.some((item) => {
    if (item.level === 'info') return false;
    const n = Math.min(item.path.length, diff.path.length);
    if (n === 0) return item.path.length === 0;
    return item.path.slice(0, n).every((p, i) => p === diff.path[i]) || (n > 1 && item.path.slice(0, n - 1).every((p, i) => p === diff.path[i]));
  });
}
