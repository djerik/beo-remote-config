// Design changes from drag and drop and other direct manipulation in the UI.
//
// Pure functions without DOM: they change the design (or list) they are given, and
// are called inside store.update() so they can be undone. Tested in
// web/tests/editor/ops.test.mjs.

import { createButton } from '../design/model.js';
import { t } from '../i18n.js';
import { cellIndex, layoutButtons } from './layout.js';

/** Move an item in a list from index `from` to index `to` (after removal). */
export function moveInList(list, from, to) {
  if (!Array.isArray(list) || from === to || from < 0 || from >= list.length) return false;
  const target = Math.max(0, Math.min(list.length - 1, to));
  const [item] = list.splice(from, 1);
  list.splice(target, 0, item);
  return target !== from;
}

const samePlace = (a, b) => a && b && a.page === b.page && a.row === b.row && a.column === b.column;

/**
 * Put the button `movedId` in cell `target` on the shown level. If the cell is taken,
 * the two buttons swap places; if it is empty, the button gets a fixed position there.
 * @param {object[]} list   the button list (the source's buttons or a submenu)
 * @param {string} movedId
 * @param {{page:number,row:number,column:number}} target  1-based
 * @param {{rows:number,columns:number}} grid
 * @returns {boolean} true if anything changed
 */
export function placeButton(list, movedId, target, grid) {
  const moved = list.find((b) => b.id === movedId);
  if (!moved) return false;
  const layout = layoutButtons(list, grid);
  const from = layout.where.get(movedId);
  if (samePlace(from, target)) return false;
  const pageCells = layout.pages[target.page - 1];
  const occupant = pageCells ? pageCells[(target.row - 1) * grid.columns + (target.column - 1)] : null;

  if (!occupant) {
    moved.position = { page: target.page, row: target.row, column: target.column };
    return true;
  }

  // Swap: both the list order and the fixed positions are swapped, so two buttons
  // that flow automatically keep flowing.
  const ia = list.indexOf(moved);
  const ib = list.indexOf(occupant);
  [list[ia], list[ib]] = [occupant, moved];
  const [pa, pb] = [moved.position, occupant.position];
  if (pb) moved.position = pb;
  else delete moved.position;
  if (pa) occupant.position = pa;
  else delete occupant.position;

  // If they do not land where they should (e.g. when other fixed positions are in the way), both get fixed positions.
  const after = layoutButtons(list, grid);
  if (!samePlace(after.where.get(moved.id), target) || !samePlace(after.where.get(occupant.id), from)) {
    moved.position = { page: target.page, row: target.row, column: target.column };
    occupant.position = { page: from.page, row: from.row, column: from.column };
  }
  return true;
}

/**
 * New button at a given position (an empty cell that is clicked or has an image dropped on it).
 * @returns {object} the button
 */
export function addButtonAt(list, target, label = t('New button')) {
  const button = createButton(label);
  if (target) button.position = { page: target.page, row: target.row, column: target.column };
  list.push(button);
  return button;
}

/** Find a source in the design: { zone, source, index } or null. */
export function locateSource(design, sourceId) {
  for (const zone of design.zones) {
    const index = zone.sources.findIndex((s) => s.id === sourceId);
    if (index >= 0) return { zone, source: zone.sources[index], index };
  }
  return null;
}

/**
 * Move a source to a position in a room (the same one or another). `index` is the
 * position in the target room's list as it looks before the source is removed; if
 * omitted, the source goes last.
 * @returns {boolean} true if anything changed
 */
export function moveSourceTo(design, sourceId, toZoneId, index) {
  const found = locateSource(design, sourceId);
  const target = design.zones.find((z) => z.id === toZoneId);
  if (!found || !target) return false;
  let at = Number.isInteger(index) ? Math.max(0, Math.min(index, target.sources.length)) : target.sources.length;
  if (found.zone === target) {
    if (at > found.index) at -= 1;
    if (at === found.index) return false;
  }
  found.zone.sources.splice(found.index, 1);
  target.sources.splice(Math.min(at, target.sources.length), 0, found.source);
  return true;
}

/** The first free cell on a page, or null. */
export function firstFreeCell(list, page, grid) {
  const layout = layoutButtons(list, grid);
  const cells = layout.pages[page - 1] ?? [];
  for (let i = 0; i < grid.rows * grid.columns; i += 1) {
    if (!cells[i]) return { page, row: Math.floor(i / grid.columns) + 1, column: (i % grid.columns) + 1 };
  }
  return null;
}

/** Number of pages the source's buttons fill (at least one). */
export function pageCount(list, grid) {
  return layoutButtons(list, grid).pages.length;
}

export { cellIndex };
