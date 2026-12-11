// Reads a compiled configuration (.bin, "Beo5Cfg") back into the shared
// button tree that build.js turns into a design.
//
// Only the user's part is read: the tree under the user's root record (header.beo5StartButtonId).
// B&O's fixed records (keys, digits, setup and service menu, the emergency configuration)
// belong to the base file and are skipped.

import { parseConfig } from '../cfg/format.js';
import { validateConfig } from '../cfg/validate.js';
import { TYPE } from '../cfg/binary.js';
import { makeNameLookup } from '../emulator/ircode.js';
import { codeFromRecord } from './codes.js';
import { keyNameFromCaption } from './build.js';
import { assetFromImageBytes } from './images.js';
import { t, tn } from '../i18n.js';

const EVENT_NAMES = Object.freeze({ 0: 'short', 1: 'long', 2: 'hold', 3: 'release', 4: 'delay', 5: 'short2', 6: 'hold2', 7: 'long2', 24: 'app' });
const NAV = TYPE.NAV_LEFT | TYPE.NAV_RIGHT;
const ENTER_MASK = 0x0e000000;
const LAYOUT_MASK = 0xe0000000;
const MAX_DEPTH = 12;
/** Ids 0-114 are B&O's fixed records on Beo5 (BUTTON_T.IDS). */
const FIXED_IDS = 115;

class BinaryReader {
  constructor(tables, report, options) {
    this.t = tables;
    this.report = report;
    this.names = options.beoTable ? makeNameLookup(options.beoTable) : null;
    this.usedImages = new Set();
  }

  record(id) {
    return Number.isInteger(id) && id >= 0 && id < this.t.buttons.length ? this.t.buttons[id] : null;
  }

  text(index) {
    return this.t.strings[index] ?? '';
  }

  isPage(b) {
    return !!b && b.children.some((c) => ((this.record(c)?.type ?? 0) & NAV) !== 0);
  }

  /**
   * A record's actual children. If they are spread over page records (with page-turn buttons), they are
   * gathered again; physical keys and soft keys that are repeated on every page are taken once.
   * @returns {{id:number, page:number}[]}
   */
  expand(b) {
    // A multi-page zone also has the zone's scene next to the pages (BUTTON_T.SetSceneId);
    // the scene is already on every page and is taken from there.
    const isScene = (k) => !!k && (k.type & TYPE.DEST_MASK) === TYPE.IS_SCENE;
    const kids = b.children.map((id) => this.record(id)).filter((k) => !isScene(k) || this.isPage(k));
    if (kids.length > 0 && kids.every((k) => this.isPage(k))) {
      const out = [];
      const seenGlobal = new Set();
      b.children.filter((id) => this.isPage(this.record(id))).forEach((pageId) => {
        const page = this.record(pageId);
        for (const id of page.children) {
          const child = this.record(id);
          if (!child || (child.type & NAV) !== 0) continue;
          if ((child.type & (TYPE.HARD_KEY | TYPE.SOFT_KEY)) !== 0) {
            if (seenGlobal.has(id)) continue;
            seenGlobal.add(id);
            out.push({ id, page: 0 });
          } else {
            out.push({ id, page: page.currentPage || 1 });
          }
        }
      });
      return { children: out, paged: true };
    }
    return { children: b.children.filter((id) => this.record(id)).map((id) => ({ id, page: this.record(id).currentPage || 1 })), paged: false };
  }

  leaveText(type, leave) {
    switch (type) {
      case TYPE.LEAVE_BACK: return `BACK ${leave + 1}`;
      case TYPE.LEAVE_RELATIVE: return `REL ${leave}`;
      case TYPE.LEAVE_ABSOLUTE: {
        const target = this.record(leave);
        return target ? `ABS "${this.text(target.caption)}"` : `ABS ${leave}`;
      }
      case TYPE.LEAVE_LAST: return leave === TYPE.IS_ZONE ? 'LAST zone' : leave === TYPE.IS_SOURCE ? 'LAST source' : leave === TYPE.IS_SCENE ? 'LAST scene' : 'LAST';
      case TYPE.LEAVE_ABSD: return 'ABSD';
      case TYPE.LEAVE_ABSS: return 'ABSS';
      default: return t('type {n}', { n: type >>> 13 });
    }
  }

  /**
   * @param {number} id
   * @param {number} page
   * @param {('root'|'zone'|'inner')} context   what the parent is
   * @returns {import('./build.js').ImportNode|null}
   */
  node(id, page, context, depth = 0) {
    const b = this.record(id);
    if (!b || depth > MAX_DEPTH) return null;
    const type = b.type >>> 0;
    const caption = this.text(b.caption);
    /** @type {import('./build.js').ImportNode} */
    const node = { role: 'item', caption, children: [] };
    const dest = type & TYPE.DEST_MASK;
    if (type & TYPE.HARD_KEY) {
      node.role = 'key';
      node.keyName = keyNameFromCaption(caption) ?? (caption.length === 1 ? `0x${caption.charCodeAt(0).toString(16)}` : caption);
      node.caption = node.keyName;
      node.keyPage = b.currentPage;
    } else if (type & TYPE.SOFT_KEY && !(dest === TYPE.IS_SCENE && b.children.length > 0)) {
      node.role = 'softkey';
    } else if (dest === TYPE.IS_SCENE) {
      // Also the zone's scene, which the serializer puts on every screen as a soft key with children.
      node.role = 'scene';
    } else if (context === 'root') {
      node.role = 'zone';
    } else if (context === 'zone') {
      node.role = dest === TYPE.IS_SOURCE ? 'source' : 'item';
    } else if (dest === TYPE.IS_SOURCE) {
      node.nestedSource = true;
    }

    // Events and codes
    const events = {};
    if (type & TYPE.IS_CHANNEL) {
      const number = '0'.repeat(b.zeroesBeforeChannel) + String(b.channel);
      node.channel = { number, delay: b.channelDelay };
      events.short = [...number].map((d) => {
        const command = `CIFFER_${d}`;
        return { code: { type: 'beo', format: 'F0', link: false, address: 'TV', command, follow: 2 }, notes: [] };
      });
    }
    for (const x of b.ir) {
      const name = EVENT_NAMES[x.event] ?? String(x.event);
      const record = this.t.codes[x.code];
      const result = record ? codeFromRecord(record, { names: this.names }) : { code: null, notes: [], dropped: t('The button refers to code {n}, which does not exist in the file.', { n: x.code }) };
      (events[name] ??= []).push(result);
    }
    node.events = events;
    node.longPress = { onRelease: b.actionOnKeyRelease, timeout: b.longPressTimeout };
    node.hidden = (type & TYPE.HIDDEN) !== 0;

    const { children, paged } = this.expand(b);

    // Navigation after a press
    const leaveType = type & TYPE.LEAVE_MASK;
    if (leaveType === 0 || (paged && leaveType === TYPE.LEAVE_ABSOLUTE)) node.leave = null;
    else if (leaveType === TYPE.LEAVE_ABSOLUTE && b.leave === 0) node.leave = { stay: true, text: 'Rel 1' };
    else node.leave = { stay: false, text: this.leaveText(leaveType, b.leave) };
    const leaveLongType = (type & TYPE.LEAVE_LONG_MASK) >>> 9;
    node.leaveLong = leaveLongType ? this.leaveText(leaveLongType, b.leaveLong) : null;

    if (node.role !== 'key' && node.role !== 'softkey') {
      const menu = this.text(b.menuCaption);
      if (menu !== caption) node.menuCaption = menu;
      if (b.captionColor !== 0xffffff) {
        const c = b.captionColor;
        node.color = `#${[c & 0xff, (c >>> 8) & 0xff, (c >>> 16) & 0xff].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      }
      if (b.images.length > 0) {
        node.image = `#${b.images[0]}`;
        this.usedImages.add(b.images[0]);
        node.imagePosition = type & TYPE.IMAGE_LEFT_OF_TEXT ? 'left' : type & TYPE.IMAGE_RIGHT_OF_TEXT ? 'right' : 'only';
      }
      node.place = { page, row: b.row, column: b.column + 1 };
      node.rect = { left: b.left, top: b.top, width: b.width, height: b.height };
      const enter = type & ENTER_MASK;
      if (node.role === 'source' || node.nestedSource) node.sourceType = enter === TYPE.ENTER_VIDEO ? 'video' : enter === TYPE.ENTER_AUDIO ? 'audio' : null;
      const extras = [];
      if (b.images.length > 1) extras.push(tn(b.images.length - 1, 'The button has {n} image more than the first; only the first was imported.', 'The button has {n} images more than the first; only the first was imported.'));
      if (b.hideGroup) extras.push(t('The button belongs to hide group {n} (shown and hidden together with others); the model has no hide groups.', { n: b.hideGroup }));
      if (b.disablePattern) extras.push(t('The condition for when the button is disabled (pattern {n}) was left out.', { n: b.disablePattern }));
      if (b.irPowerMode !== 255) extras.push(t('The IR strength (nIRStrength={value}) was left out; the built file uses the default strength.', { value: b.irPowerMode }));
      if (b.channelGroup) extras.push(t('Channel group {n} was left out.', { n: b.channelGroup }));
      if (b.alignType) extras.push(t('The text alignment (type {n}) was left out.', { n: b.alignType }));
      if ((type & LAYOUT_MASK) !== 0) extras.push(t('The screen layout (type {n}) was left out; the model uses the grid of 4 × 3 buttons.', { n: (type & LAYOUT_MASK) >>> 29 }));
      if (enter === 0x06000000) extras.push(t('The tool marks the screen as an AV screen (audio and video source at once) based on its name; that mark was left out.'));
      else if (enter === 0x08000000) extras.push(t('The tool marks the screen as a picture-in-picture screen based on its name; that mark was left out.'));
      node.extras = extras;
    }

    if (node.role !== 'key') {
      const inner = node.role === 'zone' ? 'zone' : 'inner';
      for (const child of children) {
        const made = this.node(child.id, child.page, inner, depth + 1);
        // Fixed records (id below 115, e.g. the Scene key, which the serializer attaches to zones) are not the user's.
        if (made && !(made.role !== 'key' && child.id < FIXED_IDS)) node.children.push(made);
      }
    }
    return node;
  }
}

/**
 * Reads a compiled configuration into a button tree.
 *
 * @param {Uint8Array} bytes
 * @param {import('./report.js').ImportReport} report
 * @param {Object} [options]
 * @param {string} [options.name]
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 *        Without the table, B&O codes cannot be given names and are left out (reported).
 * @returns {Promise<import('./build.js').ImportTree>}
 * @throws {import('../cfg/format.js').ConfigFormatError}
 */
export async function readBinary(bytes, report, options = {}) {
  const tables = parseConfig(bytes);
  const check = validateConfig(bytes);
  if (!check.ok) {
    report.info('general', [], t('The file does not pass the remote’s own validation ({error}). It was read anyway; check the result carefully.', { error: check.errors[0] }));
  }
  const reader = new BinaryReader(tables, report, options);
  const rootId = tables.header.beo5StartButtonId;
  const root = reader.record(rootId);
  if (!root) throw new Error(t('The file has no user configuration (root record {id} does not exist).', { id: rootId }));

  const zones = [];
  const rootKeys = [];
  for (const child of reader.expand(root).children) {
    const node = reader.node(child.id, child.page, 'root');
    if (!node) continue;
    if (node.role === 'zone') zones.push(node);
    else if (node.role === 'key' || node.role === 'softkey') rootKeys.push(node);
  }

  const images = new Map();
  for (const index of [...reader.usedImages].sort((a, b) => a - b)) {
    const name = t('Image {n}', { n: images.size + 1 });
    const entry = { name, file: '', asset: null };
    const image = tables.images[index];
    try {
      if (!image) throw new Error(t('The image does not exist in the file’s image table.'));
      entry.asset = await assetFromImageBytes(image.data, { id: `img-imp${images.size + 1}`, name, label: t('Read from a compiled configuration') });
    } catch (e) {
      entry.problem = e.message;
    }
    images.set(`#${index}`, entry);
  }

  report.info('limits', [], t('A compiled file does not contain the tool’s own information: the internal names (stName), the choice of B&O products and their settings, channel lists and favourites, variants that were not put on the remote, and the image file names. Images are therefore called "Image 1", "Image 2" and so on.'));
  report.info('limits', [], t('Identical records are shared in a compiled file (for example the same key in several sources). They were imported as independent copies everywhere they are used; whether two buttons were originally one and the same cannot be seen.'));
  report.info('limits', [], t('The original order of the buttons is not in the file, only their positions. The buttons were imported page by page; buttons whose position does not follow from the order have been given a fixed position.'));
  report.info('limits', [], t('The remote’s fixed parts (the zone list’s keys, digits, setup and service menu) were not imported; they come from the base configuration when the design is built.'));
  const glyphs = tables.font.glyphs.length;
  if (glyphs > 0) {
    report.info('limits', [], tn(glyphs,
      'The file contains {n} extra glyph (for a character above U+0100). It was not imported; the texts are there, but the character is not drawn until a glyph is supplied for it.',
      'The file contains {n} extra glyphs (for characters above U+0100). They were not imported; the texts are there, but the characters are not drawn until glyphs are supplied for them.'));
  }
  report.source = { type: 'bin', description: t('Compiled Beo5 configuration ({n} bytes, format version {major}.{minor})', { n: bytes.length, major: tables.header.major, minor: tables.header.minor }) };
  return { name: options.name || t('Imported configuration'), zones, rootKeys, images };
}
