// Draws the Beo5 and Beo6 emulator in a browser: screen, soft keys, the physical
// keys and the wheel (Beo5: the ball; Beo6: the round key ring), plus a log of
// the codes that would be sent. The file decides the model (machine.js).
//
//   const view = mountEmulator(container, bytes, { beoTable });
//   view.update(newBytes);   // after a new compile
//   view.destroy();
//
// All behaviour lives in machine.js; this file only shows the state and turns
// clicks and key presses into pressSoft/pressHard. The remote is drawn here
// with SVG and CSS; none of B&O's image files are used.
//
// Screen dimensions: the configuration works in 640×120 units (3 columns of 213,
// a title line of 20 and 4 rows of 25). Here it is drawn in 4:3 format as 640×480
// display units (a horizontal unit is one display unit, a vertical one is four). The panel is
// about 320×240 pixels (measured on a real Beo5 2026-12-06: a button cell is 107×50 pixels),
// so an image pixel is drawn as 2×2 display units, and images are not clipped to
// the button, as on the remote. See README.md.
//
// Beo6: the screen is drawn according to js/design/models.js (screenPx, screenUnits) and
// the configuration's own units (320×240). The soft keys sit on the screen itself
// (machine.js, B3), and images are turned the right way up (beo6-format.js, uprightImage).
// None of this has been compared with a real Beo6.

import { HARD_KEYS } from '../design/model.js';
import { createEmulator, HARD_KEY_CODES } from './machine.js';
import { decodeBmp } from './bmp.js';
import { uprightImage } from './beo6-format.js';
import { MODELS } from '../design/models.js';
import { t } from '../i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How long the mouse must be held down before a click counts as a long press/held. */
const HOLD_MS = 600;
/** Wheel notches closer together than this count as a fast turn. */
const FAST_WHEEL_MS = 90;
const MAX_LOG_LINES = 400;
/** Display units per image pixel: 640×480 units for a panel of about 320×240 pixels. */
const PIXEL_UNITS = 2;
const NOTE = t('The appearance is approximate: the remote\'s own fonts are not used. The behaviour is an interpretation of the configuration file and has not been compared with a real Beo5.');
const NOTE_BEO6 = t("Beo6 has NOT been tested on a real Beo6. Screen, keys and behaviour are an interpretation of the configuration file and of B&O's own tool; the appearance is approximate, and the Wi-Fi and BeoNet functions are not carried out.");
const WIDGET_TEXT = { textedit: t('Text field'), listview: t('List – filled in by the remote'), textbox: '' };

const HARD_LABEL = Object.fromEntries(HARD_KEYS.map((k) => [k.name, k.label]));
const KIND_LABEL = { short: t('short press'), long: t('long press'), hold: t('held'), release: t('release') };
const EVENT_LABEL = {
  short: t('Short press'), long: t('Long press'), hold: t('Held'), release: t('Release'), delayed: t('Delayed'), mode2: t('Second mode (not sent here)'),
};
const SOFT_TITLE = { Digits: t('Digits'), UPBack: t('Back'), Scene: t('Scene') };
const ORIGIN_TEXT = {
  screen: t('defined on this screen'),
  stack: t('inherited from a screen further back'),
  default: t('the remote\'s default'),
};

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c);
  }
  return el;
}

function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

function injectCss() {
  if (document.querySelector('link[data-beo-emu-css]')) return;
  for (const sheet of document.styleSheets) {
    if (sheet.href && /\/emulator\/emulator\.css(\?|$)/.test(sheet.href)) return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./emulator.css', import.meta.url).href;
  link.dataset.beoEmuCss = '1';
  document.head.append(link);
}

// ---------------------------------------------------------------------------
// The ball: geometry
// ---------------------------------------------------------------------------

const C = 200; // centre of a 400×400 viewBox
const pt = (r, deg) => [C + r * Math.cos((deg * Math.PI) / 180), C + r * Math.sin((deg * Math.PI) / 180)];
const f2 = (n) => n.toFixed(2);

/** Ring sector between radius r1 and r2 from angle a1 to a2 (degrees, clockwise, 0 = right). */
function sector(r1, r2, a1, a2) {
  const [x1, y1] = pt(r2, a1);
  const [x2, y2] = pt(r2, a2);
  const [x3, y3] = pt(r1, a2);
  const [x4, y4] = pt(r1, a1);
  const large = a2 - a1 > 180 ? 1 : 0;
  return `M${f2(x1)} ${f2(y1)}A${r2} ${r2} 0 ${large} 1 ${f2(x2)} ${f2(y2)}L${f2(x3)} ${f2(y3)}A${r1} ${r1} 0 ${large} 0 ${f2(x4)} ${f2(y4)}Z`;
}

function triangle(cx, cy, size, deg) {
  const p = [0, 120, 240].map((a) => {
    const rad = ((a + deg) * Math.PI) / 180;
    return `${f2(cx + size * Math.cos(rad))},${f2(cy + size * Math.sin(rad))}`;
  });
  return s('polygon', { points: p.join(' '), class: 'be-key-glyph' });
}

function chevron(cx, cy, size, deg) {
  const rad = (deg * Math.PI) / 180;
  const tip = [cx + size * Math.cos(rad), cy + size * Math.sin(rad)];
  const a = [cx + size * Math.cos(rad + 2.2), cy + size * Math.sin(rad + 2.2)];
  const b = [cx + size * Math.cos(rad - 2.2), cy + size * Math.sin(rad - 2.2)];
  return s('polyline', {
    points: `${f2(a[0])},${f2(a[1])} ${f2(tip[0])},${f2(tip[1])} ${f2(b[0])},${f2(b[1])}`, class: 'be-key-line',
  });
}

/** Placement of the physical keys on the ball (outer ring, wheel with colour keys, navigation cross). */
function ballKeys() {
  const keys = [];
  const outer = (name, angle, glyph) => keys.push({ name, d: sector(130, 186, angle - 21, angle + 21), glyph, cls: 'be-key-outer' });
  const text = (label, angle, rotate) => {
    const [x, y] = pt(158, angle);
    return s('text', {
      x: f2(x), y: f2(y), class: 'be-key-text', 'text-anchor': 'middle', 'dominant-baseline': 'central',
      transform: `rotate(${rotate} ${f2(x)} ${f2(y)})`, text: label,
    });
  };
  outer('StepUp', -90, triangle(...pt(158, -90), 9, -90));
  outer('Play', -45, text('PLAY', -45, 45));
  outer('Wind', 0, [triangle(pt(158, 0)[0] - 7, C, 8, 0), triangle(pt(158, 0)[0] + 7, C, 8, 0)]);
  outer('StandBy', 45, s('circle', { cx: f2(pt(158, 45)[0]), cy: f2(pt(158, 45)[1]), r: 6, class: 'be-key-standby' }));
  outer('StepDown', 90, triangle(...pt(158, 90), 9, 90));
  outer('Back', 135, text('BACK', 135, 45));
  outer('Rewind', 180, [triangle(pt(158, 180)[0] - 7, C, 8, 180), triangle(pt(158, 180)[0] + 7, C, 8, 180)]);
  outer('Stop', -135, text('STOP', -135, -45));

  const wheelText = (label, angle) => {
    const [x, y] = pt(105, angle);
    return s('text', { x: f2(x), y: f2(y), class: 'be-key-text be-wheel-text', 'text-anchor': 'middle', 'dominant-baseline': 'central', text: label });
  };
  keys.push({ name: 'WheelLeft', d: sector(86, 124, 92, 268), glyph: wheelText('–', 180), cls: 'be-key-wheel' });
  keys.push({ name: 'WheelRight', d: sector(86, 124, -88, 88), glyph: wheelText('+', 0), cls: 'be-key-wheel' });
  const colour = (name, angle) => keys.push({ name, d: sector(94, 116, angle - 24, angle + 24), glyph: null, cls: `be-key-colour be-key-${name.toLowerCase()}` });
  colour('Green', -135);
  colour('Yellow', -45);
  colour('Red', 135);
  colour('Blue', 45);

  const pad = (name, angle) => keys.push({ name, d: sector(30, 80, angle - 43, angle + 43), glyph: chevron(...pt(56, angle), 9, angle), cls: 'be-key-pad' });
  pad('Up', -90);
  pad('Right', 0);
  pad('Down', 90);
  pad('Left', 180);
  keys.push({
    name: 'Ok', circle: 26, cls: 'be-key-ok',
    glyph: s('text', { x: C, y: C, class: 'be-key-text', 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'GO' }),
  });
  return keys;
}

/**
 * Beo6's round key ring (our own drawing). The placement follows B&O's
 * Beo6 emulator (EmulatorFormT9: the key labels around a common centre):
 * step up/down at the top and bottom, wind/rewind left and right, Stop/Play/Back/Standby
 * on the diagonals, the colour keys inside the diagonal keys, the wheel around the joystick and
 * GO in the middle. [B&O-EMU] for the placement, [FW] for the key set (machine.js, B4).
 */
function beo6Keys() {
  const keys = [];
  const text = (label, angle, rotate, r = 157) => {
    const [x, y] = pt(r, angle);
    return s('text', {
      x: f2(x), y: f2(y), class: 'be-key-text', 'text-anchor': 'middle', 'dominant-baseline': 'central',
      transform: `rotate(${rotate} ${f2(x)} ${f2(y)})`, text: label,
    });
  };
  const outer = (name, angle, glyph) => keys.push({ name, d: sector(134, 182, angle - 21.5, angle + 21.5), glyph, cls: 'be-key-outer' });
  outer('StepUp', -90, triangle(...pt(157, -90), 8, -90));
  outer('Play', -45, text('PLAY', -45, 45));
  outer('Wind', 0, [triangle(pt(157, 0)[0] - 6, C, 7, 0), triangle(pt(157, 0)[0] + 6, C, 7, 0)]);
  outer('StandBy', 45, s('circle', { cx: f2(pt(157, 45)[0]), cy: f2(pt(157, 45)[1]), r: 5, class: 'be-key-standby' }));
  outer('StepDown', 90, triangle(...pt(157, 90), 8, 90));
  outer('Back', 135, text('BACK', 135, -45));
  outer('Rewind', 180, [triangle(pt(157, 180)[0] - 6, C, 7, 180), triangle(pt(157, 180)[0] + 6, C, 7, 180)]);
  outer('Stop', -135, text('STOP', -135, 45));
  const colour = (name, angle) => keys.push({ name, d: sector(119, 130, angle - 19, angle + 19), glyph: null, cls: `be-key-colour be-key-${name.toLowerCase()}` });
  colour('Green', -135);
  colour('Yellow', -45);
  colour('Red', 135);
  colour('Blue', 45);
  const wheelText = (label, angle) => {
    const [x, y] = pt(97, angle);
    return s('text', { x: f2(x), y: f2(y), class: 'be-key-text be-wheel-text', 'text-anchor': 'middle', 'dominant-baseline': 'central', text: label });
  };
  keys.push({ name: 'WheelLeft', d: sector(80, 114, 91, 269), glyph: wheelText('–', 180), cls: 'be-key-wheel' });
  keys.push({ name: 'WheelRight', d: sector(80, 114, -89, 89), glyph: wheelText('+', 0), cls: 'be-key-wheel' });
  const pad = (name, angle) => keys.push({ name, d: sector(27, 74, angle - 44, angle + 44), glyph: chevron(...pt(52, angle), 8, angle), cls: 'be-key-pad' });
  pad('Up', -90);
  pad('Right', 0);
  pad('Down', 90);
  pad('Left', 180);
  keys.push({
    name: 'Ok', circle: 24, cls: 'be-key-ok',
    glyph: s('text', { x: C, y: C, class: 'be-key-text', 'text-anchor': 'middle', 'dominant-baseline': 'central', text: 'GO' }),
  });
  return keys;
}

const SOFT_ICONS = {
  Digits: () => s('svg', { viewBox: '0 0 48 24', 'aria-hidden': 'true' },
    s('text', { x: 24, y: 13, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'be-soft-digits', text: '123' })),
  UPBack: () => s('svg', { viewBox: '0 0 48 24', 'aria-hidden': 'true' },
    s('path', { d: 'M18 8h10a5 5 0 0 1 0 10h-9', class: 'be-soft-line' }),
    s('path', { d: 'M22 4l-4 4 4 4', class: 'be-soft-line' })),
  Scene: () => s('svg', { viewBox: '0 0 48 24', 'aria-hidden': 'true' },
    s('path', { d: 'M13 18a11 11 0 0 1 22 0z', class: 'be-soft-line' })),
};

// ---------------------------------------------------------------------------

/**
 * Mounts the emulator in `container`.
 *
 * @param {HTMLElement} container
 * @param {Uint8Array|null} bytes   the compiled configuration (can be given later with update)
 * @param {Object} [options]
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 * @param {('screen'|'stack')} [options.hardKeyScope]   see createEmulator
 * @param {boolean} [options.showHidden]
 * @param {boolean} [options.injectCss]   false: the host loads emulator.css itself
 * @param {boolean} [options.note]        false: do not show the disclaimer below the log
 * @param {(entries: Object[]) => void} [options.onLog]       new log lines
 * @param {(screen: Object) => void} [options.onScreen]       after every change of the screen
 * @returns {{update: (bytes: Uint8Array) => void, destroy: () => void, emulator: (Object|null)}}
 */
export function mountEmulator(container, bytes, options = {}) {
  if (options.injectCss !== false) injectCss();
  const abort = new AbortController();
  const on = (el, type, fn, opts) => el.addEventListener(type, fn, { signal: abort.signal, ...(opts || {}) });

  /** @type {ReturnType<typeof createEmulator>|null} */
  let emu = null;
  let imageUrls = new Map();
  let renderedSeq = 0;
  let renderedPress = -1;
  let pressMode = 'short';
  let inspected = null; // { type: 'soft', id } | { type: 'hard', name }
  let lastWheel = 0;
  let holding = null;
  /** Element → press target. The elements are marked with data-press and found by delegation. */
  const targets = new WeakMap();
  const uid = `be${Math.random().toString(36).slice(2, 8)}`;

  // ---- skeleton ----
  const screenEl = h('div', { class: 'be-screen', role: 'group', 'aria-label': t('The remote\'s screen') });
  const softEl = h('div', { class: 'be-softkeys', role: 'group', 'aria-label': t('Soft keys') });
  const ballEl = s('svg', { class: 'be-ball', viewBox: '0 0 400 400', role: 'group', 'aria-label': t('Physical keys and wheel') });
  const pad6El = s('svg', { class: 'be-ball be-pad6', viewBox: '0 0 400 400', role: 'group', 'aria-label': t('Physical keys and wheel') });
  const statusEl = h('div', { class: 'be-status', 'aria-live': 'polite' });
  const inspectEl = h('div', { class: 'be-inspect' });
  const logEl = h('ol', { class: 'be-log', role: 'log', 'aria-label': t('Sent codes'), tabindex: '0', 'data-empty': t('No codes yet. Press a button or key.') });
  const errorEl = h('div', { class: 'be-error', role: 'alert', hidden: true });
  const setupBtn = h('button', { type: 'button', class: 'be-button', text: t('Setup menu') });
  const serviceBtn = h('button', { type: 'button', class: 'be-button', text: t('Service menu') });
  const resetBtn = h('button', { type: 'button', class: 'be-button', text: t('To start') });
  const clearBtn = h('button', { type: 'button', class: 'be-button', text: t('Clear log') });

  const modeEl = h('fieldset', { class: 'be-mode' },
    h('legend', { text: t('A click is') }),
    ['short', 'long', 'hold'].map((kind) => h('label', {},
      h('input', { type: 'radio', name: `${uid}-mode`, value: kind, checked: kind === 'short' }),
      h('span', { text: KIND_LABEL[kind] }))));

  const remoteEl = h('div', { class: 'be-remote' },
    h('div', { class: 'be-head' }, screenEl, softEl),
    h('div', { class: 'be-neck', 'aria-hidden': 'true' }),
    ballEl);
  const noteEl = options.note === false ? null : h('p', { class: 'be-note', text: NOTE });
  let shownModel = 'beo5';
  const root = h('div', { class: 'beo-emu be-model-beo5' },
    h('div', { class: 'be-stage' },
      remoteEl,
      h('p', {
        class: 'be-hint',
        text: t('Click = short press. Hold the mouse button down for a long press or a held key; Shift+click = long press, Alt+click = held. The wheel: click the left/right half or use the mouse wheel (Shift = fast turn). Keyboard: arrow keys, PageUp/PageDown (step up/down), + and − (wheel), Backspace (back).'),
      })),
    h('div', { class: 'be-side' },
      errorEl,
      statusEl,
      h('div', { class: 'be-controls' }, modeEl, h('div', { class: 'be-buttons' }, resetBtn, setupBtn, serviceBtn)),
      inspectEl,
      h('div', { class: 'be-loghead' }, h('h3', { text: t('Sent codes') }), clearBtn),
      logEl,
      noteEl));
  container.append(root);

  // ---- the ball (drawn once) ----
  ballEl.append(
    s('defs', {},
      s('linearGradient', { id: `${uid}-ring`, x1: '0', y1: '0', x2: '1', y2: '1' },
        s('stop', { offset: '0', 'stop-color': '#f1f1ef' }),
        s('stop', { offset: '0.5', 'stop-color': '#8e8e8a' }),
        s('stop', { offset: '1', 'stop-color': '#d9d9d5' }))),
    s('circle', { cx: C, cy: C, r: 198, fill: `url(#${uid}-ring)` }),
    s('circle', { cx: C, cy: C, r: 190, class: 'be-ball-body' }),
    s('circle', { cx: C, cy: C, r: 126, class: 'be-ball-groove' }),
    s('circle', { cx: C, cy: C, r: 83, class: 'be-ball-groove' }));
  function drawKeys(svg, keys) {
    const map = new Map();
    for (const key of keys) {
      const shape = key.circle
        ? s('circle', { cx: C, cy: C, r: key.circle, class: 'be-key-shape' })
        : s('path', { d: key.d, class: 'be-key-shape' });
      const g = s('g', {
        class: `be-key ${key.cls}`, tabindex: '0', role: 'button', 'data-key': key.name, 'aria-label': HARD_LABEL[key.name] ?? key.name,
      }, s('title', { text: HARD_LABEL[key.name] ?? key.name }), shape, key.glyph);
      svg.append(g);
      map.set(key.name, g);
      pressable(g, { type: 'hard', name: key.name }, `key:${key.name}`);
    }
    return map;
  }
  const keyEls5 = drawKeys(ballEl, ballKeys());
  // ---- Beo6's key ring (drawn once; shown only for Beo6 files) ----
  pad6El.append(
    s('defs', {},
      s('linearGradient', { id: `${uid}-bezel`, x1: '0', y1: '0', x2: '1', y2: '1' },
        s('stop', { offset: '0', 'stop-color': '#e9e9e6' }),
        s('stop', { offset: '0.45', 'stop-color': '#7d7d79' }),
        s('stop', { offset: '1', 'stop-color': '#cfcfcb' }))),
    s('circle', { cx: C, cy: C, r: 196, fill: `url(#${uid}-bezel)` }),
    s('circle', { cx: C, cy: C, r: 188, class: 'be-ball-body' }),
    s('circle', { cx: C, cy: C, r: 132, class: 'be-ball-groove' }),
    s('circle', { cx: C, cy: C, r: 77, class: 'be-ball-groove' }));
  const keyEls6 = drawKeys(pad6El, beo6Keys());
  let keyEls = keyEls5;

  /** Switch the remote's body and the screen dimensions to match the file's model. */
  function setModel(model) {
    if (model === shownModel) return;
    shownModel = model;
    root.classList.toggle('be-model-beo5', model === 'beo5');
    root.classList.toggle('be-model-beo6', model === 'beo6');
    const pad = model === 'beo6' ? pad6El : ballEl;
    remoteEl.lastElementChild.replaceWith(pad);
    keyEls = model === 'beo6' ? keyEls6 : keyEls5;
    if (noteEl) noteEl.textContent = model === 'beo6' ? NOTE_BEO6 : NOTE;
    if (model === 'beo6') {
      // The screen shape from js/design/models.js; the configuration's units from the file.
      // If models.js says portrait while the file's own units are landscape (320×240),
      // draw according to the file so the buttons are not distorted: B&O's Beo6 emulator
      // (EmulatorFormT9) draws the screen in landscape, 280×210.
      const m = MODELS.beo6;
      const units = emu ? emu.screen.size : { width: 320, height: 240 };
      const agrees = (m.screenPx.width >= m.screenPx.height) === (units.width >= units.height);
      const px = agrees ? m.screenPx : units;
      screenEl.style.setProperty('aspect-ratio', `${px.width} / ${px.height}`);
      screenEl.style.setProperty('--be-px', `${(100 / px.width).toFixed(5)}cqw`);
    } else {
      screenEl.style.removeProperty('aspect-ratio');
      screenEl.style.removeProperty('--be-px');
    }
  }

  // ---- presses ----
  function fire(target, kind) {
    if (!emu) return;
    try {
      if (target.type === 'hard') emu.pressHard(target.name, kind);
      else emu.pressSoft(target.id, kind);
    } catch (e) {
      // The button may have gone if the screen changed during a press.
      showError(e.message);
      return;
    }
    render();
  }

  /** What a long mouse click means for this target: long press, or held (with a release afterwards). */
  function longKindFor(target) {
    let d = null;
    try {
      d = emu.describe(target.type === 'hard' ? target.name : target.id);
    } catch {
      return 'long';
    }
    if (!d) return 'long';
    if (d.events.long.length > 0 || d.leaveLong) return 'long';
    return d.events.hold.length > 0 ? 'hold' : 'long';
  }

  function wheelVariant(target, fast) {
    if (target.type !== 'hard' || !fast) return target;
    if (target.name === 'WheelLeft') return { type: 'hard', name: 'WheelLeftFast' };
    if (target.name === 'WheelRight') return { type: 'hard', name: 'WheelRightFast' };
    return target;
  }

  function click(target, ev) {
    if (!emu) return;
    const isWheel = target.type === 'hard' && /^Wheel/.test(target.name);
    if (isWheel) {
      fire(wheelVariant(target, ev.shiftKey), 'short');
      return;
    }
    let kind = pressMode;
    if (ev.shiftKey) kind = 'long';
    else if (ev.altKey) kind = 'hold';
    fire(target, kind);
    if (kind === 'hold') fire(target, 'release');
  }

  function pressable(el, target, focusKey) {
    el.setAttribute('data-press', focusKey);
    targets.set(el, target);
    return el;
  }

  /**
   * One listener per area (screen, soft keys, ball) instead of one per button:
   * the screen's buttons are replaced on every press.
   */
  function delegate(area) {
    let timer = null;
    let suppressClick = false;
    let downEl = null;
    const find = (ev) => {
      const el = ev.target instanceof Element ? ev.target.closest('[data-press]') : null;
      return el && area.contains(el) && targets.has(el) ? el : null;
    };
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      downEl = null;
    };
    const end = () => {
      cancel();
      if (holding && holding.area === area) {
        const target = holding.target;
        holding = null;
        fire(target, 'release');
      }
    };
    on(area, 'pointerdown', (ev) => {
      const el = find(ev);
      if (!el || ev.button !== 0 || !emu) return;
      suppressClick = false;
      cancel();
      const target = targets.get(el);
      if (target.type === 'hard' && /^Wheel/.test(target.name)) return;
      downEl = el;
      timer = setTimeout(() => {
        timer = null;
        downEl = null;
        suppressClick = true;
        const kind = longKindFor(target);
        if (kind === 'hold') holding = { area, target };
        fire(target, kind);
      }, HOLD_MS);
    });
    on(area, 'pointerup', end);
    on(area, 'pointercancel', end);
    on(area, 'pointerleave', end);
    on(area, 'pointerout', (ev) => {
      if (downEl && find(ev) === downEl && !(ev.relatedTarget instanceof Node && downEl.contains(ev.relatedTarget))) end();
    });
    on(area, 'click', (ev) => {
      const el = find(ev);
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      if (el && !el.disabled) click(targets.get(el), ev);
    });
    on(area, 'keydown', (ev) => {
      const el = find(ev);
      if (!el || el instanceof HTMLButtonElement) return; // buttons produce a click themselves
      if ((ev.key === 'Enter' || ev.key === ' ') && !ev.repeat) {
        ev.preventDefault();
        click(targets.get(el), ev);
      }
    });
    const inspect = (ev) => {
      const el = find(ev);
      if (!el) return;
      inspected = targets.get(el);
      renderInspect();
    };
    on(area, 'pointerover', inspect);
    on(area, 'focusin', inspect);
  }
  delegate(screenEl);
  delegate(softEl);
  delegate(ballEl);
  delegate(pad6El);

  // ---- keyboard and mouse wheel ----
  const SHORTCUTS = {
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    PageUp: 'StepUp', PageDown: 'StepDown', '+': 'WheelRight', '-': 'WheelLeft',
  };
  on(root, 'keydown', (ev) => {
    if (!emu || ev.ctrlKey || ev.metaKey) return;
    const el = ev.target;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
    if (el === logEl) return; // let arrow keys scroll the log
    if (ev.key === 'Backspace') {
      ev.preventDefault();
      emu.back();
      render();
      return;
    }
    const name = SHORTCUTS[ev.key];
    if (!name) return;
    ev.preventDefault();
    const target = wheelVariant({ type: 'hard', name }, ev.shiftKey);
    inspected = target;
    fire(target, 'short');
  });
  const onWheel = (ev) => {
    if (!emu || ev.deltaY === 0) return;
    ev.preventDefault();
    const now = performance.now();
    const fast = ev.shiftKey || now - lastWheel < FAST_WHEEL_MS;
    lastWheel = now;
    // Scroll up = clockwise = volume up.
    fire(wheelVariant({ type: 'hard', name: ev.deltaY < 0 ? 'WheelRight' : 'WheelLeft' }, fast), 'short');
  };
  on(ballEl, 'wheel', onWheel, { passive: false });
  on(pad6El, 'wheel', onWheel, { passive: false });

  on(modeEl, 'change', (ev) => {
    if (ev.target instanceof HTMLInputElement && ev.target.checked) pressMode = ev.target.value;
  });
  on(resetBtn, 'click', () => {
    if (!emu) return;
    emu.reset();
    render();
  });
  on(setupBtn, 'click', () => {
    if (!emu) return;
    if (emu.setupMode) emu.exitSetup();
    else emu.enterSetup();
    render();
  });
  on(serviceBtn, 'click', () => {
    if (!emu) return;
    emu.enterService();
    render();
  });
  on(clearBtn, 'click', () => {
    if (emu) emu.clearLog();
    logEl.replaceChildren();
    renderedPress = -1;
  });

  // ---- drawing ----
  function imageUrl(index) {
    if (imageUrls.has(index)) return imageUrls.get(index);
    let result = null;
    try {
      let img = decodeBmp(emu.tables.images[index].data);
      // Beo6 images are stored rotated (transposed); turn them the right way up.
      if (emu.model === 'beo6') img = uprightImage(img);
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d').putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
      result = { url: canvas.toDataURL('image/png'), width: img.width, height: img.height };
    } catch (e) {
      result = { error: e.message };
    }
    imageUrls.set(index, result);
    return result;
  }

  const pct = (v, total) => `${((v * 100) / total).toFixed(4)}%`;

  function renderScreen(screen) {
    const W = screen.size.width;
    const Hh = screen.size.height;
    const place = (r) => `left:${pct(r.left, W)};top:${pct(r.top, Hh)};width:${pct(r.width, W)};height:${pct(r.height, Hh)}`;
    const active = document.activeElement;
    const focusKey = active instanceof Element && (screenEl.contains(active) || softEl.contains(active))
      ? active.getAttribute('data-press') : null;
    const nodes = [];
    const beo6 = screen.model === 'beo6';
    // The title line is in the fixed record 4 (Beo5: x 50, y 0, 540×19; Beo6: x 40, y 1, 240×28).
    nodes.push(h('div', { class: 'be-title', style: place(screen.titleRect ?? { left: 50, top: 0, width: 540, height: 19 }), text: screen.title }));
    if (screen.page && screen.page.count > 1) {
      nodes.push(h('div', {
        class: 'be-pages', role: 'img', 'aria-label': t('Page {index} of {count}', { index: screen.page.index, count: screen.page.count }),
      }, Array.from({ length: screen.page.count }, (_, i) => h('i', { class: i + 1 === screen.page.index ? 'be-page-current' : null }))));
    }
    for (const side of ['left', 'right']) {
      const id = screen.nav[side];
      if (id === null) continue;
      const b = emu.tables.buttons[id];
      const rect = b.width > 0 && b.height > 0
        ? { left: b.left, top: b.top, width: b.width, height: b.height }
        : beo6
          ? { left: side === 'left' ? 0 : 280, top: 0, width: 40, height: 30 }
          : { left: side === 'left' ? 0 : 426, top: 0, width: 212, height: 21 };
      const btn = h('button', {
        type: 'button', class: `be-nav be-nav-${side}`, style: place(rect),
        'aria-label': side === 'left' ? t('Previous page') : t('Next page'),
      }, h('span', { 'aria-hidden': 'true', text: side === 'left' ? '‹' : '›' }));
      nodes.push(pressable(btn, { type: 'soft', id }, `nav:${side}`));
    }
    for (const b of screen.buttons) {
      const img = b.image ? imageUrl(b.image.index) : null;
      const showText = !(b.image && b.image.position === 'only' && img && img.url);
      const parts = [];
      if (img && img.url) {
        parts.push(h('img', {
          src: img.url, alt: showText ? '' : b.caption, class: 'be-img',
          // One image pixel = PIXEL_UNITS display units in both directions (Beo6: one screen pixel).
          style: beo6
            ? `width:calc(${img.width} * var(--be-px));height:calc(${img.height} * var(--be-px))`
            : `width:calc(${img.width * PIXEL_UNITS} * var(--be-u));height:calc(${img.height * PIXEL_UNITS} * var(--be-u))`,
        }));
      } else if (img && img.error) {
        parts.push(h('span', { class: 'be-img-missing', title: img.error, text: '▨' }));
      }
      if (showText) parts.push(h('span', { class: 'be-caption', text: b.caption }));
      if (b.image && b.image.position === 'right') parts.reverse();
      const missing = b.missingGlyphs && b.missingGlyphs.length ? b.missingGlyphs : null;
      const btn = h('button', {
        type: 'button',
        class: `be-btn be-align-${b.align}${b.hidden ? ' be-hidden' : ''}${img && img.url ? ' be-has-img' : ''}${img && img.url && !showText ? ' be-img-only' : ''}${missing ? ' be-missing-glyph' : ''}`,
        style: `${place(b.rect)};color:${b.color}`,
        'aria-label': b.caption || t('Button {id}', { id: b.id }),
        title: missing ? t('The remote does not have the characters {chars} in its font.', { chars: missing.join(' ') }) : null,
        'data-id': String(b.id),
      }, parts);
      nodes.push(pressable(btn, { type: 'soft', id: b.id }, `btn:${b.id}`));
    }
    if (beo6) {
      // Text boxes, text fields and lists (machine.js, B2).
      for (const w of screen.widgets) {
        const missing = w.missingGlyphs.length ? w.missingGlyphs : null;
        nodes.push(h('div', {
          class: `be-widget be-widget-${w.kind} be-align-${w.align}${missing ? ' be-missing-glyph' : ''}`,
          style: `${place(w.rect)};color:${w.color}`,
          title: missing ? t('The remote does not have the characters {chars} in its font.', { chars: missing.join(' ') }) : null,
        }, w.kind === 'textbox'
          ? h('span', { text: w.caption })
          : h('span', { class: 'be-widget-placeholder', text: w.caption ? `${WIDGET_TEXT[w.kind]}: ${w.caption}` : WIDGET_TEXT[w.kind] })));
      }
      // Beo6's soft keys are areas at the bottom of the screen (machine.js, B3).
      for (const k of screen.softKeys) {
        if (k.id === null) continue;
        const label = k.standard
          ? t('Soft key: {name}', { name: SOFT_TITLE[k.slot] })
          : t('Soft key: {name} («{caption}»)', { name: SOFT_TITLE[k.slot], caption: k.caption });
        const img = k.image ? imageUrl(k.image.index) : null;
        let content;
        if (img && img.url) {
          content = h('img', { src: img.url, alt: '', class: 'be-img', style: `width:calc(${img.width} * var(--be-px));height:calc(${img.height} * var(--be-px))` });
        } else if (k.standard) content = SOFT_ICONS[k.slot]();
        else content = h('span', { class: 'be-soft-text', text: k.caption });
        const btn = h('button', {
          type: 'button', class: `be-soft6 be-soft6-${k.slot.toLowerCase()}${k.origin === 'screen' ? ' be-custom' : ''}`,
          style: place(k.rect), 'aria-label': label, title: label,
        }, content);
        nodes.push(pressable(btn, { type: 'soft', id: k.id }, `soft:${k.slot}`));
      }
      screenEl.replaceChildren(...nodes);
      softEl.replaceChildren();
    } else {
      screenEl.replaceChildren(...nodes);
    }

    if (!beo6) softEl.replaceChildren(...screen.softKeys.map((k) => {
      const label = k.standard
        ? t('Soft key: {name}', { name: SOFT_TITLE[k.slot] })
        : t('Soft key: {name} («{caption}»)', { name: SOFT_TITLE[k.slot], caption: k.caption });
      const btn = h('button', {
        type: 'button', class: `be-soft${k.origin === 'screen' ? ' be-custom' : ''}`, 'aria-label': label, title: label, disabled: k.id === null,
      }, k.standard ? SOFT_ICONS[k.slot]() : h('span', { class: 'be-soft-text', text: k.caption }));
      if (k.id !== null) pressable(btn, { type: 'soft', id: k.id }, `soft:${k.slot}`);
      return btn;
    }));

    // Keyboard users: keep focus when the screen's buttons have been replaced.
    if (focusKey !== null) {
      const all = [...screenEl.querySelectorAll('[data-press]'), ...softEl.querySelectorAll('[data-press]')];
      const next = all.find((el) => el.getAttribute('data-press') === focusKey)
        ?? screenEl.querySelector('.be-btn') ?? all[0];
      if (next) next.focus({ preventScroll: true });
    }
  }

  function renderStatus(screen) {
    const custom = Object.keys(HARD_KEY_CODES).filter((name) => {
      const d = emu.describe(name);
      return d && d.origin !== 'default';
    });
    const src = emu.activeSource;
    const path = screen.path.join(' › ');
    const address = src && src.address !== null
      ? `${t('B&O address {address}', { address: src.addressName ?? src.address })}${src.link ? ' (link)' : ''}`
      : t('no B&O address');
    const rows = [
      [t('Screen'), screen.page ? t('{path} (page {index} of {count})', { path, index: screen.page.index, count: screen.page.count }) : path],
      [t('Active source'), src ? `${src.name}${src.mode ? ` (${src.mode})` : ''} – ${address}` : t('none')],
      [t('Custom keys here'), custom.length ? custom.map((n) => HARD_LABEL[n] ?? n).join(', ') : t('none; all keys use the default')],
    ];
    const notes = [];
    if (screen.setupMode) notes.push(t('Setup mode: the menus\' functions are carried out by the remote itself and are not modelled.'));
    if (screen.buttons.length === 0) notes.push(t('There are no buttons on this screen.'));
    if (screen.buttons.some((b) => b.synthetic)) notes.push(t('The placement of the buttons on this screen is calculated by the emulator; the file does not specify it.'));
    statusEl.replaceChildren(
      h('dl', {}, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
      ...notes.map((note) => h('p', { class: 'be-status-note', text: note })));
    setupBtn.textContent = screen.setupMode ? t('Leave setup') : t('Setup menu');
    for (const [name, el] of keyEls) el.classList.toggle('be-custom', custom.includes(name));
  }

  function renderInspect() {
    if (!emu || !inspected) {
      inspectEl.replaceChildren(h('p', { class: 'be-inspect-empty', text: t('Point at a button or key to see what it does here.') }));
      return;
    }
    let d = null;
    try {
      d = emu.describe(inspected.type === 'hard' ? inspected.name : inspected.id);
    } catch {
      inspected = null;
      renderInspect();
      return;
    }
    if (!d) {
      inspectEl.replaceChildren(h('p', { class: 'be-inspect-empty', text: t('The configuration has no record for this key.') }));
      return;
    }
    const rows = [];
    for (const ev of ['short', 'long', 'hold', 'release', 'delayed', 'mode2']) {
      const list = d.events[ev];
      if (!list || list.length === 0) continue;
      rows.push(h('dt', { text: EVENT_LABEL[ev] }));
      rows.push(h('dd', {}, list.map((c) => h('div', { class: c.sent ? null : 'be-not-sent' },
        h('span', { text: c.text }), c.detail ? h('small', { text: ` – ${c.detail}` }) : null))));
    }
    if (rows.length === 0) rows.push(h('dt', { text: t('Codes') }), h('dd', { text: t('none') }));
    if (d.actions && d.actions.length) {
      rows.push(h('dt', { text: t('Beo6 actions') }), h('dd', {}, d.actions.map((a) => h('div', {},
        h('span', { text: `${a.name}(${a.params.join(', ')})` }),
        h('small', { text: ` – ${a.event === 0 ? KIND_LABEL.short : a.event === 3 ? KIND_LABEL.release : t('app event {n}', { n: a.event })}` })))));
    }
    rows.push(h('dt', { text: t('Then') }), h('dd', {
      text: d.leaveLong ? t('{leave}; on long press: {leaveLong}', { leave: d.leave, leaveLong: d.leaveLong }) : d.leave,
    }));
    let onRelease = null;
    if (d.actionOnKeyRelease) {
      onRelease = d.longPressTimeout
        ? t('short press is carried out on release, long press after {ms} ms', { ms: d.longPressTimeout })
        : t('short press is carried out on release');
    }
    const meta = [t('record {id}', { id: d.id }), ORIGIN_TEXT[d.origin] ?? null, onRelease,
      d.sendsPanelOff ? t('turns off the screen') : null].filter(Boolean).join(' · ');
    inspectEl.replaceChildren(
      h('p', { class: 'be-inspect-title' }, h('strong', { text: d.label }), h('small', { text: ` ${meta}` })),
      h('dl', {}, rows));
  }

  function rawText(e) {
    if (!e.words || e.words.length === 0) return '';
    if (e.kind === 'pause') return '';
    if (e.protocol <= 4) return e.words.map((w) => `0x${(w >>> 0).toString(16).toUpperCase().padStart(8, '0')}`).join(' ');
    return t('code {id}', { id: e.codeId });
  }

  function renderLog() {
    const fresh = emu.log.filter((e) => e.seq > renderedSeq);
    if (fresh.length === 0) return;
    const nodes = [];
    for (const e of fresh) {
      if (e.press !== renderedPress) {
        renderedPress = e.press;
        nodes.push(h('li', { class: 'be-log-press', text: `${e.trigger.label} · ${KIND_LABEL[e.trigger.kind] ?? e.trigger.kind}` }));
      }
      const raw = rawText(e);
      nodes.push(h('li', { class: `be-log-line be-log-${e.kind}`, title: e.words && e.words.length ? t('Code record {id}, {n} words', { id: e.codeId, n: e.words.length }) : null },
        h('span', { class: 'be-log-text', text: e.text }),
        e.detail ? h('small', { text: e.detail }) : null,
        raw ? h('code', { text: raw }) : null));
      renderedSeq = e.seq;
    }
    logEl.append(...nodes);
    while (logEl.childElementCount > MAX_LOG_LINES) logEl.firstElementChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
    if (typeof options.onLog === 'function') options.onLog(fresh);
  }

  function showError(text) {
    errorEl.textContent = text;
    errorEl.hidden = !text;
  }

  function render() {
    if (!emu) return;
    const screen = emu.screen;
    renderScreen(screen);
    renderStatus(screen);
    renderInspect();
    renderLog();
    if (typeof options.onScreen === 'function') options.onScreen(screen);
  }

  function load(newBytes) {
    const oldPath = emu && !emu.setupMode ? emu.screen.path.slice(1) : [];
    holding = null;
    imageUrls = new Map();
    inspected = null;
    renderedSeq = 0;
    renderedPress = -1;
    logEl.replaceChildren();
    try {
      if (!(newBytes instanceof Uint8Array)) throw new Error(t('There is no configuration to show yet.'));
      emu = createEmulator(newBytes, { beoTable: options.beoTable, hardKeyScope: options.hardKeyScope, showHidden: options.showHidden });
      setModel(emu.model);
      showError('');
      root.classList.remove('be-empty');
    } catch (e) {
      emu = null;
      api.emulator = null;
      showError(e.message);
      root.classList.add('be-empty');
      screenEl.replaceChildren();
      softEl.replaceChildren();
      statusEl.replaceChildren();
      inspectEl.replaceChildren();
      return;
    }
    api.emulator = emu;
    // Return to the same place as before, as far as the same names exist.
    for (const caption of oldPath) {
      const id = emu.findButton(caption);
      if (id === null) break;
      emu.pressSoft(id, 'short');
    }
    emu.clearLog();
    render();
  }

  const api = {
    /** The underlying state machine (null if the configuration could not be read). */
    emulator: null,
    /** Show a new configuration. The emulator returns to the same screen if it still exists. */
    update(newBytes) {
      load(newBytes);
    },
    /** Redraw after using `emulator` directly. */
    refresh() {
      render();
    },
    destroy() {
      abort.abort();
      root.remove();
      emu = null;
      api.emulator = null;
    },
  };

  load(bytes);
  return api;
}
