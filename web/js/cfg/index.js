// The compiler: from design (js/design/model.js) to binary configuration ("Beo5Cfg").
//
//   const base = await loadBase();                       // data/base-beo5.bin
//   const { bytes, warnings, stats } = await compileDesign(design, base, { decodeImage, beoTable });
//   const { ok, errors } = validateConfig(bytes);
//
// Beo5 is tested on a real Beo5; Beo6 only against B&O's T9 serializer (no Beo6 tested).

import { MAGIC } from './binary.js';
import {
  SCREEN_GRID as SCREEN_GRID_REF, IMAGE_SLOTS as IMAGE_SLOTS_REF,
  SCREEN_GRID_BEO6 as SCREEN_GRID_BEO6_REF, IMAGE_SLOTS_BEO6 as IMAGE_SLOTS_BEO6_REF,
} from './compile.js';

export { parseConfig, writeConfig, ConfigFormatError, emptyButton } from './format.js';
export { validateConfig } from './validate.js';
export { encodeIrCode, IrEncodeError, packBits } from './ir.js';
export { encodeBmp, transposeImage } from './bmp.js';
export {
  compileDesign, CompileError, configurationDateText, IMAGE_SLOTS, SCREEN_GRID, IMAGE_SLOTS_BEO6, SCREEN_GRID_BEO6, UNTESTED_WARNING,
  layoutButtons, layoutSources, layoutZones,
} from './compile.js';
export {
  TYPE, PROTOCOL, IR_EVENT, START_ADDRESS, crc32Beo, CONTAINER_CLASS,
  MAX_FILE_SIZE, MAX_FILE_SIZE_BEO6, MAX_BUTTONS,
} from './binary.js';

/**
 * The format-dependent values the UI needs per model: the button grid in
 * configuration units, the largest image per cell in screen orientation
 * (Beo6 stores it rotated, see IMAGE_SLOTS_BEO6), the font height for extra
 * glyphs (options.glyphs), the character code from which the remote/base
 * file has no glyphs of its own, and the maximum file size.
 * @param {('beo5'|'beo6')} [model]
 */
export function formatFor(model = 'beo5') {
  return model === 'beo6'
    ? { grid: SCREEN_GRID_BEO6_REF, imageCell: IMAGE_SLOTS_BEO6_REF.cell, imageStoredRotated: true, glyphHeight: 24, glyphsFrom: 0x400, maxFileSize: 0x01000000 }
    : { grid: SCREEN_GRID_REF, imageCell: IMAGE_SLOTS_REF.cell, imageStoredRotated: false, glyphHeight: 25, glyphsFrom: 0x101, maxFileSize: 0x200000 };
}

/**
 * Returns the base file for a model: B&O's static configuration with an empty
 * user configuration. For Beo5 and Beo6 it lives in the source (base-beo5.js,
 * base-beo6.js), so the tool works without extra files. For other models
 * `data/base-<model>.bin` is tried relative to the page; see web/data/README.md.
 * @param {('beo5'|'beo6')} [model]
 * @returns {Promise<Uint8Array|null>} null if there is no base file
 */
export async function loadBase(model = 'beo5') {
  if (model === 'beo5') {
    const { baseBeo5 } = await import('./base-beo5.js');
    return baseBeo5();
  }
  if (model === 'beo6') {
    const { baseBeo6 } = await import('./base-beo6.js');
    return baseBeo6();
  }
  try {
    const base = typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : (typeof location !== 'undefined' ? location.href : null);
    if (!base || typeof fetch !== 'function') return null;
    const response = await fetch(new URL(`data/base-${model}.bin`, base));
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    // A development server may answer with an HTML page instead of 404.
    if (bytes.length < 16) return null;
    for (let i = 0; i < MAGIC.length; i += 1) if (bytes[8 + i] !== MAGIC.charCodeAt(i)) return null;
    return bytes;
  } catch {
    return null;
  }
}
