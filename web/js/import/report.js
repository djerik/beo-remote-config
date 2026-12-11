// The import report: what was included, what was approximated and what was
// left out - per element, so nothing disappears silently.
//
// Each entry has a level ('approx' = approximated, 'dropped' = left out, 'info' =
// information), a kind (`kind`, a fixed key the tests can look up), a place
// (`path`, the names from the zone downwards) and a text in the chosen language.

import { t } from '../i18n.js';

/** @typedef {('approx'|'dropped'|'info')} ReportLevel */

/** Headings for the kinds, in the order they are shown. */
const KIND_TITLES = Object.freeze({
  // Left out
  'code-unsupported': () => t('Codes that cannot be expressed'),
  event: () => t('Events the model does not have'),
  scene: () => t('Scenes'),
  'nested-source': () => t('Sources inside menus'),
  hidden: () => t('Hidden buttons and sources'),
  'no-display': () => t('Variants the tool does not put on the remote'),
  'soft-key': () => t('Fixed soft keys in zones and sources'),
  'zone-key': () => t('Keys outside the sources'),
  'image-missing': () => t('Missing images'),
  image: () => t('Images'),
  attributes: () => t('Settings the model does not have'),
  'unknown-element': () => t('Unknown elements'),
  // Approximated
  bitstream: () => t('BITSTREAM codes converted to raw timings'),
  'code-approx': () => t('Codes with details that cannot be expressed'),
  channel: () => t('Channel buttons'),
  'deep-menu': () => t('Sub-menus deeper than one level'),
  'menu-caption': () => t('Separate menu caption'),
  position: () => t('Position'),
  geometry: () => t('Size and alignment'),
  leave: () => t('Navigation after a press'),
  'long-press': () => t('Long-press time'),
  'submenu-keys': () => t('Keys in sub-menus'),
  'empty-key': () => t('Keys without codes'),
  'zone-item': () => t('Buttons directly in the zone'),
  'source-type': () => t('Source type'),
  color: () => t('Text colour on zones and sources'),
  // Information
  product: () => t('B&O products'),
  'base-keys': () => t('The zone list’s keys'),
  limits: () => t('What the file does not contain'),
  general: () => t('General'),
});

const LEVEL_ORDER = Object.freeze(['dropped', 'approx', 'info']);

export class ImportReport {
  constructor() {
    /** @type {{level:ReportLevel, kind:string, path:string[], text:string}[]} */
    this.items = [];
    /** Count of what was included. */
    this.counts = { zones: 0, sources: 0, buttons: 0, keys: 0, codes: 0, images: 0 };
    /** @type {{name:string, file:string, usedBy:string[]}[]} images the configuration refers to but which were not supplied */
    this.missingImages = [];
    /** File type and other information about the source, for the heading in the dialog. */
    this.source = { type: '', description: '' };
  }

  /**
   * @param {ReportLevel} level
   * @param {string} kind
   * @param {string[]} path   the names from the zone downwards; empty for the whole file
   * @param {string} text     in the chosen language
   */
  add(level, kind, path, text) {
    this.items.push({ level, kind, path: [...(path || [])], text });
  }

  approx(kind, path, text) {
    this.add('approx', kind, path, text);
  }

  dropped(kind, path, text) {
    this.add('dropped', kind, path, text);
  }

  info(kind, path, text) {
    this.add('info', kind, path, text);
  }

  /** Number of entries per level. */
  totals() {
    const out = { approx: 0, dropped: 0, info: 0 };
    for (const item of this.items) out[item.level] += 1;
    return out;
  }

  /** The entries for one place (and optionally one kind), for the tests. */
  at(path, kind) {
    const key = path.join('\u0000');
    return this.items.filter((item) => item.path.join('\u0000') === key && (!kind || item.kind === kind));
  }

  /**
   * The entries grouped for display: first left out, then approximated, then information; within
   * each level one group per kind.
   * @returns {{level:ReportLevel, kind:string, title:string, items:{where:string, text:string}[]}[]}
   */
  groups() {
    const out = [];
    for (const level of LEVEL_ORDER) {
      const byKind = new Map();
      for (const item of this.items) {
        if (item.level !== level) continue;
        if (!byKind.has(item.kind)) byKind.set(item.kind, []);
        byKind.get(item.kind).push({ where: wherePath(item.path), text: item.text });
      }
      const order = Object.keys(KIND_TITLES);
      const kinds = [...byKind.keys()].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
      for (const kind of kinds) {
        out.push({ level, kind, title: (KIND_TITLES[kind] ?? (() => kind))(), items: byKind.get(kind) });
      }
    }
    return out;
  }

  /** The report as plain text (for tests, logs and copying). */
  toText() {
    const lines = [];
    const c = this.counts;
    lines.push(t('Imported: {zones} zones, {sources} sources, {buttons} screen buttons, {keys} keys, {codes} codes, {images} images.', c));
    const titles = { dropped: t('Left out'), approx: t('Approximated'), info: t('Information') };
    for (const group of this.groups()) {
      lines.push('', `${titles[group.level]} - ${group.title} (${group.items.length})`);
      for (const item of group.items) lines.push(`  ${item.where ? `${item.where}: ` : ''}${item.text}`);
    }
    return lines.join('\n');
  }
}

/** A place as readable text: "Living room › TV › Menu". */
export function wherePath(path) {
  return (path || []).filter((p) => p !== '').join(' › ');
}
