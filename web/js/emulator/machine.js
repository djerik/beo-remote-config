// The state machine behind the Beo5 and Beo6 emulator. No DOM; runs in Node.
//
//   const emu = createEmulator(bytes, { beoTable });
//   emu.screen                      // what is on the screen now
//   emu.pressSoft(id, 'short')      // press an on-screen button or soft key
//   emu.pressHard('Play', 'hold')   // press a physical key
//   emu.log                         // the codes that would have been sent
//
// The emulator works on the binary configuration (the bytes the remote
// would receive), not on the design. It is an INTERPRETATION: the firmware has
// not been examined, and nothing here has been compared with a real Beo5.
//
// All rules for which record handles a press, and where a press leads,
// are collected in the "RULES" section below. Each rule is tagged with
// where it comes from:
//
//   [FORMAT]   analysis/02-config-format.md (field names, bit masks, and
//              what B&O's serializer actually writes in the reference files)
//   [B&O-EMU]  B&O's own emulator in the Configuration Tool (decompiled C#:
//              EmulatorBL, LabelButtonBL.LeaveRelAbs, EmulatorFormView,
//              LabelButton). It works on XML, so the rules are translated.
//   [ASSUMED]  our own guess, where neither source says anything.
//   [DEVICE]   seen on a real Beo5 device (Beo5 only; no Beo6 has been tested)
//   [FW]       read in the Beo6 firmware (analysis/07-beo6-hardware.md)
//
// The model is determined by the file (detectModel in beo6-format.js): a Beo6
// file has a 320×240 screen and format version 0.23. Both models use the same
// rules R1-R9; Beo6 additionally has rules B1-B6 below (the "BEO6" section).
// Where a rule differs between the two models, that is stated at the rule.

import { parseConfig } from '../cfg/format.js';
import {
  detectModel, parseBeo6Config, CONTAINER_CLASS, ACTION_NAMES, ACTION,
} from './beo6-format.js';
import { TYPE, IR_EVENT, PROTOCOL } from '../cfg/binary.js';
import { HARD_KEYS } from '../design/model.js';
import { decodeCode, makeNameLookup, unpackBeoWord, packBeoWord, beoText, PROTOCOL_NAMES } from './ircode.js';
import { t, tn } from '../i18n.js';

/** Error when using the emulator (e.g. pressing a button that is not on the screen). */
export class EmulatorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmulatorError';
  }
}

/**
 * The control characters of the physical keys (the record's "text" is one character with this code).
 * Same table as HARD_KEY_CAPTIONS in js/cfg/compile.js, which does not export it. [FORMAT]
 */
export const HARD_KEY_CODES = Object.freeze({
  StepUp: 0x01, StepDown: 0x02, Wind: 0x03, Rewind: 0x04, Play: 0x05, Stop: 0x06,
  Back: 0x07, StandBy: 0x08, Up: 0x09, Down: 0x0a, Right: 0x0b, Left: 0x0c,
  Green: 0x0d, Yellow: 0x0e, Blue: 0x0f, Red: 0x10, Ok: 0x11,
  WheelRight: 0x15, WheelLeft: 0x16, WheelRightFast: 0x17, WheelLeftFast: 0x18,
});

/** The three fixed soft keys below the screen, left to right. */
export const SOFT_SLOTS = Object.freeze(['Digits', 'UPBack', 'Scene']);

/** Fixed record ids in the button table (BUTTON_T.IDS). [FORMAT] */
export const FIXED = Object.freeze({
  DIGITS: 1, UPBACK: 2, SCENE: 3, TOP_TEXT: 4, FAST_ZONE: 5, SETUP: 40, SERVICE: 79, LAST: 114,
});

/**
 * Beo6's fixed record ids (BUTTON_T.IDS + BUTTON_T_T9.IDST9). The first ones are the same
 * as on Beo5; Beo6 additionally has fixed records for Wi-Fi, keyboard etc. up to 233. [FORMAT]
 */
export const FIXED_BEO6 = Object.freeze({
  DIGITS: 1, UPBACK: 2, SCENE: 3, TOP_TEXT: 4, FAST_ZONE: 5, SETUP: 40, SERVICE: 79, WIRELESS: 114, DIGITS_REL1: 115, LAST: 233,
});

export const PRESS_KINDS = Object.freeze(['short', 'long', 'hold', 'release']);

const KIND_LABEL = Object.freeze({ short: t('short press'), long: t('long press'), hold: t('held'), release: t('release') });
const HARD_KEY_LABEL = Object.freeze(Object.fromEntries(HARD_KEYS.map((k) => [k.name, k.label])));
const SOFT_LABEL = Object.freeze({ Digits: t('Digits'), UPBack: t('Back'), Scene: t('Scene') });

// Bits that js/cfg/binary.js has no names for. [FORMAT]
const ENTER_MASK = 0x0e000000;
const ENTER_MODE = Object.freeze({ 0x02000000: 'video', 0x04000000: 'audio', 0x06000000: 'simulcast', 0x08000000: 'p-and-p' });
const LEAVE_LONG_SHIFT = 9;
const EVENT_DELAYED = 4;
const EVENTS_MODE2 = Object.freeze([5, 6, 7]);
const ADDRESS_TV = 0;
const ADDRESS_RADIO = 1;
const ADDRESS_VTR = 5;

/**
 * The screen grid in configuration units, per model.
 * Beo5: 640×120 units, title line 20, four rows of 25, columns of 213. [FORMAT]
 * Beo6: 320×240 units (= pixels), title line down to y 30, four rows of 49 with cells
 * of 98×44, columns at x 6/111/216, the soft keys in row 5 at y 226 (98×14).
 * All are B&O's own positions in ConfigurationDefaultT9.xml, seen in
 * ref_beo6_default.bin [FORMAT]; that the screen shows them like that is [ASSUMED].
 */
const PROFILES = Object.freeze({
  beo5: Object.freeze({
    model: 'beo5',
    fixed: FIXED,
    screen: { width: 640, height: 120 },
    grid: Object.freeze({
      columns: 3, rows: 4, firstRowTop: 20, rowPitch: 25, cellWidth: 213, cellHeight: 25,
      columnLeft: (column, width) => Math.floor((width * column) / 3),
    }),
    titleRect: Object.freeze({ left: 50, top: 0, width: 540, height: 19 }),
    softKeyRects: null,
  }),
  beo6: Object.freeze({
    model: 'beo6',
    fixed: FIXED_BEO6,
    screen: { width: 320, height: 240 },
    grid: Object.freeze({
      columns: 3, rows: 4, firstRowTop: 30, rowPitch: 49, cellWidth: 98, cellHeight: 44,
      columnLeft: (column) => [6, 111, 216][column],
    }),
    titleRect: Object.freeze({ left: 40, top: 1, width: 240, height: 28 }),
    softKeyRects: Object.freeze({
      Digits: { left: 6, top: 226, width: 98, height: 14 },
      UPBack: { left: 111, top: 226, width: 98, height: 14 },
      Scene: { left: 216, top: 226, width: 98, height: 14 },
    }),
  }),
});
/** Positions of the digits on the digits page (row, column) when the records have no position of their own. */
const DIGIT_CELLS = Object.freeze({
  7: [1, 0], 8: [1, 1], 9: [1, 2], 4: [2, 0], 5: [2, 1], 6: [2, 2], 1: [3, 0], 2: [3, 1], 3: [3, 2], 0: [4, 1],
});

const dest = (b) => b.type & TYPE.DEST_MASK;
/** Soft keys that fall back to the fixed records when the screen has none of its own (R3). */
const FALLBACK_SLOTS = Object.freeze(['Digits', 'Scene']);
const leaveKind = (b) => b.type & TYPE.LEAVE_MASK;
const leaveLongKind = (b) => (b.type & TYPE.LEAVE_LONG_MASK) >>> LEAVE_LONG_SHIFT;
const has = (b, bit) => (b.type & bit) !== 0;

function colorText(captionColor) {
  const r = captionColor & 0xff;
  const g = (captionColor >>> 8) & 0xff;
  const b = (captionColor >>> 16) & 0xff;
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * @typedef {Object} ScreenButton
 * @property {number} id
 * @property {string} caption
 * @property {string} color              text colour '#rrggbb'
 * @property {{left:number, top:number, width:number, height:number}} rect   in configuration units (640×120)
 * @property {number} row                1-4
 * @property {number} column             0-2
 * @property {('left'|'center'|'right')} align
 * @property {{index:number, position:('only'|'left'|'right'), width:number, height:number}|null} image
 * @property {boolean} hidden            the record has the HIDDEN bit (shown only with showHidden)
 * @property {boolean} synthetic         the position is computed here because the record has no usable one
 * @property {('zone'|'source'|'scene'|'menu'|'button')} kind
 *
 * @typedef {Object} Screen
 * @property {number} id                 the record whose children are shown
 * @property {string} title              the title line
 * @property {{index:number, count:number}|null} page
 * @property {{left:(number|null), right:(number|null)}} nav   record ids of the page-turn buttons
 * @property {ScreenButton[]} buttons
 * @property {{slot:string, id:(number|null), origin:('screen'|'default'|null), caption:string, standard:boolean}[]} softKeys
 * @property {boolean} setupMode
 * @property {string[]} path             the titles on the way here
 * @property {{width:number, height:number}} size
 *
 * @typedef {Object} LogEntry
 * @property {number} seq
 * @property {number} press              sequence number of the press the entry belongs to
 * @property {('ir'|'pause'|'info'|'error')} kind
 * @property {string} text               description in the chosen language, e.g. "B&O F0: TV / STEP_UP"
 * @property {string} detail             additional information (may be empty)
 * @property {('short'|'long'|'hold'|'release'|'delayed'|null)} event
 * @property {boolean} repeats           sent again and again while the key is held
 * @property {{type:('soft'|'hard'|'system'), id:(number|null), name:(string|null), label:string, kind:string}} trigger
 * @property {number} [codeId] @property {number} [protocol] @property {string} [protocolName]
 * @property {number} [flags]            the code record's flags (0 = as given, 1-6 = follow active source)
 * @property {number[]} [words]          the words that are sent (after any inserted source address)
 * @property {number[]} [storedWords]    the words as stored in the file
 * @property {Object} [fields]           decoded fields
 */

/**
 * @param {Uint8Array} bytes   the compiled configuration
 * @param {Object} [options]
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 *        used to show B&O numbers as names; without it numbers are shown
 * @param {('screen'|'stack')} [options.hardKeyScope]
 *        'screen' (default): a physical key is looked up only on the current screen and then in
 *        the default keys, as B&O's emulator does. 'stack': also on the screens you came from.
 * @param {boolean} [options.showHidden]  also show buttons with the HIDDEN bit
 * @param {boolean} [options.softKeyFallback]
 *        false (default): a screen without its own soft key has none in that slot, as on a
 *        real Beo5 (see R3). true: the old assumption, where the fixed records 1-3 are used.
 * @param {boolean} [options.sourceResetsStack]
 *        true (default): selecting a source makes the source the bottom of the screen stack, so
 *        "Back 2" on the source screen does nothing (seen on a real Beo5, see R7). false: as before.
 */
export function createEmulator(bytes, options = {}) {
  const model = detectModel(bytes) === 'beo6' ? 'beo6' : 'beo5';
  const profile = PROFILES[model];
  const GRID = profile.grid;
  const FIX = profile.fixed;
  const isBeo6 = model === 'beo6';
  const tables = isBeo6 ? parseBeo6Config(bytes) : parseConfig(bytes);
  const B = tables.buttons;
  const H = tables.header;
  const names = makeNameLookup(options.beoTable);
  const hardKeyScope = options.hardKeyScope === 'stack' ? 'stack' : 'screen';
  const showHidden = !!options.showHidden;
  const softKeyFallback = options.softKeyFallback === true;
  const sourceResetsStack = options.sourceResetsStack !== false;
  const screenSize = { width: H.screenWidth || profile.screen.width, height: H.screenHeight || profile.screen.height };

  const exists = (id) => Number.isInteger(id) && id >= 0 && id < B.length;
  const str = (i) => tables.strings[i] ?? '';
  const titleOf = (id) => (exists(id) ? (str(B[id].menuCaption) || str(B[id].caption)) : '');
  const nameOf = (id) => titleOf(id) || t('record {id}', { id });

  if (!exists(H.startButtonId)) {
    throw new EmulatorError(t('The configuration\'s start record ({id}) does not exist in the button table.', { id: H.startButtonId }));
  }

  // Pages: a record with LEAVE_ABSOLUTE to one of its own children, where all children have
  // page-turn buttons, is a "wrapper" around a multi-page menu (BUTTON_T.CalculateForMultiPage). [FORMAT]
  const isNav = (id) => exists(id) && has(B[id], TYPE.NAV_LEFT | TYPE.NAV_RIGHT);
  // A multi-page zone also has the zone's scene as a child next to the pages (BUTTON_T.SetSceneId).
  const pageInfo = new Map();
  B.forEach((w, wid) => {
    if (leaveKind(w) !== TYPE.LEAVE_ABSOLUTE || w.leave === 0) return;
    const pages = w.children.filter((c) => !(exists(c) && dest(B[c]) === TYPE.IS_SCENE && !B[c].children.some(isNav)));
    if (pages.length < 2 || !pages.includes(w.leave)) return;
    if (!pages.every((c) => exists(c) && B[c].children.some(isNav))) return;
    pages.forEach((c, k) => {
      if (!pageInfo.has(c)) pageInfo.set(c, { index: k + 1, count: pages.length, wrapper: wid });
    });
  });

  const fixedHard = new Map();
  for (let id = 0; id <= FIX.LAST && id < B.length; id += 1) {
    const cap = str(B[id].caption);
    if (has(B[id], TYPE.HARD_KEY) && cap.length === 1 && !fixedHard.has(cap.charCodeAt(0))) fixedHard.set(cap.charCodeAt(0), id);
  }

  // ---- state -------------------------------------------------------------
  /** The screen stack; the top element is the screen shown. `src` is the record that defines the source. */
  let stack = [];
  /** null, or what to return to when the setup/service menu is left. */
  let setup = null;
  /** The most recently selected source: { id, name, mode, beo: {format, link, address, unit}|null }. */
  let activeSource = null;
  /** @type {LogEntry[]} */
  const log = [];
  let seq = 0;
  let pressNo = 0;
  let screenCache = null;

  const top = () => stack[stack.length - 1];
  const touch = () => {
    screenCache = null;
  };

  function addLog(entry) {
    seq += 1;
    const full = { seq, press: pressNo, detail: '', event: null, repeats: false, ...entry };
    log.push(full);
    return full;
  }

  // ==========================================================================
  // RULES
  // ==========================================================================

  // -- R1: the start screen ---------------------------------------------------
  // [FORMAT] The header's start_button_id is the root of the user's tree ("Zones"). If
  // the root has several pages, it is a wrapper with LEAVE_ABSOLUTE to the first page.
  // [B&O-EMU] The emulator starts at the <zones> element (EmulatorForm.initialize).
  function entryFor(id, via = null) {
    const viaDest = via !== null && exists(via) ? dest(B[via]) : 0;
    const d = dest(B[id]) || viaDest;
    const src = d === TYPE.IS_SOURCE ? (viaDest === TYPE.IS_SOURCE ? via : id) : null;
    return { id, dest: d, via, src };
  }
  function rootEntry(rootId) {
    const b = B[rootId];
    if (leaveKind(b) === TYPE.LEAVE_ABSOLUTE && b.leave !== 0 && exists(b.leave) && b.children.includes(b.leave)) {
      return entryFor(b.leave, rootId);
    }
    return entryFor(rootId);
  }
  const roots = new Set([H.startButtonId, H.beo4StartButtonId, H.beo5StartButtonId].filter(exists));

  // -- R2: what is on the screen -----------------------------------------------
  // [FORMAT] The screen shows the children of the current record. Physical keys (HARD_KEY)
  // and fixed soft keys (SOFT_KEY) are also in the child list, but are not shown in
  // the grid. Page-turn buttons (NAV_LEFT/NAV_RIGHT) belong to the title line.
  // [B&O-EMU] Hidden buttons (nHidden → HIDDEN) are not shown in the view emulator
  // (EmulatorFormView: bDisplayHidden = false). The title is stMenuCaption.
  // [ASSUMED] Record 4 (top text) and 5 (fast zone switch) are the firmware's own fields
  // and are skipped. Records without a usable position (width/height 0 or outside
  // 640×120, e.g. the digits on the digits page, which the firmware positions itself) get a
  // place here: digits as on a keypad (7 8 9 / 4 5 6 / 1 2 3 / 0), others in the first
  // free cell.
  function gridButtons(recordId) {
    const out = [];
    for (const id of B[recordId].children) {
      if (!exists(id)) continue;
      const b = B[id];
      if (has(b, TYPE.HARD_KEY | TYPE.SOFT_KEY | TYPE.NAV_LEFT | TYPE.NAV_RIGHT)) continue;
      if (!has(b, TYPE.DISPLAYABLE)) continue;
      if (id === FIX.TOP_TEXT || id === FIX.FAST_ZONE) continue;
      if (has(b, TYPE.HIDDEN) && !showHidden) continue;
      out.push(id);
    }
    return out;
  }
  function validRect(b) {
    return b.width > 0 && b.height > 0
      && b.left + b.width <= screenSize.width + 1 && b.top + b.height <= screenSize.height + 1;
  }
  function cellRect(row, column) {
    return {
      left: GRID.columnLeft(column, screenSize.width),
      top: GRID.firstRowTop + GRID.rowPitch * (row - 1),
      width: GRID.cellWidth,
      height: GRID.cellHeight,
    };
  }
  function buildScreen() {
    const cur = top();
    const rec = B[cur.id];
    const ids = gridButtons(cur.id);
    const taken = new Set();
    const cellOf = (rect) => {
      const column = Math.max(0, Math.min(GRID.columns - 1, Math.round((rect.left * GRID.columns) / screenSize.width)));
      const row = Math.max(1, Math.min(GRID.rows, Math.round((rect.top - GRID.firstRowTop) / GRID.rowPitch) + 1));
      return [row, column];
    };
    const placed = ids.map((id) => {
      const b = B[id];
      if (!validRect(b)) return null;
      const rect = { left: b.left, top: b.top, width: b.width, height: b.height };
      const [row, column] = cellOf(rect);
      taken.add(`${row}:${column}`);
      return { rect, row, column, synthetic: false };
    });
    ids.forEach((id, i) => {
      if (placed[i]) return;
      const caption = str(B[id].caption);
      let cell = /^[0-9]$/.test(caption) ? DIGIT_CELLS[caption] : null;
      if (cell && taken.has(`${cell[0]}:${cell[1]}`)) cell = null;
      if (!cell) {
        for (let row = 1; row <= GRID.rows && !cell; row += 1) {
          for (let column = 0; column < GRID.columns && !cell; column += 1) {
            if (!taken.has(`${row}:${column}`)) cell = [row, column];
          }
        }
      }
      if (!cell) cell = [GRID.rows, GRID.columns - 1]; // the screen is full; put it on top of the last cell
      taken.add(`${cell[0]}:${cell[1]}`);
      placed[i] = { rect: cellRect(cell[0], cell[1]), row: cell[0], column: cell[1], synthetic: true };
    });

    const buttons = ids.map((id, i) => {
      const b = B[id];
      const p = placed[i];
      const imageIndex = b.images.length > 0 && b.images[0] < tables.images.length ? b.images[0] : null;
      // [FORMAT] image position: 0 = image only, 0x10000 = left of text, 0x20000 = right of text.
      const position = has(b, TYPE.IMAGE_LEFT_OF_TEXT) ? 'left' : has(b, TYPE.IMAGE_RIGHT_OF_TEXT) ? 'right' : 'only';
      const d = dest(b);
      const opens = b.children.length > 0 || (leaveKind(b) !== 0 && !(leaveKind(b) === TYPE.LEAVE_ABSOLUTE && b.leave === 0));
      return {
        id,
        caption: str(b.caption),
        color: colorText(b.captionColor),
        rect: p.rect,
        row: p.row,
        column: p.column,
        // [B&O-EMU] LabelButton.CalculateAlignXx3: left column left-aligned, middle centred, right right-aligned.
        align: p.column === 0 ? 'left' : p.column === 1 ? 'center' : 'right',
        image: imageIndex === null ? null : { index: imageIndex, position, ...imageSize(imageIndex) },
        hidden: has(b, TYPE.HIDDEN),
        synthetic: p.synthetic,
        kind: d === TYPE.IS_ZONE ? 'zone' : d === TYPE.IS_SOURCE ? 'source' : d === TYPE.IS_SCENE ? 'scene' : opens ? 'menu' : 'button',
      };
    });

    const nav = { left: null, right: null };
    for (const id of rec.children) {
      if (!exists(id)) continue;
      if (has(B[id], TYPE.NAV_LEFT) && nav.left === null) nav.left = id;
      if (has(B[id], TYPE.NAV_RIGHT) && nav.right === null) nav.right = id;
    }
    const info = pageInfo.get(cur.id);
    const slots = resolveSoftKeys(cur.id);
    if (isBeo6) for (const b of buttons) b.missingGlyphs = missingGlyphs(b.caption);
    return {
      model,
      id: cur.id,
      title: titleOf(cur.id) || (cur.via !== null ? titleOf(cur.via) : ''),
      page: info ? { index: info.index, count: info.count } : null,
      nav,
      buttons,
      softKeys: SOFT_SLOTS.map((slot) => {
        const s = slots[slot];
        const caption = s ? str(B[s.id].caption) : '';
        return {
          slot,
          id: s ? s.id : null,
          origin: s ? s.origin : null,
          caption,
          standard: ['', 'digits', 'upback', 'scene'].includes(caption.toLowerCase()),
          // Beo6: the soft keys are fields at the bottom of the screen (B3); Beo5: glass keys below it.
          rect: isBeo6 ? softKeyRect(slot, s ? s.id : null) : null,
          image: isBeo6 && s ? imageOf(B[s.id]) : null,
        };
      }),
      widgets: isBeo6 ? widgetsOf(cur.id) : [],
      titleRect: titleRect(),
      setupMode: setup !== null,
      path: stack.map((e) => titleOf(e.id) || (e.via !== null ? titleOf(e.via) : '') || t('record {id}', { id: e.id })),
      size: { ...screenSize },
    };
  }

  // -- R3: the three fixed soft keys (Digits, Back, Scene) -----------------------
  // [FORMAT] A screen can have its own soft keys as children with the SOFT_KEY bit
  // (hardKey with stButtonType="softKey"); the fixed records 1 (Digits), 2 (UPBack)
  // and 3 (Scene) are the default versions. Row 5 is the soft-key row, column
  // 0/1/2 = Digits/Back/Scene.
  // [B&O-EMU] PopulateHardKeys: first the element's own child with the key's name,
  // otherwise the default key from <resource>.
  // [DEVICE] For Back the firmware does NOT do the latter: on a real Beo5 (firmware
  // 1.45b, 2026-12-06) the Back soft key worked nowhere in a file where zones,
  // sources and submenus did not have one of their own. A screen without its own UPBack
  // child therefore has no Back. Digits and Scene still fall back to the fixed records 1 and 3
  // [ASSUMED]: B&O's own sources (e.g. TV in ConfigurationDefault.xml) have no Digits
  // key of their own and must use record 1. options.softKeyFallback: true gives the old
  // assumption for all three (record 2 too).
  // [ASSUMED] Which slot a SOFT_KEY child belongs to is decided in this order:
  // destination type SCENE → Scene; IS_DIGITS_PAGE → Digits; row 5 → by
  // column; the text "Digits"/"UPBack"/"Scene"; SETUP_ONLY_BACK → Back. Children
  // that still cannot be placed (the digits page's two back keys have neither text
  // nor position) fill the free Digits and Back slots in list order.
  function softSlotOf(b) {
    if (dest(b) === TYPE.IS_SCENE) return 'Scene';
    if (has(b, TYPE.IS_DIGITS_PAGE)) return 'Digits';
    if (b.row === H.screenLines && b.column < SOFT_SLOTS.length) return SOFT_SLOTS[b.column];
    const caption = str(b.caption).toLowerCase();
    if (caption === 'digits') return 'Digits';
    if (caption === 'upback') return 'UPBack';
    if (caption === 'scene') return 'Scene';
    if (has(b, TYPE.SETUP_ONLY_BACK)) return 'UPBack';
    return null;
  }
  function resolveSoftKeys(recordId) {
    const slots = { Digits: null, UPBack: null, Scene: null };
    const unplaced = [];
    for (const id of B[recordId].children) {
      if (!exists(id) || !has(B[id], TYPE.SOFT_KEY)) continue;
      const slot = softSlotOf(B[id]);
      if (slot && !slots[slot]) slots[slot] = { id, origin: 'screen' };
      else if (!slot) unplaced.push(id);
    }
    for (const slot of ['Digits', 'UPBack']) {
      if (!slots[slot] && unplaced.length > 0) slots[slot] = { id: unplaced.shift(), origin: 'screen' };
    }
    const defaults = { Digits: FIX.DIGITS, UPBack: FIX.UPBACK, Scene: FIX.SCENE };
    for (const slot of softKeyFallback ? SOFT_SLOTS : FALLBACK_SLOTS) {
      if (!slots[slot] && exists(defaults[slot]) && has(B[defaults[slot]], TYPE.SOFT_KEY)) {
        slots[slot] = { id: defaults[slot], origin: 'default' };
      }
    }
    return slots;
  }

  // -- R4: which record handles a physical key -----------------------------------
  // [FORMAT] An overridden key is a child with the HARD_KEY bit whose "text"
  // is the key's control character. The serializer puts the key on exactly the record it is
  // defined under; on multi-page menus it is repeated on each page record. The fixed
  // records 7-27 are the default keys; their codes have flags 1-6 ("follow active source").
  // [B&O-EMU] EmulatorBL.PopulateHardKeys: (1) hardKey child of the element shown,
  // (2) otherwise the default key (arrHardKeysDefault) with the active source's address.
  // It does NOT look on the screens you came from: in a submenu the source's
  // overridden keys therefore do not apply unless they are also in the submenu.
  // [ASSUMED] The setting hardKeyScope: 'stack' also searches down the stack
  // (nearest first), in case the firmware turns out to inherit keys that way.
  function resolveHardKey(name) {
    const code = HARD_KEY_CODES[name];
    const inRecord = (recordId) => B[recordId].children.find((c) => {
      if (!exists(c) || !has(B[c], TYPE.HARD_KEY)) return false;
      const cap = str(B[c].caption);
      return cap.length === 1 && cap.charCodeAt(0) === code;
    });
    const here = inRecord(top().id);
    if (here !== undefined) return { id: here, origin: 'screen' };
    if (hardKeyScope === 'stack') {
      for (let i = stack.length - 2; i >= 0; i -= 1) {
        const found = inRecord(stack[i].id);
        if (found !== undefined) return { id: found, origin: 'stack' };
      }
    }
    if (fixedHard.has(code)) return { id: fixedHard.get(code), origin: 'default' };
    return null;
  }

  // -- R5: which events a press triggers -----------------------------------------
  // [FORMAT] A record has a list of (event, code): 0 short press, 1 long press,
  // 2 held, 3 release, 4 delayed, 5-7 "second mode". Several codes on the same
  // event are a macro and are sent in list order. nActionOnKeyRelease = 1
  // means the short press is only performed when the key is released.
  // [B&O-EMU] EmulatorFormView.label_MouseDown/label_MouseUp: without
  // nActionOnKeyRelease the short-press codes are sent at once on key down; if the key is
  // held long enough, the codes for long press (or "held") are sent next. With
  // nActionOnKeyRelease only one of them is sent, on release. In setup mode
  // B&O's emulator shows no codes.
  // [ASSUMED] 'hold' gives event 2 once, marked as repeating; 'release'
  // gives event 3. Delayed codes (4) are logged right after a short press and
  // marked "delayed"; the wait is not simulated. Events 5-7 are not sent.
  // In the setup and service menus the codes are logged (unlike B&O's emulator), because
  // the records under Option Pgm actually have codes in the file.
  function eventsFor(b, kind) {
    const immediate = b.actionOnKeyRelease ? [] : [[IR_EVENT.SHORT, 'short']];
    switch (kind) {
      case 'short': return [[IR_EVENT.SHORT, 'short'], [EVENT_DELAYED, 'delayed']];
      case 'long': return [...immediate, [IR_EVENT.LONG, 'long']];
      case 'hold': return [...immediate, [IR_EVENT.CONTINUOUS, 'hold']];
      case 'release': return [[IR_EVENT.RELEASE, 'release']];
      default: throw new EmulatorError(t('Unknown press type "{kind}"; use short, long, hold or release.', { kind }));
    }
  }

  // -- R6: the address of a B&O code that follows the active source -------------------
  // [FORMAT] The code record's flags: 0 send as given, 1 use the active source's
  // address, 2 as 1 but VTR is replaced by TV, 3 TV if no source, 4 RADIO if
  // no source, 5/6 link versions of 3/4.
  // [B&O-EMU] EmulatorBL.CalculateIrWithLastSource etc.: address, format and
  // link bit are taken from the most recently selected source's own code; only the command
  // is replaced. If there is no source, flags 1 and 2 send nothing.
  // [ASSUMED] "The source's code" is the last B&O F0/F1 code in the source's short-press
  // list (B&O's emulator strictly takes the last element, even if it is a
  // pause). Sources selected with F17/F20/FDA or third-party codes give no
  // address.
  function sourceAddress(sourceId) {
    const short = B[sourceId].ir.filter((x) => x.event === IR_EVENT.SHORT);
    for (let i = short.length - 1; i >= 0; i -= 1) {
      const code = tables.codes[short[i].code];
      if (code && code.flags === 0 && (code.protocol === PROTOCOL.BEO_F0 || code.protocol === PROTOCOL.BEO_F1) && code.words.length > 0) {
        const f = unpackBeoWord(code.protocol, code.words[0]);
        return { format: f.format, link: f.link, address: f.address, unit: f.unit };
      }
    }
    return null;
  }
  /** @returns {{send:boolean, fields?:Object, word?:number, note:string}} */
  function resolveFollow(code) {
    const f = unpackBeoWord(code.protocol, code.words[0]);
    const flags = code.flags;
    if (flags === 0) return { send: true, fields: f, word: code.words[0] >>> 0, note: '' };
    let base = activeSource && activeSource.beo ? { ...activeSource.beo } : null;
    let note;
    if (base) {
      note = t('address from the active source «{name}»', { name: activeSource.name });
      if (flags >= 2 && flags <= 6 && base.address === ADDRESS_VTR) {
        base.address = ADDRESS_TV;
        note = t('address from the active source «{name}» (VTR replaced by TV)', { name: activeSource.name });
      }
    } else {
      if (flags < 3 || flags > 6) {
        return {
          send: false,
          note: activeSource
            ? t('not sent: the code follows the active source, and the active source «{name}» has no B&O address', { name: activeSource.name })
            : t('not sent: the code follows the active source, and no source is selected'),
        };
      }
      base = { format: 'F0', link: flags >= 5, address: flags === 3 || flags === 5 ? ADDRESS_TV : ADDRESS_RADIO };
      note = activeSource
        ? t('the active source «{name}» has no B&O address; the default address is used', { name: activeSource.name })
        : t('no source is selected; the default address is used');
    }
    const fields = { ...base, command: f.command };
    if (fields.format !== 'F1') delete fields.unit;
    return { send: true, fields, word: packBeoWord(fields), note };
  }

  // -- R7: where a press leads ---------------------------------------------------------
  // [FORMAT] The leave type in `type` (for a long press the type in bits 22-24, if it is
  // set) determines how `leave`/`leaveLong` are read:
  //   none       the button has no stLeave
  //   ABSOLUTE   record id; 0 means "stay here" (stLeave="Rel 1")
  //   RELATIVE   record id of an ancestor (stLeave="Rel n", n > 1)
  //   BACK       number of steps back (stLeave="Back n" is stored as n - 1)
  //   LAST       destination type: 0x400 source, 0x800 zone, 0xC00 scene
  //   ABSD       `leave` = record the stack is emptied down to; `leave2` = target
  //   ABSS       record id; enters setup mode
  // Page-turn buttons are ABSOLUTE with OVERWRITE_STACK_TOP.
  // [B&O-EMU] LabelButtonBL.LeaveRelAbs and EmulatorBL.SelectArrTrack:
  //   - no stLeave: the button's own content is shown (its children).
  //   - stLeaveLong is used on a long press, otherwise stLeave.
  //   - BACK n: n - 1 screens back; if the stack is shorter, go to the root.
  //   - ABS to the root resets the stack and puts everything in standby.
  //   - LAST zone/source: the nearest screen of that kind in the stack.
  //   - ABSD a b: the stack is emptied down to a, then b is shown.
  // [ASSUMED]
  //   - OVERWRITE_STACK_TOP replaces the top stack element instead of pushing
  //     a new one, so "Back" from page 2 leads to the same place as from page 1.
  //   - A wrapper around a multi-page menu pushes only the page onto the stack, not itself.
  //   - RELATIVE and LAST go back to the target in the stack (removing what is above it);
  //     if the target is not in the stack, it is shown as a new screen (RELATIVE). For
  //     "LAST source" the most recently selected source is then shown (the zone's own Back key has
  //     stLeave="LAST source" at B&O: from the source list back to the source); otherwise
  //     nothing happens (LAST).
  //   - ABSD keeps record a itself in the stack (B&O's emulator removes it too,
  //     so "Back" from there would go all the way to the root).
  //   - A button without a leave type and without children, which is not a zone/source/scene, does
  //     nothing here (in the setup menu these are functions the firmware performs itself).
  //   - "Back" past the bottom of the setup menu leaves setup mode.
  //   - A target that does not exist in the button table is reported as an error, and the screen stays.
  function resetTo(rootId) {
    stack = [rootEntry(rootId)];
    setup = null;
    activeSource = null;
  }
  function show(id, { via = null, replace = false } = {}) {
    if (replace && stack.length > 0) {
      const old = top();
      const d = dest(B[id]) || old.dest;
      stack[stack.length - 1] = { id, dest: d, via: old.via, src: d === TYPE.IS_SOURCE ? (old.src ?? id) : null };
    } else if (top().id !== id) {
      const entry = entryFor(id, via);
      // [DEVICE] Selecting a source resets the screen stack: on a real Beo5
      // (2026-12-06) "Back 2" on a source screen did nothing, while "Back 2" in a
      // submenu went back to the source. The source therefore becomes the floor for BACK
      // (`floor`); the screens below it are kept only for the title and for LAST/ABSD. Back
      // to the zone is an absolute jump (B&O: "ABSD <zone> <zone>").
      // options.sourceResetsStack: false gives the old behaviour.
      if (sourceResetsStack && entry.dest === TYPE.IS_SOURCE && entry.src !== null && top().src !== entry.src) entry.floor = true;
      stack.push(entry);
    }
  }
  /** A multi-page menu's wrapper is shown as its first page (as in R1). */
  function showTarget(id, via) {
    const b = B[id];
    if (leaveKind(b) === TYPE.LEAVE_ABSOLUTE && b.leave !== 0 && exists(b.leave) && b.children.includes(b.leave) && pageInfo.has(b.leave)) {
      if (top().via === id || pageInfo.get(top().id)?.wrapper === id) return;
      show(b.leave, { via: id });
    } else {
      show(id, { via });
    }
  }
  function indexInStack(id) {
    for (let i = stack.length - 1; i >= 0; i -= 1) if (stack[i].id === id || stack[i].via === id) return i;
    return -1;
  }
  function goBack(steps) {
    if (steps <= 0) return false;
    // BACK does not go below the most recently selected source (see show).
    let floor = -1;
    for (let i = stack.length - 1; i >= 0 && floor < 0; i -= 1) if (stack[i].floor) floor = i;
    if (floor >= 0 && !setup) {
      if (stack.length - steps <= floor) {
        if (stack.length - 1 === floor) return false;
        stack.length = floor + 1;
        return true;
      }
      stack.length -= steps;
      return true;
    }
    if (steps < stack.length) {
      stack.length -= steps;
      return true;
    }
    if (setup) {
      leaveSetup();
      return true;
    }
    if (stack.length === 1) return false;
    stack.length = 1;
    return true;
  }
  /** Performs the navigation for a press. Returns true if the screen changed. */
  function navigate(recordId, long, trigger) {
    const b = B[recordId];
    const useLong = long && leaveLongKind(b) !== 0;
    const kind = useLong ? leaveLongKind(b) : leaveKind(b);
    const value = useLong ? b.leaveLong : b.leave;
    const before = stack.map((e) => e.id).join('/') + (setup ? 's' : '');
    const missing = (id) => {
      addLog({
        kind: 'error',
        trigger,
        text: t('Error in the configuration: record {record} («{name}») refers to record {target}, which does not exist.', { record: recordId, name: nameOf(recordId), target: id }),
      });
    };
    switch (kind) {
      case 0:
        if (b.children.length > 0 || [TYPE.IS_ZONE, TYPE.IS_SOURCE, TYPE.IS_SCENE, TYPE.IS_ZONES].includes(dest(b))) {
          show(recordId);
        }
        break;
      case TYPE.LEAVE_ABSOLUTE:
        if (value === 0) break;
        if (!exists(value)) missing(value);
        else if (roots.has(value) && !setup) resetTo(value);
        else show(value, { via: recordId, replace: has(b, TYPE.OVERWRITE_STACK_TOP) });
        break;
      case TYPE.LEAVE_RELATIVE: {
        if (!exists(value)) {
          missing(value);
          break;
        }
        const i = indexInStack(value);
        if (i >= 0) stack.length = i + 1;
        else show(value, { via: recordId });
        break;
      }
      case TYPE.LEAVE_BACK:
        goBack(value);
        break;
      case TYPE.LEAVE_LAST: {
        let found = false;
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].dest === value) {
            stack.length = i + 1;
            found = true;
            break;
          }
        }
        if (!found && value === TYPE.IS_SOURCE && activeSource && exists(activeSource.id)) {
          const src = B[activeSource.id];
          // A multi-page source is a wrapper; its first page is shown (as in R1).
          if (leaveKind(src) === TYPE.LEAVE_ABSOLUTE && src.leave !== 0 && exists(src.leave) && src.children.includes(src.leave)) {
            show(src.leave, { via: activeSource.id });
          } else {
            show(activeSource.id);
          }
        }
        break;
      }
      case TYPE.LEAVE_ABSD: {
        if (!exists(b.leave2)) {
          missing(b.leave2);
          break;
        }
        const i = indexInStack(b.leave);
        if (i >= 0) stack.length = i + 1;
        showTarget(b.leave2, recordId);
        break;
      }
      case TYPE.LEAVE_ABSS:
        if (!exists(value)) missing(value);
        else if (setup) show(value, { via: recordId });
        else enterMenu(value);
        break;
      default:
        addLog({ kind: 'error', trigger, text: t('Record {record} has an unknown leave type (0x{type}).', { record: recordId, type: kind.toString(16) }) });
    }
    touch();
    return before !== stack.map((e) => e.id).join('/') + (setup ? 's' : '');
  }

  // -- R8: the active source and standby ---------------------------------------------------
  // [FORMAT] A source is a record with destination type SOURCE; its short-press codes
  // are the ones that select the source (stIR on <source>). ENTER_VIDEO/ENTER_AUDIO etc.
  // give the remote's mode in the source.
  // [B&O-EMU] EmulatorBL.MakeScreen: every time a source's screen is shown, it becomes
  // the "last source". LabelHardKeyStandBy: after the Standby key there is no active
  // source (setRemoteToStandBy).
  // [ASSUMED] The source becomes active when navigation ends on its screen (also on
  // "Back" from a submenu). The remote's mode (video/audio) is used
  // for display only; disabling buttons by mode (disablePattern) is
  // not modelled.
  function updateActiveSource() {
    const cur = top();
    if (cur.dest !== TYPE.IS_SOURCE || cur.src === null || !exists(cur.src)) return;
    const b = B[cur.src];
    activeSource = {
      id: cur.src,
      name: str(b.caption) || nameOf(cur.src),
      mode: ENTER_MODE[b.type & ENTER_MASK] ?? null,
      beo: sourceAddress(cur.src),
    };
  }

  // -- R9: the setup and service menus ---------------------------------------------------
  // [FORMAT] Record 40 is the setup menu's root and record 79 the service menu's; both are fixed
  // records from B&O's default configuration and identical in all files.
  // [B&O-EMU] SetupMenuManager keeps setup mode separate from the ordinary
  // stack and returns to it when setup is left.
  // [ASSUMED] The menus are opened here with enterSetup()/enterService(); the key combination
  // on the real remote is not modelled. The menus' functions (hide
  // button, backlight, test etc.) are performed by the firmware and do nothing here; only
  // the navigation and the codes the records have are shown.
  function enterMenu(id) {
    if (!exists(id)) throw new EmulatorError(t('Record {id} does not exist in this configuration.', { id }));
    if (!setup) setup = { stack: stack.map((e) => ({ ...e })), activeSource: activeSource ? { ...activeSource } : null };
    stack = [entryFor(id)];
    touch();
  }
  function leaveSetup() {
    if (!setup) return;
    stack = setup.stack;
    activeSource = setup.activeSource;
    setup = null;
    touch();
  }

  // ==========================================================================
  // BEO6
  // Rules R1-R9 also apply to Beo6. What exists only on Beo6:
  // ==========================================================================

  // -- B1: model and screen -----------------------------------------------------------
  // [FORMAT] The Beo6 file has 104 bytes per record, the screen 320×240 in the header and
  // version 0.23. B&O's own positions (ref_beo6_default.bin): the title in record 4
  // (40,1 240×28), cells of 98×44 at x 6/111/216 and y 30/79/128/177, soft keys
  // in row 5 (y 226, 98×14).
  // [B&O-EMU] EmulatorFormT9 draws the screen in landscape (280×210 display points, 4:3).
  // [ASSUMED] A record whose rectangle does not lie within 320×240 (e.g. a
  // Beo5 position in a Beo6 file) is placed by row/column, as on Beo5 (R2).
  function titleRect() {
    const b = exists(FIX.TOP_TEXT) ? B[FIX.TOP_TEXT] : null;
    if (isBeo6 && b && validRect(b)) return { left: b.left, top: b.top, width: b.width, height: b.height };
    return { ...profile.titleRect };
  }
  function imageSize(index) {
    const img = tables.images[index];
    // [FORMAT] Beo6 images are stored transposed; the record has the stored dimensions (B6).
    return isBeo6 ? { width: img.height, height: img.width } : { width: img.width, height: img.height };
  }
  function imageOf(b) {
    const index = b.images.length > 0 && b.images[0] < tables.images.length ? b.images[0] : null;
    return index === null ? null : { index, ...imageSize(index) };
  }

  // -- B2: text fields, lists and text boxes ---------------------------------------------
  // [FORMAT] container_class 1 = TEXTEDIT, 2 = LISTVIEW, 3 = TEXTBOX; the records have
  // position and text, but no type, codes or children. They are in the child list like
  // other records (e.g. the Wi-Fi screens in ConfigurationDefaultT9.xml).
  // [ASSUMED] A text box shows its text. A text field and a list are filled by
  // the firmware while it runs (typing, Wi-Fi networks, BeoNet lists), and are shown
  // here as empty placeholders with the record's text as name. None of them can be pressed.
  const WIDGET_KIND = Object.freeze({ [CONTAINER_CLASS.TEXTEDIT]: 'textedit', [CONTAINER_CLASS.LISTVIEW]: 'listview', [CONTAINER_CLASS.TEXTBOX]: 'textbox' });
  function widgetsOf(recordId) {
    const out = [];
    for (const id of B[recordId].children) {
      if (!exists(id)) continue;
      const b = B[id];
      const kind = WIDGET_KIND[b.containerClass];
      if (!kind) continue;
      const rect = validRect(b) ? { left: b.left, top: b.top, width: b.width, height: b.height } : null;
      if (!rect) continue; // e.g. "dummyLabel" outside the screen
      out.push({
        id,
        kind,
        caption: str(b.caption),
        color: colorText(b.captionColor),
        rect,
        align: b.textAlign === 2 ? 'right' : b.textAlign === 1 ? 'center' : 'left',
        dynamic: !!b.dynamic,
        missingGlyphs: missingGlyphs(str(b.caption)),
      });
    }
    return out;
  }

  // -- B3: the soft keys are fields on the screen -------------------------------------------
  // [FORMAT] Beo6's Digits/Back/Scene are SOFT_KEY records in row 5 with rectangles
  // at the bottom of the screen (y 226, 98×14) and often an icon (image 13/14).
  // [B&O-EMU] EmulatorFormT9.PopulateHardKeys draws the three as labels inside the
  // screen area, not as keys below it. Which record applies is decided as on
  // Beo5 (R3).
  function softKeyRect(slot, id) {
    if (id !== null && exists(id) && validRect(B[id]) && B[id].row === H.screenLines) {
      const b = B[id];
      return { left: b.left, top: b.top, width: b.width, height: b.height };
    }
    return { ...profile.softKeyRects[slot] };
  }

  // -- B4: physical keys ---------------------------------------------------------------
  // [FORMAT] The Beo6 file's fixed records 7-27 have the same control characters as Beo5's
  // (HARD_KEY_CODES), so the keys are looked up per R4 without changes.
  // [FW] The keypad is a 4×4 matrix: LEFT, RIGHT, UP, DOWN, JOY_UP/DOWN/LEFT/RIGHT,
  // PLAY, STOP, BACK, STAND_BY and the four colours; in addition OK and the wheel
  // (WHEEL_LEFT/RIGHT and _FAST). [B&O-EMU] EmulatorFormT9 places them on a round
  // key ring below the screen: step up/down at top/bottom, wind/rewind at the sides, Stop,
  // Play, Back and Standby diagonally, the colour keys inside them, the wheel around
  // the joystick and GO in the middle. view.js draws its own subset of it.

  // -- B5: actions ------------------------------------------------------------------------
  // [FORMAT] A container has a list of (event, action). Event 0 = short press,
  // 3 = release (same numbers as IR, R5); 10 and up are app events (ON_DRAW_PAGE,
  // QUERY_RESULT, LISTVIEW_SELECTED …), which the firmware triggers itself. The action record has
  // a type (ACTION_ID) and u16 parameters.
  // [ASSUMED] A click is press + release: short and long press perform events 0 and 3,
  // "held" event 0 and "release" event 3. Actions are logged in order after
  // the IR codes. Only NAV_TO_PAGE with a valid record id is performed (the screen changes, as
  // with ABSOLUTE); all others (Wi-Fi, BeoNet, keyboard, NAV_TO_PAGE 65535/65534)
  // are performed by the firmware and only logged. App events are not triggered.
  const ACTION_EVENTS = Object.freeze({ short: [0, 3], long: [0, 3], hold: [0], release: [3] });
  function runActions(recordId, kind, trigger) {
    if (!isBeo6) return false;
    const events = ACTION_EVENTS[kind] || [];
    let navigated = false;
    for (const ev of events) {
      for (const a of B[recordId].actions) {
        if (a.event !== ev) continue;
        const action = tables.actions[a.action];
        if (!action) {
          addLog({ kind: 'error', trigger, event: kind, text: t('Error in the configuration: record {record} refers to action {action}, which does not exist.', { record: recordId, action: a.action }) });
          continue;
        }
        const name = ACTION_NAMES[action.type] ?? `0x${action.type.toString(16).padStart(4, '0')}`;
        const params = action.params.join(', ');
        if (action.type === ACTION.NAV_TO_PAGE && action.params.length === 1 && exists(action.params[0])) {
          const before = stack.length;
          show(action.params[0], { via: recordId });
          navigated = navigated || stack.length !== before;
          addLog({ kind: 'action', trigger, event: kind, actionId: a.action, actionType: action.type, params: action.params.slice(), text: t('Beo6 action {name}: shows «{target}».', { name, target: nameOf(action.params[0]) }), detail: '' });
        } else {
          addLog({ kind: 'action', trigger, event: kind, actionId: a.action, actionType: action.type, params: action.params.slice(), text: t('Beo6 action {name}({params}): performed by the remote itself and not modelled.', { name, params }), detail: '' });
        }
      }
    }
    touch();
    return navigated;
  }

  // -- B6: images and font -------------------------------------------------------------
  // [FORMAT] B&O's tool stores Beo6 images rotated (BitmapUtilities.RotateImage,
  // a transposition overall); view.js turns them back (uprightImage).
  // [FORMAT] The Beo6 file always carries the glyphs U+007F-U+03FF and the characters used
  // above that (font_height 24).
  // [ASSUMED] The firmware itself has the characters U+0020-U+007E. A character that is neither
  // among them nor in the file's font cannot be drawn by the remote; it is reported in
  // `missingGlyphs`. The emulator draws the text with the browser's font.
  const fontSet = new Set((tables.font?.glyphs ?? []).map((g) => g.unicode));
  function missingGlyphs(text) {
    if (!isBeo6) return [];
    const out = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp >= 0x20 && cp < 0x7f) continue;
      if (cp < 0x20) continue; // control characters (physical keys)
      if (!fontSet.has(cp) && !out.includes(ch)) out.push(ch);
    }
    return out;
  }

  // -- B7: Wi-Fi codes ---------------------------------------------------------------------
  // [FORMAT] Protocol 30 in the code table is a Wi-Fi command (BeoNet), not IR. It is
  // logged like other codes (ircode.js calls it "Wi-Fi"), but is not sent as IR.

  // ==========================================================================
  // End of the rules. The rest is execution, logging and the public API.
  // ==========================================================================

  function emit(recordId, codeId, eventName, trigger, repeats) {
    const code = tables.codes[codeId];
    if (!code) {
      return addLog({
        kind: 'error',
        trigger,
        event: eventName,
        text: t('Error in the configuration: record {record} refers to code {code}, which does not exist.', { record: recordId, code: codeId }),
      });
    }
    const d = decodeCode(code, { names });
    const entry = {
      kind: d.kind,
      trigger,
      event: eventName,
      repeats,
      text: d.text,
      detail: d.detail,
      codeId,
      protocol: d.protocol,
      protocolName: d.protocolName,
      flags: code.flags,
      words: code.words.slice(),
      storedWords: code.words.slice(),
      lists: (code.lists || []).map((l) => ({ word: l.word, kind: l.kind, bytes: Array.from(l.bytes) })),
      fields: d.fields,
    };
    if ((code.protocol === PROTOCOL.BEO_F0 || code.protocol === PROTOCOL.BEO_F1) && code.flags !== 0 && code.words.length > 0) {
      const r = resolveFollow(code);
      if (!r.send) {
        return addLog({ ...entry, kind: 'info', text: `${d.text} – ${r.note}`, detail: '', words: [] });
      }
      entry.text = beoText(r.fields, names);
      entry.detail = r.note;
      entry.words = [r.word];
      entry.protocol = r.fields.format === 'F1' ? PROTOCOL.BEO_F1 : PROTOCOL.BEO_F0;
      entry.protocolName = PROTOCOL_NAMES[entry.protocol];
      entry.fields = {
        ...r.fields, follow: code.flags, addressName: names.address(r.fields.address), commandName: names.command(r.fields.command),
      };
    }
    if (eventName === 'delayed') entry.detail = [entry.detail, t('delayed: sent shortly after the press')].filter(Boolean).join('; ');
    if (repeats) entry.detail = [entry.detail, t('repeats while the key is held')].filter(Boolean).join('; ');
    return addLog(entry);
  }

  function press(recordId, kind, trigger) {
    if (!PRESS_KINDS.includes(kind)) throw new EmulatorError(t('Unknown press type "{kind}"; use short, long, hold or release.', { kind }));
    pressNo += 1;
    const firstSeq = seq;
    const b = B[recordId];
    for (const [eventId, eventName] of eventsFor(b, kind)) {
      for (const x of b.ir) {
        if (x.event === eventId) emit(recordId, x.code, eventName, trigger, eventName === 'hold');
      }
    }
    let navigated = runActions(recordId, kind, trigger);
    if (kind === 'short' || kind === 'long') {
      navigated = navigate(recordId, kind === 'long', trigger) || navigated;
      if (navigated) updateActiveSource();
    }
    // [B&O-EMU] LabelHardKeyStandBy.MouseLeftUp → setRemoteToStandBy.
    if (trigger.type === 'hard' && trigger.name === 'StandBy' && (kind === 'short' || kind === 'long') && !setup) {
      activeSource = null;
    }
    if (seq === firstSeq && !navigated) {
      const skipped = b.ir.some((x) => EVENTS_MODE2.includes(x.event));
      addLog({
        kind: 'info',
        trigger,
        text: skipped
          ? t('{label}: no code for {kind} (the record only has codes for "second mode", which is not modelled).', { label: trigger.label, kind: KIND_LABEL[kind] })
          : t('{label}: no code for {kind}.', { label: trigger.label, kind: KIND_LABEL[kind] }),
      });
    }
    touch();
    return { emitted: log.filter((e) => e.seq > firstSeq), navigated, screen: api.screen };
  }

  function softTrigger(id, kind) {
    const s = api.screen;
    const soft = s.softKeys.find((k) => k.id === id);
    let label;
    let name = null;
    if (soft) {
      name = soft.slot;
      label = soft.standard
        ? t('Soft key: {name}', { name: SOFT_LABEL[soft.slot] })
        : t('Soft key: {name} («{caption}»)', { name: SOFT_LABEL[soft.slot], caption: soft.caption });
    } else if (s.nav.left === id) label = t('Page turn left');
    else if (s.nav.right === id) label = t('Page turn right');
    else if (s.buttons.some((x) => x.id === id)) label = t('On-screen button «{caption}»', { caption: str(B[id].caption) || nameOf(id) });
    else throw new EmulatorError(t('Record {id} is not a button on the current screen.', { id }));
    return { type: 'soft', id, name, label, kind };
  }

  function leaveText(b, long) {
    const useLong = long && leaveLongKind(b) !== 0;
    const kind = useLong ? leaveLongKind(b) : leaveKind(b);
    const value = useLong ? b.leaveLong : b.leave;
    switch (kind) {
      case 0:
        if (b.children.length > 0) return t('opens «{name}»', { name: str(b.menuCaption) || str(b.caption) });
        if (dest(b) !== 0) return t('opens «{name}» (empty)', { name: str(b.menuCaption) || str(b.caption) });
        return t('no navigation');
      case TYPE.LEAVE_ABSOLUTE:
        if (value === 0) return t('stays on the page');
        if (has(b, TYPE.NAV_LEFT | TYPE.NAV_RIGHT)) return t('changes page');
        return t('goes to «{name}»', { name: nameOf(value) });
      case TYPE.LEAVE_RELATIVE: return t('goes up to «{name}»', { name: nameOf(value) });
      case TYPE.LEAVE_BACK: return tn(value, 'one step back', '{n} steps back');
      case TYPE.LEAVE_LAST:
        if (value === TYPE.IS_ZONE) return t('back to the last zone');
        if (value === TYPE.IS_SOURCE) return t('back to the last source');
        if (value === TYPE.IS_SCENE) return t('back to the last scene');
        return t('back to the last screen');
      case TYPE.LEAVE_ABSD: return t('back to «{first}», then «{second}»', { first: nameOf(b.leave), second: nameOf(b.leave2) });
      case TYPE.LEAVE_ABSS: return t('opens setup: «{name}»', { name: nameOf(value) });
      default: return t('unknown navigation');
    }
  }

  function codeTexts(b, eventId) {
    return b.ir.filter((x) => x.event === eventId).map((x) => {
      const code = tables.codes[x.code];
      if (!code) return { text: t('code {id} does not exist', { id: x.code }), detail: '', sent: false };
      const d = decodeCode(code, { names });
      if ((code.protocol === PROTOCOL.BEO_F0 || code.protocol === PROTOCOL.BEO_F1) && code.flags !== 0 && code.words.length > 0) {
        const r = resolveFollow(code);
        if (!r.send) return { text: d.text, detail: r.note, sent: false };
        return { text: beoText(r.fields, names), detail: r.note, sent: true };
      }
      return { text: d.text, detail: d.detail, sent: true };
    });
  }

  const api = {
    /** The tables from parseConfig or parseBeo6Config (read-only use). */
    tables,
    /** 'beo5' or 'beo6', determined by the file. */
    model,
    /**
     * A glyph from the file's own font (only Beo6 has a full font in the file), or null.
     * @param {number} codePoint
     * @returns {{unicode:number, width:number, height:number, pixels:Uint8Array}|null}  one greyscale byte per pixel
     */
    glyph(codePoint) {
      const g = (tables.font?.glyphs ?? []).find((x) => x.unicode === codePoint);
      return g ? { ...g, height: tables.font.height } : null;
    },
    /** @returns {Screen} */
    get screen() {
      if (!screenCache) screenCache = buildScreen();
      return screenCache;
    },
    /** @returns {LogEntry[]} the whole log, oldest first */
    get log() {
      return log;
    },
    /** The screen stack as record ids, root first. */
    get stack() {
      return stack.map((e) => e.id);
    },
    get setupMode() {
      return setup !== null;
    },
    /** The most recently selected source, or null. */
    get activeSource() {
      if (!activeSource) return null;
      const beo = activeSource.beo;
      return {
        id: activeSource.id,
        name: activeSource.name,
        mode: activeSource.mode,
        address: beo ? beo.address : null,
        addressName: beo ? names.address(beo.address) : null,
        link: beo ? beo.link : false,
      };
    },

    /**
     * Press a button on the screen, a page-turn button or one of the three soft keys.
     * @param {number} buttonId  record id from screen.buttons, screen.nav or screen.softKeys
     * @param {('short'|'long'|'hold'|'release')} [kind]
     */
    pressSoft(buttonId, kind = 'short') {
      return press(buttonId, kind, softTrigger(buttonId, kind));
    },

    /**
     * Press a physical key or turn the wheel one notch.
     * @param {string} keyName  name from HARD_KEYS in js/design/model.js
     * @param {('short'|'long'|'hold'|'release')} [kind]
     */
    pressHard(keyName, kind = 'short') {
      if (!(keyName in HARD_KEY_CODES)) throw new EmulatorError(t('Unknown key "{name}".', { name: keyName }));
      if (!PRESS_KINDS.includes(kind)) throw new EmulatorError(t('Unknown press type "{kind}"; use short, long, hold or release.', { kind }));
      const label = t('Key: {name}', { name: HARD_KEY_LABEL[keyName] ?? keyName });
      const found = resolveHardKey(keyName);
      const trigger = { type: 'hard', id: found ? found.id : null, name: keyName, label, kind, origin: found ? found.origin : null };
      if (!found) {
        pressNo += 1;
        const entry = addLog({ kind: 'info', trigger, text: t('{label}: the configuration has no record for the key.', { label }) });
        return { emitted: [entry], navigated: false, screen: api.screen };
      }
      return press(found.id, kind, trigger);
    },

    /**
     * Press the Back soft key (the middle one below the screen, "↺"). If the screen
     * has none, nothing happens (as on a real Beo5), unless softKeyFallback is set.
     */
    back() {
      const key = api.screen.softKeys.find((k) => k.slot === 'UPBack');
      if (!key || key.id === null) {
        pressNo += 1;
        if (!softKeyFallback && !setup) {
          const entry = addLog({ kind: 'info', trigger: { type: 'soft', id: null, name: 'UPBack', label: t('Back'), kind: 'short' }, text: t('This screen has no Back key; nothing happens.') });
          return { emitted: [entry], navigated: false, screen: api.screen };
        }
        const moved = goBack(1);
        if (moved) updateActiveSource();
        touch();
        return { emitted: [], navigated: moved, screen: api.screen };
      }
      return api.pressSoft(key.id, 'short');
    },

    /** Back to the start screen: no active source, not in setup. The log is kept. */
    reset() {
      resetTo(H.startButtonId);
      touch();
      return api.screen;
    },

    clearLog() {
      log.length = 0;
    },

    /** Opens the setup menu (record 40). The ordinary screen is remembered until the menu is left. */
    enterSetup() {
      enterMenu(FIX.SETUP);
      return api.screen;
    },
    /** Opens the service menu (record 79). */
    enterService() {
      enterMenu(FIX.SERVICE);
      return api.screen;
    },
    /** Leaves the setup/service menu and returns to the screen from before. */
    exitSetup() {
      leaveSetup();
      return api.screen;
    },

    /**
     * What would a press do right now? Does not change the state.
     * @param {number|string} target  record id on the screen or the name of a physical key
     * @returns {null|{id:number, origin:(string|null), label:string, caption:string,
     *   events: Record<string, {text:string, detail:string, sent:boolean}[]>,
     *   leave:string, leaveLong:(string|null), actionOnKeyRelease:boolean, longPressTimeout:number}}
     */
    describe(target) {
      let id;
      let origin = null;
      let label;
      if (typeof target === 'string') {
        if (!(target in HARD_KEY_CODES)) throw new EmulatorError(t('Unknown key "{name}".', { name: target }));
        const found = resolveHardKey(target);
        if (!found) return null;
        id = found.id;
        origin = found.origin;
        label = t('Key: {name}', { name: HARD_KEY_LABEL[target] ?? target });
      } else {
        const trigger = softTrigger(target, 'short');
        id = target;
        label = trigger.label;
        const soft = api.screen.softKeys.find((k) => k.id === id);
        origin = soft ? soft.origin : 'screen';
      }
      const b = B[id];
      return {
        id,
        origin,
        label,
        caption: has(b, TYPE.HARD_KEY) ? '' : str(b.caption),
        events: {
          short: codeTexts(b, IR_EVENT.SHORT),
          long: codeTexts(b, IR_EVENT.LONG),
          hold: codeTexts(b, IR_EVENT.CONTINUOUS),
          release: codeTexts(b, IR_EVENT.RELEASE),
          delayed: codeTexts(b, EVENT_DELAYED),
          mode2: EVENTS_MODE2.flatMap((e) => codeTexts(b, e)),
        },
        leave: leaveText(b, false),
        leaveLong: leaveLongKind(b) !== 0 ? leaveText(b, true) : null,
        actionOnKeyRelease: !!b.actionOnKeyRelease,
        longPressTimeout: b.longPressTimeout,
        sendsPanelOff: has(b, TYPE.SENDS_PANEL_OFF),
        // Beo6: (event, action) as text (B5); empty on Beo5.
        actions: isBeo6 ? (b.actions || []).map((a) => {
          const action = tables.actions[a.action];
          const name = action ? (ACTION_NAMES[action.type] ?? `0x${action.type.toString(16).padStart(4, '0')}`) : t('action {id} does not exist', { id: a.action });
          return { event: a.event, name, params: action ? action.params.slice() : [] };
        }) : [],
      };
    },

    /**
     * Finds a button with the text `caption` on the current screen; turns through the
     * menu's pages if necessary. Stays on the page where the button is.
     * @returns {number|null} the button's record id, or null (then the screen is unchanged)
     */
    findButton(caption) {
      const saved = api.snapshot();
      const pages = api.screen.page ? api.screen.page.count : 1;
      for (let i = 0; i < pages; i += 1) {
        const s = api.screen;
        const hit = s.buttons.find((b) => b.caption === caption);
        if (hit) return hit.id;
        if (s.nav.right === null) break;
        navigate(s.nav.right, false, { type: 'system', id: null, name: null, label: t('Search'), kind: 'short' });
      }
      api.restore(saved);
      return null;
    },

    /** Snapshot of the state (not the log), for use with restore(). */
    snapshot() {
      return JSON.stringify({ stack, setup, activeSource });
    },
    restore(snapshot) {
      const s = JSON.parse(snapshot);
      if (!Array.isArray(s.stack) || s.stack.length === 0 || !s.stack.every((e) => exists(e.id))) {
        throw new EmulatorError(t('The snapshot does not fit this configuration.'));
      }
      stack = s.stack;
      setup = s.setup;
      activeSource = s.activeSource;
      touch();
    },
  };

  resetTo(H.startButtonId);
  return api;
}
