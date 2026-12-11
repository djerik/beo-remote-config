// Duplicate and move zones, sources and buttons. Pure logic, no DOM.
//
// A copy gets new ids all the way down (sources, buttons, submenu buttons and
// devices), so nothing in the design shares an id with the original. Images are
// shared: they live in design.images and are referenced by imageId.

import { newId } from '../design/model.js';
import { t } from '../i18n.js';

/** The prefix of an id ("b-…" → "b"); favourite buttons ("fav-12-…") become ordinary buttons in a copy. */
const prefixOf = (id, fallback) => {
  const m = /^([a-z]+)-/.exec(String(id ?? ''));
  return m && m[1] !== 'fav' ? m[1] : fallback;
};

/**
 * Copy of a button with new ids, also in the submenu.
 * @param {object} button
 * @param {{keepPosition?: boolean}} [options]  a copy in the same list must not keep a fixed position
 */
export function cloneButton(button, { keepPosition = false } = {}) {
  const copy = structuredClone(button);
  copy.id = newId(prefixOf(button.id, 'b'));
  if (!keepPosition) delete copy.position;
  // The submenu is a new list, so its buttons can keep their positions.
  if (Array.isArray(copy.children)) copy.children = copy.children.map((child) => cloneButton(child, { keepPosition: true }));
  return copy;
}

/**
 * The suffix on a copy's name, including the translated one ("(copy)", "(copy 2)"), so a
 * copy of a copy does not get two suffixes, whichever language the first was made in.
 * "(kopi)" matches names made by earlier Danish-only versions.
 */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const suffixPattern = (template) =>
  template
    .split(/(\{name\}|\{n\})/)
    .map((part) => (part === '{name}' ? '' : part === '{n}' ? '\\d+' : escapeRegExp(part)))
    .join('');
const COPY_SUFFIX = new RegExp(
  `\\s*(?:\\(kopi(?: \\d+)?\\)|${suffixPattern(t('{name} (copy)')).trim()}|${suffixPattern(t('{name} (copy {n})')).trim()})$`,
);

/** A name not already in use: "TV (copy)", "TV (copy 2)" … */
export function copyName(name, taken) {
  const base = String(name ?? '').replace(COPY_SUFFIX, '') || t('Untitled');
  const used = new Set(taken);
  let candidate = t('{name} (copy)', { name: base });
  for (let n = 2; used.has(candidate); n += 1) candidate = t('{name} (copy {n})', { name: base, n });
  return candidate;
}

/** Copy of a source with new ids. Favourite buttons stay favourites (the id keeps the channel number). */
export function cloneSource(source, name) {
  const copy = structuredClone(source);
  copy.id = newId('s');
  if (name !== undefined) copy.name = name;
  const renew = (buttons) => {
    for (const button of buttons || []) {
      const fav = /^(fav-\d+)-/.exec(String(button.id ?? ''));
      button.id = newId(fav ? fav[1] : prefixOf(button.id, 'b'));
      renew(button.children);
    }
  };
  renew(copy.buttons);
  if (Array.isArray(copy.devices)) for (const device of copy.devices) device.id = newId('d');
  return copy;
}

/** Copy of a zone with all its sources and the zone's own keys. */
export function cloneZone(zone, name) {
  const copy = structuredClone(zone);
  copy.id = newId('z');
  if (name !== undefined) copy.name = name;
  copy.sources = zone.sources.map((source) => cloneSource(source));
  return copy;
}

const findZone = (design, id) => design.zones.find((z) => z.id === id) ?? null;

/** Insert a copy of the zone right after it. Returns the copy. */
export function duplicateZone(design, zoneId) {
  const zone = findZone(design, zoneId);
  if (!zone) throw new Error(t('The zone no longer exists.'));
  const copy = cloneZone(zone, copyName(zone.name, design.zones.map((z) => z.name)));
  design.zones.splice(design.zones.indexOf(zone) + 1, 0, copy);
  return copy;
}

/** Insert a copy of the source right after it in the same zone. Returns the copy. */
export function duplicateSource(design, zoneId, sourceId) {
  const zone = findZone(design, zoneId);
  const source = zone?.sources.find((s) => s.id === sourceId);
  if (!source) throw new Error(t('The source no longer exists.'));
  const copy = cloneSource(source, copyName(source.name, zone.sources.map((s) => s.name)));
  zone.sources.splice(zone.sources.indexOf(source) + 1, 0, copy);
  return copy;
}

/**
 * Move a source to another zone (at its end). The source keeps its id.
 * Keys the source inherited from the old zone (zone.hardKeys) do not come along.
 */
export function moveSource(design, fromZoneId, sourceId, toZoneId) {
  const from = findZone(design, fromZoneId);
  const to = findZone(design, toZoneId);
  const source = from?.sources.find((s) => s.id === sourceId);
  if (!source || !to) throw new Error(t('The source or the zone no longer exists.'));
  if (from === to) return source;
  from.sources.splice(from.sources.indexOf(source), 1);
  to.sources.push(source);
  return source;
}

/** Append a copy of the source to another (or the same) zone. Returns the copy. */
export function copySourceTo(design, fromZoneId, sourceId, toZoneId) {
  const from = findZone(design, fromZoneId);
  const to = findZone(design, toZoneId);
  const source = from?.sources.find((s) => s.id === sourceId);
  if (!source || !to) throw new Error(t('The source or the zone no longer exists.'));
  const taken = to.sources.map((s) => s.name);
  const copy = cloneSource(source, taken.includes(source.name) ? copyName(source.name, taken) : source.name);
  to.sources.push(copy);
  return copy;
}

/** All ids in a design (zones, sources, buttons, devices), for checking uniqueness. */
export function allIds(design) {
  const ids = [];
  const fromButtons = (buttons) => {
    for (const button of buttons || []) {
      ids.push(button.id);
      fromButtons(button.children);
    }
  };
  for (const zone of design.zones) {
    ids.push(zone.id);
    for (const source of zone.sources) {
      ids.push(source.id);
      fromButtons(source.buttons);
      for (const device of source.devices || []) ids.push(device.id);
    }
  }
  return ids;
}
