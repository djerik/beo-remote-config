// From an imported button tree to a design.
//
// Both the XML reader (tool-xml.js) and the binary reader (binary.js) produce the same
// intermediate: a tree of nodes (zone, source, button, key ...) with everything the file says
// about them. Here the tree is converted to the design model (js/design/model.js), and everything
// the model cannot express is written to the report for the node it concerns.

import { DESIGN_FORMAT, DESIGN_VERSION, HARD_KEYS } from '../design/model.js';
import { parseConfig } from '../cfg/format.js';
import { TYPE, IR_EVENT } from '../cfg/binary.js';
import { encodeIrCode } from '../cfg/ir.js';
import { layoutButtons, layoutSources, layoutZones, SCREEN_GRID } from '../cfg/compile.js';
import { findKeypad } from '../cfg/digits.js';
import { t, tn } from '../i18n.js';

/**
 * @typedef {Object} ImportNode   A node in the imported tree.
 * @property {('zone'|'source'|'item'|'key'|'softkey'|'scene')} role
 * @property {string} caption
 * @property {string|null} [menuCaption]      null/omitted = same as caption
 * @property {string|null} [color]            '#rrggbb'; null = default (white)
 * @property {string|null} [image]            key in the tree's images
 * @property {('only'|'left'|'right')} [imagePosition]
 * @property {{page:number,row:number,column:number}|null} [place]   column 1-based
 * @property {{left:number,top:number,width:number,height:number}|null} [rect]
 * @property {string|null} [sourceType]       'video', 'audio' or other
 * @property {Object<string, import('./codes.js').CodeResult[]>} [events]
 *           'short', 'long', 'hold', 'release'; other keys are events the model does not have
 * @property {{stay:boolean, text:string}|null} [leave]       null = not given
 * @property {string|null} [leaveLong]
 * @property {{onRelease:number, timeout:number}|null} [longPress]
 * @property {boolean} [hidden]
 * @property {string[]} [extras]              other things the model does not have (finished texts)
 * @property {string} [keyName]               for role 'key'
 * @property {number} [keyPage]               the key applies to one page only (0 = all)
 * @property {{number:string, delay:number}|null} [channel]
 * @property {boolean} [nestedSource]         a source placed inside a menu
 * @property {string|null} [product]          the name of the B&O product the source belongs to
 * @property {ImportNode[]} [children]
 *
 * @typedef {Object} ImportTree
 * @property {string} name
 * @property {ImportNode[]} zones
 * @property {ImportNode[]} rootKeys          keys and soft keys on the zone list
 * @property {Map<string, {name:string, file:string, asset:(import('../design/model.js').ImageAsset|null), problem?:string}>} images
 */

const KEY_NAMES = new Set(HARD_KEYS.map((k) => k.name));
const MODEL_EVENTS = Object.freeze(['short', 'long', 'hold', 'release']);
/** Long-press time the compiler sets when a button has both a short and a long press. */
const COMPILER_LONG_PRESS = Object.freeze({ onRelease: 1, timeout: 1500 });

function cellRect(row, column) {
  return {
    left: Math.floor((SCREEN_GRID.screenWidth * (column - 1)) / 3),
    top: SCREEN_GRID.firstRowTop + SCREEN_GRID.cellHeight * (row - 1),
    width: SCREEN_GRID.cellWidth,
    height: SCREEN_GRID.cellHeight,
  };
}

const validPlace = (p) => !!p && Number.isInteger(p.page) && p.page >= 1
  && Number.isInteger(p.row) && p.row >= 1 && p.row <= SCREEN_GRID.rows
  && Number.isInteger(p.column) && p.column >= 1 && p.column <= SCREEN_GRID.columns;

const samePlace = (a, b) => !!a && !!b && a.page === b.page && a.row === b.row && a.column === b.column;

const placeText = (p) => t('page {page}, row {row}, column {column}', { page: p.page, row: p.row, column: p.column });

/** Event names the model does not have, in words. */
function otherEventText(name) {
  switch (name) {
    case 'delay': return t('delayed sending (stIRDelay/stIRDelayTimer, event 4)');
    case 'short2': return t('short press in second mode (stIR2, event 5)');
    case 'hold2': return t('held down in second mode (stIRContinuous2, event 6)');
    case 'long2': return t('long press in second mode (stIRLong2, event 7)');
    case 'app': return t('app-triggered sending (stAppEventSendIr, event 24)');
    default: return t('event {name}', { name });
  }
}

/**
 * The signature of the base file's keys on the zone list: key name -> text that
 * describes events and codes. Used to see whether the file's own are the same.
 */
function baseRootKeys(baseBytes) {
  const out = new Map();
  let tables;
  try {
    tables = parseConfig(baseBytes);
  } catch {
    return null;
  }
  const root = tables.buttons[tables.header.beo5StartButtonId];
  if (!root) return null;
  const eventName = { [IR_EVENT.SHORT]: 'short', [IR_EVENT.LONG]: 'long', [IR_EVENT.CONTINUOUS]: 'hold', [IR_EVENT.RELEASE]: 'release' };
  for (const id of root.children) {
    const b = tables.buttons[id];
    if (!b || (b.type & TYPE.HARD_KEY) === 0) continue;
    const caption = tables.strings[b.caption] ?? '';
    const name = KEY_BY_CAPTION.get(caption.charCodeAt(0));
    if (!name) continue;
    out.set(name, b.ir.map((x) => `${eventName[x.event] ?? x.event}:${recordKey(tables.codes[x.code])}`).sort().join('\n'));
  }
  return out;
}

/** The physical keys' "text" in the file is a single control character (see js/cfg/compile.js). */
export const KEY_CAPTION_CODES = Object.freeze({
  StepUp: 0x01, StepDown: 0x02, Wind: 0x03, Rewind: 0x04, Play: 0x05, Stop: 0x06,
  Back: 0x07, StandBy: 0x08, Up: 0x09, Down: 0x0a, Right: 0x0b, Left: 0x0c,
  Green: 0x0d, Yellow: 0x0e, Blue: 0x0f, Red: 0x10, Ok: 0x11,
  WheelRight: 0x15, WheelLeft: 0x16, WheelRightFast: 0x17, WheelLeftFast: 0x18,
});
const KEY_BY_CAPTION = new Map(Object.entries(KEY_CAPTION_CODES).map(([name, code]) => [code, name]));

/** The key's name from its text in a compiled file; null if the text is not a key. */
export function keyNameFromCaption(caption) {
  return typeof caption === 'string' && caption.length === 1 ? KEY_BY_CAPTION.get(caption.charCodeAt(0)) ?? null : null;
}

function recordKey(record) {
  if (!record) return '?';
  const lists = (record.lists || []).map((l) => `${l.word}/${Array.from(l.bytes).join('.')}`).join(';');
  return `${record.protocol}|${record.flags}|${record.words.join(',')}|${lists}`;
}

class DesignBuilder {
  /**
   * @param {ImportTree} tree
   * @param {import('./report.js').ImportReport} report
   * @param {{hidden?:('skip'|'include'), beoTable?:Object, baseBytes?:Uint8Array}} options
   */
  constructor(tree, report, options) {
    this.tree = tree;
    this.report = report;
    this.options = options;
    this.images = {};
    this.imageIds = new Map();
    this.missing = new Map();
    this.nextId = 0;
    this.dry = false;
  }

  id(prefix) {
    this.nextId += 1;
    return `${prefix}-imp${this.nextId.toString(36)}`;
  }

  // --- Common to all nodes ------------------------------------------------------

  /** Hidden nodes are skipped (or included, if the user has asked for it). */
  skipHidden(node, path, what) {
    if (!node.hidden) return false;
    if (this.options.hidden === 'include') {
      this.report.approx('hidden', path, t('{what} is hidden in the file; it was imported as visible because the model has no hidden elements.', { what }));
      return false;
    }
    const inside = countNodes(node);
    this.report.dropped('hidden', path, inside > 0
      ? t('{what} is hidden in the file and was not imported (with {n} buttons below it).', { what, n: inside })
      : t('{what} is hidden in the file and was not imported.', { what }));
    return true;
  }

  /** The events short/long/hold/release as model codes; the rest are reported as left out. */
  events(node, path) {
    const out = {};
    for (const [name, list] of Object.entries(node.events || {})) {
      if (!list || list.length === 0) continue;
      if (!MODEL_EVENTS.includes(name)) {
        this.report.dropped('event', path, tn(list.length,
          'The event "{event}" with {n} code does not exist in the design model and was left out.',
          'The event "{event}" with {n} codes does not exist in the design model and was left out.', { event: otherEventText(name) }));
        continue;
      }
      const codes = [];
      list.forEach((result, i) => {
        const where = list.length > 1 ? t('code {n} of {count}', { n: i + 1, count: list.length }) : t('the code');
        if (!result.code) {
          this.report.dropped('code-unsupported', path, t('{event}, {where}: {reason}', { event: eventLabel(name), where, reason: result.dropped ?? t('cannot be imported') }));
          return;
        }
        for (const note of result.notes || []) {
          this.report.approx(note.kind, path, t('{event}, {where}: {reason}', { event: eventLabel(name), where, reason: note.text }));
        }
        codes.push(result.code);
        this.report.counts.codes += 1;
      });
      if (codes.length > 0) out[name] = codes;
    }
    return out;
  }

  /** The image for a node: id in the design, or null if it is missing (reported). */
  image(node, path) {
    if (!node.image) return null;
    if (this.dry) return this.imageIds.get(node.image) ?? null;
    const entry = this.tree.images.get(node.image);
    if (entry && entry.asset) {
      let id = this.imageIds.get(node.image);
      if (!id) {
        id = entry.asset.id;
        this.imageIds.set(node.image, id);
        this.images[id] = entry.asset;
        this.report.counts.images += 1;
      }
      return id;
    }
    let miss = this.missing.get(node.image);
    if (!miss) {
      miss = { name: node.image, file: entry?.file ?? '', problem: entry?.problem ?? '', usedBy: [] };
      this.missing.set(node.image, miss);
    }
    miss.usedBy.push(path.join(' › '));
    return null;
  }

  /** Things that apply to all visible nodes: menu text, pixel dimensions, other settings. */
  common(node, path, { place = null, checkRect = true } = {}) {
    if (node.menuCaption !== null && node.menuCaption !== undefined && node.menuCaption !== node.caption) {
      this.report.approx('menu-caption', path, t('The menu caption "{menu}" differs from the button text "{caption}"; the model has only one text, so the heading becomes "{caption}".', { menu: node.menuCaption, caption: node.caption }));
    }
    if (checkRect && place && node.rect) {
      const want = cellRect(place.row, place.column);
      const r = node.rect;
      if (r.left !== want.left || r.top !== want.top || r.width !== want.width || r.height !== want.height) {
        this.report.approx('geometry', path, t('The file gives the cell {left},{top} with the size {width}×{height} pixels; the model uses the grid’s fixed cell ({gleft},{gtop}, {gwidth}×{gheight}).', {
          left: r.left, top: r.top, width: r.width, height: r.height, gleft: want.left, gtop: want.top, gwidth: want.width, gheight: want.height,
        }));
      }
    }
    for (const text of node.extras || []) this.report.dropped('attributes', path, text);
  }

  // --- Keys --------------------------------------------------------------------

  /**
   * The keys among a node's children as [name, events] in the file's order.
   * @returns {[string, Object][]}
   */
  keys(children, path, { quiet = false } = {}) {
    const out = [];
    const seen = new Set();
    const run = quiet ? (fn) => this.muted(fn) : (fn) => fn();
    run(() => {
      for (const node of children || []) {
        if (node.role !== 'key') continue;
        const keyPath = [...path, t('the key {name}', { name: node.keyName || node.caption })];
        if (!KEY_NAMES.has(node.keyName)) {
          this.report.dropped('attributes', keyPath, t('The key name "{name}" is unknown and was left out.', { name: node.keyName || node.caption }));
          continue;
        }
        if (node.keyPage) {
          this.report.dropped('attributes', keyPath, t('The key only applies to page {page} in the file; the model has one key for the whole source, so this version was left out.', { page: node.keyPage }));
          continue;
        }
        if (seen.has(node.keyName)) {
          this.report.dropped('attributes', keyPath, t('The key appears twice; only the first was imported.'));
          continue;
        }
        seen.add(node.keyName);
        const events = this.events(node, keyPath);
        this.common(node, keyPath, { checkRect: false });
        if (node.keyName === 'StandBy') {
          // The compiler always gives Standby "LAST zone" (back to the zone's screen) for short and long press.
          const lastZone = (text) => /^last\s+zone$/i.test(String(text ?? '').trim());
          if (!(node.leave && lastZone(node.leave.text)) || !lastZone(node.leaveLong)) {
            this.report.approx('leave', keyPath, t('The file has the navigation "{leave}" (long press: "{long}") on Standby; the built file always returns to the zone’s screen ("LAST zone") after both a short and a long press.', { leave: node.leave?.text ?? '–', long: node.leaveLong ?? '–' }));
          }
        } else {
          if (node.leave && !node.leave.stay) {
            this.report.approx('leave', keyPath, t('After a press the file changes screen ("{leave}"); in the model the key stays on the screen.', { leave: node.leave.text }));
          }
          if (node.leaveLong) {
            this.report.approx('leave', keyPath, t('After a long press the file changes screen ("{leave}"); the model cannot express that.', { leave: node.leaveLong }));
          }
        }
        this.longPress(node, events, keyPath);
        if (Object.keys(events).length === 0) {
          this.report.approx('empty-key', keyPath, t('The key has no codes in the file (it does nothing). The editor does not keep empty keys, so there the key gets the zone’s or the remote’s default function.'));
        }
        out.push([node.keyName, events]);
      }
    });
    return out;
  }

  /** Runs `fn` without writing to the report or registering images; returns the number of suppressed entries. */
  muted(fn) {
    const saved = this.report;
    const wasDry = this.dry;
    const mute = new MutedReport(saved);
    this.report = mute;
    this.dry = true;
    try {
      fn();
    } finally {
      this.report = saved;
      this.dry = wasDry;
    }
    return mute.count;
  }

  longPress(node, events, path) {
    if (!node.longPress) return;
    const both = (events.short?.length ?? 0) > 0 && (events.long?.length ?? 0) > 0;
    const ours = both ? COMPILER_LONG_PRESS : { onRelease: 0, timeout: 0 };
    if (node.longPress.onRelease !== ours.onRelease || node.longPress.timeout !== ours.timeout) {
      this.report.approx('long-press', path, t('The file has nActionOnKeyRelease={release} and nLongPressTimeout={timeout}; the built file gets {ourRelease} and {ourTimeout} (fixed in the compiler).', {
        release: node.longPress.onRelease, timeout: node.longPress.timeout, ourRelease: ours.onRelease, ourTimeout: ours.timeout,
      }));
    }
  }

  /**
   * Soft keys with their own settings are reported. The "Back" the compiler itself puts on
   * the screen (UPBack with "Back 2" on sub-menus, "ABSD" to the zone on sources and "LAST source" on the zone) is
   * not a deviation and is not reported; it comes back in the built file.
   * @param {string} [standardLeave]  the leave the compiler gives the screen's UPBack
   */
  softKeys(children, path, standardLeave = 'back 2') {
    const isPage = (n) => (n.children || []).some((c) => c.role === 'item' || c.role === 'source');
    const names = (children || []).filter((n) => n.role === 'softkey' && !isPage(n) && !isStandardBack(n, standardLeave))
      .map((n) => n.caption || n.keyName || '?');
    if (names.length > 0) {
      this.report.dropped('soft-key', path, t('The soft keys {names} have their own settings here; the model uses the remote’s fixed soft keys.', { names: names.join(', ') }));
    }
  }

  /**
   * The source's own digit page (the soft key "Digits" with its own buttons). The model has
   * no field for it; the compiler makes it itself when the source has buttons with
   * the texts 0-9 without B&O codes (js/cfg/digits.js). Here the file's
   * digit page is compared with the one the compiler will make, and a difference is reported.
   */
  digitPage(node, source, path, sourceKeys) {
    const pages = (node.children || []).filter((n) => n.role === 'softkey' && (n.children || []).some((c) => c.role === 'item' || c.role === 'source'));
    const describe = (button, position) => JSON.stringify([button.label, position.page, position.row, position.column, button.events, button.color ?? null, button.imageId ?? null, (button.children || []).length]);
    let keypad = null;
    try {
      keypad = findKeypad(source, layoutButtons);
    } catch {
      keypad = null;
    }
    const ours = keypad ? keypad.items.map(({ button, position }) => describe(button, position)).sort() : null;
    if (pages.length === 0) {
      if (ours) {
        this.report.approx('soft-key', path, t('The source has buttons labelled 0-9 without B&O codes. The built file therefore also gets its own digit page on the soft key "Digits" with those {n} buttons; the file does not have that.', { n: ours.length }));
      }
      return;
    }
    pages.forEach((page, index) => {
      const items = page.children.filter((c) => c.role === 'item' || c.role === 'source');
      let theirs = [];
      this.muted(() => {
        const buttons = this.buttons(items, [...path, page.caption || 'Digits'], 1, sourceKeys);
        const { positions } = layoutButtons(buttons);
        theirs = buttons.map((b, i) => describe(b, positions[i])).sort();
      });
      if (index === 0 && ours && JSON.stringify(ours) === JSON.stringify(theirs)) return;
      this.report.dropped('soft-key', [...path, page.caption || 'Digits'], ours && index === 0
        ? t('The source’s own digit page has {n} buttons in the file, but they do not match the ones the built file gets (the compiler makes the digit page from the source’s buttons labelled 0-9). The file’s digit page was left out.', { n: theirs.length })
        : t('The source’s own digit page with {n} buttons was left out: the model has no field for it, and the source itself has no buttons labelled 0-9 (without B&O codes) that the compiler could make it from.', { n: theirs.length }));
    });
  }

  // --- Screen buttons ----------------------------------------------------------

  /**
   * @param {ImportNode[]} nodes     the buttons on one level
   * @param {number} depth           0 = the source's buttons, 1 = sub-menu
   * @param {[string, Object][]} sourceKeys
   */
  buttons(nodes, path, depth, sourceKeys) {
    /** @type {{button:Object, place:(Object|null), path:string[]}[]} */
    const entries = [];
    for (const node of nodes) {
      const here = [...path, node.caption];
      if (this.skipHidden(node, here, t('The button'))) continue;
      const button = { id: this.id('b'), label: node.caption };
      if (node.color) button.color = node.color;
      const imageId = this.image(node, here);
      if (imageId) {
        button.imageId = imageId;
        if (node.imagePosition && node.imagePosition !== 'only') button.imagePosition = node.imagePosition;
      }
      button.events = this.events(node, here);
      if (!button.events.short) button.events = { short: [], ...button.events };
      const place = validPlace(node.place) ? node.place : null;
      if (node.place && !place) {
        this.report.approx('position', here, t('The position (page {page}, row {row}, column {column}) is outside the grid of {rows} × {columns}; the button is placed automatically.', {
          page: node.place.page, row: node.place.row, column: node.place.column, rows: SCREEN_GRID.rows, columns: SCREEN_GRID.columns,
        }));
      }
      this.common(node, here, { place });
      if (node.nestedSource) {
        this.report.approx('nested-source', here, t('This is a source placed inside a menu; it was imported as an ordinary button that sends the source’s select codes.'));
      }
      if (node.channel) {
        this.report.approx('channel', here, t('Channel button (channel {number}): the remote generates the digits itself. The button was imported with the digits as a macro that follows the active source; this is an approximation.', { number: node.channel.number })
          + (node.channel.delay ? ` ${t('The pause between the digits (stChannelDelay={delay}) was not carried over.', { delay: node.channel.delay })}` : ''));
      }
      this.longPress(node, button.events, here);
      this.softKeys(node.children, here);

      const items = (node.children || []).filter((c) => c.role === 'item' || c.role === 'source');
      const scenes = (node.children || []).filter((c) => c.role === 'scene');
      for (const scene of scenes) this.scene(scene, here);
      let kids = [];
      /** @type {{button:Object, place:(Object|null), path:string[]}[]} */
      let lifted = [];
      if (items.length > 0 && node.nestedSource) {
        this.report.dropped('nested-source', here, tn(countNodes(node),
          'The source’s {n} button below it was not imported; create it as a separate source if it is needed.',
          'The source’s {n} buttons below it were not imported; create it as a separate source if they are needed.'));
      } else if (items.length > 0 && depth === 0) {
        kids = this.buttons(items, here, 1, sourceKeys);
        this.submenuKeys(node, here, sourceKeys);
      } else if (items.length > 0) {
        // Deeper than one level: the buttons are lifted into the sub-menu and placed automatically.
        const flat = [];
        const collect = (list, at) => {
          for (const item of list) {
            const itemPath = [...at, item.caption];
            if (this.skipHidden(item, itemPath, t('The button'))) continue;
            flat.push({ node: item, path: itemPath });
            const deeper = (item.children || []).filter((c) => c.role === 'item' || c.role === 'source');
            if (item.nestedSource && deeper.length > 0) {
              this.report.dropped('nested-source', itemPath, tn(countNodes(item),
                'The source’s {n} button below it was not imported; create it as a separate source if it is needed.',
                'The source’s {n} buttons below it were not imported; create it as a separate source if they are needed.'));
            } else {
              collect(deeper, itemPath);
            }
          }
        };
        collect(items, here);
        this.report.approx('deep-menu', here, tn(flat.length,
          'The button opens a menu on the third level with {n} button. The model has only one level of sub-menus, so the button was put last in the sub-menu "{menu}" and placed automatically.',
          'The button opens a menu on the third level or deeper with {n} buttons. The model has only one level of sub-menus, so they were put last in the sub-menu "{menu}" and placed automatically.', { menu: path[path.length - 1] ?? '' }));
        for (const f of flat) {
          const shallow = { ...f.node, children: (f.node.children || []).filter((c) => c.role !== 'item' && c.role !== 'source'), place: null, rect: null, hidden: false };
          lifted.push(...this.buttons([shallow], f.path.slice(0, -1), 2, sourceKeys));
        }
      }
      if (kids.length > 0) button.children = kids;

      // Navigation after a press: a button without a sub-menu stays on the page ("Rel 1").
      if (node.leave && !node.leave.stay && kids.length === 0) {
        this.report.approx('leave', here, t('After a press the file changes screen ("{leave}"); in the model the button stays on the page.', { leave: node.leave.text }));
      } else if (node.leave && !node.leave.stay && kids.length > 0) {
        this.report.approx('leave', here, t('The button has both a sub-menu and a navigation ("{leave}"); in the model it opens its sub-menu.', { leave: node.leave.text }));
      }
      if (node.leaveLong) {
        this.report.approx('leave', here, t('After a long press the file changes screen ("{leave}"); the model cannot express that.', { leave: node.leaveLong }));
      }
      this.report.counts.buttons += 1;
      entries.push({ button, place, path: here });
      // Lifted buttons have no position in the file that fits this level.
      for (const l of lifted) entries.push({ button: l, place: null, path: here });
    }
    if (depth >= 2) return entries.map((e) => e.button);
    this.place(entries);
    return entries.map((e) => e.button);
  }

  /**
   * Gives the buttons fixed positions where the file's position differs from the automatic
   * placement; all others are left without `position`, so they flow as in the editor.
   */
  place(entries) {
    const buttons = entries.map((e) => e.button);
    // Two buttons in the same place: the last one has to move.
    const taken = new Map();
    for (const e of entries) {
      if (!e.place) continue;
      const key = `${e.place.page}:${e.place.row}:${e.place.column}`;
      if (taken.has(key)) {
        this.report.approx('position', e.path, t('The position ({place}) is already used by "{other}"; the button is placed automatically.', { place: placeText(e.place), other: taken.get(key) }));
        e.place = null;
      } else {
        taken.set(key, e.button.label);
      }
    }
    for (let guard = 0; guard <= entries.length; guard += 1) {
      const { positions } = layoutButtons(buttons);
      const off = entries.findIndex((e, i) => e.place && !samePlace(e.place, positions[i]));
      if (off < 0) break;
      buttons[off].position = { ...entries[off].place };
    }
  }

  /** The sub-menu's own keys are compared with the source's; the compiler repeats the source's. */
  submenuKeys(node, path, sourceKeys) {
    const own = this.keys(node.children, path, { quiet: true });
    if (own.length === 0 && !(node.children || []).some((c) => c.role === 'key')) return;
    const text = (list) => JSON.stringify(list);
    if (text(own) !== text(sourceKeys)) {
      this.report.approx('submenu-keys', path, t('The sub-menu has its own keys ({own}), which differ from the source’s ({source}). The model has one set of keys per source, and it also applies in the sub-menu.', {
        own: own.map(([name]) => name).join(', ') || t('none'), source: sourceKeys.map(([name]) => name).join(', ') || t('none'),
      }));
    }
  }

  scene(node, path) {
    // The zone's default scene (the button "Zone..." to the zone list and the scene key) is made
    // by the compiler itself for every zone, so it is not a deviation.
    if (isStandardScene(node)) return;
    const inside = countNodes(node);
    this.report.dropped('scene', [...path, node.caption], tn(inside,
      'The scene with {n} button below it was not imported; the design model has no scenes.',
      'The scene with {n} buttons below it was not imported; the design model has no scenes.'));
  }

  // --- Sources and zones -------------------------------------------------------

  source(node, path) {
    const here = [...path, node.caption];
    if (this.skipHidden(node, here, t('The source'))) return null;
    const source = { id: this.id('s'), name: node.caption, kind: 'other', select: [], buttons: [], hardKeys: {} };
    if (node.role === 'item') {
      this.report.approx('zone-item', here, t('The button is placed directly in the zone in the file. The model only has sources in a zone, so it was imported as a source whose select codes are the button’s codes.'));
    }
    if (node.sourceType === 'video' || node.sourceType === 'audio') source.kind = node.sourceType;
    else if (node.sourceType === 'audioMaster') {
      source.kind = 'audio';
      this.report.approx('source-type', here, t('The source type "audioMaster" was imported as an audio source.'));
    } else if (node.sourceType) {
      this.report.approx('source-type', here, t('The source type "{type}" is unknown; the source was imported as type "other".', { type: node.sourceType }));
    }
    if (node.color) this.report.dropped('color', here, t('The text colour {color} was left out; the model only has text colour on screen buttons.', { color: node.color }));
    const imageId = this.image(node, here);
    if (imageId) {
      source.imageId = imageId;
      if (node.imagePosition && node.imagePosition !== 'only') {
        this.report.approx('geometry', here, t('The image is placed next to the text in the file; the model only shows the image for a source.'));
      }
    }
    const events = this.events(node, [...here, t('source selection')]);
    source.select = events.short ?? [];
    for (const name of ['long', 'hold', 'release']) {
      if (events[name]) {
        this.report.dropped('event', here, t('The source has codes on the event "{event}"; the model only sends codes when the source is selected (short press).', { event: eventLabel(name) }));
        this.report.counts.codes -= events[name].length;
      }
    }
    this.common(node, here, { checkRect: false });
    if (node.leave && !node.leave.stay) {
      this.report.approx('leave', here, t('The source has a navigation ("{leave}") in the file; in the model it always opens its own screen.', { leave: node.leave.text }));
    }
    this.longPress(node, events, here);
    if (node.product) source.productNote = node.product; // removed again in buildDesign; only used for the report
    const keys = this.keys(node.children, here);
    for (const [name, keyEvents] of keys) source.hardKeys[name] = keyEvents;
    this.softKeys(node.children, here, 'absd');
    for (const scene of (node.children || []).filter((c) => c.role === 'scene')) this.scene(scene, here);
    const items = (node.children || []).filter((c) => c.role === 'item' || c.role === 'source');
    source.buttons = this.buttons(items, here, 0, keys);
    this.digitPage(node, source, here, keys);
    this.report.counts.sources += 1;
    return { source, place: node.place ?? null, path: here };
  }

  zone(node) {
    const here = [node.caption];
    if (this.skipHidden(node, here, t('The zone'))) return null;
    const zone = { id: this.id('z'), name: node.caption, sources: [] };
    this.common(node, here, { checkRect: false });
    if (node.color) this.report.dropped('color', here, t('The text colour {color} was left out; the model only has text colour on screen buttons.', { color: node.color }));
    if (node.image) {
      this.image(node, here);
      this.report.dropped('image', here, t('The zone has an image ("{name}") in the file; the model has no images on zones.', { name: node.image }));
    }
    const codeCount = Object.values(node.events || {}).reduce((sum, list) => sum + (list?.length ?? 0), 0);
    if (codeCount > 0) {
      this.report.dropped('event', here, tn(codeCount,
        'The zone sends {n} code when it is selected; the model has no codes on zones.',
        'The zone sends {n} codes when it is selected; the model has no codes on zones.'));
    }
    // The zone's own keys apply on the zone's screen and, in the model, in all the zone's sources.
    const zoneKeys = this.keys(node.children, here);
    this.softKeys(node.children, here, 'last source');
    for (const scene of (node.children || []).filter((c) => c.role === 'scene')) this.scene(scene, here);

    const built = [];
    for (const child of (node.children || []).filter((c) => c.role === 'source' || c.role === 'item')) {
      const result = this.source(child, here);
      if (result) built.push(result);
    }
    // B&O products: the sources are included, the product choice is not.
    const products = new Map();
    for (const b of built) {
      if (b.source.productNote) {
        if (!products.has(b.source.productNote)) products.set(b.source.productNote, []);
        products.get(b.source.productNote).push(b.source.name);
      }
      delete b.source.productNote;
    }
    for (const [product, names] of products) {
      this.report.info('product', here, t('The sources {names} belong to the B&O product "{product}". The sources and their buttons were imported as they are; the product choice itself and its settings (Option, connections, rules) cannot be recreated.', { names: names.join(', '), product }));
    }
    zone.sources = built.map((b) => b.source);
    // Sources are placed automatically in the model; report where that gives a different position from the file's.
    const places = layoutSources(zone.sources);
    built.forEach((b, i) => {
      const want = b.place;
      if (!want) return;
      const wanted = { page: want.page, row: want.row, column: want.column };
      if (!samePlace(wanted, places[i])) {
        this.report.approx('position', b.path, t('The source is at {theirs} in the file. The model places sources automatically by type and order, so it gets {ours}.', { theirs: placeText(wanted), ours: placeText(places[i]) }));
      }
    });
    this.zoneKeys(zone, zoneKeys, built);
    this.report.counts.zones += 1;
    return { zone, place: node.place ?? null, path: here };
  }

  /**
   * Distributes the keys between the zone and its sources. In the file every screen has its own
   * full set of keys. In the model the zone's keys (zone.hardKeys) apply on the zone's
   * screen and in all sources, and a source only has the keys that differ. A key
   * the zone has but a source lacks in the file cannot be expressed and is reported.
   */
  zoneKeys(zone, zoneKeys, built) {
    const zoneMap = new Map(zoneKeys);
    if (zoneKeys.length > 0) zone.hardKeys = Object.fromEntries(zoneKeys);
    this.report.counts.keys += zoneKeys.length;
    for (const b of built) {
      const own = {};
      const have = new Set();
      for (const [name, events] of Object.entries(b.source.hardKeys)) {
        have.add(name);
        if (!(zoneMap.has(name) && JSON.stringify(zoneMap.get(name)) === JSON.stringify(events))) own[name] = events;
      }
      b.source.hardKeys = own;
      this.report.counts.keys += Object.keys(own).length;
      const missing = zoneKeys.map(([name]) => name).filter((name) => !have.has(name));
      if (missing.length > 0) {
        this.report.approx('zone-key', b.path, tn(missing.length,
          'The zone has the key {names}, but the source does not have it in the file. In the model the zone’s keys apply in all the zone’s sources, so the source gets it too.',
          'The zone has the keys {names}, but the source does not have them in the file. In the model the zone’s keys apply in all the zone’s sources, so the source gets them too.', { names: missing.join(', ') }));
      }
    }
  }

  /** The keys on the zone list: they come from the base file; report if the file's own differ. */
  rootKeys() {
    const nodes = this.tree.rootKeys || [];
    const keyNodes = nodes.filter((n) => n.role === 'key');
    if (keyNodes.length === 0) return;
    const base = this.options.baseBytes instanceof Uint8Array ? baseRootKeys(this.options.baseBytes) : null;
    if (!base) {
      this.report.info('base-keys', [], tn(keyNodes.length,
        'The file has {n} key on the zone list. It was not imported: in the built file the zone list’s keys come from the remote’s base configuration.',
        'The file has {n} keys on the zone list. They were not imported: in the built file the zone list’s keys come from the remote’s base configuration.'));
      return;
    }
    const muted = new MutedReport(this.report);
    const saved = this.report;
    let same = 0;
    const differing = [];
    for (const node of keyNodes) {
      this.report = muted;
      let signature;
      try {
        const events = this.events(node, []);
        const dropped = muted.count > 0;
        muted.count = 0;
        signature = dropped ? null : Object.entries(events)
          .flatMap(([name, codes]) => codes.map((code) => `${name}:${recordKey(encodeIrCode(code, { beoTable: this.options.beoTable }))}`)).sort().join('\n');
      } catch {
        signature = null;
      } finally {
        this.report = saved;
      }
      if (signature !== null && base.get(node.keyName) === signature) same += 1;
      else differing.push(node.keyName || node.caption);
    }
    if (same > 0) {
      this.report.info('base-keys', [], tn(same,
        '{n} key on the zone list is the same as in the remote’s base configuration and comes from there.',
        '{n} keys on the zone list are the same as in the remote’s base configuration and come from there.'));
    }
    if (differing.length > 0) {
      this.report.dropped('zone-key', [], tn(differing.length,
        '{n} key on the zone list ({names}) differs from the remote’s base configuration. The model only has keys in the sources, so the built file gets the base configuration’s.',
        '{n} keys on the zone list ({names}) differ from the remote’s base configuration. The model only has keys in the sources, so the built file gets the base configuration’s.', { names: differing.join(', ') }));
    }
  }
}

/** A report that only counts: used when the same nodes are walked through an extra time. */
class MutedReport {
  constructor(real) {
    this.counts = { ...real.counts };
    this.count = 0;
  }

  add() { this.count += 1; }

  approx() { this.count += 1; }

  dropped() { this.count += 1; }

  info() {}
}

function eventLabel(name) {
  switch (name) {
    case 'short': return t('Short press');
    case 'long': return t('Long press');
    case 'hold': return t('Held');
    case 'release': return t('Release');
    default: return name;
  }
}

/** Number of screen buttons under a node (all levels). */
/** Is it the "Back" the compiler itself puts on the screen (see Builder.upBack in js/cfg/compile.js)? */
function isStandardBack(n, leave) {
  const name = n.keyName || n.caption;
  const noCodes = Object.values(n.events || {}).every((list) => !list || list.length === 0);
  const text = n.leave ? n.leave.text.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  // The source's "ABSD <zone> <zone>" (in a .bin without names it only says "ABSD").
  const matches = leave === 'absd' ? text.split(' ')[0] === 'absd' : text === leave;
  return name === 'UPBack' && noCodes && (n.children || []).length === 0 && matches;
}

/** The zone's default scene: only the button "Zone..." to the zone list and soft keys (see Builder.scene). */
function isStandardScene(node) {
  const kids = node.children || [];
  const items = kids.filter((c) => c.role !== 'softkey');
  if (items.length !== 1 || kids.some((c) => (c.children || []).length > 0)) return false;
  const [link] = items;
  const noCodes = Object.values(link.events || {}).every((list) => !list || list.length === 0);
  return link.caption === 'Zone...' && noCodes && !!link.leave && /^abs\s+("?zones"?)$/i.test(link.leave.text.trim());
}

function countNodes(node) {
  let n = 0;
  for (const child of node.children || []) {
    if (child.role === 'item' || child.role === 'source') n += 1 + countNodes(child);
  }
  return n;
}

/**
 * Converts an imported tree to a design and fills in the report.
 *
 * @param {ImportTree} tree
 * @param {import('./report.js').ImportReport} report
 * @param {Object} [options]
 * @param {('skip'|'include')} [options.hidden]   hidden buttons and sources: leave out (default) or include as visible
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 * @param {Uint8Array} [options.baseBytes]        the base file; used to compare the zone list's keys
 * @returns {import('../design/model.js').Design}
 */
export function buildDesign(tree, report, options = {}) {
  const builder = new DesignBuilder(tree, report, options);
  const built = [];
  for (const node of tree.zones) {
    const result = builder.zone(node);
    if (result) built.push(result);
  }
  const places = layoutZones(built.length);
  built.forEach((b, i) => {
    if (b.place && !samePlace(b.place, places[i])) {
      report.approx('position', b.path, t('The zone is at {theirs} in the file. The model places zones automatically in order, so it gets {ours}.', { theirs: placeText(b.place), ours: placeText(places[i]) }));
    }
  });
  builder.rootKeys();
  for (const miss of builder.missing.values()) {
    report.missingImages.push({ name: miss.name, file: miss.file, usedBy: miss.usedBy });
    const used = tn(miss.usedBy.length, 'used in {n} place', 'used in {n} places');
    report.dropped('image-missing', [], miss.problem
      ? t('The image "{name}" ({file}) could not be read: {problem} It {used}: {where}.', { name: miss.name, file: miss.file || '?', problem: miss.problem, used, where: miss.usedBy.join('; ') })
      : miss.file
        ? t('The image "{name}" ({file}) did not come with the file and must be added again. It {used}: {where}.', { name: miss.name, file: miss.file, used, where: miss.usedBy.join('; ') })
        : t('The image "{name}" is not declared in the file. It {used}: {where}.', { name: miss.name, used, where: miss.usedBy.join('; ') }));
  }
  return {
    format: DESIGN_FORMAT,
    version: DESIGN_VERSION,
    name: tree.name,
    remote: { model: 'beo5', hardwareRevision: null },
    zones: built.map((b) => b.zone),
    images: builder.images,
    modified: new Date().toISOString(),
  };
}
