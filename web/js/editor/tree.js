// Left column: rooms and sources with counts, drag to reorder sources (also into
// another room) and rooms, "+ Add source" and "+ Add room". On a narrow screen
// a source switcher above the screen is shown instead (sourceSwitcher).

import { t, tn } from '../i18n.js';
import { h, select } from './dom.js';
import { icon } from './icons.js';
import { moveInList, moveSourceTo } from './ops.js';
import { hasProblemsIn } from './problems.js';

const SOURCE_TYPE = 'application/x-beo-source';
const ZONE_TYPE = 'application/x-beo-zone';

/** Icon for a source based on its content. */
export function sourceIcon(source, design) {
  const buttons = source.buttons || [];
  if (buttons.length && buttons.every((b) => b.imageId && design.images[b.imageId] && (b.imagePosition ?? 'only') === 'only')) {
    const pages = new Set(buttons.map((b) => b.position?.page ?? 1));
    return pages.size > 1 ? 'gallery' : 'image';
  }
  const all = [...(source.select || []), ...buttons.flatMap((b) => Object.values(b.events || {}).flat())];
  if (all.some((c) => c?.origin?.db === 'home-assistant')) return 'bulb';
  if (source.kind === 'video') return 'tv';
  if (source.kind === 'audio') return 'radio';
  return 'layers';
}

const countButtons = (source) => (source.buttons || []).reduce((n, b) => n + 1 + (b.children?.length ?? 0), 0);

export function createTree(ctx) {
  const { store } = ctx;
  const node = h('nav', { class: 'tree', id: 'tree', 'aria-label': t('Rooms and sources') });
  let drag = null; // { type: 'source'|'zone', id }

  const clearMarks = () => node.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-into'));

  function sourceRow(zone, source, index, problems) {
    const ui = store.ui;
    const current = ui.sourceId === source.id && ui.zoneId === zone.id && ui.select !== 'zone';
    const row = h('button', {
      type: 'button',
      class: 'tree-row src',
      draggable: 'true',
      dataset: { fk: `source-${source.id}` },
      'aria-current': current ? 'true' : null,
      onclick: () => ctx.selectSource(zone.id, source.id),
      ondragstart: (event) => {
        drag = { type: 'source', id: source.id };
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(SOURCE_TYPE, source.id);
        event.dataTransfer.setData('text/plain', source.name);
        row.classList.add('dragging');
      },
      ondragend: () => {
        drag = null;
        row.classList.remove('dragging');
        clearMarks();
      },
      ondragover: (event) => {
        if (drag?.type !== 'source') return;
        event.preventDefault();
        const after = event.offsetY > row.offsetHeight / 2;
        clearMarks();
        row.classList.add(after ? 'drop-after' : 'drop-before');
      },
      ondrop: (event) => {
        if (drag?.type !== 'source') return;
        event.preventDefault();
        const after = row.classList.contains('drop-after');
        const id = drag.id;
        clearMarks();
        drag = null;
        store.update((design) => {
          if (moveSourceTo(design, id, zone.id, index + (after ? 1 : 0))) Object.assign(store.ui, { zoneId: zone.id, sourceId: id, select: 'source', parentId: null, buttonId: null });
        });
      },
    },
    icon(sourceIcon(source, store.design)),
    h('span', { class: 'name' }, source.name || t('(no name)')),
    hasProblemsIn(problems, { zoneId: zone.id, sourceId: source.id }) ? h('span', { class: 'wdot', title: t('Has problems') }) : null,
    h('span', { class: 'count', title: tn(countButtons(source), '{n} button', '{n} buttons') }, String(countButtons(source))));
    return row;
  }

  function render() {
    const { design, ui } = store;
    const problems = ctx.build.problems();
    const rooms = design.zones.map((zone, zi) => {
      const roomRow = h('button', {
        type: 'button',
        class: 'tree-row room-row',
        draggable: 'true',
        dataset: { fk: `zone-${zone.id}` },
        'aria-current': ui.select === 'zone' && ui.zoneId === zone.id ? 'true' : null,
        onclick: () => ctx.selectZone(zone.id),
        ondragstart: (event) => {
          drag = { type: 'zone', id: zone.id };
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(ZONE_TYPE, zone.id);
          event.dataTransfer.setData('text/plain', zone.name);
        },
        ondragend: () => {
          drag = null;
          clearMarks();
        },
        ondragover: (event) => {
          if (!drag) return;
          event.preventDefault();
          clearMarks();
          if (drag.type === 'source') roomRow.classList.add('drop-into');
          else roomRow.classList.add(event.offsetY > roomRow.offsetHeight / 2 ? 'drop-after' : 'drop-before');
        },
        ondrop: (event) => {
          if (!drag) return;
          event.preventDefault();
          const { type, id } = drag;
          const after = roomRow.classList.contains('drop-after');
          clearMarks();
          drag = null;
          if (type === 'source') {
            store.update((d) => {
              if (moveSourceTo(d, id, zone.id)) Object.assign(store.ui, { zoneId: zone.id, sourceId: id, select: 'source', parentId: null, buttonId: null });
            });
            ctx.say('info', t('The source has been moved to {zone}. Keys it got from the old room do not come along.', { zone: zone.name }));
          } else {
            store.update((d) => {
              const from = d.zones.findIndex((z) => z.id === id);
              let to = zi + (after ? 1 : 0);
              if (to > from) to -= 1;
              moveInList(d.zones, from, to);
            });
          }
        },
      },
      icon('home'),
      h('span', { class: 'name' }, zone.name || t('(no name)')),
      hasProblemsIn(problems.filter((p) => !p.target?.sourceId), { zoneId: zone.id }) ? h('span', { class: 'wdot', title: t('Has problems') }) : null,
      h('span', { class: 'count' }, tn(zone.sources.length, '{n} source', '{n} sources')));
      return h('div', { class: 'room' },
        roomRow,
        zone.sources.map((source, index) => sourceRow(zone, source, index, problems)),
        h('button', { type: 'button', class: 'tree-add', dataset: { action: 'add-source', fk: `add-source-${zone.id}` }, onclick: () => ctx.openAddSource(zone.id) }, icon('plus'), t('Add source')));
    });
    node.replaceChildren(
      ...rooms,
      design.zones.length === 0 ? h('p', { class: 'tree-empty' }, t('No rooms yet. A room is e.g. Living room or Kitchen.')) : '',
      h('button', { type: 'button', class: 'tree-add room-add', dataset: { action: 'add-zone', fk: 'add-zone' }, onclick: () => ctx.addZone() }, icon('plus'), t('Add room')),
    );
  }

  return { node, render };
}

/** The source switcher above the screen on a narrow screen. */
export function createSourceSwitcher(ctx) {
  const { store } = ctx;
  const node = h('div', { class: 'source-switch' });
  function render() {
    const { design, ui } = store;
    const options = [];
    for (const zone of design.zones) {
      options.push({ value: `z:${zone.id}`, label: `${zone.name} – ${t('the room')}`, group: zone.name });
      for (const source of zone.sources) options.push({ value: `s:${zone.id}:${source.id}`, label: source.name, group: zone.name });
    }
    const value = ui.select === 'zone' || !ui.sourceId ? `z:${ui.zoneId}` : `s:${ui.zoneId}:${ui.sourceId}`;
    node.replaceChildren(
      h('label', { class: 'micro', for: 'source-switch-select' }, t('Room and source')),
      h('div', { class: 'switch-row' },
        select(options, value, {
          id: 'source-switch-select',
          class: 'input',
          onchange: (event) => {
            const [kind, zoneId, sourceId] = event.target.value.split(':');
            if (kind === 'z') ctx.selectZone(zoneId);
            else ctx.selectSource(zoneId, sourceId);
          },
        }),
        ui.zoneId ? h('button', { type: 'button', class: 'btn sm', onclick: () => ctx.openAddSource(ui.zoneId) }, icon('plus'), t('Source')) : null,
        h('button', { type: 'button', class: 'btn sm', onclick: () => ctx.addZone() }, icon('plus'), t('Room'))),
    );
  }
  return { node, render };
}
