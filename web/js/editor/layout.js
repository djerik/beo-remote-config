// Placement of screen buttons in the grid.
//
// Buttons with a valid, free `position` get that cell. The rest flow into
// the free cells in order, page by page. This is the editor's own
// approximation; the final placement is decided by the compiler in js/cfg/.

import { GRID } from '../design/model.js';

/**
 * The grid the editor works with. It starts as GRID from the model; the UI
 * sets it to the selected remote's grid (js/design/models.js) with setGrid().
 */
export const grid = { rows: GRID.rows, columns: GRID.columns };

/** @returns {boolean} true if the grid changed */
export function setGrid(next) {
  const rows = Number(next?.rows);
  const columns = Number(next?.columns);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || rows > 12 || columns > 6) return false;
  if (rows === grid.rows && columns === grid.columns) return false;
  grid.rows = rows;
  grid.columns = columns;
  return true;
}

export const cellsPerPage = (g = grid) => g.rows * g.columns;

export function cellIndex(position, g = grid) {
  return (position.page - 1) * cellsPerPage(g) + (position.row - 1) * g.columns + (position.column - 1);
}

export function cellPosition(index, g = grid) {
  const page = Math.floor(index / cellsPerPage(g)) + 1;
  const inPage = index % cellsPerPage(g);
  return { page, row: Math.floor(inPage / g.columns) + 1, column: (inPage % g.columns) + 1 };
}

function validPosition(p, g) {
  return (
    p &&
    Number.isInteger(p.page) && p.page >= 1 && p.page <= 99 &&
    Number.isInteger(p.row) && p.row >= 1 && p.row <= g.rows &&
    Number.isInteger(p.column) && p.column >= 1 && p.column <= g.columns
  );
}

/**
 * @param {Array} buttons
 * @param {{rows:number, columns:number}} [g]  the grid (default: the current one)
 * @returns {{ pages: Array<Array<object|null>>, where: Map<string, {page:number,row:number,column:number,fixed:boolean}>, conflicts: string[] }}
 *   conflicts: ids of buttons whose fixed position was invalid or taken
 */
export function layoutButtons(buttons, g = grid) {
  const cells = new Map(); // cell index → button
  const where = new Map();
  const conflicts = [];
  const flowing = [];

  for (const button of buttons || []) {
    if (button.position) {
      if (validPosition(button.position, g) && !cells.has(cellIndex(button.position, g))) {
        cells.set(cellIndex(button.position, g), button);
        where.set(button.id, { ...button.position, fixed: true });
        continue;
      }
      conflicts.push(button.id);
    }
    flowing.push(button);
  }

  let next = 0;
  for (const button of flowing) {
    while (cells.has(next)) next += 1;
    cells.set(next, button);
    where.set(button.id, { ...cellPosition(next, g), fixed: false });
    next += 1;
  }

  const last = cells.size ? Math.max(...cells.keys()) : 0;
  const perPage = cellsPerPage(g);
  const pageCount = Math.floor(last / perPage) + 1;
  const pages = [];
  for (let p = 0; p < pageCount; p += 1) {
    const page = [];
    for (let i = 0; i < perPage; i += 1) page.push(cells.get(p * perPage + i) ?? null);
    pages.push(page);
  }
  return { pages, where, conflicts };
}
