// Images: scaling on a canvas, decoding for the compiler, and the "Choose image"
// dialog (upload file, channel logos, product images, icon generator,
// images in the design), plus the field for the image's position relative to the text.

import { newId } from '../design/model.js';
import { t, tn } from '../i18n.js';
import { originNode } from './codes.js';
import { errorText, field, h, openDialog, select, tabs } from './dom.js';
import { imagePositionOf } from './image-position.js';
import { loadCfg, loadSources } from './modules.js';

// Used when js/cfg/ does not provide recommended sizes (IMAGE_SLOTS).
// 92 × 21 is the size of B&O's own channel logos for Beo5.
// Shortcuts in the icon tab: [text on the button, English search term in Material Design Icons],
// which is the set Home Assistant itself uses.
const SMART_HOME_TERMS = [
  [t('Light'), 'lightbulb'],
  [t('Ceiling light'), 'ceiling-light'],
  [t('Blinds'), 'blinds'],
  [t('Heating'), 'thermostat'],
  [t('Lock'), 'lock'],
  [t('Door'), 'door'],
  [t('Garage'), 'garage'],
  [t('Socket'), 'power-socket'],
  [t('Fan'), 'fan'],
  [t('Vacuum'), 'robot-vacuum'],
  [t('TV'), 'television'],
  [t('Speaker'), 'speaker'],
  [t('Scene'), 'palette'],
  [t('Film'), 'movie'],
  [t('Night'), 'weather-night'],
  [t('Home'), 'home'],
];

const FALLBACK_SIZE = { id: 'standard', label: t('Provisional default'), width: 92, height: 21 };

const SLOT_LABELS = {
  button: t('Button'),
  source: t('Source'),
  buttonLogo: t('Logo'),
  buttonIcon: t('Icon'),
  cell: t('Whole cell (largest possible)'),
};

// Which of the compiler's sizes is proposed first for each purpose.
const PREFERRED = {
  button: ['button', 'buttonLogo', 'logo'],
  source: ['source', 'sourceLogo', 'buttonLogo', 'logo'],
};

function readSize(value) {
  if (Array.isArray(value) && value.length >= 2) value = { width: value[0], height: value[1] };
  const width = Number(value?.width ?? value?.w);
  const height = Number(value?.height ?? value?.h);
  if (Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= 2048 && height <= 2048) {
    return { width, height };
  }
  return null;
}

/**
 * Recommended image sizes, the proposed one first. The shape of IMAGE_SLOTS is
 * not fixed in the contract, so { name: { width, height } },
 * { name: [w, h] } and a list of { name, width, height } are all understood.
 * @param {'button'|'source'} slotName
 * @returns {Promise<{ sizes: Array<{id:string,label:string,width:number,height:number}>, fromCfg: boolean }>}
 */
export async function imageSizes(slotName) {
  const { module } = await loadCfg();
  const slots = module?.IMAGE_SLOTS;
  const entries = Array.isArray(slots)
    ? slots.map((slot) => [String(slot?.name ?? slot?.id ?? ''), slot])
    : slots && typeof slots === 'object'
      ? Object.entries(slots)
      : [];
  const sizes = [];
  for (const [id, value] of entries) {
    const size = readSize(value);
    if (id && size) sizes.push({ id, label: SLOT_LABELS[id] ?? id, ...size });
  }
  if (sizes.length === 0) return { sizes: [FALLBACK_SIZE], fromCfg: false };
  const preferred = (PREFERRED[slotName] ?? []).map((id) => sizes.find((s) => s.id === id)).find(Boolean);
  if (preferred) {
    sizes.splice(sizes.indexOf(preferred), 1);
    sizes.unshift(preferred);
  }
  return { sizes, fromCfg: true };
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('The file could not be read as an image.')));
    image.src = src;
  });
}

/**
 * Scale an image to the slot (the whole image is kept, centred, transparent
 * background) and make an ImageAsset.
 * @param {Blob} blob
 * @param {{ name: string, origin?: object, size: {width:number,height:number} }} options
 */
export async function makeAsset(blob, { name, origin, size }) {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(url);
    const sourceWidth = image.naturalWidth || size.width;
    const sourceHeight = image.naturalHeight || size.height;
    const scale = Math.min(size.width / sourceWidth, size.height / sourceHeight);
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, Math.round((size.width - width) / 2), Math.round((size.height - height) / 2), width, height);
    return {
      id: newId('img'),
      name: String(name || t('Image')).slice(0, 80),
      width: size.width,
      height: size.height,
      dataUrl: canvas.toDataURL('image/png'),
      ...(origin ? { origin } : {}),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decode an ImageAsset to raw RGBA. Passed to compileDesign as decodeImage. */
export async function decodeImage(asset) {
  const image = await loadImageElement(asset.dataUrl);
  const width = image.naturalWidth || asset.width;
  const height = image.naturalHeight || asset.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** How many places an image is used in the design. */
export function imageUsage(design) {
  const usage = new Map();
  const count = (id) => id && usage.set(id, (usage.get(id) || 0) + 1);
  const walk = (buttons) => {
    for (const button of buttons || []) {
      count(button.imageId);
      walk(button.children);
    }
  };
  for (const zone of design.zones) {
    for (const source of zone.sources) {
      count(source.imageId);
      walk(source.buttons);
    }
  }
  return usage;
}

// ---------------------------------------------------------------------------
// Image and text together (SoftButton.imagePosition)
// ---------------------------------------------------------------------------

export const IMAGE_POSITIONS = Object.freeze([
  { value: 'only', label: t('Image only (the text is not shown)') },
  { value: 'left', label: t('Image to the left of the text') },
  { value: 'right', label: t('Image to the right of the text') },
]);

export { imagePositionOf };

/**
 * The "Image and text" field for the button's properties.
 * @param {object} button
 * @param {(value: 'only'|'left'|'right') => void} onChange
 */
export function imagePositionField(button, onChange) {
  const value = imagePositionOf(button);
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, t('Image and text')),
    select(IMAGE_POSITIONS, value, { dataset: { fk: 'button-image-position' }, onchange: (event) => onChange(event.target.value) }),
    h(
      'span',
      { class: 'hint' },
      value === 'only'
        ? t('The remote shows only the image. The text is still used as the button’s name here in the editor.')
        : t('A small icon (15 × 15 pixels) fits best next to text; make one under "Choose image" › Icon.'),
    ),
  );
}

// ---------------------------------------------------------------------------
// Icon generator: SVG or text -> few, sharp pixels
// ---------------------------------------------------------------------------
//
// The remote's small icons are 15 × 15 pixels, so every pixel counts. Therefore:
//  - the icon is drawn directly at the target size (no downscaling of a large image),
//  - the height is chosen so the set's lines fall on whole pixels when possible
//    (e.g. 12 pixels for sets drawn on a 24 grid with 2-unit strokes),
//  - the icon is tried shifted by quarter pixels, and the sharpest version is chosen,
//  - coverage is rounded to a few levels (or to pure black/colour), and the result is
//    flattened onto black, as the compiler does, so the colour count is low and known in advance.

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Number of brightness levels for smoothed edges (16 levels = at most 16 colours for a single-colour icon). */
const SMOOTH_LEVELS = 16;
/** Pixel shifts to try; (0, 0) first so it wins on a tie. */
const SHIFTS = [0, 0.5, 0.25, -0.25];

const hexColor = (value) => (/^#[0-9a-f]{6}$/i.test(value || '') ? value.toLowerCase() : '#ffffff');
const rgbOf = (value) => [1, 3, 5].map((i) => parseInt(hexColor(value).slice(i, i + 2), 16));

/** viewBox as [x, y, width, height], or null. */
export function svgViewBox(svg) {
  const m = /<svg\b[^>]*\bviewBox="\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(String(svg));
  if (!m) return null;
  const box = m.slice(1).map(Number);
  return box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null;
}

/** The stroke width of a stroked icon (in the icon's own units), or null if it has no strokes. */
export function svgStrokeWidth(svg) {
  const text = String(svg);
  if (!/\bstroke="(?!none)[^"]+"/.test(text)) return null;
  const m = /\bstroke-width="([\d.]+)"/.exec(text);
  return m ? Number(m[1]) : 1;
}

/**
 * Prepare an icon's SVG to be drawn at a given pixel size.
 * @param {string} svg
 * @param {{width:number, height:number, viewBox:number[], color?:string, strokeWidth?:(number|null)}} options
 *        width/height is the image's size in pixels; viewBox is the region that should fill it.
 */
export function prepareSvg(svg, { width, height, viewBox, color, strokeWidth = null }) {
  const text = String(svg).trim();
  const open = /<svg\b[^>]*>/.exec(text);
  if (!open) throw new Error(t('The icon is not an SVG image.'));
  let inner = text.slice(open.index + open[0].length);
  let extra = '';
  if (strokeWidth !== null && strokeWidth !== undefined) {
    // One shared stroke width on the root; the elements' own are removed so it takes effect.
    inner = inner.replace(/\sstroke-width="[^"]*"/g, '');
    extra = ` stroke-width="${Number(strokeWidth)}"`;
  }
  return `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="${viewBox.join(' ')}" style="color:${hexColor(color)}"${extra}>${inner}`;
}

/** SVG as a data URL (for thumbnails). */
export function svgDataUrl(svg, color = '#ffffff', pixels = 32) {
  const box = svgViewBox(svg) ?? [0, 0, 24, 24];
  const scale = pixels / Math.max(box[2], box[3]);
  const prepared = prepareSvg(svg, { width: Math.round(box[2] * scale), height: Math.round(box[3] * scale), viewBox: box, color });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(prepared)}`;
}

/**
 * How tall the icon should be drawn. `crisp` are the heights at which the set's lines fall
 * on whole pixels; the largest one that fits is used if it fills at least three
 * quarters of the slot. Otherwise the slot is filled.
 * @returns {{height:number, fill:number, crisp:number[]}}  crisp = the sharp heights that fit
 */
export function iconHeightFor({ viewBox, size, padding = 0, crisp = [] }) {
  const availableWidth = Math.max(1, size.width - 2 * padding);
  const availableHeight = Math.max(1, size.height - 2 * padding);
  const aspect = viewBox[2] / viewBox[3];
  const fill = Math.max(1, Math.floor(Math.min(availableHeight, availableWidth / aspect)));
  const fits = crisp.filter((c) => c <= fill).sort((a, b) => b - a);
  const height = fits.length && fits[0] >= 0.75 * fill ? fits[0] : fill;
  return { height, fill, crisp: fits };
}

/** Lower is sharper: the sum of how far each pixel is from fully on or fully off. */
function softness(data) {
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += Math.min(data[i], 255 - data[i]);
  return sum;
}

function loadSvg(svgText) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t('The browser could not draw the icon.')));
    };
    image.src = url;
  });
}

function scratch(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
}

/**
 * Draw an SVG icon at the target size. Returns raw RGBA with transparency (before colour reduction).
 * @param {Object} o
 * @param {string} o.svg
 * @param {{width:number,height:number}} o.size   the image's size
 * @param {number} o.iconHeight                   the icon's height in pixels
 * @param {string} o.color
 * @param {number|null} [o.strokeWidth]
 * @param {boolean} [o.snap]                      try quarter-pixel shifts and pick the sharpest
 * @returns {Promise<{data: Uint8ClampedArray, shift: number[], softness: number}>}
 */
export async function renderSvgIcon({ svg, size, iconHeight, color, strokeWidth = null, snap = true }) {
  const box = svgViewBox(svg);
  if (!box) throw new Error(t('The icon has no dimensions (viewBox) and cannot be drawn.'));
  const scale = iconHeight / box[3];
  const iconWidth = box[2] * scale;
  const left = Math.floor((size.width - iconWidth) / 2);
  const top = Math.floor((size.height - iconHeight) / 2);
  const { context } = scratch(size.width, size.height);
  let best = null;
  const shifts = snap ? SHIFTS.flatMap((dy) => SHIFTS.map((dx) => [dx, dy])) : [[0, 0]];
  // (0, 0) first, then by how little is shifted.
  shifts.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]));
  for (const shift of shifts) {
    // The whole image is one SVG viewport, so a shift does not clip the icon's edge.
    const viewBox = [box[0] - (left + shift[0]) / scale, box[1] - (top + shift[1]) / scale, size.width / scale, size.height / scale];
    const image = await loadSvg(prepareSvg(svg, { width: size.width, height: size.height, viewBox, color, strokeWidth }));
    context.clearRect(0, 0, size.width, size.height);
    context.drawImage(image, 0, 0, size.width, size.height);
    const { data } = context.getImageData(0, 0, size.width, size.height);
    const score = softness(data);
    // A shift must give a clear gain to be chosen.
    if (!best || score < best.softness * 0.97 - 1) best = { data, shift, softness: score };
    if (score === 0) break;
  }
  return best;
}

/**
 * Draw text (or an emoji) with one of the browser's fonts, fitted to the slot.
 * @returns {{data: Uint8ClampedArray, shift: number[], softness: number, fontPx: number, colored: boolean}}
 *          colored = the glyphs have their own colours (emoji), so the chosen colour is not used
 */
export function renderTextIcon({ text, size, iconHeight, padding = 0, color, family, bold = false, snap = true }) {
  const { context } = scratch(size.width, size.height);
  const fontOf = (px) => `${bold ? '700 ' : ''}${px}px ${family}`;
  const measure = (px) => {
    context.font = fontOf(px);
    const m = context.measureText(text);
    return {
      left: m.actualBoundingBoxLeft,
      width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
      ascent: m.actualBoundingBoxAscent,
      height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
    };
  };
  const maxWidth = Math.max(1, size.width - 2 * padding);
  let fontPx = 32;
  let m = measure(fontPx);
  // Two passes are enough: the metrics follow the font size almost linearly.
  for (let i = 0; i < 3 && m.width > 0 && m.height > 0; i += 1) {
    fontPx = Math.max(4, fontPx * Math.min(iconHeight / m.height, maxWidth / m.width));
    m = measure(fontPx);
  }
  if (!(m.width > 0 && m.height > 0)) throw new Error(t('The text cannot be drawn with the chosen font.'));
  const x = Math.round((size.width - m.width) / 2 + m.left);
  const y = Math.round((size.height - m.height) / 2 + m.ascent);
  let best = null;
  const shifts = snap ? SHIFTS.flatMap((dy) => SHIFTS.map((dx) => [dx, dy])) : [[0, 0]];
  shifts.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]));
  for (const shift of shifts) {
    context.clearRect(0, 0, size.width, size.height);
    context.font = fontOf(fontPx);
    context.textBaseline = 'alphabetic';
    context.textAlign = 'left';
    context.fillStyle = hexColor(color);
    context.fillText(text, x + shift[0], y + shift[1]);
    const { data } = context.getImageData(0, 0, size.width, size.height);
    const score = softness(data);
    if (!best || score < best.softness * 0.97 - 1) best = { data, shift, softness: score };
  }
  // Emoji are drawn in the font's own colours, regardless of the fill colour.
  const [r, g, b] = rgbOf(color);
  let colored = false;
  for (let i = 0; i < best.data.length && !colored; i += 4) {
    if (best.data[i + 3] > 200 && (Math.abs(best.data[i] - r) > 24 || Math.abs(best.data[i + 1] - g) > 24 || Math.abs(best.data[i + 2] - b) > 24)) colored = true;
  }
  return { ...best, fontPx, colored };
}

/**
 * From drawn RGBA to the pixels that are stored: flattened onto black and with few colours.
 *
 * Single-colour icons: coverage (alpha) is rounded to SMOOTH_LEVELS levels, or to
 * on/off with `mode: 'bits'` (the `threshold` is 0-1). Coloured icons
 * (emoji): the colours are flattened onto black and rounded until there are at most 255.
 *
 * @param {Uint8ClampedArray} data  RGBA with transparency
 * @param {{mode:'smooth'|'bits', threshold?:number, color:string, colored?:boolean}} options
 * @returns {{rgba: Uint8ClampedArray, colors: number, lit: number}}  lit = number of pixels that are not black
 */
export function reduceIconPixels(data, { mode, threshold = 0.5, color, colored = false }) {
  const out = new Uint8ClampedArray(data.length);
  const seen = new Set();
  let lit = 0;
  const put = (i, r, g, b) => {
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = 255;
    seen.add((r << 16) | (g << 8) | b);
    if (r || g || b) lit += 1;
  };
  if (!colored) {
    const [r, g, b] = rgbOf(color);
    const cut = Math.round(Math.min(1, Math.max(0.02, threshold)) * 255);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      const level = mode === 'bits'
        ? (a >= cut ? 1 : 0)
        : Math.round((a / 255) * (SMOOTH_LEVELS - 1)) / (SMOOTH_LEVELS - 1);
      put(i, Math.round(r * level), Math.round(g * level), Math.round(b * level));
    }
    return { rgba: out, colors: seen.size, lit };
  }
  // Coloured icons: round each channel to fewer levels until the palette can hold the colours.
  for (const bits of [5, 4, 3, 2]) {
    seen.clear();
    lit = 0;
    const steps = (1 << bits) - 1;
    const cut = Math.round(Math.min(1, Math.max(0.02, threshold)) * 255);
    for (let i = 0; i < data.length; i += 4) {
      const a = mode === 'bits' ? (data[i + 3] >= cut ? 1 : 0) : data[i + 3] / 255;
      const q = (c) => Math.round((Math.round(((c * a) / 255) * steps) / steps) * 255);
      put(i, q(data[i]), q(data[i + 1]), q(data[i + 2]));
    }
    if (seen.size <= 255) break;
  }
  return { rgba: out, colors: seen.size, lit };
}

/** Draw pixels magnified, one square per pixel, with grid lines when there is room. */
export function drawEnlarged(canvas, rgba, width, height, zoom) {
  canvas.width = width * zoom;
  canvas.height = height * zoom;
  const context = canvas.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = 4 * (y * width + x);
      if (!rgba[i] && !rgba[i + 1] && !rgba[i + 2]) continue;
      context.fillStyle = `rgb(${rgba[i]},${rgba[i + 1]},${rgba[i + 2]})`;
      context.fillRect(x * zoom, y * zoom, zoom, zoom);
    }
  }
  if (zoom >= 6) {
    context.fillStyle = 'rgba(128,128,128,0.35)';
    for (let x = 1; x < width; x += 1) context.fillRect(x * zoom, 0, 1, canvas.height);
    for (let y = 1; y < height; y += 1) context.fillRect(0, y * zoom, canvas.width, 1);
  }
}

function pixelsToDataUrl(rgba, width, height) {
  const { canvas, context } = scratch(width, height);
  context.putImageData(new ImageData(rgba, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Make a finished icon image for the design from an icon name like "mdi:sofa",
 * without a dialog: white on black at the remote's icon size, with licence and
 * source. Used when Home Assistant suggests an entity's icon for a button.
 * @param {string} iconName  "set:name" from one of the selected icon sets
 * @returns {Promise<import('../design/model.js').ImageAsset>}
 */
export async function iconAssetFromName(iconName) {
  const { module: sources } = await loadSources();
  if (!sources || typeof sources.searchIcons !== 'function' || typeof sources.fetchIconSvg !== 'function') {
    throw new Error(t('The icon search is not available.'));
  }
  const [hit] = await sources.searchIcons(iconName);
  if (!hit) throw new Error(t('The icon "{name}" was not found.', { name: iconName }));
  const svg = await sources.fetchIconSvg(hit);
  const { module: cfg } = await loadCfg();
  const slot = cfg?.IMAGE_SLOTS?.buttonIcon;
  const size = { width: slot?.width ?? 15, height: slot?.height ?? 15 };
  const viewBox = svgViewBox(svg);
  if (!viewBox) throw new Error(t('The icon has no dimensions (viewBox) and cannot be drawn.'));
  const crisp = (sources.ICON_SETS ?? []).find((s) => s.id === hit.set)?.crisp ?? [];
  const { height: iconHeight } = iconHeightFor({ viewBox, size, padding: 0, crisp });
  const color = '#ffffff';
  const drawn = await renderSvgIcon({ svg, size, iconHeight, color });
  const { rgba } = reduceIconPixels(drawn.data, { mode: 'smooth', color });
  return {
    id: newId('img'),
    name: String(hit.name || t('Icon')).slice(0, 80),
    width: size.width,
    height: size.height,
    dataUrl: pixelsToDataUrl(rgba, size.width, size.height),
    origin: {
      db: hit.db || 'iconify',
      label: `${hit.setTitle}: ${hit.name}`,
      ...(hit.sourceUrl ? { url: hit.sourceUrl } : {}),
      ...(hit.license ? { license: hit.license } : {}),
      ...(hit.attribution ? { attribution: hit.attribution } : {}),
    },
  };
}

const TEXT_FONTS = [
  { value: 'system-ui, "Segoe UI", Arial, sans-serif', label: t('System font (sans serif)') },
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial / Helvetica' },
  { value: '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif', label: t('Narrow sans serif') },
  { value: 'Georgia, "Times New Roman", serif', label: 'Serif (Georgia / Times)' },
  { value: 'Consolas, "Courier New", monospace', label: t('Monospace (Consolas / Courier)') },
];

const COUNTRIES = [
  { value: 'dk', label: t('Denmark') },
  { value: 'se', label: t('Sweden') },
  { value: 'no', label: t('Norway') },
  { value: 'de', label: t('Germany') },
  { value: 'gb', label: t('United Kingdom') },
  { value: '', label: t('All countries') },
];
let lastCountry = 'dk';

/**
 * @param {Object} options
 * @param {'button'|'source'} options.slotName
 * @param {string} options.title
 * @param {object} options.design               used for the "In the design" tab
 * @param {(asset: object, isNew: boolean) => void} options.onPick
 */
export async function openImageDialog({ slotName, title, design, onPick }) {
  const { sizes, fromCfg } = await imageSizes(slotName);
  let size = sizes[0];
  /** The most recently chosen image before scaling, so the size can be changed afterwards. */
  let lastInput = null;
  const dlg = openDialog({ title, wide: true });
  dlg.dialog.dataset.dialog = 'image';
  const status = h('p', { class: 'status-line', role: 'status' });
  const chosen = h('div', { class: 'chosen-image' });
  let candidate = null;
  /** Where the shown image comes from: the icon generator redraws when the size changes. */
  let activeSource = 'other';
  const sizeListeners = [];

  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.className = `status-line${kind ? ` ${kind}` : ''}`;
  };

  const useButton = h(
    'button',
    {
      type: 'button',
      class: 'primary',
      disabled: true,
      dataset: { action: 'use-image' },
      onclick: () => {
        if (!candidate) return;
        onPick(candidate.asset, candidate.isNew);
        dlg.close();
      },
    },
    t('Use image'),
  );

  /** @param {{focus?: boolean, drawn?: boolean}} [options]  drawn = drawn by the icon generator (otherwise scaled) */
  function showCandidate(asset, isNew, { focus = true, drawn = false } = {}) {
    const dimensions = { width: asset.width, height: asset.height };
    candidate = { asset, isNew };
    useButton.disabled = false;
    const name = h('input', {
      type: 'text',
      value: asset.name,
      disabled: !isNew,
      oninput: (event) => {
        asset.name = event.target.value.slice(0, 80) || t('Image');
      },
    });
    chosen.replaceChildren(
      h('h3', null, t('Selected image')),
      h(
        'div',
        { class: 'chosen-row' },
        h('div', { class: 'screen-tile' }, h('img', { src: asset.dataUrl, alt: t('Preview of {name}', { name: asset.name }), width: asset.width, height: asset.height })),
        h(
          'div',
          { class: 'chosen-text' },
          field(t('Name'), name),
          h(
            'p',
            { class: 'hint' },
            !isNew
              ? t('Size {width} × {height} pixels.', dimensions)
              : drawn
                ? t('Drawn at {width} × {height} pixels.', dimensions)
                : t('Scaled to {width} × {height} pixels.', dimensions),
          ),
          asset.origin
            ? h('p', { class: 'hint attribution' }, originNode(asset.origin, `${t('Credit:')} `))
            : h('p', { class: 'hint' }, t('No information about origin.')),
        ),
      ),
    );
    setStatus('');
    if (focus) useButton.focus();
  }

  async function take(blob, name, origin) {
    lastInput = { blob, name, origin };
    activeSource = 'other';
    setStatus(t('Scaling the image…'));
    try {
      showCandidate(await makeAsset(blob, { name, origin, size }), true);
    } catch (error) {
      setStatus(errorText(error), 'error');
    }
  }

  // --- Upload file ---
  const uploadPanel = () => {
    const input = h('input', {
      type: 'file',
      accept: 'image/*',
      dataset: { role: 'image-file' },
      onchange: () => {
        const file = input.files?.[0];
        if (!file) return;
        take(file, file.name.replace(/\.[^.]+$/, ''), { db: 'file', label: file.name });
      },
    });
    return h(
      'div',
      null,
      field(t('Image file from your computer (PNG, JPEG, SVG, GIF, WebP)'), input),
      h('p', { class: 'hint' }, t('The file stays on your computer. You are responsible for making sure you are allowed to use the image.')),
    );
  };

  // --- Search (shared by logos and product images) ---
  const searchPanel = ({ functionName, placeholder, role, withCountry }) => () => {
    const panel = h('div', null, h('p', { class: 'status-line' }, t('Loading lookup…')));
    loadSources().then(({ module, error }) => {
      if (!module || typeof module[functionName] !== 'function' || typeof module.fetchImageBlob !== 'function') {
        panel.replaceChildren(
          h(
            'p',
            { class: 'banner banner-error', role: 'alert' },
            t('The lookup module (js/sources/) could not be loaded, so searching for images is not possible right now. You can still choose a file from your computer.'),
            error ? ` ${t('Error: {error}', { error: error.message ?? error })}` : '',
          ),
        );
        return;
      }
      const query = h('input', { type: 'search', placeholder, dataset: { role: `${role}-query` } });
      const country = withCountry ? select(COUNTRIES, lastCountry) : null;
      const results = h('div', { class: 'image-results' });
      let token = 0;

      async function search() {
        const text = query.value.trim();
        if (!text) {
          setStatus(t('Type a search word first.'), 'error');
          query.focus();
          return;
        }
        const mine = (token += 1);
        results.replaceChildren();
        setStatus(t('Searching…'));
        try {
          let found;
          if (withCountry) {
            lastCountry = country.value;
            // An empty country code means "all countries" and must be sent, otherwise the module picks a country itself.
            found = await module[functionName](text, { country: country.value });
          } else {
            found = await module[functionName](text);
          }
          if (mine !== token) return;
          found = Array.isArray(found) ? found : [];
          if (found.length === 0) {
            setStatus(t('No images found for "{query}".', { query: text }));
            return;
          }
          setStatus(tn(found.length, '{n} image found. Choose one to see it scaled.', '{n} images found. Choose one to see it scaled.'));
          results.replaceChildren(
            ...found.map((item) =>
              h(
                'button',
                { type: 'button', class: 'image-result', dataset: { role: `${role}-result` }, title: item.attribution || item.name, onclick: () => pick(item) },
                h('span', { class: 'thumb' }, h('img', { src: item.thumbUrl || item.imageUrl, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })),
                h('span', { class: 'image-result-name' }, item.name || t('(no name)')),
                h('span', { class: 'image-result-meta' }, [item.license, item.db].filter(Boolean).join(' · ') || t('licence not stated')),
              ),
            ),
          );
        } catch (error) {
          if (mine !== token) return;
          setStatus(t('The search failed: {error}', { error: errorText(error) }), 'error');
        }
      }

      async function pick(item) {
        const mine = (token += 1);
        setStatus(t('Fetching "{name}"…', { name: item.name }));
        try {
          const blob = await module.fetchImageBlob(item.imageUrl || item.thumbUrl);
          if (mine !== token) return;
          await take(blob, item.name, {
            db: item.db || role,
            label: item.name,
            ...(item.sourceUrl ? { url: item.sourceUrl } : {}),
            ...(item.license ? { license: item.license } : {}),
            ...(item.attribution ? { attribution: item.attribution } : {}),
          });
        } catch (error) {
          if (mine !== token) return;
          setStatus(t('The image could not be fetched: {error}', { error: errorText(error) }), 'error');
        }
      }

      panel.replaceChildren(
        h(
          'form',
          {
            class: 'search-row',
            onsubmit: (event) => {
              event.preventDefault();
              search();
            },
          },
          field(t('Search'), query, 'grow'),
          country ? field(t('Country'), country) : null,
          h('button', { type: 'submit', class: 'primary' }, t('Search')),
        ),
        results,
        h('p', { class: 'hint' }, t('Licence and credit are saved with the image in the design. Logos and product images may be protected as trademarks, even when the file is freely licensed.')),
      );
    });
    return panel;
  };

  // --- Images already in the design ---
  const libraryPanel = () => {
    const assets = Object.values(design.images || {});
    return h(
      'div',
      { class: 'image-results' },
      assets.map((asset) =>
        h(
          'button',
          {
            type: 'button',
            class: 'image-result',
            dataset: { role: 'library-result' },
            onclick: () => {
              lastInput = null;
              activeSource = 'other';
              showCandidate(asset, false);
            },
          },
          h('span', { class: 'thumb' }, h('img', { src: asset.dataUrl, alt: '' })),
          h('span', { class: 'image-result-name' }, asset.name),
          h('span', { class: 'image-result-meta' }, `${asset.width} × ${asset.height}`),
        ),
      ),
    );
  };

  // --- Icon: search icon sets, or draw text/emoji, and make few, sharp pixels ---
  const iconPanel = () => {
    // Icons are small: switch to the icon size the first time the tab opens.
    const iconSize = sizes.find((s) => s.id === 'buttonIcon');
    if (iconSize && size !== iconSize) {
      size = iconSize;
      if (sizes.length > 1) sizeSelect.value = size.id;
    }
    const state = {
      kind: null, // 'icon' | 'text'
      hit: null,
      svg: null,
      set: null,
      text: '',
      family: TEXT_FONTS[0].value,
      bold: true,
      color: '#ffffff',
      padding: 0,
      strokeWidth: null,
      height: 'auto',
      snap: true,
      mode: 'smooth',
      threshold: 50,
      asset: null,
    };
    let sets = [];
    let sources = null;
    let cfg = null;
    let token = 0;
    let renderToken = 0;
    let timer = 0;

    const trueCanvas = h('canvas', { class: 'icon-true', dataset: { role: 'icon-true' }, width: 1, height: 1 });
    const bigCanvas = h('canvas', { class: 'icon-big', dataset: { role: 'icon-big' }, width: 1, height: 1, role: 'img', 'aria-label': t('The icon enlarged, pixel by pixel') });
    const contextLeft = h('img', { alt: '' });
    const contextRight = h('img', { alt: '' });
    const facts = h('p', { class: 'hint', dataset: { role: 'icon-facts' } });
    const note = h('p', { class: 'hint' });
    const preview = h(
      'div',
      { class: 'icon-preview', hidden: true },
      h(
        'div',
        { class: 'icon-preview-row' },
        h('figure', null, h('div', { class: 'screen-tile icon-true-tile' }, trueCanvas), h('figcaption', null, t('Actual size'))),
        h('figure', null, h('div', { class: 'screen-tile' }, bigCanvas), h('figcaption', null, t('Enlarged, pixel by pixel'))),
        h(
          'figure',
          null,
          h(
            'div',
            { class: 'icon-context' },
            h('span', { class: 'icon-context-cell' }, contextLeft, h('span', null, t('Text'))),
            h('span', { class: 'icon-context-cell' }, h('span', null, t('Text')), contextRight),
          ),
          h('figcaption', null, t('Next to text (approximate)')),
        ),
      ),
      facts,
      note,
    );

    // -- Settings (shared by icon and text) --
    const colorInput = h('input', { type: 'color', value: state.color, dataset: { role: 'icon-color' }, oninput: () => change({ color: colorInput.value }) });
    const paddingInput = h('input', { type: 'number', min: 0, max: 8, step: 1, value: 0, dataset: { role: 'icon-padding' }, oninput: () => change({ padding: Math.max(0, Math.min(8, Math.round(Number(paddingInput.value) || 0))) }) });
    const heightSelect = h('select', { dataset: { role: 'icon-height' }, onchange: () => change({ height: heightSelect.value === 'auto' ? 'auto' : Number(heightSelect.value) }) });
    const strokeInput = h('input', { type: 'range', min: 0.5, max: 4, step: 0.25, value: 2, dataset: { role: 'icon-stroke' }, oninput: () => change({ strokeWidth: Number(strokeInput.value) }) });
    const strokeText = h('span', { class: 'muted' });
    const strokeField = h('label', { class: 'field', hidden: true }, h('span', { class: 'field-label' }, t('Stroke width')), h('span', { class: 'image-row' }, strokeInput, strokeText));
    const modeSelect = select(
      [
        { value: 'smooth', label: t('Smoothed edges (greyscale)') },
        { value: 'bits', label: t('1-bit: colour or black only') },
      ],
      state.mode,
      { dataset: { role: 'icon-mode' }, onchange: () => change({ mode: modeSelect.value }) },
    );
    const thresholdInput = h('input', { type: 'range', min: 10, max: 90, step: 5, value: 50, dataset: { role: 'icon-threshold' }, oninput: () => change({ threshold: Number(thresholdInput.value) }) });
    const thresholdField = h('label', { class: 'field', hidden: true }, h('span', { class: 'field-label' }, t('Threshold (lower = bolder)')), thresholdInput);
    const snapInput = h('input', { type: 'checkbox', checked: true, dataset: { role: 'icon-snap' }, onchange: () => change({ snap: snapInput.checked }) });
    const options = h(
      'div',
      { class: 'icon-options', hidden: true },
      field(t('Colour'), colorInput),
      field(t('Icon height'), heightSelect),
      field(t('Padding (pixels)'), paddingInput),
      strokeField,
      field(t('Edges'), modeSelect),
      thresholdField,
      h('label', { class: 'check' }, snapInput, ` ${t('Snap to whole pixels (sharpest)')}`),
    );

    function change(patch) {
      Object.assign(state, patch);
      clearTimeout(timer);
      timer = setTimeout(update, 40);
    }

    /** Choose the icon height from the slot, and keep the list of heights up to date. */
    function resolveHeight(viewBox, crisp) {
      const info = viewBox
        ? iconHeightFor({ viewBox, size, padding: state.padding, crisp })
        : { height: Math.max(1, size.height - 2 * state.padding), fill: Math.max(1, size.height - 2 * state.padding), crisp: [] };
      const choices = [{ value: 'auto', label: info.height !== info.fill ? t('Automatic ({n} px, sharpest)', { n: info.height }) : t('Automatic ({n} px)', { n: info.height }) }];
      for (let px = info.fill; px >= Math.min(6, info.fill); px -= 1) {
        choices.push({ value: px, label: info.crisp.includes(px) ? t('{n} px – whole pixels', { n: px }) : px === info.fill ? t('{n} px – fills the space', { n: px }) : `${px} px` });
      }
      if (typeof state.height === 'number' && state.height > info.fill) state.height = 'auto';
      heightSelect.replaceChildren(...choices.map((c) => h('option', { value: String(c.value) }, c.label)));
      heightSelect.value = String(state.height);
      return state.height === 'auto' ? info.height : state.height;
    }

    async function update() {
      if (!state.kind) return;
      const mine = (renderToken += 1);
      try {
        let rendered;
        let colored = false;
        let iconHeight;
        if (state.kind === 'icon') {
          iconHeight = resolveHeight(svgViewBox(state.svg), state.set?.crisp ?? []);
          colored = Boolean(state.set?.palette);
          rendered = await renderSvgIcon({ svg: state.svg, size, iconHeight, color: state.color, strokeWidth: state.strokeWidth, snap: state.snap });
        } else {
          iconHeight = resolveHeight(null, []);
          rendered = renderTextIcon({ text: state.text, size, iconHeight, padding: state.padding, color: state.color, family: state.family, bold: state.bold, snap: state.snap });
          colored = rendered.colored;
        }
        if (mine !== renderToken) return;
        const { rgba, colors, lit } = reduceIconPixels(rendered.data, { mode: state.mode, threshold: state.threshold / 100, color: state.color, colored });

        // Preview: actual size and magnified.
        trueCanvas.width = size.width;
        trueCanvas.height = size.height;
        trueCanvas.getContext('2d').putImageData(new ImageData(rgba, size.width, size.height), 0, 0);
        const zoom = Math.max(2, Math.min(16, Math.floor(Math.min(330 / size.width, 210 / size.height))));
        drawEnlarged(bigCanvas, rgba, size.width, size.height, zoom);
        const dataUrl = pixelsToDataUrl(rgba, size.width, size.height);
        contextLeft.src = dataUrl;
        contextRight.src = dataUrl;
        for (const image of [contextLeft, contextRight]) {
          image.width = size.width;
          image.height = size.height;
        }
        preview.hidden = false;
        options.hidden = false;
        colorInput.disabled = colored;
        thresholdField.hidden = state.mode !== 'bits';

        // Facts: colours and how much space the image takes in the configuration.
        let stored = '';
        try {
          const bmp = cfg?.encodeBmp?.({ width: size.width, height: size.height, rgba });
          if (bmp) stored = ` ${t('Stored as {format}, {n} bytes.', { format: `${bmp.bitCount}-bit BMP${bmp.bitCount === 8 ? ' (RLE)' : ''}`, n: bmp.data.length })}`;
        } catch {
          stored = '';
        }
        facts.textContent = `${t('{width} × {height} pixels, the icon is {iconHeight} pixels high.', { width: size.width, height: size.height, iconHeight })} ${tn(colors, '{n} colour incl. black.', '{n} colours incl. black.')}${stored}`;
        const notes = [];
        if (lit === 0) notes.push(t('The icon is completely black. Choose a lower threshold, a lighter colour or a thicker stroke.'));
        if (colored && state.kind === 'text') notes.push(t('Emoji are drawn with the computer’s own emoji font, which has its own licence. Use an emoji set from the icon search if the licence needs to be clear.'));
        if (state.set?.trademark) notes.push(t('The logo is a trademark. The file is free, but use of the logo is up to the trademark owner.'));
        if (state.kind === 'icon' && size.height <= 16 && state.set && !state.set.small && state.mode === 'smooth') {
          notes.push(t('The set is drawn for 24 pixels. Sets drawn for small sizes (Pixelarticons, Radix, Teenyicons) look sharper at 15 pixels.'));
        }
        note.textContent = notes.join(' ');
        note.hidden = notes.length === 0;

        // The image that can be used in the design. The same object is reused so an edited name is kept.
        const name = state.kind === 'icon' ? state.hit.name : state.text;
        const origin = state.kind === 'icon'
          ? {
              db: state.hit.db || 'iconify',
              label: `${state.hit.setTitle}: ${state.hit.name}`,
              ...(state.hit.sourceUrl ? { url: state.hit.sourceUrl } : {}),
              ...(state.hit.license ? { license: state.hit.license } : {}),
              ...(state.hit.attribution ? { attribution: state.hit.attribution } : {}),
            }
          : { db: 'text', label: t('"{text}" drawn with the browser’s font ({font})', { text: state.text, font: TEXT_FONTS.find((f) => f.value === state.family)?.label ?? state.family }) };
        if (!state.asset) state.asset = { id: newId('img'), name: String(name || t('Icon')).slice(0, 80) };
        Object.assign(state.asset, { width: size.width, height: size.height, dataUrl, origin });
        lastInput = null;
        activeSource = 'icon';
        showCandidate(state.asset, true, { focus: false, drawn: true });
      } catch (error) {
        if (mine !== renderToken) return;
        setStatus(errorText(error), 'error');
      }
    }
    sizeListeners.push(() => {
      if (activeSource === 'icon') update();
    });

    // -- Search icon --
    const query = h('input', { type: 'search', placeholder: t('search word, e.g. tv, speaker, light, play'), dataset: { role: 'icon-query' } });
    const setSelect = h('select', { dataset: { role: 'icon-set' } }, h('option', { value: '' }, t('All sets')));
    const styleSelect = select(
      [
        { value: '', label: t('All') },
        { value: 'solid', label: t('Filled') },
        { value: 'outline', label: t('Outline / stroke') },
      ],
      '',
      { dataset: { role: 'icon-style' } },
    );
    const setInfo = h('p', { class: 'hint', dataset: { role: 'icon-set-info' } });
    const results = h('div', { class: 'image-results icon-results' });
    const describeSet = () => {
      const chosen = sets.find((s) => s.id === setSelect.value);
      setInfo.textContent = chosen
        ? `${chosen.title}: ${chosen.why} ${chosen.trademark ? t('Licence: {license} (the logos are trademarks).', { license: chosen.license }) : t('Licence: {license}.', { license: chosen.license })}`
        : sets.length
          ? t('The search covers {n} selected sets with a free licence. For 15 × 15 pixels, {names} are drawn for the purpose.', { n: sets.length, names: sets.filter((s) => s.small).map((s) => s.title).join(', ') })
          : '';
    };
    setSelect.addEventListener('change', describeSet);

    async function search() {
      const text = query.value.trim();
      if (!text) {
        setStatus(t('Type a search word first.'), 'error');
        query.focus();
        return;
      }
      const mine = (token += 1);
      results.replaceChildren();
      setStatus(t('Searching…'));
      try {
        let found = await sources.searchIcons(text, { ...(setSelect.value ? { set: setSelect.value } : {}), limit: 60 });
        if (mine !== token) return;
        found = (Array.isArray(found) ? found : []).filter((hit) => !styleSelect.value || !hit.style || hit.style === styleSelect.value);
        if (found.length === 0) {
          setStatus(t('No icons found for "{query}". The search only understands English words.', { query: text }));
          return;
        }
        setStatus(tn(found.length, '{n} icon found. Choose one to see it at actual size.', '{n} icons found. Choose one to see it at actual size.'));
        const thumbs = new Map();
        results.replaceChildren(
          ...found.map((hit) => {
            const thumb = h('span', { class: 'thumb icon-thumb' });
            thumbs.set(`${hit.set}:${hit.name}`, thumb);
            return h(
              'button',
              { type: 'button', class: 'image-result', dataset: { role: 'icon-result', icon: `${hit.set}:${hit.name}` }, title: hit.attribution || hit.name, onclick: () => pick(hit) },
              thumb,
              h('span', { class: 'image-result-name' }, hit.name),
              h('span', { class: 'image-result-meta' }, [hit.setTitle, hit.license].filter(Boolean).join(' · ')),
            );
          }),
        );
        // The thumbnails are fetched together (one call per set), not one call per icon.
        if (typeof sources.fetchIconSvgs === 'function') {
          const svgs = await sources.fetchIconSvgs(found).catch(() => new Map());
          if (mine !== token) return;
          svgCache = svgs;
          for (const [key, svg] of svgs) {
            const thumb = thumbs.get(key);
            if (!thumb) continue;
            try {
              thumb.append(h('img', { src: svgDataUrl(svg, '#ffffff', 32), alt: '', width: 32, height: 32 }));
            } catch {
              // no thumbnail; the icon can still be chosen
            }
          }
        }
      } catch (error) {
        if (mine !== token) return;
        setStatus(t('The search failed: {error}', { error: errorText(error) }), 'error');
      }
    }
    let svgCache = new Map();

    async function pick(hit) {
      const mine = (token += 1);
      setStatus(t('Fetching "{name}"…', { name: hit.name }));
      try {
        const svg = svgCache.get(`${hit.set}:${hit.name}`) ?? (await sources.fetchIconSvg(hit));
        if (mine !== token) return;
        if (!svgViewBox(svg)) throw new Error(t('The icon has no dimensions (viewBox) and cannot be drawn.'));
        const set = sets.find((s) => s.id === hit.set) ?? null;
        const stroke = set?.stroke ? svgStrokeWidth(svg) : null;
        strokeField.hidden = stroke === null;
        if (stroke !== null) {
          const box = svgViewBox(svg);
          // The scale follows the set's grid: 0.5-4 units on a 24 grid.
          const unit = box[3] / 24;
          strokeInput.min = String(0.5 * unit);
          strokeInput.max = String(4 * unit);
          strokeInput.step = String(0.25 * unit);
          strokeInput.value = String(stroke);
          strokeText.textContent = t('default {n}', { n: stroke });
        }
        Object.assign(state, { kind: 'icon', hit, svg, set, strokeWidth: stroke, height: 'auto', asset: null });
        results.querySelectorAll('[aria-pressed="true"]').forEach((node) => node.setAttribute('aria-pressed', 'false'));
        results.querySelector(`[data-icon="${hit.set}:${hit.name}"]`)?.setAttribute('aria-pressed', 'true');
        await update();
      } catch (error) {
        if (mine !== token) return;
        setStatus(t('The icon could not be fetched: {error}', { error: errorText(error) }), 'error');
      }
    }

    const searchBox = h('div', null, h('p', { class: 'status-line' }, t('Loading icon search…')));

    // -- Text or emoji --
    const textInput = h('input', { type: 'text', maxLength: 12, placeholder: t('e.g. 1, TV, ♫ or 🎬'), dataset: { role: 'icon-text' } });
    const fontSelect = select(TEXT_FONTS, state.family, { dataset: { role: 'icon-font' } });
    const boldInput = h('input', { type: 'checkbox', checked: true, dataset: { role: 'icon-bold' } });
    const drawText = () => {
      const text = textInput.value.trim();
      if (!text) {
        setStatus(t('Type the text or emoji to draw.'), 'error');
        textInput.focus();
        return;
      }
      token += 1;
      strokeField.hidden = true;
      const fresh = state.kind !== 'text' || state.text !== text;
      Object.assign(state, { kind: 'text', hit: null, svg: null, set: null, strokeWidth: null, text, family: fontSelect.value, bold: boldInput.checked });
      if (fresh) Object.assign(state, { asset: null, height: 'auto' });
      results.querySelectorAll('[aria-pressed="true"]').forEach((node) => node.setAttribute('aria-pressed', 'false'));
      update();
    };
    fontSelect.addEventListener('change', () => state.kind === 'text' && drawText());
    boldInput.addEventListener('change', () => state.kind === 'text' && drawText());
    const textBox = h(
      'form',
      {
        class: 'search-row',
        onsubmit: (event) => {
          event.preventDefault();
          drawText();
        },
      },
      field(t('Text or emoji'), textInput, 'grow'),
      field(t('Font'), fontSelect),
      h('label', { class: 'check' }, boldInput, ` ${t('Bold')}`),
      h('button', { type: 'submit', dataset: { action: 'draw-text' } }, t('Draw')),
    );

    Promise.all([loadSources(), loadCfg()]).then(([sourcesResult, cfgResult]) => {
      cfg = cfgResult.module;
      const module = sourcesResult.module;
      if (!module || typeof module.searchIcons !== 'function' || typeof module.fetchIconSvg !== 'function') {
        searchBox.replaceChildren(
          h(
            'p',
            { class: 'banner banner-error', role: 'alert' },
            t('The icon search (js/sources/) could not be loaded, so searching for icons is not possible right now. You can still draw text or an emoji below.'),
            sourcesResult.error ? ` ${t('Error: {error}', { error: sourcesResult.error.message ?? sourcesResult.error })}` : '',
          ),
        );
        return;
      }
      sources = module;
      sets = Array.isArray(module.ICON_SETS) ? module.ICON_SETS : [];
      for (const s of sets) setSelect.append(h('option', { value: s.id }, `${s.title}${s.small ? ` – ${t('for small sizes')}` : s.trademark ? ` – ${t('logos')}` : s.palette ? ` – ${t('emoji in colour')}` : ''}`));
      describeSet();
      searchBox.replaceChildren(
        h(
          'form',
          {
            class: 'search-row',
            onsubmit: (event) => {
              event.preventDefault();
              search();
            },
          },
          field(t('Search icons'), query, 'grow'),
          field(t('Icon set'), setSelect),
          field(t('Style'), styleSelect),
          h('button', { type: 'submit', class: 'primary', dataset: { action: 'search-icons' } }, t('Search')),
        ),
        // Shortcuts to the icons Home Assistant uses for the common things in a home.
        h(
          'p',
          { class: 'icon-quick', dataset: { role: 'icon-quick' } },
          h('span', { class: 'hint' }, t('Smart home, as in Home Assistant:')),
          ...SMART_HOME_TERMS.map(([label, term]) => h('button', {
            type: 'button',
            class: 'chip',
            dataset: { term },
            onclick: () => {
              if ([...setSelect.options].some((o) => o.value === 'mdi')) setSelect.value = 'mdi';
              describeSet();
              query.value = term;
              search();
            },
          }, label)),
        ),
        h('p', { class: 'hint' }, t('You can also type an icon name directly, as Home Assistant shows it, e.g. mdi:sofa or mdi:ceiling-light.')),
        setInfo,
        results,
      );
    });

    return h(
      'div',
      { class: 'icon-generator' },
      searchBox,
      h('h3', null, t('Or draw text')),
      textBox,
      options,
      preview,
      h('p', { class: 'hint' }, t('The icon is drawn directly at the chosen size on a black background, as on the remote’s screen. Licence and credit are saved with the image in the design.')),
    );
  };

  const items = [
    { id: 'upload', label: t('Choose file'), render: uploadPanel },
    { id: 'logos', label: t('Channel logos'), render: searchPanel({ functionName: 'searchChannelLogos', placeholder: t('e.g. DR1 or TV 2'), role: 'logo', withCountry: true }) },
    { id: 'products', label: t('Product images'), render: searchPanel({ functionName: 'searchProductImages', placeholder: t('e.g. Apple TV 4K'), role: 'product', withCountry: false }) },
    { id: 'icon', label: t('Icon'), render: iconPanel },
  ];
  if (Object.keys(design.images || {}).length) items.push({ id: 'library', label: t('In the design'), render: libraryPanel });

  const sizeSelect = select(
    sizes.map((s) => ({ value: s.id, label: `${s.label} – ${s.width} × ${s.height}` })),
    size.id,
    {
      dataset: { role: 'image-size' },
      onchange: () => {
        size = sizes.find((s) => s.id === sizeSelect.value) ?? sizes[0];
        if (lastInput) take(lastInput.blob, lastInput.name, lastInput.origin);
        for (const listener of sizeListeners) listener();
      },
    },
  );
  dlg.body.append(
    sizes.length > 1
      ? field(t('Size the image is scaled to (pixels)'), sizeSelect)
      : h(
          'p',
          { class: 'hint' },
          fromCfg
            ? t('The image is scaled to {width} × {height} pixels (recommended size).', { width: size.width, height: size.height })
            : t('The image is scaled to {width} × {height} pixels (provisional default size).', { width: size.width, height: size.height }),
        ),
    tabs(items, 'upload'),
    status,
    chosen,
  );
  dlg.footer.append(h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), useButton);
  return dlg;
}
