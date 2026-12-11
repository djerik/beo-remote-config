// Compiles a design (js/design/model.js) into a Beo5Cfg file.
//
// Approach: a base file (B&O's standard configuration with an empty user
// configuration) is read into tables. The user's root record ("Zones") and its
// wrapper sit last in the button table; they are removed, the design's zones,
// sources and buttons are appended as new records, and the root is written again
// with the zones as children. Everything else in the base file (fixed keys,
// digits, setup and service menus, the emergency configuration) is kept unchanged.
//
// The records' content mimics what B&O's serializer writes for the corresponding
// XML elements (zone, source, source_item, hardKey). Where it is a guess, the
// comment says "GUESS".

import { TYPE, IR_EVENT, MAX_FILE_SIZE, MAX_FILE_SIZE_BEO6, MAX_BUTTONS } from './binary.js';
import { parseConfig, writeConfig, emptyButton, ConfigFormatError } from './format.js';
import { encodeIrCode, sendsPanelOff } from './ir.js';
import { encodeBmp, transposeImage } from './bmp.js';
import { validateConfig } from './validate.js';
import { findKeypad } from './digits.js';
import { t } from '../i18n.js';

/** Warning that is always included until a file has been tested on a real Beo5. */
export const UNTESTED_WARNING = t('Not yet tested on a real remote.');

/** The design cannot be compiled. `issues` is a list of error texts in the selected language. */
export class CompileError extends Error {
  /** @param {string} message @param {string[]} [issues] */
  constructor(message, issues) {
    super(message);
    this.name = 'CompileError';
    this.issues = issues && issues.length ? issues : [message];
  }
}

/**
 * The screen's button grid as B&O's tool uses it on Beo5 (screen type
 * "6x3"): row 0 is the title/paging line, rows 1-4 are buttons, row 5 is the
 * fixed soft keys. So there are 4 × 3 = 12 buttons per page.
 */
export const SCREEN_GRID = Object.freeze({
  rows: 4,
  columns: 3,
  cellWidth: 213,
  cellHeight: 25,
  firstRowTop: 20,
  screenWidth: 640,
  screenHeight: 120,
});

/**
 * Recommended image sizes in pixels.
 *
 * Derived from B&O's own files:
 *  - `buttonLogo` 92×21: the size of B&O's TV channel logos
 *    (Images\Logos\TV Channels\*.bmp), which the tool puts on channel buttons.
 *  - `buttonIcon` 15×15: the arrow icons in the standard configuration
 *    (Images\ArrowUp.bmp etc.; ArrowLeft/ArrowRight are 15×18).
 *  - `cell` 107×50: a whole button cell in screen pixels, measured on a real Beo5
 *    (2026-12-06). Pieces of 213×25 were drawn at full pixel size and overlapped
 *    horizontally; pieces of 106×48 nearly filled the screen, but a close-up showed a
 *    gap of about 2 pixels between rows and about 1 pixel between columns. The screen
 *    is 320×240 pixels, and the configuration's 640×120 units correspond to 0.5 pixel
 *    horizontally and 2 pixels vertically: the title line is 20 units = 40 pixels, and a
 *    row of 25 units = 50 pixels (40 + 4 × 50 = 240). The columns begin at 0, 213 and 426
 *    units = 0, 106.5 and 213 pixels, so a 107-pixel image fills each column
 *    (the left column overlaps by half a pixel, which is not visible).
 *    The firmware does not clip images, so a larger image is an error (see compileDesign).
 */
export const IMAGE_SLOTS = Object.freeze({
  buttonLogo: Object.freeze({ width: 92, height: 21 }),
  buttonIcon: Object.freeze({ width: 15, height: 15 }),
  cell: Object.freeze({ width: 107, height: 50 }),
});

/** The physical keys' "text" is a single control character (BUTTON_T.GetCaptionForHardKey). */
const HARD_KEY_CAPTIONS = Object.freeze({
  StepUp: 0x01, StepDown: 0x02, Wind: 0x03, Rewind: 0x04, Play: 0x05, Stop: 0x06,
  Back: 0x07, StandBy: 0x08, Up: 0x09, Down: 0x0a, Right: 0x0b, Left: 0x0c,
  Green: 0x0d, Yellow: 0x0e, Blue: 0x0f, Red: 0x10, Ok: 0x11,
  WheelRight: 0x15, WheelLeft: 0x16, WheelRightFast: 0x17, WheelLeftFast: 0x18,
});

/** The order in which B&O's serializer writes events (short, hold, long); "release" last. */
const EVENT_ORDER = Object.freeze([
  ['short', IR_EVENT.SHORT],
  ['hold', IR_EVENT.CONTINUOUS],
  ['long', IR_EVENT.LONG],
  ['release', IR_EVENT.RELEASE],
]);

/** SoftButton.imagePosition -> bit in the record's type (BUTTON_T.ParseImagePosition). */
const IMAGE_POSITION_BITS = Object.freeze({
  only: 0,
  left: TYPE.IMAGE_LEFT_OF_TEXT,
  right: TYPE.IMAGE_RIGHT_OF_TEXT,
});

const ANIMATION_DEFAULT = 5;
/** The leave type for a long press sits 9 bits above the normal one (TYPE.LEAVE_LONG_MASK). */
const LEAVE_LONG_SHIFT = 9;
/** The soft keys' row (below the grid) and the place of the "Digits" key, as in B&O's XML. */
const SOFT_KEY_ROW = 5;
const DIGITS_KEY_RECT = Object.freeze({ left: 0, top: 127, width: 213, height: 25 });
const DIGITS_TEXT = 'Digits';
/** Record kinds that are also shared with the base file's records (see Builder.share). */
const BASE_SHARED_KINDS = new Set(['key']);
/** The fixed scene key (BUTTON_T.IDS). */
const FIXED_SCENE_ID = 3;
/** The fixed record holding the configuration date (BUTTON_T.IDS.BUTTON_SETUP_PAGE_INFO_DATE_ID). */
const CONFIGURATION_DATE_ID = 78;

/**
 * The date as B&O's tool writes it (dd/mm/yyyy, like the default text "01/01/2008").
 * @param {Date} [date]
 */
export function configurationDateText(date = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** The fixed record for fast zone switching; the serializer puts it on every scene. */
const FIXED_FAST_ZONE_ID = 5;
/** The soft keys' columns (nColumnFinal): 0 Digits ("+"), 1 Back ("↺"), 2 Scene ("⌓"). */
const SOFT_KEY_COLUMN = Object.freeze({ digits: 0, back: 1, scene: 2 });
const UPBACK_TEXT = 'UPBack';
const SCENE_TEXT = 'Scene';
/** The texts on the scene's button to the zone list (GlobalKeySpecification "SceneDefault\Zone"). */
const ZONE_LINK_TEXT = 'Zone...';
const ZONE_LINK_MENU_TEXT = 'Zone';
/** The scene key's place when the XML gives no nX/nY (BUTTON_T.PerformAdditionalAdjustments). */
const SCENE_KEY_RECT = Object.freeze({ left: 640, top: 120 });
const SCENE_RECT = Object.freeze({ left: 426, top: 127, width: 213, height: 25 });
const ANIMATION_ZONE = 6;
const NAV_LEFT_TEXT = '<-';
const NAV_RIGHT_TEXT = '->';
/** Long-press time that B&O uses on the "Back" key in the standard configuration. */
const LONG_PRESS_TIMEOUT_MS = 1500;

/**
 * Beo6 ("T9"): the screen grid as B&O's tool uses it (screen type "6x3",
 * Common\ScreenPositions.AddBeo5CoordonatesToScreenPosition6X3_T9): the units are
 * screen pixels (320×240, landscape), four rows of three cells of 98×44 pixels with
 * left edge at x = 6, 111 and 216 and top at y = 30, 79, 128 and 177. Above the
 * grid is the title line (the menu text 240×28 at x = 40, y = 1; the paging buttons
 * 90×35 in the corners), below it the soft keys as fields on the screen: row 5,
 * 98×14 pixels at y = 226 (AddLastRow_T9).
 */
export const SCREEN_GRID_BEO6 = Object.freeze({
  rows: 4,
  columns: 3,
  cellWidth: 98,
  cellHeight: 44,
  columnLeft: Object.freeze([6, 111, 216]),
  rowTop: Object.freeze([30, 79, 128, 177]),
  softKeyTop: 226,
  softKeyHeight: 14,
  screenWidth: 320,
  screenHeight: 240,
});

/**
 * The largest image per button cell on Beo6, in screen orientation (landscape): a
 * whole cell, 98×44 pixels. B&O's tool stores the image rotated
 * (BitmapUtilities.RotateImage: 270° followed by Rotate180FlipX, i.e. mirrored in
 * the diagonal): pixel (x, y) in the design's image becomes pixel (y, x) in the stored
 * BMP, which is thus 44 wide and 98 high. Whether the firmware clips a larger image is
 * not known; as on Beo5, a larger image is therefore an error.
 */
export const IMAGE_SLOTS_BEO6 = Object.freeze({
  cell: Object.freeze({ width: 98, height: 44 }),
});

/**
 * What differs between Beo5 and Beo6 in compilation. The Beo6 values are
 * read from B&O's T9 code (BUTTON_T_T9, ScreenPositions) and confirmed byte for
 * byte against B&O's T9 serializer (web/tests/cfg/make-ref.mjs, refcompare.test.mjs).
 */
const PROFILES = Object.freeze({
  beo5: Object.freeze({
    model: 'beo5',
    t9: false,
    cellRect: (row, column) => ({
      left: Math.floor((SCREEN_GRID.screenWidth * (column - 1)) / 3),
      top: SCREEN_GRID.firstRowTop + SCREEN_GRID.cellHeight * (row - 1),
      width: SCREEN_GRID.cellWidth,
      height: SCREEN_GRID.cellHeight,
    }),
    navLeft: Object.freeze({ left: 0, top: 0, width: 212, height: 21 }),
    navRight: Object.freeze({ left: 426, top: 0, width: 212, height: 21 }),
    digitsRect: DIGITS_KEY_RECT,
    backRect: Object.freeze({}),
    sceneRect: SCENE_RECT,
    sceneKeyRect: SCENE_KEY_RECT,
    // The soft keys have no icons in the Beo5 files (the rule engine's icons are for Beo6).
    softImages: null,
    softTypeExtra: 0,
    backTypeExtra: 0,
    imageCell: IMAGE_SLOTS.cell,
    glyphsFrom: 0x101,
  }),
  beo6: Object.freeze({
    model: 'beo6',
    t9: true,
    cellRect: (row, column) => ({
      left: SCREEN_GRID_BEO6.columnLeft[column - 1],
      top: SCREEN_GRID_BEO6.rowTop[row - 1],
      width: SCREEN_GRID_BEO6.cellWidth,
      height: SCREEN_GRID_BEO6.cellHeight,
    }),
    // BUTTON_T_T9.SetNavLeft/SetNavRight.
    navLeft: Object.freeze({ left: 0, top: 0, width: 90, height: 35 }),
    navRight: Object.freeze({ left: 243, top: 0, width: 90, height: 35 }),
    digitsRect: Object.freeze({ left: 6, top: 226, width: 98, height: 14 }),
    backRect: Object.freeze({ left: 111, top: 226, width: 98, height: 14 }),
    sceneRect: Object.freeze({ left: 216, top: 226, width: 98, height: 14 }),
    sceneKeyRect: Object.freeze({ left: 216, top: 226, width: 98, height: 14 }),
    // The icons B&O's rule engine puts on the soft keys and the scene (ApplyRules.
    // AddImagesForSoftKeys: "ImageUpBack", "ImageDigits", "ImageScene" =
    // Images\UpBackT9.bmp etc.). They are already in the base file as images 13-15.
    softImages: Object.freeze({ back: 13, digits: 14, scene: 15 }),
    // BUTTON_T_T9.SetDisplayableMaskForSoftKey: all soft keys are DISPLAYABLE;
    // PerformAdditionalAdjustmentsForUpBack: "Back" also gets BACK_BTN.
    softTypeExtra: TYPE.DISPLAYABLE,
    backTypeExtra: TYPE.BACK_BTN,
    imageCell: IMAGE_SLOTS_BEO6.cell,
    // The base file has all glyphs U+007F-U+03FF; the firmware itself has those below.
    glyphsFrom: 0x400,
  }),
});

const cellKey = (p) => `${p.page}:${p.row}:${p.column}`;

function validPosition(p) {
  return !!p && Number.isInteger(p.page) && p.page >= 1 && p.page <= 0xffff
    && Number.isInteger(p.row) && p.row >= 1 && p.row <= SCREEN_GRID.rows
    && Number.isInteger(p.column) && p.column >= 1 && p.column <= SCREEN_GRID.columns;
}

/**
 * Places screen buttons. Buttons with a valid, free `position` keep it;
 * the rest go into the first free cell in reading order (left to right, top
 * to bottom, page by page) - the same order B&O's tool uses for channel lists.
 *
 * @param {import('../design/model.js').SoftButton[]} buttons
 * @returns {{positions: {page:number,row:number,column:number}[], moved: {index:number, reason:string}[]}}
 *          `positions[i]` belongs to `buttons[i]` (1-based, as in the model).
 */
export function layoutButtons(buttons) {
  const positions = new Array(buttons.length).fill(null);
  const moved = [];
  const taken = new Set();
  buttons.forEach((b, i) => {
    const p = b && b.position;
    if (p === undefined || p === null) return;
    if (!validPosition(p)) {
      moved.push({ index: i, reason: t('the position (page {page}, row {row}, column {column}) does not exist; the screen has {rows} rows and {columns} columns per page', { page: p.page, row: p.row, column: p.column, rows: SCREEN_GRID.rows, columns: SCREEN_GRID.columns }) });
      return;
    }
    if (taken.has(cellKey(p))) {
      moved.push({ index: i, reason: t('the position (page {page}, row {row}, column {column}) is already used by another button', { page: p.page, row: p.row, column: p.column }) });
      return;
    }
    taken.add(cellKey(p));
    positions[i] = { page: p.page, row: p.row, column: p.column };
  });
  const next = { page: 1, row: 1, column: 1 };
  const advance = () => {
    next.column += 1;
    if (next.column > SCREEN_GRID.columns) {
      next.column = 1;
      next.row += 1;
      if (next.row > SCREEN_GRID.rows) {
        next.row = 1;
        next.page += 1;
      }
    }
  };
  for (let i = 0; i < buttons.length; i += 1) {
    if (positions[i]) continue;
    while (taken.has(cellKey(next))) advance();
    positions[i] = { ...next };
    taken.add(cellKey(next));
  }
  return { positions, moved };
}

/**
 * Places sources in a zone like B&O's rule engine (ApplyRules,
 * GetNextPreferedPositionSourceSelection): top to bottom in a preferred
 * column, then the neighbouring columns, then the next page. Video sources start in
 * the left column, audio sources in the right and others in the middle, as in B&O's products.
 *
 * @param {import('../design/model.js').Source[]} sources
 * @returns {{page:number,row:number,column:number}[]}
 */
export function layoutSources(sources) {
  const taken = new Set();
  return sources.map((source) => {
    const preferred = source && source.kind === 'audio' ? 3 : source && source.kind === 'video' ? 1 : 2;
    const alternatives = () => (preferred === 1 ? [2, 3] : preferred === 2 ? [3, 1] : [2, 1]);
    const p = { page: 1, row: 1, column: preferred };
    let alt = alternatives();
    while (taken.has(cellKey(p))) {
      p.row += 1;
      if (p.row > SCREEN_GRID.rows) {
        if (alt.length > 0) {
          p.column = alt.shift();
          p.row = 1;
        } else {
          p.page += 1;
          p.row = 1;
          p.column = preferred;
          alt = alternatives();
        }
      }
    }
    taken.add(cellKey(p));
    return { ...p };
  });
}

/**
 * Places zones like B&O's rule engine (GetNextPreferedPositionZones): the first zone
 * bottom left, then rightwards and upwards, 12 per page.
 * @param {number} count
 * @returns {{page:number,row:number,column:number}[]}
 */
export function layoutZones(count) {
  const perPage = SCREEN_GRID.rows * SCREEN_GRID.columns;
  return Array.from({ length: count }, (_, k) => {
    const idx = k % perPage;
    return {
      page: Math.floor(k / perPage) + 1,
      row: SCREEN_GRID.rows - Math.floor(idx / SCREEN_GRID.columns),
      column: (idx % SCREEN_GRID.columns) + 1,
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseColor(color) {
  if (color === undefined || color === null || color === '') return 0xffffff;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color).trim());
  if (!m) return null;
  const [r, g, b] = [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  return (b << 16) | (g << 8) | r;
}

/** Text as it must appear in the file: "…" becomes "..." (as B&O does), control characters are removed. */
function cleanText(text) {
  let out = '';
  for (const ch of String(text ?? '').replaceAll('…', '...')) {
    if (ch.codePointAt(0) >= 0x20) out += ch;
  }
  return out;
}

function codeKey(code) {
  const lists = (code.lists || []).map((l) => `${l.word}/${l.kind}/${Array.from(l.bytes).join('.')}`).join(';');
  return `${code.protocol}|${code.flags}|${code.words.join(',')}|${lists}`;
}

function isArabic(c) {
  return (c >= 0x0600 && c <= 0x06ff) || (c >= 0x0750 && c <= 0x077f) || (c >= 0xfb50 && c <= 0xfeff);
}

// ---------------------------------------------------------------------------
// Compilation
// ---------------------------------------------------------------------------

class Builder {
  constructor(tables, options, warnings, issues, profile = PROFILES.beo5) {
    this.t = tables;
    this.p = profile;
    // Beo6: records made without their own XML element at B&O (paging buttons and page
    // records); they get no adjustment (see applyT9Rules).
    this.generated = new Set();
    this.options = options;
    this.warnings = warnings;
    this.issues = issues;
    this.stringIndex = new Map();
    tables.strings.forEach((s, i) => {
      if (!this.stringIndex.has(s)) this.stringIndex.set(s, i);
    });
    this.codeIndex = new Map();
    tables.codes.forEach((c, i) => {
      const key = codeKey(c);
      if (!this.codeIndex.has(key)) this.codeIndex.set(key, i);
    });
    this.imageIndex = new Map();
    this.newChars = new Set();
    this.shared = new Map();
    // The current zone's scene record (0 outside the zones). The serializer gives all records
    // under a zone the zone's scene id (BUTTON_T.SceneButtonId) and compares it when it
    // looks for identical records; so it is part of the key in share().
    this.sceneId = 0;
    // The scene's "Zone..." button points at the user's root, which only exists at the end.
    this.zoneLinks = [];
    // The base file's physical keys, looked up by content (first record wins).
    this.baseKeys = new Map();
    tables.buttons.forEach((b, i) => {
      if ((b.type & TYPE.HARD_KEY) === 0) return;
      // The Beo6 records' id field is excluded (it is the record's number, not its content).
      const key = JSON.stringify(Object.entries(b).filter(([k]) => k !== 'id').sort(([x], [y]) => (x < y ? -1 : 1)));
      if (!this.baseKeys.has(key)) this.baseKeys.set(key, i);
    });
  }

  /** An empty record with B&O's default values; on Beo6 with the container fields (button, no actions). */
  newRecord() {
    if (!this.p.t9) return emptyButton();
    return {
      ...emptyButton(),
      containerClass: 0,
      subclass: 0,
      dynamic: 0,
      actions: [],
      opened: { left: 0, top: 0, width: 320, height: 240 },
    };
  }

  /** The soft key's icon (Beo6 only). */
  softImage(kind) {
    return this.p.softImages ? [this.p.softImages[kind]] : [];
  }

  /**
   * Identical records are shared, as at B&O (CONTAINER_T.ASimilarButtonExists): when an
   * element in the design yields exactly the same record as an earlier one - same text,
   * place, page, colour, image, codes and children - the first record's id is reused
   * instead of making a new one. This happens especially for physical keys repeated
   * on several screens, and for identical buttons in several sources.
   *
   * The comparison happens before splitting into pages (as at B&O). The base file's
   * records are shared with the design's only for physical keys (see below).
   *
   * @param {string} kind
   * @param {Object} record       the record without children
   * @param {{id:number, page:number, global:boolean}[]} children
   * @param {() => number} create  creates the record and returns its id
   */
  share(kind, record, children, create) {
    const key = JSON.stringify([kind, this.sceneId, Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)), children.map((c) => [c.id, c.page, c.global])]);
    let id = this.shared.get(key);
    // The base file's records have a different scene id from the design's zones, so sharing
    // with them can only happen outside a zone with a scene (e.g. with options.softKeys = false).
    if (id === undefined && BASE_SHARED_KINDS.has(kind) && this.sceneId === 0) {
      // Physical keys are also shared with the base file's records: B&O compares with all
      // records that already exist (CONTAINER_T.ASimilarButtonExists), and a
      // Standby key identical to one in the standard configuration uses that record
      // (seen in the keytest reference). Soft keys are not shared with the base file's (seen
      // in the digitstest reference: the digit page's inner keys are new records, even though
      // the base file has records with the same content).
      const wanted = JSON.stringify(Object.entries({ ...record, children: children.map((c) => c.id) }).sort(([a], [b]) => (a < b ? -1 : 1)));
      const found = this.baseKeys.get(wanted);
      if (found !== undefined) {
        id = found;
        this.shared.set(key, id);
      }
    }
    if (id === undefined) {
      id = create();
      this.shared.set(key, id);
    }
    return id;
  }

  /** Texts are shared: the same text gets the same index (like STRING_T.AddString). */
  string(text) {
    let idx = this.stringIndex.get(text);
    if (idx === undefined) {
      idx = this.t.strings.length;
      this.t.strings.push(text);
      this.stringIndex.set(text, idx);
      for (let i = 0; i < text.length; i += 1) this.newChars.add(text.charCodeAt(i));
    }
    return idx;
  }

  /** Identical codes are shared (like Beo5Config.AddIrCode; here also for codes with lists). */
  code(record) {
    const key = codeKey(record);
    let idx = this.codeIndex.get(key);
    if (idx === undefined) {
      idx = this.t.codes.length;
      this.t.codes.push(record);
      this.codeIndex.set(key, idx);
    }
    return idx;
  }

  button(record) {
    this.t.buttons.push(record);
    if (this.p.t9) record.id = this.t.buttons.length - 1;
    return this.t.buttons.length - 1;
  }

  /**
   * Converts events into a button's code list.
   * @returns {{ir: {event:number, code:number}[], panelOff: boolean, hasShort: boolean, hasLong: boolean}}
   */
  events(events, where, dry = false) {
    const ir = [];
    let panelOff = false;
    const known = new Set(EVENT_ORDER.map(([name]) => name));
    for (const name of Object.keys(events || {})) {
      if (!known.has(name)) this.issues.push(t('{where}: unknown event "{name}".', { where, name }));
    }
    for (const [name, event] of EVENT_ORDER) {
      const list = events && events[name];
      if (list === undefined || list === null) continue;
      if (!Array.isArray(list)) {
        this.issues.push(t('{where}: the event "{name}" must be a list of codes.', { where, name }));
        continue;
      }
      list.forEach((code, i) => {
        try {
          const encoded = encodeIrCode(code, { beoTable: this.options.beoTable });
          // `dry`: check only; the code is not added to the table.
          if (!dry) ir.push({ event, code: this.code(encoded) });
          if (sendsPanelOff(code)) panelOff = true;
        } catch (e) {
          this.issues.push(code && code.label
            ? t('{where}, code {n} ("{label}"): {message}', { where, n: i + 1, label: code.label, message: e.message })
            : t('{where}, code {n}: {message}', { where, n: i + 1, message: e.message }));
        }
      });
    }
    const count = (name) => (events && Array.isArray(events[name]) ? events[name].length : 0);
    if (count('release') > 0 && !this.releaseWarned) {
      this.releaseWarned = true;
      this.warnings.push(t('The "release" event (type 3) is not used by B&O\'s own tool; whether the firmware sends the codes has not been tested.'));
    }
    return { ir, panelOff, hasShort: count('short') > 0, hasLong: count('long') > 0 };
  }

  /** Common fields for a record that sends codes. */
  applyEvents(record, ev) {
    record.ir = ev.ir;
    if (ev.panelOff) record.type |= TYPE.SENDS_PANEL_OFF;
    if (ev.hasShort && ev.hasLong) {
      // GUESS: like the "Back" key in B&O's standard configuration, which has both short and
      // long press: the short press runs on release, the long press after 1500 ms.
      record.actionOnKeyRelease = 1;
      record.longPressTimeout = LONG_PRESS_TIMEOUT_MS;
    }
  }

  imageList(imageId, where) {
    if (imageId === undefined || imageId === null || imageId === '') return [];
    const idx = this.imageIndex.get(imageId);
    if (idx === undefined) {
      this.issues.push(t('{where}: the image "{id}" does not exist in the design.', { where, id: imageId }));
      return [];
    }
    return idx < 0 ? [] : [idx];
  }

  /**
   * Finishes a record with children and adds it to the table.
   *
   * If the children span more than one page, then as at B&O
   * (BUTTON_T.CalculateForMultiPage) one page record is made per page with two paging buttons
   * ("<-" and "->"); the record itself gets the pages as children and jumps to the first page.
   * Physical keys and fixed soft keys ("global" children) are repeated on every page.
   *
   * @param {Object} record   the record without children and without zone/source bits
   * THE SCENE. Under a zone with a scene (this.sceneId) the serializer adds the zone's scene
   * as a soft key on every screen with children: last on a single-page screen, on a
   * multi-page screen after the page's own buttons and before the global keys
   * (BUTTON_T.ParseButtonRecursively and CalculateForMultiPage), and on a multi-page
   * zone also on the wrapper itself (SetSceneId). Seen in the references.
   *
   * @param {('zones'|'zone'|'source'|'item')} kind
   * @param {{id:number, page:number, global:boolean}[]} children
   * @param {boolean} [withScene]  false for the digit page, where the serializer swaps the scene for record 3
   * @returns {number} the record's id
   */
  finish(record, kind, children, withScene = true) {
    const pages = [...new Set(children.filter((c) => !c.global).map((c) => c.page))].sort((a, b) => a - b);
    const kindBits = kind === 'zone' ? TYPE.IS_ZONE : kind === 'source' ? TYPE.IS_SOURCE : kind === 'zones' ? TYPE.IS_ZONES : 0;
    const scene = withScene && this.sceneId > 0 && children.length > 0 ? [this.sceneId] : [];
    record.pagesNumber = pages.length;
    if (pages.length <= 1) {
      record.children = [...children.map((c) => c.id), ...scene];
      record.type = (record.type | kindBits) >>> 0;
      return this.button(record);
    }
    if (kind === 'zones') {
      record.row = 4;
      record.column = 0;
    }
    const globals = children.filter((c) => c.global).map((c) => c.id);
    const pageIds = [];
    const navs = [];
    for (const page of pages) {
      const nav = (isRight) => {
        const b = this.newRecord();
        Object.assign(b, isRight ? this.p.navRight : this.p.navLeft);
        b.column = isRight ? 2 : 0;
        b.pagesNumber = pages.length;
        b.currentPage = page;
        b.caption = this.string(isRight ? NAV_RIGHT_TEXT : NAV_LEFT_TEXT);
        b.menuCaption = record.caption;
        b.type = (TYPE.DISPLAYABLE | TYPE.OVERWRITE_STACK_TOP | TYPE.UNHIDEABLE | TYPE.LEAVE_ABSOLUTE
          | (isRight ? TYPE.NAV_RIGHT : TYPE.NAV_LEFT)) >>> 0;
        b.animationType = isRight ? 2 : 3;
        return b;
      };
      const left = nav(false);
      const right = nav(true);
      const leftId = this.button(left);
      const rightId = this.button(right);
      this.generated.add(leftId).add(rightId);
      const pageRecord = {
        ...this.newRecord(),
        left: record.left, top: record.top, width: record.width, height: record.height,
        row: record.row, column: record.column,
        caption: record.caption, menuCaption: record.menuCaption, captionColor: emptyButton().captionColor,
        images: record.images.slice(),
        irPowerMode: record.irPowerMode,
        animationType: record.animationType,
        pagesNumber: pages.length,
        currentPage: page,
        // The page record inherits the type; only sources keep their source bit (AddPageButton).
        type: (record.type | (kind === 'source' ? TYPE.IS_SOURCE : 0)) >>> 0,
        children: [leftId, rightId, ...children.filter((c) => !c.global && c.page === page).map((c) => c.id), ...scene, ...globals],
      };
      pageIds.push(this.button(pageRecord));
      this.generated.add(pageIds[pageIds.length - 1]);
      navs.push({ left, right });
    }
    // The paging buttons are linked in a ring (BUTTON_T.LinkPages).
    navs.forEach((n, i) => {
      n.left.leave = pageIds[(i + pages.length - 1) % pages.length];
      n.right.leave = pageIds[(i + 1) % pages.length];
    });
    record.children = kind === 'zone' ? [...pageIds, ...scene] : pageIds;
    record.leave = pageIds[0];
    record.type = ((record.type & ~TYPE.LEAVE_MASK) | TYPE.LEAVE_ABSOLUTE | kindBits) >>> 0;
    return this.button(record);
  }

  /**
   * A screen button (source_item) with an optional submenu. Returns the record's id.
   * `keys` are the source's effective physical keys (see keyEntries); they are repeated in a
   * submenu so that they apply there too.
   */
  softButton(button, position, where, depth, keys = []) {
    const label = cleanText(button.label);
    const color = parseColor(button.color);
    if (color === null) this.issues.push(t('{where}: the colour "{color}" is not in the form #rrggbb.', { where, color: button.color }));
    const record = {
      ...this.newRecord(),
      ...this.p.cellRect(position.row, position.column),
      row: position.row,
      column: position.column - 1,
      caption: this.string(label),
      menuCaption: this.string(label),
      captionColor: color ?? 0xffffff,
      images: this.imageList(button.imageId, where),
      currentPage: position.page,
      animationType: ANIMATION_DEFAULT,
      type: TYPE.HOOVER | TYPE.DISPLAYABLE,
    };
    if (label === '' && record.images.length === 0) this.warnings.push(t('{where}: the button has neither text nor image.', { where }));
    // The image's place relative to the text (nImagePosition in B&O's XML: 1 = left
    // of the text, 2 = right; omitted = image only). As at B&O, the bits are set
    // only when the button actually has an image. The text is in the record in all cases.
    const imagePosition = button.imagePosition ?? 'only';
    if (!Object.hasOwn(IMAGE_POSITION_BITS, imagePosition)) {
      this.issues.push(t('{where}: unknown image position "{position}" (expected only, left or right).', { where, position: imagePosition }));
    } else if (record.images.length > 0) {
      record.type |= IMAGE_POSITION_BITS[imagePosition];
      if (imagePosition !== 'only' && label === '') {
        this.warnings.push(t('{where}: the image is set to sit beside the text, but the button has no text.', { where }));
      }
    }
    this.applyEvents(record, this.events(button.events, where));
    const kids = Array.isArray(button.children) ? button.children : [];
    if (kids.length === 0) {
      // stLeave="Rel 1": stay on the page. Yields type ABSOLUTE with target 0, as in B&O's files.
      record.type |= TYPE.LEAVE_ABSOLUTE;
      return this.share('item', record, [], () => this.button(record));
    }
    if (depth >= 1) {
      this.issues.push(t('{where}: submenus can be at most one level deep.', { where }));
      return this.button(record);
    }
    const children = this.softButtons(kids, where, depth + 1);
    // The source's keys are repeated in the submenu (see the rationale at keyEntries).
    if (this.options.repeatKeysInSubmenus !== false) {
      for (const key of keys) children.push({ id: this.hardKey(key), page: 0, global: true });
    }
    if (this.softKeysOn) children.push({ id: this.upBack(), page: 0, global: true });
    return this.share('menu', record, children, () => this.finish(record, 'item', children));
  }

  get softKeysOn() {
    return this.options.softKeys !== false;
  }

  /**
   * The "Back" soft key (↺) on a source or submenu: <hardKey stName="…\UPBack"
   * stCaption="UPBack" nRowFinal="5" nColumnFinal="1" stButtonType="softKey"
   * stLeave="Back 2">, as on B&O's own submenus (e.g. …\CD\Track\UPBack, …\TV\Text\UPBack).
   * The firmware does not fall back on the fixed record 2 (seen on a real Beo5 2026-12-06),
   * so every screen needs its own. Identical records are shared (one per scene id).
   */
  upBack() {
    const caption = this.string(UPBACK_TEXT);
    const record = {
      ...this.newRecord(),
      ...this.p.backRect,
      row: SOFT_KEY_ROW,
      column: SOFT_KEY_COLUMN.back,
      caption,
      menuCaption: caption,
      leave: 1, // "Back 2" is stored as 1
      currentPage: 1,
      images: this.softImage('back'),
      animationType: ANIMATION_DEFAULT,
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_BACK | this.p.softTypeExtra | this.p.backTypeExtra) >>> 0,
    };
    return this.share('softkey', record, [], () => this.button(record));
  }

  /**
   * The source's "Back": an absolute jump to the source's own zone, stLeave="ABSD <zone> <zone>",
   * which B&O puts on sources inside a source (AV and PandP; ApplyRules around lines 1190, 1330
   * and 1583; e.g. …\TV\Av\RADIO\UPBack = records 251 and 342 in the base file). "Back 2" does
   * not work on a source screen on a real Beo5 (2026-12-06): selecting a source apparently
   * resets the screen stack. The serializer writes leave = leave2 = the zone's record (with
   * several pages the wrapper) and type HOOVER | SOFT_KEY | LEAVE_ABSD. The record is shared
   * by the zone's sources and their pages; the formula names the zone, so each zone has its
   * own. It is created where the first source uses it, and the target is set in zone() once
   * the zone's record exists (seen in the modeltest and pagetest references).
   */
  sourceBack() {
    if (this.zoneBack) return this.zoneBack.id;
    const caption = this.string(UPBACK_TEXT);
    const record = {
      ...this.newRecord(),
      ...this.p.backRect,
      row: SOFT_KEY_ROW,
      column: SOFT_KEY_COLUMN.back,
      caption,
      menuCaption: caption,
      currentPage: 1,
      images: this.softImage('back'),
      animationType: ANIMATION_DEFAULT,
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_ABSD | this.p.softTypeExtra | this.p.backTypeExtra) >>> 0,
    };
    this.zoneBack = { id: this.button(record), record };
    return this.zoneBack.id;
  }

  /**
   * The zone's own "Back": stLeave="LAST source" (GlobalKeySpecification "UPBackForZone",
   * which ZoneBL.AddZone puts on every new zone; in ConfigurationDefault.xml zones\Standard\UPBack).
   * The serializer sets SETUP_ONLY_BACK on the zone's first UPBack child AFTER looking
   * for identical records, so a zone's UPBack is never shared with an earlier zone's
   * (seen in the modeltest reference: the zones "Stue" and "Køkken" each have their own).
   */
  zoneUpBack() {
    const caption = this.string(UPBACK_TEXT);
    return this.button({
      ...this.newRecord(),
      ...this.p.backRect,
      row: SOFT_KEY_ROW,
      column: SOFT_KEY_COLUMN.back,
      caption,
      menuCaption: caption,
      leave: TYPE.IS_SOURCE, // LAST source
      currentPage: 1,
      images: this.softImage('back'),
      animationType: ANIMATION_DEFAULT,
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_LAST | TYPE.SETUP_ONLY_BACK | this.p.softTypeExtra | this.p.backTypeExtra) >>> 0,
    });
  }

  /**
   * The zone's scene (the ⌓ soft key), as B&O's tool makes it for a new zone
   * (GlobalKeySpecification "SceneDefault"): the "Zone..." button to the zone list
   * (stLeave="Abs zones"), fast zone switching (fixed record 5) and the scene key itself with
   * stLeave="Back 2", which closes the scene again. The scene's records have scene id 0, so all
   * zones' scenes are identical and shared (seen in the modeltest reference), except that the scene
   * takes the zone's page as its own (<scene> has no nPage; seen in the pagetest reference).
   * @param {number} page  the zone's page in the zone list
   * @returns {number} the scene's record id
   */
  scene(page) {
    const saved = this.sceneId;
    this.sceneId = 0;
    const zoneCaption = this.string(ZONE_LINK_TEXT);
    const link = {
      ...this.newRecord(),
      ...this.p.cellRect(4, 3),
      row: 4,
      column: 2,
      caption: zoneCaption,
      menuCaption: this.string(ZONE_LINK_MENU_TEXT),
      currentPage: 1,
      animationType: ANIMATION_DEFAULT,
      leave: 0, // set to the user's root at the end (see compileDesign)
      type: TYPE.HOOVER | TYPE.DISPLAYABLE | TYPE.LEAVE_ABSOLUTE,
    };
    const linkId = this.share('zonelink', link, [], () => {
      const id = this.button(link);
      this.zoneLinks.push(link);
      return id;
    });
    const keyRecord = {
      ...this.newRecord(),
      ...this.p.sceneKeyRect,
      row: SOFT_KEY_ROW,
      column: SOFT_KEY_COLUMN.scene,
      leave: 1, // "Back 2"
      currentPage: 1,
      images: this.softImage('scene'),
      animationType: ANIMATION_DEFAULT,
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.IS_SCENE | TYPE.LEAVE_BACK | this.p.softTypeExtra) >>> 0,
    };
    const keyId = this.share('softkey', keyRecord, [], () => this.button(keyRecord));
    const caption = this.string(SCENE_TEXT);
    const record = {
      ...this.newRecord(),
      ...this.p.sceneRect,
      row: SOFT_KEY_ROW,
      column: SOFT_KEY_COLUMN.scene,
      caption,
      menuCaption: caption,
      currentPage: page,
      images: this.softImage('scene'),
      animationType: ANIMATION_DEFAULT,
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.IS_SCENE | this.p.softTypeExtra) >>> 0,
    };
    const children = [linkId, keyId, FIXED_FAST_ZONE_ID].map((id) => ({ id, page: 1, global: false }));
    const id = this.share('scene', record, children, () => {
      record.pagesNumber = 1;
      record.children = children.map((c) => c.id);
      return this.button(record);
    });
    this.sceneId = saved;
    return id;
  }

  softButtons(buttons, where, depth, keys = []) {
    const { positions, moved } = layoutButtons(buttons);
    for (const m of moved) {
      const p = positions[m.index];
      this.warnings.push(t('{where} › button "{label}": {reason}. The button has been moved to page {page}, row {row}, column {column}.', {
        where, label: buttons[m.index].label ?? '', reason: m.reason, page: p.page, row: p.row, column: p.column,
      }));
    }
    return buttons.map((b, i) => ({
      id: this.softButton(b || {}, positions[i], t('{where} › button "{label}"', { where, label: (b && b.label) ?? '' }), depth, keys),
      page: positions[i].page,
      global: false,
    }));
  }

  /**
   * Prepares a table of physical keys (zone.hardKeys or source.hardKeys).
   * The codes are only encoded when a key is first used (and only once), so the
   * code table gets the same order as at B&O, and an error is reported in one place only.
   *
   * Where the keys go: on the source's record, on each of its page records and on each
   * submenu (and its page records). B&O's rule engine does the same
   * (ApplyRules.AddHardKeys walks recursively through all screens below and
   * puts the keys on each), and in B&O's own ConfigurationDefault.xml submenus
   * repeat their parent screen's keys unchanged (e.g. the screen
   * "BalanceLR" under Scene › SpeakerMode1.3: all 21). B&O's emulator only looks
   * on the shown screen and then in the default keys. Whether the firmware itself inherits
   * keys from the screen one came from has not been tested; if it does, the
   * repetition has no effect, since they are the same keys with the same codes.
   *
   * @returns {{name:string, events:Object, where:string, ev:(Object|null)}[]}
   */
  keyEntries(hardKeys, where) {
    const out = [];
    if (hardKeys === undefined || hardKeys === null) return out;
    if (typeof hardKeys !== 'object' || Array.isArray(hardKeys)) {
      this.issues.push(t('{where}: the keys (hardKeys) must be an object with key names.', { where }));
      return out;
    }
    for (const [name, events] of Object.entries(hardKeys)) {
      if (!Object.hasOwn(HARD_KEY_CAPTIONS, name)) {
        this.issues.push(t('{where}: unknown key "{name}".', { where, name }));
        continue;
      }
      out.push({ name, events, where: t('{where} › key {name}', { where, name }), ev: null });
    }
    return out;
  }

  /**
   * A physical key (hardKey) as a record. Identical keys on several screens share a record (see share).
   *
   * STANDBY. The Standby key gets stLeave="LAST zone" and stLeaveLong="LAST zone":
   * it leads back to the zone's screen, whatever codes it sends. That is how
   * it is at B&O: the default key (fixed record 10: leave type LAST with target
   * 0x800 = zone, for both short and long press), the keys the rule engine puts
   * on the zone (Commands\NavigationHardkeys.xml,
   * "DefaultKeysForSourceSelectionScreen": stLeave="LAST zone"
   * stLeaveLong="LAST zone") and all StandBy keys in B&O's product and
   * third-party files except 18, which have "Rel 1". Previously an overridden Standby got
   * "Rel 1" like the other keys, so the remote stayed in the source
   * after the device had been switched off.
   *
   * The SENDS_PANEL_OFF bit has nothing to do with this and is still set
   * only when a B&O command is PANEL_OFF, EXIT or STANDBY (see
   * sendsPanelOff in ir.js for what the firmware uses it for).
   */
  hardKey(key) {
    const { name } = key;
    if (!key.ev) key.ev = this.events(key.events, key.where);
    const caption = this.string(String.fromCharCode(HARD_KEY_CAPTIONS[name]));
    const record = {
      ...this.newRecord(),
      caption,
      menuCaption: caption,
      animationType: ANIMATION_DEFAULT,
      // stLeave="Rel 1" as on B&O's own keys.
      type: TYPE.HARD_KEY | TYPE.LEAVE_ABSOLUTE,
    };
    if (name === 'StandBy') {
      record.type = (TYPE.HARD_KEY | TYPE.LEAVE_LAST | (TYPE.LEAVE_LAST << LEAVE_LONG_SHIFT)) >>> 0;
      record.leave = TYPE.IS_ZONE;
      record.leaveLong = TYPE.IS_ZONE;
    }
    this.applyEvents(record, key.ev);
    return this.share('key', record, [], () => this.button(record));
  }

  /**
   * The source's own digit page as the "Digits" soft key (see digits.js for
   * background and convention). The records mimic what B&O's serializer writes
   * for <hardKey stName="…\Digits" stButtonType="softKey"> with children.
   *
   * @param {NonNullable<ReturnType<typeof findKeypad>>} keypad
   * @param {string} where
   * @param {ReturnType<Builder['keyEntries']>} keys  the source's effective keys; repeated on the digit page
   * @returns {number} the record's id
   */
  digitsKey(keypad, where, keys) {
    const pageWhere = t('{where} › the digit page', { where });
    const caption = this.string(DIGITS_TEXT);
    const children = keypad.items.map(({ button, position }) => ({
      // Depth 0: a submenu on the keypad's page is compiled as in the source (and shares a record with it).
      id: this.softButton(button, position, t('{where} › button "{label}"', { where: pageWhere, label: button.label ?? '' }), 0, keys),
      page: position.page,
      global: false,
    }));
    if (this.options.repeatKeysInSubmenus !== false) {
      for (const key of keys) children.push({ id: this.hardKey(key), page: 0, global: true });
    }
    // The two inner soft keys: "Digits" and "Back" both leave the digit page (stLeave="Back 2").
    // They have no text; the place (row 5, columns 0 and 1) says which key it is.
    // Beo6: with icon and placement, and "Back" with BACK_BTN (like the soft keys elsewhere).
    const inner = (column, rect, image, extra) => {
      const record = {
        ...this.newRecord(),
        ...rect,
        row: SOFT_KEY_ROW,
        column,
        leave: 1,
        currentPage: 1,
        images: this.softImage(image),
        animationType: ANIMATION_DEFAULT,
        type: (TYPE.HOOVER | TYPE.SOFT_KEY | TYPE.LEAVE_BACK | this.p.softTypeExtra | extra) >>> 0,
      };
      return this.share('softkey', record, [], () => this.button(record));
    };
    children.push({ id: inner(0, this.p.digitsRect, 'digits', 0), page: 0, global: true });
    children.push({ id: inner(1, this.p.t9 ? this.p.backRect : {}, 'back', this.p.backTypeExtra), page: 0, global: true });
    // The fixed scene key is added, as the serializer does (PerformAdditionalAdjustments).
    children.push({ id: FIXED_SCENE_ID, page: 0, global: true });
    const record = {
      ...this.newRecord(),
      ...this.p.digitsRect,
      row: SOFT_KEY_ROW,
      column: 0,
      caption,
      menuCaption: caption,
      currentPage: 1,
      images: this.softImage('digits'),
      animationType: ANIMATION_DEFAULT,
      // Without IS_DIGITS_PAGE: only the fixed record 1 gets that bit. B&O's own screens with
      // their own digit key (e.g. records 153 and 436 in the base file) do not have it either.
      type: (TYPE.HOOVER | TYPE.SOFT_KEY | this.p.softTypeExtra) >>> 0,
    };
    // The serializer adds the zone's scene and immediately swaps it for record 3 (see above).
    return this.share('digits', record, children, () => this.finish(record, 'item', children, false));
  }

  /**
   * @param {ReturnType<Builder['keyEntries']>} [zoneKeys]  the zone's keys; the source's own take precedence
   */
  source(source, position, where, zoneKeys = []) {
    const name = cleanText(source.name);
    if (name === '') this.issues.push(t('{where}: the source has no name.', { where }));
    const record = {
      ...this.newRecord(),
      ...this.p.cellRect(position.row, position.column),
      row: position.row,
      column: position.column - 1,
      caption: this.string(name),
      menuCaption: this.string(name),
      images: this.imageList(source.imageId, where),
      currentPage: position.page,
      animationType: ANIMATION_DEFAULT,
      type: TYPE.HOOVER | TYPE.DISPLAYABLE
        | (source.kind === 'video' ? TYPE.ENTER_VIDEO : source.kind === 'audio' ? TYPE.ENTER_AUDIO : 0),
    };
    if (source.kind !== 'video' && source.kind !== 'audio' && source.kind !== 'other' && source.kind !== 'andet') {
      this.issues.push(t('{where}: unknown source type "{kind}" (expected video, audio or other).', { where, kind: source.kind }));
    }
    // The codes sent when the source is selected (stIR on <source>): short press.
    const select = this.events({ short: source.select || [] }, t('{where} › selecting the source', { where }));
    record.ir = select.ir;
    if (select.panelOff) record.type |= TYPE.SENDS_PANEL_OFF;

    // Effective keys: the zone's, with the source's own on top. A key the source has itself
    // keeps the zone's place in the order; the source's other keys come last.
    const own = this.keyEntries(source.hardKeys, where);
    const keys = [
      ...zoneKeys.map((z) => own.find((k) => k.name === z.name) ?? z),
      ...own.filter((k) => !zoneKeys.some((z) => z.name === k.name)),
    ];
    const children = this.softButtons(Array.isArray(source.buttons) ? source.buttons : [], where, 0, keys);
    for (const key of keys) children.push({ id: this.hardKey(key), page: 0, global: true });
    // The source's own keypad (if it has one) is also put on the "Digits" soft key.
    const keypad = this.options.ownDigitPages !== false ? findKeypad(source, layoutButtons) : null;
    if (keypad) children.push({ id: this.digitsKey(keypad, where, keys), page: 0, global: true });
    // The "Back" soft key jumps from the source (and each of its pages) to the zone's screen
    // (see sourceBack). B&O's own sources do not have it; see analysis/02-config-format.md.
    if (this.softKeysOn) children.push({ id: this.sourceBack(), page: 0, global: true });
    return this.share('source', record, children, () => this.finish(record, 'source', children));
  }

  zone(zone, position, where) {
    const name = cleanText(zone.name);
    if (name === '') this.issues.push(t('{where}: the zone has no name.', { where }));
    // The text goes into the table before the children's texts, as at B&O (parent first).
    const caption = this.string(name);
    // The scene first and then the zone's own "Back", in the same order as the serializer
    // creates the records (the scene is read before the zone's other children).
    this.sceneId = this.softKeysOn ? this.scene(position.page) : 0;
    this.zoneBack = null;
    const upBack = this.softKeysOn ? [{ id: this.zoneUpBack(), page: 0, global: true }] : [];
    const sources = Array.isArray(zone.sources) ? zone.sources : [];
    if (sources.length === 0) this.warnings.push(t('{where}: the zone has no sources.', { where }));
    const places = layoutSources(sources);
    const zoneKeys = this.keyEntries(zone.hardKeys, where);
    const children = [...upBack, ...sources.map((s, i) => ({
      id: this.source(s || {}, places[i], t('{where} › source "{name}"', { where, name: (s && s.name) ?? '' }), zoneKeys),
      page: places[i].page,
      global: false,
    }))];
    // The zone's keys also apply on the zone's own screen (where the source is selected), so e.g.
    // the wheel controls the amplifier before a source is selected. B&O's tool does the
    // same: the rule engine puts keys directly on <zone>
    // (ApplyRules.SetDefaultHardKeysForSourceSelectionScreen, and ChangeHardKyes,
    // which calls AddHardKeys(xmlElementZone, …)), and the "Standard" zone in
    // ConfigurationDefault.xml itself has the wheel's four keys as children. The keys
    // are the same records as in the sources (identical records are shared). If the zone has several
    // pages of sources, they are repeated on every page (see finish).
    for (const key of zoneKeys) children.push({ id: this.hardKey(key), page: 0, global: true });
    const record = {
      ...this.newRecord(),
      ...this.p.cellRect(position.row, position.column),
      row: position.row,
      column: position.column - 1,
      caption,
      menuCaption: caption,
      currentPage: position.page,
      animationType: ANIMATION_ZONE,
      type: TYPE.HOOVER | TYPE.DISPLAYABLE,
    };
    const id = this.finish(record, 'zone', children);
    // The sources' "ABSD <zone> <zone>": both targets are the zone's record.
    if (this.zoneBack) {
      this.zoneBack.record.leave = id;
      this.zoneBack.record.leave2 = id;
    }
    this.zoneBack = null;
    this.sceneId = 0;
    return id;
  }
}

// ---------------------------------------------------------------------------
// Beo6 ("T9"): what B&O's T9 serializer does after the build itself
// ---------------------------------------------------------------------------

/** The fixed soft keys Digits (1), Back (2) and Scene (3); see applyT9Rules. */
const T9_DEFAULT_SOFT_KEYS = Object.freeze([1, 2, 3]);

/**
 * Does for the design's new records (from `from`) what B&O's T9 serializer does after
 * the build and the sharing of identical records:
 *
 * 1. FIXED SOFT KEYS (Beo5Config.CheckChildrenPlacement with Beo5Config_T9's
 *    AddDefaultDigits/AddDefaultUpBack/AddDefaultSceneButton): if a record with children
 *    has no child in the Digits place (row 5, column 0), the fixed record 1 is added;
 *    none in the Back place (row 5, column 1): record 2; none in the Scene place
 *    (row 5, column 2, and without pages, so a zone's <scene> does not count): record 3.
 *    On Beo5 the serializer does nothing here (the methods are empty). The wrapper (the XML
 *    element "root") is skipped. Seen in all the Beo6 references.
 * 2. ALIGNMENT (BUTTON_T_T9.SetAlignType, called for all containers in
 *    ParseDynamicData): physical keys unchanged (0); soft keys by column
 *    (0 = left, 2 = right, otherwise centre); other buttons likewise, but centre (0) if
 *    the button shows an image without text (image without placement bit). Records without
 *    their own XML element (paging buttons and page records) and the wrapper get 0.
 *    NOTE: B&O's tool looks up the page records' name in the global XmlParser, which
 *    the reference run (cfg_refrun.py) has not loaded; in the real tool the
 *    page records may therefore get alignment by their column. Page records are not shown as
 *    buttons, so this presumably has no effect.
 *
 * @param {Object[]} buttons
 * @param {number} from        first new record
 * @param {number} wrapperId   the wrapper (the XML element "root")
 * @param {Set<number>} generated  records without their own XML element
 */
function applyT9Rules(buttons, from, wrapperId, generated) {
  const at = (id, row, column) => buttons[id] && buttons[id].row === row && buttons[id].column === column;
  for (let i = from; i < buttons.length; i += 1) {
    const b = buttons[i];
    if (i !== wrapperId && b.children.length > 0) {
      const has = (column, scene = false) => b.children.some((c) => at(c, SOFT_KEY_ROW, column) && (!scene || buttons[c].pagesNumber === 0));
      const add = [];
      if (!has(SOFT_KEY_COLUMN.digits)) add.push(T9_DEFAULT_SOFT_KEYS[0]);
      if (!has(SOFT_KEY_COLUMN.back)) add.push(T9_DEFAULT_SOFT_KEYS[1]);
      if (!has(SOFT_KEY_COLUMN.scene, true)) add.push(T9_DEFAULT_SOFT_KEYS[2]);
      b.children = [...b.children, ...add];
    }
  }
  for (let i = from; i < buttons.length; i += 1) {
    const b = buttons[i];
    if ((b.type & TYPE.HARD_KEY) !== 0) continue;
    const byColumn = b.column === 0 ? 1 : b.column === 2 ? 2 : 0;
    if ((b.type & TYPE.SOFT_KEY) !== 0) b.alignType = byColumn;
    else if (i === wrapperId || generated.has(i)) b.alignType = 0;
    else if (b.images.length > 0 && (b.type & (TYPE.IMAGE_LEFT_OF_TEXT | TYPE.IMAGE_RIGHT_OF_TEXT)) === 0) b.alignType = 0;
    else b.alignType = byColumn;
  }
}

/**
 * Shifts references to the dynamic containers when the design's records push
 * them `delta` places forward. In B&O's serializer the dynamic containers get their
 * final id after the static ones (Beo5Config_T9.ParseDynamicData); in the base file they sit
 * at [oldStart, oldEnd) and are now moved to [oldStart + delta, oldEnd + delta).
 *
 * References occur in the record's id field (e.g. record 141, BUTTON_WIFI_ERROR_PAGE_OK, whose
 * id is a dynamic record's), in child lists, in leave/leaveLong (as at B&O only when
 * the leave type does not have bit 0x8000 or 0x1000000 set respectively, i.e. not LAST/ABSD/ABSS) and in
 * action parameters (e.g. NAV_TO_PAGE 0x0201). For the parameters this applies to all values in
 * the range; in the base file all such parameters are container ids (the others are
 * small numbers, characters and 65534/65535), and the references show that exactly these are shifted.
 */
function shiftDynamic(tables, records, oldStart, oldEnd, delta) {
  if (delta === 0) return;
  const moved = (v) => v >= oldStart && v < oldEnd;
  const shift = (v) => (moved(v) ? v + delta : v);
  for (const b of records) {
    b.id = shift(b.id);
    if (b.containerClass !== 0) continue;
    b.children = b.children.map(shift);
    if ((b.type & 0x8000) === 0) b.leave = shift(b.leave);
    if ((b.type & 0x1000000) === 0) b.leaveLong = shift(b.leaveLong);
  }
  for (const a of tables.actions) a.params = a.params.map(shift);
}

/** All image ids the design uses, in the order they are encountered. */
function usedImageIds(design) {
  const ids = [];
  const add = (id) => {
    if (id !== undefined && id !== null && id !== '' && !ids.includes(id)) ids.push(id);
  };
  const fromButtons = (buttons) => {
    for (const b of buttons || []) {
      if (!b) continue;
      add(b.imageId);
      fromButtons(b.children);
    }
  };
  for (const zone of design.zones) {
    for (const source of (zone && zone.sources) || []) {
      if (!source) continue;
      add(source.imageId);
      fromButtons(source.buttons);
    }
  }
  return ids;
}

/**
 * Compiles a design into a Beo5Cfg file.
 *
 * @param {import('../design/model.js').Design} design
 * @param {Uint8Array} baseBytes   the base file (see loadBase and web/data/README.md)
 * @param {Object} [options]
 * @param {(asset: import('../design/model.js').ImageAsset) => Promise<{width:number, height:number, rgba:(Uint8Array|Uint8ClampedArray)}>} [options.decodeImage]
 *        Decodes an image to RGBA. Only required if the design uses images.
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 *        B&O's address and command numbers. Only required if the design uses B&O codes.
 * @param {string} [options.configurationDate]
 *        The configuration date, which the remote reports and shows under Info
 *        (see configurationDateText). Omitted: the base file's "01/01/2008".
 * @param {boolean} [options.ownDigitPages]
 *        Default true: a source with its own keypad (screen buttons "0"-"9" without
 *        B&O codes) also gets it on the "Digits" soft key; see digits.js. false leaves it out.
 * @param {boolean} [options.repeatKeysInSubmenus]
 *        Default true: the source's physical keys are repeated in its submenus (see
 *        Builder.keyEntries). false puts them only on the source, as before.
 * @param {Record<number, {width:number, pixels:Uint8Array}>} [options.glyphs]
 *        Extra glyphs (character code -> width and greyscale pixels, width × 25 bytes) for
 *        characters above U+0100, which the firmware does not have itself.
 * @returns {Promise<{bytes: Uint8Array, warnings: string[], stats: {buttons:number, strings:number, images:number, codes:number, size:number}}>}
 * @throws {CompileError}
 */
export async function compileDesign(design, baseBytes, options = {}) {
  const warnings = [UNTESTED_WARNING];
  const issues = [];

  if (!design || typeof design !== 'object' || !Array.isArray(design.zones)) {
    throw new CompileError(t('The design is missing its list of zones.'));
  }
  const modelId = design.remote && design.remote.model ? design.remote.model : 'beo5';
  const profile = Object.hasOwn(PROFILES, modelId) ? PROFILES[modelId] : null;
  if (!profile) {
    throw new CompileError(t('Unknown remote model "{model}".', { model: design.remote.model }));
  }
  if (!(baseBytes instanceof Uint8Array)) {
    throw new CompileError(profile.t9
      ? t('The Beo6 base file is missing (base-beo6.js, see loadBase).')
      : t('The base file is missing (data/base-beo5.bin). See web/data/README.md.'));
  }

  let tables;
  try {
    tables = parseConfig(baseBytes, { allowBeo6: true });
  } catch (e) {
    if (e instanceof ConfigFormatError) throw new CompileError(t('The base file cannot be read: {message}', { message: e.message }));
    throw e;
  }
  if ((tables.model === 'beo6') !== profile.t9) {
    throw new CompileError(t('The base file is for a different remote than the design ({model}).', { model: profile.t9 ? 'Beo6' : 'Beo5' }));
  }

  // Beo6: the dynamic containers (the Wi-Fi screens' lists, text fields etc., which B&O's
  // serializer puts last, Beo5Config_T9.ParseDynamicData) are removed and appended again
  // after the design's records; references to them are shifted accordingly (see shiftDynamic).
  let dynamicTail = [];
  const oldStatic = profile.t9 ? tables.header.staticButtonsCount : tables.buttons.length;
  if (profile.t9) {
    if (tables.header.dynamicButtonsOffset !== oldStatic || oldStatic > tables.buttons.length) {
      throw new CompileError(t('The base file does not have the expected structure (the user\'s root record must be last in the button table).'));
    }
    dynamicTail = tables.buttons.splice(oldStatic);
  }

  // The user's root ("Zones") and its wrapper must be the last two (static) records.
  const rootId = tables.header.beo5StartButtonId;
  const count = tables.buttons.length;
  const oldRoot = tables.buttons[rootId];
  const oldWrapper = tables.buttons[rootId + 1];
  const shapeOk = rootId === count - 2 && oldRoot && oldWrapper
    && tables.header.startButtonId === rootId
    && (oldRoot.type & TYPE.DEST_MASK) === TYPE.IS_ZONES
    && oldWrapper.children.length === 1 && oldWrapper.children[0] === rootId
    && !tables.buttons.slice(0, rootId).some((b) => b.children.some((c) => c >= rootId && c < count));
  if (!shapeOk) {
    throw new CompileError(t('The base file does not have the expected structure (the user\'s root record must be last in the button table).'));
  }
  tables.buttons.length = rootId;

  const builder = new Builder(tables, options, warnings, issues, profile);

  // The configuration date: the fixed record 78 (Setup\Info\LastConfiguration) reads
  // "01/01/2008" in the base file. B&O's tool sets the text to today's date
  // (ApplyRules: DateTime.Today.ToShortDateString()), and the remote reports
  // exactly that text as the configuration date in the version info (code 9, offset 8)
  // and shows it in the setup menu under Info.
  if (typeof options.configurationDate === 'string' && options.configurationDate !== '') {
    const dateButton = tables.buttons[CONFIGURATION_DATE_ID];
    if (dateButton) dateButton.caption = builder.string(options.configurationDate.slice(0, 31));
  }

  // Images are decoded first, so the rest can be built without waiting.
  const imageIds = usedImageIds(design);
  for (const id of imageIds) {
    const asset = design.images && design.images[id];
    if (!asset) continue; // reported where the image is used
    const where = t('The image "{name}"', { name: asset.name ?? id });
    if (typeof options.decodeImage !== 'function') {
      issues.push(t('{where}: cannot be decoded because options.decodeImage is missing.', { where }));
      builder.imageIndex.set(id, -1);
      continue;
    }
    try {
      const decoded = await options.decodeImage(asset);
      const cell = profile.imageCell;
      if (profile.t9) {
        // Beo6: whether the firmware clips an oversized image is not known (no Beo6 has
        // been tested); as on Beo5, it is therefore an error.
        if (decoded.width > cell.width || decoded.height > cell.height) {
          throw new Error(t('is {width}×{height} pixels, larger than a button ({cellWidth}×{cellHeight} pixels on the Beo6 screen); whether the Beo6 crops the image or draws it across the neighbouring fields is not known', {
            width: decoded.width, height: decoded.height, cellWidth: cell.width, cellHeight: cell.height,
          }));
        }
        // B&O's tool stores Beo6 images rotated (mirrored in the diagonal, see
        // IMAGE_SLOTS_BEO6), via GDI+, which writes biSizeImage = 0 in 24-bit files.
        const bmp = encodeBmp(transposeImage(decoded), { gdiplus: true });
        tables.images.push({ type: 0, width: bmp.width, height: bmp.height, data: bmp.data });
        builder.imageIndex.set(id, tables.images.length - 1);
        continue;
      }
      // EXPERIMENT (options.experimentalBmp4): 4-bit BMP for images with at most 16
      // colours. Untested on a real remote; see bmp.js.
      const bmp = encodeBmp(decoded, { bits4: typeof options.experimentalBmp4 === 'function' && options.experimentalBmp4(asset) === true });
      // The firmware does not clip an image to the button: a larger image is drawn at full
      // size across the neighbouring fields and wraps around to the other side of the screen (seen on
      // a real Beo5 2026-12-06). It is therefore an error, not a warning.
      if (bmp.width > cell.width || bmp.height > cell.height) {
        throw new Error(t('is {width}×{height} pixels, larger than a button ({cellWidth}×{cellHeight} pixels on the remote\'s screen); the remote does not crop the image but draws it across the neighbouring fields', {
          width: bmp.width, height: bmp.height, cellWidth: cell.width, cellHeight: cell.height,
        }));
      }
      tables.images.push({ type: 0, width: bmp.width, height: bmp.height, data: bmp.data });
      builder.imageIndex.set(id, tables.images.length - 1);
    } catch (e) {
      issues.push(`${where}: ${e.message}`);
      builder.imageIndex.set(id, -1);
    }
  }

  // Zones, sources and buttons. Children go into the table before their parent, as at B&O.
  if (design.zones.length === 0) warnings.push(t('The design has no zones; the file corresponds to an empty configuration.'));
  const zonePlaces = layoutZones(design.zones.length);
  const zoneChildren = design.zones.map((z, i) => ({
    id: builder.zone(z || {}, zonePlaces[i], t('Zone "{name}"', { name: (z && z.name) ?? '' })),
    page: zonePlaces[i].page,
    global: false,
  }));

  // The root: the base file's fixed soft keys and physical keys are kept, the zones are added.
  const kept = [];
  let dropped = 0;
  for (const id of oldRoot.children) {
    const child = tables.buttons[id];
    // Beo6: the fixed soft keys 1-3, which the serializer itself added, are added again below.
    if (profile.t9 && T9_DEFAULT_SOFT_KEYS.includes(id)) continue;
    if (child && (child.type & (TYPE.HARD_KEY | TYPE.SOFT_KEY)) !== 0) kept.push({ id, page: 0, global: true });
    else dropped += 1;
  }
  if (dropped > 0) warnings.push(t('The base file already contained {n} zone(s); they have not been included.', { n: dropped }));
  const root = {
    ...oldRoot,
    images: oldRoot.images.slice(),
    ir: oldRoot.ir.map((x) => ({ ...x })),
    leave: 0,
    type: (oldRoot.type & ~(TYPE.DEST_MASK | TYPE.LEAVE_MASK)) >>> 0,
  };
  const newRootId = builder.finish(root, 'zones', [...kept, ...zoneChildren]);
  const wrapperId = builder.button({ ...oldWrapper, images: oldWrapper.images.slice(), ir: oldWrapper.ir.map((x) => ({ ...x })), children: [newRootId] });
  // The scene's "Zone..." (stLeave="Abs zones") goes to the user's root.
  for (const link of builder.zoneLinks) link.leave = newRootId;
  tables.header.startButtonId = newRootId;
  tables.header.beo5StartButtonId = newRootId;

  if (profile.t9) {
    applyT9Rules(tables.buttons, rootId, wrapperId, builder.generated);
    const newStatic = tables.buttons.length;
    shiftDynamic(tables, [...tables.buttons.slice(0, rootId), ...dynamicTail], oldStatic, oldStatic + dynamicTail.length, newStatic - oldStatic);
    tables.buttons.push(...dynamicTail);
    tables.header.staticButtonsCount = newStatic;
    tables.header.dynamicButtonsOffset = newStatic;
  }

  // Glyphs: the Beo5 firmware itself has glyphs up to and including U+0100, and the Beo6 base file
  // has all glyphs up to and including U+03FF (the firmware itself those up to U+007E); the rest
  // must be included in the file.
  const have = new Set(tables.font.glyphs.map((g) => g.unicode));
  const missing = [];
  let arabic = false;
  for (const c of [...builder.newChars].sort((a, b) => a - b)) {
    if (isArabic(c)) arabic = true;
    if (c < profile.glyphsFrom || have.has(c)) continue;
    const glyph = options.glyphs && options.glyphs[c];
    if (glyph && glyph.pixels && glyph.pixels.length === glyph.width * tables.font.height) {
      tables.font.glyphs.push({ unicode: c, width: glyph.width, pixels: Uint8Array.from(glyph.pixels) });
      have.add(c);
    } else {
      missing.push(c);
    }
  }
  tables.font.glyphs.sort((a, b) => a.unicode - b.unicode);
  if (missing.length > 0) {
    const list = missing.slice(0, 12).map((c) => (c >= 0xd800 && c <= 0xdfff
      ? `U+${c.toString(16).toUpperCase()}`
      : `"${String.fromCharCode(c)}" (U+${c.toString(16).toUpperCase().padStart(4, '0')})`)).join(', ');
    warnings.push(missing.length > 12
      ? t('The remote does not have these characters itself, and no glyphs have been supplied for them; they will probably not be shown: {list} and others.', { list })
      : t('The remote does not have these characters itself, and no glyphs have been supplied for them; they will probably not be shown: {list}.', { list }));
  }
  if (arabic) warnings.push(t('Texts with Arabic characters are not reversed the way B&O\'s tool does; they will probably be shown incorrectly.'));

  if (issues.length > 0) {
    const shown = issues.slice(0, 5).join(' ');
    throw new CompileError(
      issues.length === 1 ? issues[0] : `${t('The design cannot be compiled ({n} problems): {shown}', { n: issues.length, shown })}${issues.length > 5 ? ' ...' : ''}`,
      issues,
    );
  }
  if (tables.buttons.length > MAX_BUTTONS) {
    throw new CompileError(t('The design produces {count} button records; the remote takes at most {max}.', { count: tables.buttons.length, max: MAX_BUTTONS }));
  }

  const bytes = writeConfig(tables);
  const maxSize = profile.t9 ? MAX_FILE_SIZE_BEO6 : MAX_FILE_SIZE;
  if (bytes.length > maxSize) {
    throw new CompileError(t('The configuration is {size} bytes; the remote takes at most {max}.', { size: bytes.length, max: maxSize }));
  }
  const check = validateConfig(bytes);
  if (!check.ok) {
    throw new CompileError(t('Internal error: the finished file does not pass validation. {error}', { error: check.errors[0] }), check.errors);
  }
  return {
    bytes,
    warnings,
    stats: {
      buttons: tables.buttons.length,
      strings: tables.strings.length,
      images: tables.images.length,
      codes: tables.codes.length,
      size: bytes.length,
    },
  };
}
