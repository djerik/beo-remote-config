// Shared helpers for the tests of js/cfg/.
//
// The tests compare against reference files made with B&O's own serializer
// (analysis/cfg_refrun.py). They live under vendor/ and are not in git; if they
// are missing, the tests that need them are skipped.

import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const REF_DEFAULT = path.join(ROOT, 'vendor', 'work', 'cfg', 'ref_beo5_default.bin');
export const REF_IRTEST = path.join(ROOT, 'vendor', 'work', 'cfg', 'ref_beo5_irtest.bin');
export const TOOL_DIR = path.join(ROOT, 'vendor', 'msi', 'WinRoot', 'Bang & Olufsen', 'Beo5 Configuration Tool');
const PARSER = path.join(ROOT, 'analysis', 'cfg_parse.py');

export const haveRefs = existsSync(REF_DEFAULT) && existsSync(REF_IRTEST);
export const skipRefs = haveRefs ? false : 'the reference files in vendor/work/cfg are missing (run analysis/cfg_refrun.py)';
/** B&O's Beo6 base file, and the same with the irtest zone (analysis/cfg_refrun.py default/irtest). */
export const REF_BEO6_DEFAULT = path.join(ROOT, 'vendor', 'work', 'cfg', 'ref_beo6_default.bin');
export const REF_BEO6_IRTEST = path.join(ROOT, 'vendor', 'work', 'cfg', 'ref_beo6_irtest.bin');
export const haveRefsBeo6 = existsSync(REF_BEO6_DEFAULT) && existsSync(REF_BEO6_IRTEST);
export const skipRefsBeo6 = haveRefsBeo6 ? false : 'the Beo6 reference files in vendor/work/cfg are missing (run analysis/cfg_refrun.py)';

export function read(file) {
  return new Uint8Array(readFileSync(file));
}

/** The B&O numbers the tests use (from Commands\Commands.txt and the serializer's address table). */
export const BEO_TABLE = Object.freeze({
  addresses: { TV: 0, RADIO: 1, LIGHT: 27 },
  commands: { TV: 0x80, CD: 0x92, LIGHT: 0x9b, CIFFER_1: 0x01, CIFFER_2: 0x02, STANDBY: 0x0c, STEP_UP: 0x1e, EXIT: 0x7f },
});

/**
 * Reads glyphs from one of B&O's font files (Fonts\font_*.xml: <Unicode>, <Font_bytes>,
 * <Font_width>), in the shape of compileDesign's options.glyphs.
 * @param {string} file
 * @returns {Record<number, {width:number, pixels:Uint8Array}>}
 */
export function readBoGlyphs(file) {
  const text = readFileSync(file, 'utf8');
  const out = {};
  const re = /<Unicode>0x([0-9A-Fa-f]+)<\/Unicode>\s*<Font_bytes>([^<]*)<\/Font_bytes>\s*<Font_width>(\d+)<\/Font_width>/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const bytes = m[2].split(',').map((s) => s.trim()).filter((s) => s !== '').map((s) => parseInt(s, 16));
    out[parseInt(m[1], 16)] = { width: Number(m[3]), pixels: Uint8Array.from(bytes) };
  }
  return out;
}

export const T9_CYRILLIC_FONT = path.join(TOOL_DIR, 'Fonts', 'font_t9_beofont_cyr.xml');

let pythonChecked = null;

/**
 * Runs the strict Python parser on a file. Returns { skipped } if Python is not
 * available, otherwise { ok, output }.
 */
export function pythonParse(bytes) {
  if (pythonChecked === false) return { skipped: true };
  const dir = mkdtempSync(path.join(tmpdir(), 'beo-cfg-'));
  const file = path.join(dir, 'out.bin');
  writeFileSync(file, bytes);
  const r = spawnSync('python', ['-I', '-X', 'utf8', PARSER, file], { encoding: 'utf8' });
  if (r.error || (r.status !== 0 && !/problems:/.test(r.stdout || ''))) {
    if (pythonChecked === null) {
      const probe = spawnSync('python', ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
      pythonChecked = !probe.error && probe.status === 0;
      if (!pythonChecked) return { skipped: true };
    }
    return { ok: false, output: `${r.stdout || ''}${r.stderr || ''}` };
  }
  pythonChecked = true;
  return { ok: r.status === 0 && /problems: none/.test(r.stdout), output: r.stdout };
}

/** Reads an uncompressed 24-bit BMP file into RGBA (top row first). */
export function readBmp24(file) {
  const b = readFileSync(file);
  const offBits = b.readUInt32LE(10);
  const width = b.readInt32LE(18);
  const height = b.readInt32LE(22);
  if (b.readUInt16LE(28) !== 24 || b.readUInt32LE(30) !== 0) throw new Error('expected a 24-bit BMP');
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const src = offBits + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x += 1) {
      rgba[4 * (y * width + x)] = b[src + 3 * x + 2];
      rgba[4 * (y * width + x) + 1] = b[src + 3 * x + 1];
      rgba[4 * (y * width + x) + 2] = b[src + 3 * x];
      rgba[4 * (y * width + x) + 3] = 255;
    }
  }
  return { width, height, rgba };
}

/** Independent BMP decoder (8-bit RLE8 and 24-bit) for checking the encoder. Returns RGBA. */
export function decodeBmp(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data[0] !== 0x42 || data[1] !== 0x4d) throw new Error('not a BMP');
  const offBits = dv.getUint32(10, true);
  const width = dv.getInt32(18, true);
  const height = dv.getInt32(22, true);
  const bitCount = dv.getUint16(28, true);
  const compression = dv.getUint32(30, true);
  const rgba = new Uint8Array(width * height * 4);
  const put = (x, yFromBottom, r, g, b) => {
    if (x >= width || yFromBottom >= height) throw new Error('pixel outside the image');
    const i = 4 * ((height - 1 - yFromBottom) * width + x);
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
  };
  if (bitCount === 24 && compression === 0) {
    const rowBytes = Math.ceil((width * 3) / 4) * 4;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = offBits + y * rowBytes + 3 * x;
        put(x, y, data[p + 2], data[p + 1], data[p]);
      }
    }
    return { width, height, rgba, bitCount };
  }
  if (bitCount !== 8 || compression !== 1) throw new Error('unknown BMP variant');
  const colors = dv.getUint32(46, true);
  const pal = (idx) => {
    if (idx >= colors) throw new Error('palette index outside the palette');
    const p = 54 + 4 * idx;
    return [data[p + 2], data[p + 1], data[p]];
  };
  let p = offBits;
  let x = 0;
  let y = 0;
  let ended = false;
  while (p < data.length) {
    const n = data[p];
    const v = data[p + 1];
    p += 2;
    if (n > 0) {
      for (let k = 0; k < n; k += 1) put(x++, y, ...pal(v));
    } else if (v === 0) {
      if (x !== width) throw new Error(`line ${y} has ${x} pixels, expected ${width}`);
      x = 0;
      y += 1;
    } else if (v === 1) {
      ended = true;
      break;
    } else if (v === 2) {
      throw new Error('delta codes are not expected');
    } else {
      for (let k = 0; k < v; k += 1) put(x++, y, ...pal(data[p + k]));
      p += v + (v % 2);
    }
  }
  if (!ended || p !== data.length) throw new Error('RLE data does not end correctly');
  if (y !== height) throw new Error(`got ${y} lines, expected ${height}`);
  return { width, height, rgba, bitCount, colors };
}
