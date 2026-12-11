// Centre: the remote's screen as an editing surface, and the tabs "When the source
// is selected" and "Keys and wheel". The screen is drawn from the model's dimensions
// (js/design/models.js): screen, title bar, grid, cells and glass keys.

import { EVENTS, HARD_KEYS } from '../design/model.js';
import { modelOf } from '../design/models.js';
import { t, tn } from '../i18n.js';
import { effectiveKey } from './activity.js';
import { addCodeButtons, codeRows, headExtensions, originBadge } from './code-list.js';
import { summariseCodes } from './codes.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { imagePositionOf } from './image-position.js';
import { layoutButtons } from './layout.js';
import { layoutSources } from '../cfg/compile.js';
import { placeButton } from './ops.js';
import { cellAssetFromFile, dragHasFiles, imageFiles } from './picture-io.js';
import { charCount, problemsFor } from './problems.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BUTTON_TYPE = 'application/x-beo-button';

const softKeyIcon = (key) => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const paths = { '+': ['M12 6v12M6 12h12'], '↺': ['M7 8.5A7 7 0 1 1 5.6 15', 'M7 3.8v4.7h4.7'], '⌓': ['M4 16a8 8 0 0 1 16 0Z'] }[key] ?? [];
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  if (!paths.length) {
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', '12');
    text.setAttribute('y', '16');
    text.setAttribute('text-anchor', 'middle');
    text.textContent = key;
    svg.append(text);
  }
  return svg;
};

const SOFT_KEY_TITLES = { '+': t('Digits (+)'), '↺': t('Back (↺)'), '⌓': t('Scene (⌓)') };

const hasCodes = (events) => Boolean(events) && Object.values(events).some((list) => Array.isArray(list) && list.length);

/**
 * @param {Object} ctx  shared state and actions from main.js
 * @returns {{node: HTMLElement, render: () => void}}
 */
export function createStage(ctx) {
  const { store } = ctx;
  const node = h('div', { class: 'stage', id: 'stage' });
  let dragId = null;
  let scale = 2;
  let zoneScreenPage = 1;

  // Screen scale: one screen pixel = --u CSS pixels, as large as the centre column allows (at most 2).
  const measure = () => {
    const model = modelOf(store.design);
    const width = node.clientWidth - 48;
    const height = Math.max(260, (node.closest('.col-centre')?.clientHeight ?? 700) - 210);
    let u = Math.min(width / (model.screenPx.width + 16), height / (model.screenPx.height + 48), 2);
    u = u >= 1 ? Math.floor(u * 4) / 4 : Math.max(0.6, Math.floor(u * 20) / 20);
    if (u !== scale) {
      scale = u;
      node.style.setProperty('--u', `${u}px`);
    }
  };
  node.style.setProperty('--u', `${scale}px`);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(node);

  // --- Screen ---------------------------------------------------------------------

  function cellNode(model, button, index, page, problems) {
    const g = model.grid;
    const column = index % g.columns;
    const row = Math.floor(index / g.columns);
    const at = { page, row: row + 1, column: column + 1 };
    const align = column === 0 ? 'c0' : column === g.columns - 1 ? 'c2' : 'c1';
    const ui = store.ui;
    const common = {
      role: 'gridcell',
      tabindex: '0',
      dataset: { row: String(at.row), column: String(at.column), fk: button ? `cell-${button.id}` : `cell-${page}-${at.row}-${at.column}` },
      ondragover: (event) => {
        if (!(dragId || dragHasFiles(event))) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = dragId ? 'move' : 'copy';
        event.currentTarget.classList.add('drop-target');
      },
      ondragleave: (event) => event.currentTarget.classList.remove('drop-target'),
      ondrop: (event) => {
        event.preventDefault();
        event.currentTarget.classList.remove('drop-target');
        const files = imageFiles(event.dataTransfer?.files);
        if (files.length) {
          dropImage(files[0], at, button);
          return;
        }
        const moved = dragId;
        dragId = null;
        if (!moved) return;
        store.update(() => {
          if (placeButton(ctx.levelList(), moved, at, model.grid)) {
            store.ui.buttonId = moved;
            store.ui.select = 'button';
            store.ui.page = at.page;
          }
        });
      },
      onkeydown: (event) => onCellKey(event, model, index, button, at),
    };

    if (!button) {
      const selected = ui.select === 'cell' && ui.cell && ui.cell.page === page && ui.cell.row === at.row && ui.cell.column === at.column;
      return h('div', {
        ...common,
        class: `cell empty ${align}${selected ? ' selected' : ''}`,
        'aria-label': t('Empty position, row {row}, column {column}', { row: at.row, column: at.column }),
        onclick: () => store.setUi({ select: 'cell', cell: at, buttonId: null }),
        ondblclick: () => ctx.addButton(at),
      }, h('span', { class: 'plus', 'aria-hidden': 'true' }, '+'));
    }

    const asset = button.imageId ? store.design.images[button.imageId] : null;
    const position = imagePositionOf(button);
    const onlyImage = Boolean(asset) && position === 'only';
    const mine = problemsFor(problems, button.id);
    const tooLong = !onlyImage && charCount(button.label) > model.maxCaption;
    const selected = ui.select === 'button' && ui.buttonId === button.id;
    const colour = /^#[0-9a-f]{6}$/i.test(button.color || '') ? button.color : null;
    const img = asset
      ? h('img', {
          class: 'cimg',
          src: asset.dataUrl,
          alt: '',
          draggable: false,
          style: { width: `calc(${asset.width} * var(--u))`, height: `calc(${asset.height} * var(--u))` },
        })
      : null;
    const caption = onlyImage ? null : h('span', { class: 'cap', style: colour ? { color: colour } : null }, button.label || '');
    const parts = position === 'right' ? [caption, img] : [img, caption];
    return h('div', {
      ...common,
      class: `cell ${align}${onlyImage ? ' tile' : ''}${selected ? ' selected' : ''}${mine.length ? ' warn' : ''}${tooLong ? ' long' : ''}${button.children?.length ? ' has-sub' : ''}`,
      draggable: 'true',
      'aria-label': [button.label || t('Picture field'), button.children?.length ? t('has submenu') : null, mine.length ? tn(mine.length, '{n} problem', '{n} problems') : null].filter(Boolean).join(', '),
      'aria-selected': String(selected),
      title: mine.map((p) => p.text).join('\n') || null,
      onclick: () => store.setUi({ select: 'button', buttonId: button.id, cell: null }),
      ondblclick: () => {
        if (!store.parent && button.children?.length) ctx.openSubmenu(button.id);
        else ctx.focusField('label');
      },
      ondragstart: (event) => {
        dragId = button.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(BUTTON_TYPE, button.id);
        event.dataTransfer.setData('text/plain', button.label || button.id);
        event.currentTarget.classList.add('dragging');
      },
      ondragend: (event) => {
        dragId = null;
        event.currentTarget.classList.remove('dragging');
        node.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
      },
    },
    parts,
    mine.length ? h('span', { class: 'wtri', 'aria-hidden': 'true' }) : null,
    button.children?.length ? h('span', { class: 'subdots', 'aria-hidden': 'true' }) : null,
    icon('grip', 'grip'));
  }

  async function dropImage(file, at, button) {
    const model = modelOf(store.design);
    try {
      const asset = await cellAssetFromFile(file, model.cellPx);
      store.update((design) => {
        design.images[asset.id] = asset;
        const list = ctx.levelList();
        let target = button ? list.find((b) => b.id === button.id) : null;
        if (!target) {
          target = ctx.newButtonAt(list, at, asset.name.slice(0, model.maxCaption));
          target.imagePosition = 'only';
        }
        target.imageId = asset.id;
        store.ui.buttonId = target.id;
        store.ui.select = 'button';
      });
      ctx.say('info', t('The picture {file} has been put on the button ({w} × {h} pixels).', { file: file.name, w: asset.width, h: asset.height }));
    } catch (error) {
      ctx.say('error', error.message);
    }
  }

  function onCellKey(event, model, index, button, at) {
    const g = model.grid;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -g.columns, ArrowDown: g.columns };
    if (moves[event.key] != null) {
      const next = index + moves[event.key];
      if (next >= 0 && next < g.rows * g.columns) {
        event.preventDefault();
        node.querySelectorAll('.grid .cell')[next]?.focus();
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!button) ctx.addButton(at);
      else if (event.key === 'Enter' && !store.parent && button.children?.length && store.ui.buttonId === button.id) ctx.openSubmenu(button.id);
      else store.setUi({ select: 'button', buttonId: button.id });
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && button) {
      event.preventDefault();
      ctx.deleteButton(button.id);
    }
  }

  function renderScreen(zone, source, model, problems) {
    const parent = store.parent;
    const buttons = store.buttons;
    const layout = layoutButtons(buttons, model.grid);
    const pageCount = layout.pages.length;
    const page = Math.min(Math.max(1, store.ui.page), pageCount + 1);
    if (page !== store.ui.page) store.ui.page = page;
    const pages = Math.max(pageCount, page);
    const cells = layout.pages[page - 1] ?? new Array(model.grid.rows * model.grid.columns).fill(null);
    const multi = pages > 1;
    const go = (delta) => store.setUi({ page: ((page - 1 + delta + pages) % pages) + 1, select: store.ui.select === 'button' || store.ui.select === 'cell' ? 'source' : store.ui.select });

    const titleText = parent ? (parent.label || t('(no text)')) : (source.name || '');
    // The cells are placed at their pixel positions from the model (Beo6 has gaps between the cells).
    const px = (n) => `calc(${n} * var(--u))`;
    const cellBox = (index) => {
      const column = index % model.grid.columns;
      const row = Math.floor(index / model.grid.columns);
      const left = model.columnPx[column];
      const top = model.rowPx ? model.rowPx[row] : model.titlePx + row * model.cellPx.height;
      const width = model.rowPx ? model.cellPx.width : (model.columnPx[column + 1] ?? model.screenPx.width) - left;
      return { left: px(left), top: px(top), width: px(width), height: px(model.cellPx.height) };
    };
    const softKeyNode = (key, inScreen, index) => {
      const back = key === '↺';
      const active = back && Boolean(parent);
      const style = inScreen ? { left: px(model.columnPx[index]), top: px(model.softKeyPx.top), width: px(model.softKeyPx.width), height: px(model.softKeyPx.height) } : null;
      return h(back ? 'button' : 'span', {
        type: back ? 'button' : null,
        class: `softkey${active ? ' active' : ''}${inScreen ? ' in-screen' : ''}`,
        style,
        title: back ? (parent ? t('Back from the submenu') : SOFT_KEY_TITLES[key]) : SOFT_KEY_TITLES[key] ?? key,
        'aria-label': back ? t('Back') : null,
        disabled: back ? !parent : null,
        onclick: back ? () => ctx.closeSubmenu() : null,
      }, softKeyIcon(key));
    };
    const inScreenKeys = Boolean(model.softKeyPx);
    const screen = h('div', {
      class: `screen ${model.orientation}`,
      'aria-label': t('{model} screen, {w} × {h} pixels', { model: model.name, w: model.screenPx.width, h: model.screenPx.height }),
      style: { width: px(model.screenPx.width), height: px(model.screenPx.height) },
    },
    h('div', { class: 'titleline', style: { height: px(model.titlePx) } },
      multi ? h('button', { type: 'button', class: 'arrow', 'aria-label': t('Previous page'), dataset: { fk: 'page-prev' }, onclick: () => go(-1) }, '<-') : h('span'),
      h('span', { class: 'title-text' }, titleText),
      multi ? h('button', { type: 'button', class: 'arrow', 'aria-label': t('Next page'), dataset: { fk: 'page-next' }, onclick: () => go(1) }, '->') : h('span')),
    h('div', { class: 'grid', role: 'grid', 'aria-label': t('Buttons on page {page}', { page }) },
      cells.map((button, index) => {
        const cell = cellNode(model, button, index, page, problems);
        Object.assign(cell.style, cellBox(index));
        return cell;
      })),
    inScreenKeys ? h('div', { class: 'softkeys-in', 'aria-label': t('Soft keys') }, model.softKeys.map((key, i) => softKeyNode(key, true, i))) : null);

    const softKeys = model.softKeys.length && !inScreenKeys
      ? h('div', { class: 'softkeys', 'aria-label': t('Keys printed on the glass'), style: { gridTemplateColumns: `repeat(${model.softKeys.length}, 1fr)` } },
          model.softKeys.map((key) => softKeyNode(key, false)))
      : null;

    const device = h('div', { class: `device ${model.id}` }, h('div', { class: 'glass' }, screen, softKeys));

    const dots = Array.from({ length: pages }, (_, i) => h('button', {
      type: 'button',
      'aria-label': t('Page {page}', { page: i + 1 }),
      'aria-current': i + 1 === page ? 'true' : null,
      onclick: () => store.setUi({ page: i + 1 }),
    }));
    const extraPage = page > pageCount;
    const lastEmpty = !extraPage && layout.pages[pageCount - 1].every((cell) => !cell);
    const below = h('div', { class: 'below-screen' },
      h('div', { class: 'pager' },
        multi ? [h('span', { class: 'dots' }, dots), h('span', null, t('Page {page} of {pages}', { page, pages }))] : h('span', null, t('1 page')),
        h('button', { type: 'button', class: 'text-btn', dataset: { fk: 'page-new' }, disabled: extraPage || lastEmpty, onclick: () => store.setUi({ page: pageCount + 1, select: 'source' }) }, t('+ New page'))),
      extraPage ? h('p', { class: 'hintline' }, t('New, empty page. It disappears again if no button is placed on it.')) : null,
      h('div', { class: 'hintline' },
        h('span', null, t('Click to select')),
        h('span', null, icon('grip'), t('Drag to move')),
        h('span', null, t('Drag a picture onto a position')),
        h('span', null, parent ? t('↺ goes back') : t('Double-click opens a submenu'))));

    return h('section', { class: 'panel-screen' }, device, below);
  }

  // --- The room's screen ---------------------------------------------------------------
  // What the remote shows when the room is selected: the room's name as title and
  // the sources placed as the compiler does it (layoutSources: video on the left, audio
  // on the right, other in the middle). Clicking a source opens it.

  function renderZoneScreen(zone, model) {
    const g = model.grid;
    const places = layoutSources(zone.sources);
    const pageCount = Math.max(1, ...places.map((p) => p.page));
    const page = Math.min(Math.max(1, zoneScreenPage), pageCount);
    const px = (n) => `calc(${n} * var(--u))`;
    const cellBox = (row, column) => {
      const left = model.columnPx[column];
      const top = model.rowPx ? model.rowPx[row] : model.titlePx + row * model.cellPx.height;
      const width = model.rowPx ? model.cellPx.width : (model.columnPx[column + 1] ?? model.screenPx.width) - left;
      return { left: px(left), top: px(top), width: px(width), height: px(model.cellPx.height) };
    };
    const cells = [];
    for (let row = 0; row < g.rows; row += 1) {
      for (let column = 0; column < g.columns; column += 1) {
        const index = places.findIndex((p) => p.page === page && p.row === row + 1 && p.column === column + 1);
        const source = index >= 0 ? zone.sources[index] : null;
        const align = column === 0 ? 'c0' : column === g.columns - 1 ? 'c2' : 'c1';
        if (!source) {
          cells.push(h('div', { class: `cell empty zone-empty ${align}`, style: cellBox(row, column), 'aria-hidden': 'true' }));
          continue;
        }
        const asset = source.imageId ? store.design.images[source.imageId] : null;
        const onlyImage = Boolean(asset) && imagePositionOf(source) === 'only';
        cells.push(h('div', {
          class: `cell ${align}${onlyImage ? ' tile' : ''}`,
          role: 'gridcell',
          tabindex: '0',
          style: cellBox(row, column),
          'aria-label': t('Open the source {name}', { name: source.name || '' }),
          title: t('Open the source {name}', { name: source.name || '' }),
          onclick: () => ctx.selectSource(zone.id, source.id),
          onkeydown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              ctx.selectSource(zone.id, source.id);
            }
          },
        },
        asset ? h('img', { class: 'cimg', src: asset.dataUrl, alt: '', draggable: false, style: { width: px(asset.width), height: px(asset.height) } }) : null,
        onlyImage ? null : h('span', { class: 'cap' }, source.name || '')));
      }
    }
    const multi = pageCount > 1;
    const go = (delta) => {
      zoneScreenPage = ((page - 1 + delta + pageCount) % pageCount) + 1;
      render();
    };
    const inScreenKeys = Boolean(model.softKeyPx);
    const keyNode = (key, i) => h('span', {
      class: `softkey${inScreenKeys ? ' in-screen' : ''}`,
      style: inScreenKeys ? { left: px(model.columnPx[i]), top: px(model.softKeyPx.top), width: px(model.softKeyPx.width), height: px(model.softKeyPx.height) } : null,
      title: SOFT_KEY_TITLES[key] ?? key,
    }, softKeyIcon(key));
    const screen = h('div', {
      class: `screen ${model.orientation}`,
      style: { width: px(model.screenPx.width), height: px(model.screenPx.height) },
    },
    h('div', { class: 'titleline', style: { height: px(model.titlePx) } },
      multi ? h('button', { type: 'button', class: 'arrow', 'aria-label': t('Previous page'), onclick: () => go(-1) }, '<-') : h('span'),
      h('span', { class: 'title-text' }, zone.name || ''),
      multi ? h('button', { type: 'button', class: 'arrow', 'aria-label': t('Next page'), onclick: () => go(1) }, '->') : h('span')),
    h('div', { class: 'grid', role: 'grid', 'aria-label': t('Sources in {name}', { name: zone.name || '' }) }, cells),
    inScreenKeys ? h('div', { class: 'softkeys-in' }, model.softKeys.map(keyNode)) : null);
    const softKeys = model.softKeys.length && !inScreenKeys
      ? h('div', { class: 'softkeys', style: { gridTemplateColumns: `repeat(${model.softKeys.length}, 1fr)` } }, model.softKeys.map(keyNode))
      : null;
    const device = h('div', { class: `device ${model.id}` }, h('div', { class: 'glass' }, screen, softKeys));
    const below = h('div', { class: 'below-screen' },
      h('div', { class: 'pager' },
        h('span', null, multi ? t('Page {page} of {pages}', { page, pages: pageCount }) : t('1 page')),
        h('button', { type: 'button', class: 'text-btn', onclick: () => ctx.openAddSource(zone.id) }, t('+ Add source'))),
      h('div', { class: 'hintline' },
        h('span', null, t('Click a source to edit it')),
        h('span', null, t('Sources are placed automatically: video on the left, audio on the right, others in the middle'))));
    return h('section', { class: 'panel-screen' }, device, below);
  }

  // --- When the source is selected ---------------------------------------------------------

  function renderSelect(zone, source) {
    const ids = { zoneId: zone.id, sourceId: source.id };
    const locate = (design) => design.zones.find((z) => z.id === ids.zoneId)?.sources.find((s) => s.id === ids.sourceId);
    const read = (design) => locate(design)?.select;
    const write = (design) => {
      const target = locate(design);
      if (!target) throw new Error(t('The source no longer exists.'));
      return target.select;
    };
    const key = `select-${source.id}`;
    const rows = codeRows(store, { key, read, write, numbered: true });
    return h('section', { class: 'panel-list' },
      h('div', { class: 'list-intro' },
        h('h3', null, t('When {name} is chosen on the remote', { name: source.name || t('the source') })),
        h('p', null, t('This is sent in order every time you choose the source. Drag to change the order. For example a B&O command that switches to the source, or codes that switch on several devices.'))),
      rows.length ? h('ol', { class: 'steps codes' }, rows) : h('p', { class: 'empty-line' }, t('Nothing is sent when the source is chosen.')),
      h('div', { class: 'list-actions' }, addCodeButtons(store, { title: t('When the source is selected'), write }), headExtensions(store, { title: t('When the source is selected'), key, read, write })));
  }

  // --- Keys and wheel --------------------------------------------------------------

  function wheel() {
    const box = h('div', { class: 'wheel', 'aria-hidden': 'true' });
    box.innerHTML = WHEEL_SVG;
    return box;
  }

  function renderKeys(zone, source, model) {
    const ids = { zoneId: zone.id, sourceId: source.id };
    const locate = (design) => design.zones.find((z) => z.id === ids.zoneId)?.sources.find((s) => s.id === ids.sourceId);
    const open = store.ui.hardKey;
    const rows = [];
    for (const key of HARD_KEYS) {
      const own = source.hardKeys?.[key.name];
      const mine = hasCodes(own);
      const eff = effectiveKey(zone, source, key.name);
      const fromZone = !mine && eff?.from === 'zone';
      const events = mine ? own : fromZone ? eff.events : null;
      const firstCode = events ? EVENTS.map((e) => events[e.name]?.[0]).find(Boolean) : null;
      const summary = events
        ? EVENTS.filter((e) => events[e.name]?.length).map((e) => `${e.name === 'short' ? '' : `${e.label}: `}${summariseCodes(events[e.name])}`).join(' · ')
        : t('The remote’s default');
      const isOpen = open === key.name;
      rows.push(h('li', { class: `key-row${isOpen ? ' open' : ''}`, dataset: { key: key.name } },
        h('button', {
          type: 'button',
          class: 'key-head',
          'aria-expanded': String(isOpen),
          dataset: { fk: `key-${key.name}` },
          onclick: () => store.setUi({ hardKey: isOpen ? null : key.name }),
        },
        h('span', { class: 'k' }, key.label),
        h('span', { class: `v${mine ? '' : ' inh'}` }, fromZone ? t('Inherited from “{zone}”: {codes}', { zone: zone.name, codes: summary }) : summary),
        mine && firstCode ? originBadge(firstCode) : h('span')),
        isOpen ? h('div', { class: 'key-editor' },
          fromZone ? h('p', { class: 'field-note' }, t('The key follows the room. If you add a code here, the source gets its own version of the key.')) : null,
          EVENTS.map((event) => {
            const read = (design) => locate(design)?.hardKeys?.[key.name]?.[event.name];
            const write = (design) => {
              const target = locate(design);
              if (!target) throw new Error(t('The source no longer exists.'));
              const keyEvents = ((target.hardKeys ??= {})[key.name] ??= {});
              return (keyEvents[event.name] ??= []);
            };
            const k = `key-${source.id}-${key.name}-${event.name}`;
            const list = codeRows(store, { key: k, read, write, label: event.label, empty: t('No code') });
            return h('div', { class: 'event-group' }, h('ul', { class: 'codes' }, list), addCodeButtons(store, { title: `${key.label} · ${event.label}`, write }));
          }),
          mine ? h('div', { class: 'insp-foot' }, h('button', {
            type: 'button', class: 'btn sm',
            onclick: () => store.update((design) => { const target = locate(design); if (target?.hardKeys) delete target.hardKeys[key.name]; }),
          }, hasCodes(zone.hardKeys?.[key.name]) ? t('Use the room’s') : t('Reset to default'))) : null) : null));
    }
    const ownCount = Object.keys(source.hardKeys || {}).length;
    return h('section', { class: 'panel-list' },
      h('div', { class: 'list-intro' },
        h('h3', null, t('Keys and wheel for {name}', { name: source.name || t('the source') })),
        h('p', null, t('Keys without codes inherit from the room “{zone}” and otherwise the remote’s own behaviour. Click a key to give it codes.', { zone: zone.name }),
          ' ',
          h('button', { type: 'button', class: 'text-btn', onclick: () => store.setUi({ select: 'zone' }) }, t('Sound and keys for the whole room…')))),
      h('div', { class: 'keys-layout' },
        model.id === 'beo5' ? wheel() : null,
        h('div', null,
          ownCount ? h('p', { class: 'micro keys-count' }, tn(ownCount, '{n} key with its own codes', '{n} keys with their own codes')) : null,
          h('ul', { class: 'keylist' }, rows))));
  }

  // --- Assembled ----------------------------------------------------------------------

  function render() {
    const { zone, source } = store;
    const model = modelOf(store.design);
    const problems = ctx.build.problems();
    node.replaceChildren();
    if (!zone) {
      node.append(h('div', { class: 'empty-stage' },
        h('h2', null, t('The design is empty')),
        h('p', null, t('Start with a room, e.g. Living room or Kitchen. Then add the sources that can be chosen in the room.')),
        h('button', { type: 'button', class: 'btn-primary', onclick: () => ctx.addZone() }, icon('plus'), t('Add room'))));
      return;
    }
    if (!source) {
      node.append(h('div', { class: 'empty-stage' },
        h('h2', null, t('{name} has no sources yet', { name: zone.name || t('The room') })),
        h('p', null, t('A source is what you choose on the remote: a TV, a radio, the lights or a picture of the room.')),
        h('button', { type: 'button', class: 'btn-primary', onclick: () => ctx.openAddSource(zone.id) }, icon('plus'), t('Add source'))));
      return;
    }
    if (store.ui.select === 'zone') {
      node.append(h('div', { class: 'crumb' }, h('b', null, zone.name || t('The room')), ` · ${t('source list')}`));
      node.append(renderZoneScreen(zone, model));
      measure();
      return;
    }
    const tab = store.ui.tab;
    const parent = store.parent;
    const crumb = h('div', { class: 'crumb' },
      zone.name, ' › ',
      parent ? [h('button', { type: 'button', class: 'text-btn crumb-link', onclick: () => ctx.closeSubmenu() }, source.name), ' › ', h('b', null, parent.label || t('(no text)'))] : h('b', null, source.name),
      tab === 'buttons' ? ` · ${t('page {page}', { page: store.ui.page })}` : '');
    node.append(crumb);
    if (tab === 'select') node.append(renderSelect(zone, source));
    else if (tab === 'keys') node.append(renderKeys(zone, source, model));
    else node.append(renderScreen(zone, source, model, problems));
    measure();
  }

  return { node, render };
}

const WHEEL_SVG = `<svg viewBox="0 0 200 200"><defs><linearGradient id="alu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ececea"/><stop offset=".5" stop-color="#b9b9b5"/><stop offset="1" stop-color="#dcdcd9"/></linearGradient></defs>
<circle cx="100" cy="100" r="96" fill="url(#alu)"/><circle cx="100" cy="100" r="88" fill="#151515"/><circle cx="100" cy="100" r="58" fill="#1f1f1f" stroke="#2c2c2c"/><circle cx="100" cy="100" r="20" fill="#2a2a2a" stroke="#3a3a3a"/>
<text x="100" y="104" fill="#ddd" font-size="10" text-anchor="middle" font-family="system-ui">GO</text>
<g fill="#bbb" font-size="8" font-family="system-ui" text-anchor="middle" letter-spacing=".08em"><text x="100" y="27">▲</text><text x="100" y="181">▼</text><text x="46" y="60" transform="rotate(-42 46 60)">STOP</text><text x="154" y="60" transform="rotate(42 154 60)">PLAY</text><text x="26" y="103">◀◀</text><text x="174" y="103">▶▶</text><text x="100" y="62">∧</text><text x="100" y="146">∨</text><text x="64" y="103">&lt;</text><text x="136" y="103">&gt;</text></g>
<path d="M58 70a52 52 0 0 1 22-18" stroke="#2e7d3e" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M120 52a52 52 0 0 1 22 18" stroke="#c9a227" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M58 130a52 52 0 0 0 22 18" stroke="#b33a32" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M120 148a52 52 0 0 0 22-18" stroke="#3361b0" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`;
