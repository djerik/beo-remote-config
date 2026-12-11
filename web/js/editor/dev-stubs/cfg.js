// DEVELOPMENT VERSION of js/cfg/index.js. Only used with ?stub in the URL.
//
// It does NOT produce a real configuration. It counts the content of the design,
// calls decodeImage for each image and returns made-up bytes, so the
// editor's build panel can be tried out.
//
//   ?stub=nobase   loadBase() returns null (the base file is "missing")
//   ?stub=grid3    exports SCREEN_GRID with 3 rows (differs from the model)
//   A design whose name contains "fail" (or the older Danish "fejl") makes compileDesign throw.

import { allCodes } from '../../design/model.js';

const mode = new URLSearchParams(location.search).get('stub') || '';

export const IMAGE_SLOTS = {
  button: { width: 96, height: 56 },
  source: { width: 120, height: 72 },
};

// ?stub=grid3: the compiler reports its own grid, which the editor then follows.
export const SCREEN_GRID = mode === 'grid3' ? { rows: 3, columns: 3 } : undefined;

export async function loadBase(model) {
  if (mode === 'nobase') return null;
  const base = new Uint8Array(2048);
  base.set(new TextEncoder().encode(`STUBBASE:${model}`));
  return base;
}

export async function compileDesign(design, baseBytes, { decodeImage, beoTable } = {}) {
  if (!(baseBytes instanceof Uint8Array)) throw new Error('The base file is missing.');
  const warnings = [];
  const issues = [];
  let buttons = 0;
  const strings = new Set();
  const usedImages = new Set();

  const walk = (list, where) => {
    for (const button of list || []) {
      buttons += 1;
      if (button.label) strings.add(button.label);
      if (button.imageId) usedImages.add(button.imageId);
      if (!button.label && !button.imageId) issues.push(`${where}: a button has neither text nor image.`);
      const codes = Object.values(button.events || {}).flat().length;
      if (codes === 0 && !(button.children || []).length) warnings.push(`${where}: the button "${button.label}" sends no codes.`);
      walk(button.children, `${where} › ${button.label}`);
    }
  };
  for (const zone of design.zones) {
    strings.add(zone.name);
    for (const source of zone.sources) {
      strings.add(source.name);
      if (source.imageId) usedImages.add(source.imageId);
      walk(source.buttons, `${zone.name} / ${source.name}`);
    }
  }
  if (/fail|fejl/i.test(design.name)) issues.push('The design\'s name contains "fail" (test failure from the development version).');
  if (issues.length) {
    const error = new Error('The design cannot be compiled.');
    error.issues = issues;
    throw error;
  }

  let pixels = 0;
  for (const id of usedImages) {
    const asset = design.images[id];
    if (!asset) {
      warnings.push(`An image (${id}) is missing from the design.`);
      continue;
    }
    const decoded = await decodeImage(asset);
    if (decoded.rgba.length !== decoded.width * decoded.height * 4) throw new Error('decodeImage returned the wrong amount of data.');
    pixels += decoded.width * decoded.height;
  }

  let codes = 0;
  for (const code of allCodes(design)) {
    if (code.type === 'pause') continue;
    codes += 1;
    if (code.type === 'beo' && !beoTable) warnings.push(`The B&O code ${code.address}/${code.command} could not be looked up (no table).`);
  }
  warnings.unshift('Development version: the file is made up and cannot be used on a remote.');

  const payload = new TextEncoder().encode(JSON.stringify({ name: design.name, buttons, codes, pixels }));
  const bytes = new Uint8Array(baseBytes.length + payload.length);
  bytes.set(baseBytes);
  bytes.set(payload, baseBytes.length);
  return { bytes, warnings, stats: { buttons, strings: strings.size, images: usedImages.size, codes, size: bytes.length } };
}

export function validateConfig(bytes) {
  const errors = [];
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) errors.push('The file is too short.');
  return { ok: errors.length === 0, errors, info: { format: 'stub', bytes: bytes?.length ?? 0 } };
}
