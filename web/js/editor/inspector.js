// Right column: properties of the selected room, source, button or empty
// cell. Everything the old property panels could edit is here, arranged
// as in the design sketch.

import { EVENTS } from '../design/model.js';
import { modelOf } from '../design/models.js';
import { t, tn } from '../i18n.js';
import { describeAction, triggerAction } from '../ha/actions.js';
import { HA_ORIGIN_DB, triggerName } from '../ha/triggers.js';
import { addCodeButtons, codeRows, headExtensions } from './code-list.js';
import { originNode, summariseCodes } from './codes.js';
import { openCodeDialog } from './code-dialog.js';
import { confirmDialog, h, select } from './dom.js';
import { copySourceTo, duplicateSource, duplicateZone, moveSource } from './duplicate.js';
import { readFavourites } from './favourites.js';
import { openFavouritesDialog } from './favourites-dialog.js';
import { HA_AREAS_LIST_ID, haInUse, openHomeAssistant } from './ha-ui.js';
import { icon } from './icons.js';
import { imagePositionOf } from './image-position.js';
import { openImageDialog } from './images.js';
import { layoutButtons } from './layout.js';
import { cellAssetFromFile } from './picture-io.js';
import { charCount, imageTooLarge, problemsFor } from './problems.js';
import { renderZoneKeysCard, zoneSoundSummary } from './zone-keys.js';

const KINDS = [
  { value: 'video', label: t('Video') },
  { value: 'audio', label: t('Audio') },
  { value: 'other', label: t('Other') },
];

const RESET = { parentId: null, buttonId: null, page: 1, hardKey: null, zoneKey: null, cell: null };

const counter = (n, max) => h('span', { class: `aside counter${n > max ? ' over' : ''}` }, t('{n}/{max} characters', { n, max }));
const warnNote = (text) => h('p', { class: 'field-note warn' }, icon('alert'), h('span', null, text));

function head({ micro, title, where, actions = [] }) {
  return h('div', { class: 'insp-head' },
    h('div', null, h('p', { class: 'micro' }, micro), h('h2', null, title), where ? h('div', { class: 'where' }, where) : null),
    actions);
}

function iconButton(name, label, onclick, extra = {}) {
  return h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick, ...extra }, icon(name));
}

export function createInspector(ctx) {
  const { store } = ctx;
  const node = h('div', { class: 'inspector', id: 'inspector' });

  // --- Shared fields -------------------------------------------------------------

  function nameField({ id, label, value, max, fk, onInput, list, note }) {
    const n = charCount(value);
    return h('section', { class: 'sec' },
      h('label', { class: 'micro', for: id }, label, max ? counter(n, max) : null),
      (() => {
        const input = h('input', { id, class: `input${max && n > max ? ' warn' : ''}`, type: 'text', value, maxLength: 80, dataset: { fk }, oninput: (event) => onInput(event.target.value) });
        if (list) input.setAttribute('list', list);
        return input;
      })(),
      max && n > max ? warnNote(t('Too long – there is room for about {max} characters, the rest is cut off.', { max })) : null,
      note ? h('p', { class: 'field-note' }, note) : null);
  }

  function imageSection({ imageId, title, slotName, onSet, onClear, button, model, sizeNote = true }) {
    const asset = imageId ? store.design.images[imageId] : null;
    const pick = () => openImageDialog({ slotName, title, design: store.design, onPick: onSet }).catch((error) => ctx.say('error', t('The image dialog could not be opened: {error}', { error: error.message })));
    const fileInput = h('input', {
      type: 'file', accept: 'image/*', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true',
      onchange: async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
          onSet(await cellAssetFromFile(file, model.cellPx), true);
        } catch (error) {
          ctx.say('error', error.message);
        }
      },
    });
    let meta;
    if (asset) {
      const fills = asset.width === model.cellPx.width && asset.height === model.cellPx.height;
      const big = imageTooLarge(asset, model);
      meta = h('div', { class: 'img-meta' },
        h('strong', null, asset.name),
        h('span', { class: big ? 'warn-text' : null }, `${asset.width} × ${asset.height} px · `, big ? t('larger than the cell ({w} × {h})', { w: model.cellPx.width, h: model.cellPx.height }) : fills ? t('fills the cell') : t('own size')),
        h('br'),
        h('button', { type: 'button', class: 'text-btn link', dataset: { action: 'pick-image', fk: `${slotName}-image` }, onclick: pick }, t('Change image…')),
        h('button', { type: 'button', class: 'text-btn link', onclick: () => fileInput.click() }, t('From file…')),
        h('button', { type: 'button', class: 'text-btn link', onclick: onClear }, t('Remove')));
    } else {
      meta = h('div', { class: 'img-meta' },
        imageId ? h('span', { class: 'warn-text' }, t('The image is no longer in the design.')) : t('No picture'),
        h('br'),
        h('button', { type: 'button', class: 'text-btn link', dataset: { action: 'pick-image', fk: `${slotName}-image` }, onclick: pick }, t('Choose image…')),
        h('button', { type: 'button', class: 'text-btn link', onclick: () => fileInput.click() }, t('From file…')));
    }
    const thumb = h('div', { class: `img-thumb${asset ? '' : ' none'}` }, asset ? h('img', { src: asset.dataUrl, alt: '', style: { width: `${Math.min(64, asset.width * (30 / Math.max(asset.height, 30)) * 2)}px` } }) : null);
    const position = button && asset
      ? h('div', { class: 'seg', role: 'group', 'aria-label': t('Picture position') },
          [['only', t('Picture only')], ['left', t('Left')], ['right', t('Right')]].map(([value, text]) => h('button', {
            type: 'button',
            'aria-pressed': String(imagePositionOf(button) === value),
            dataset: { fk: `image-pos-${value}` },
            onclick: () => store.update(() => void (value === 'only' ? delete button.imagePosition : (button.imagePosition = value))),
          }, text)))
      : null;
    return h('section', { class: 'sec', dataset: { field: 'image' } },
      h('p', { class: 'micro' }, t('Image')),
      h('div', { class: 'img-row' }, thumb, meta, fileInput),
      position,
      button && asset && imagePositionOf(button) !== 'only' ? h('p', { class: 'field-note' }, t('A small icon (15 × 15 pixels) works best next to text.')) : null,
      sizeNote && asset && imageTooLarge(asset, model) ? warnNote(t('The remote draws pictures at their own size and does not crop them. The picture covers the neighbouring fields.')) : null,
      asset?.origin ? h('p', { class: 'field-note attribution' }, originNode(asset.origin, `${t('Credit:')} `)) : null);
  }

  // --- Room ---------------------------------------------------------------------------

  function renderZone(zone) {
    return [
      head({
        micro: t('Room'),
        title: zone.name || t('(no name)'),
        where: tn(zone.sources.length, '{n} source', '{n} sources'),
        actions: [iconButton('copy', t('Duplicate room'), () => ctx.guard(() => store.update((d) => {
          const copy = duplicateZone(d, zone.id);
          Object.assign(store.ui, RESET, { zoneId: copy.id, sourceId: copy.sources[0]?.id ?? null, select: 'zone' });
        })), { dataset: { action: 'duplicate-zone' } })],
      }),
      nameField({
        id: 'zone-name', label: t('Name'), value: zone.name ?? '', max: modelOf(store.design).maxCaption, fk: 'zone-name', list: HA_AREAS_LIST_ID,
        onInput: (value) => store.update(() => void (zone.name = value), `zone-name-${zone.id}`),
        note: t('Shown as a button on the remote’s first screen, where the room is chosen.'),
      }),
      h('section', { class: 'sec' },
        h('p', { class: 'micro' }, t('Sound and keys for the whole room')),
        h('div', { class: 'legacy legacy-flat' }, renderZoneKeysCard(store, zone, ctx.say))),
      h('section', { class: 'sec' },
        h('p', { class: 'micro' }, t('Sources'), h('span', { class: 'aside' }, h('button', { type: 'button', class: 'text-btn', onclick: () => ctx.openAddSource(zone.id) }, t('+ Add source')))),
        zone.sources.length
          ? h('ul', { class: 'mini-list' }, zone.sources.map((source) => h('li', null,
              h('button', { type: 'button', class: 'text-btn', onclick: () => ctx.selectSource(zone.id, source.id) }, source.name || t('(no name)')),
              h('span', null, tn(source.buttons.length, '{n} button', '{n} buttons')))))
          : h('p', { class: 'field-note' }, t('No sources yet.'))),
      h('div', { class: 'insp-foot' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => ctx.guard(() => store.update((d) => {
          const copy = duplicateZone(d, zone.id);
          Object.assign(store.ui, RESET, { zoneId: copy.id, sourceId: copy.sources[0]?.id ?? null, select: 'zone' });
        })) }, t('Duplicate room')),
        h('button', {
          type: 'button', class: 'text-btn danger', dataset: { action: 'delete-zone' },
          onclick: async () => {
            if (zone.sources.length && !(await confirmDialog({ title: t('Delete room'), message: t('The room “{name}” and its {n} sources will be deleted. You can undo afterwards.', { name: zone.name, n: zone.sources.length }), okLabel: t('Delete room') }))) return;
            store.update((d) => void d.zones.splice(d.zones.findIndex((z) => z.id === zone.id), 1));
          },
        }, t('Delete room'))),
    ];
  }

  // --- Source -------------------------------------------------------------------------

  function renderSource(zone, source) {
    const model = modelOf(store.design);
    const layout = layoutButtons(source.buttons, model.grid);
    const total = source.buttons.length;
    const others = store.design.zones.filter((z) => z.id !== zone.id);
    const favourites = readFavourites(source).length;
    const keyCount = Object.keys(source.hardKeys || {}).length;
    const transfer = others.length
      ? select([
          { value: '', label: t('Move or copy to…') },
          ...others.map((z) => ({ value: `move:${z.id}`, label: z.name || t('(no name)'), group: t('Move to') })),
          ...others.map((z) => ({ value: `copy:${z.id}`, label: z.name || t('(no name)'), group: t('Copy to') })),
        ], '', {
          class: 'input sm',
          'aria-label': t('Move or copy the source to another room'),
          dataset: { action: 'transfer-source' },
          onchange: (event) => {
            const [what, toId] = event.target.value.split(':');
            if (!toId) return;
            const target = store.design.zones.find((z) => z.id === toId);
            ctx.guard(() => {
              store.update((design) => {
                const moved = what === 'move' ? moveSource(design, zone.id, source.id, toId) : copySourceTo(design, zone.id, source.id, toId);
                Object.assign(store.ui, RESET, { zoneId: toId, sourceId: moved.id, select: 'source' });
              });
              const names = { name: source.name, zone: target?.name || t('the room') };
              ctx.say('info', what === 'move' ? t('The source “{name}” has been moved to {zone}.', names) : t('The source “{name}” has been copied to {zone}.', names));
            });
          },
        })
      : null;
    const selectRows = source.select.length
      ? h('ul', { class: 'codes compact' }, source.select.map((code, i) => h('li', { class: 'code num' }, h('span', { class: 'ev' }, String(i + 1)), h('div', { class: 'what' }, h('strong', null, summariseCodes([code]))))))
      : h('p', { class: 'field-note' }, t('Nothing – the screen is just shown.'));
    const picture = total > 0 && source.buttons.every((b) => b.imageId && imagePositionOf(b) === 'only');
    return [
      head({
        micro: t('Source in {zone}', { zone: zone.name || t('the room') }),
        title: source.name || t('(no name)'),
        where: t('{buttons} on {pages}', { buttons: tn(total, '{n} button', '{n} buttons'), pages: tn(layout.pages.length, '{n} page', '{n} pages') }),
        actions: [iconButton('copy', t('Duplicate source'), () => ctx.guard(() => store.update((design) => {
          const copy = duplicateSource(design, zone.id, source.id);
          Object.assign(store.ui, RESET, { sourceId: copy.id, select: 'source' });
        })), { dataset: { action: 'duplicate-source' } })],
      }),
      nameField({
        id: 'source-name', label: t('Name'), value: source.name ?? '', max: model.maxCaption, fk: 'source-name',
        onInput: (value) => store.update(() => void (source.name = value), `source-name-${source.id}`),
        note: t('Shown in the screen’s title line and as a button when the room is chosen.'),
      }),
      picture ? h('section', { class: 'sec' }, h('p', { class: 'micro' }, t('Picture buttons')),
        h('p', { class: 'field-note' }, t('Each field on the screen is a button with its own piece of the picture. Click a field to give it a code; without a code a press does nothing.'))) : null,
      imageSection({
        imageId: source.imageId, slotName: 'source', model, sizeNote: false,
        title: t('Image for the source {name}', { name: source.name }),
        onSet: (asset) => store.update((d) => { d.images[asset.id] = asset; const s = d.zones.find((z) => z.id === zone.id)?.sources.find((x) => x.id === source.id); if (s) s.imageId = asset.id; }),
        onClear: () => store.update(() => void delete source.imageId),
      }),
      h('section', { class: 'sec' },
        h('p', { class: 'micro' }, t('Sent when the source is chosen'), h('span', { class: 'aside' }, h('button', { type: 'button', class: 'text-btn', onclick: () => store.setUi({ tab: 'select' }) }, t('Edit')))),
        selectRows),
      h('section', { class: 'sec' },
        h('p', { class: 'micro' }, t('Keys and wheel'), h('span', { class: 'aside' }, h('button', { type: 'button', class: 'text-btn', onclick: () => store.setUi({ tab: 'keys' }) }, t('Edit')))),
        h('p', { class: 'field-note' }, keyCount ? tn(keyCount, '{n} key has its own codes; the rest follow the room.', '{n} keys have their own codes; the rest follow the room.') : t('All keys follow the room and the remote’s default.')),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn sm', dataset: { action: 'favourites' }, onclick: () => openFavouritesDialog({ store, zoneId: zone.id, sourceId: source.id, say: ctx.say }) },
            favourites ? t('Favourite channels ({n})…', { n: favourites }) : t('Favourite channels…')))),
      h('details', { class: 'adv', open: store.ui.advancedOpen || null, ontoggle: (event) => { store.ui.advancedOpen = event.target.open; } },
        h('summary', null, t('Advanced')),
        h('div', { class: 'kv' },
          h('span', null, t('Type')),
          select(KINDS, source.kind, { class: 'input', dataset: { fk: 'source-kind' }, onchange: (event) => store.update(() => void (source.kind = event.target.value)) }),
          h('span', null, t('Devices')),
          h('span', null, source.devices?.length ? source.devices.map((d) => `${d.label}${d.role ? ` (${d.role})` : ''}`).join(' · ') : '—'),
          h('span', null, t('Sound controlled by')),
          h('span', null, zoneSoundSummary(zone) || t('The source itself / default')))),
      h('div', { class: 'insp-foot' },
        transfer,
        h('button', {
          type: 'button', class: 'text-btn danger', dataset: { action: 'delete-source' },
          onclick: async () => {
            if (total > 0 && !(await confirmDialog({ title: t('Delete source'), message: t('The source “{name}” with {n} buttons will be deleted. You can undo afterwards.', { name: source.name, n: total }), okLabel: t('Delete source') }))) return;
            store.update((d) => {
              const z = d.zones.find((x) => x.id === zone.id);
              z.sources.splice(z.sources.findIndex((s) => s.id === source.id), 1);
              store.ui.select = 'source';
            });
          },
        }, t('Delete source'))),
    ];
  }

  // --- Button ---------------------------------------------------------------------------

  function renderButton(zone, source, button) {
    const model = modelOf(store.design);
    const parent = store.parent;
    const layout = layoutButtons(store.buttons, model.grid);
    const where = layout.where.get(button.id);
    const problems = problemsFor(ctx.build.problems(), button.id);
    const asset = button.imageId ? store.design.images[button.imageId] : null;
    const onlyImage = Boolean(asset) && imagePositionOf(button) === 'only';
    const n = charCount(button.label);
    const over = !onlyImage && n > model.maxCaption;
    const ids = { zoneId: zone.id, sourceId: source.id, buttonId: button.id };
    const live = (design) => {
      const s = design.zones.find((z) => z.id === ids.zoneId)?.sources.find((x) => x.id === ids.sourceId);
      for (const b of s?.buttons ?? []) {
        if (b.id === ids.buttonId) return b;
        const child = (b.children ?? []).find((c) => c.id === ids.buttonId);
        if (child) return child;
      }
      return null;
    };
    const colour = /^#[0-9a-f]{6}$/i.test(button.color || '') ? button.color : '#ffffff';

    const captionSec = h('section', { class: 'sec', dataset: { field: 'label' } },
      h('label', { class: 'micro', for: 'button-label' }, t('Text'), counter(n, model.maxCaption)),
      h('input', {
        id: 'button-label', class: `input${over ? ' warn' : ''}`, type: 'text', value: button.label ?? '', maxLength: 40,
        placeholder: onlyImage ? t('No text – picture only') : '',
        dataset: { fk: 'button-label' },
        oninput: (event) => store.update(() => void (button.label = event.target.value), `button-label-${button.id}`),
      }),
      over ? warnNote(t('Too long for a cell – the remote cuts it off after about {max} characters.', { max: model.maxCaption })) : null,
      onlyImage ? h('p', { class: 'field-note' }, t('The button shows only its picture; the text is the button’s name in this tool.')) : null,
      h('div', { class: 'kv' },
        h('span', null, t('Text colour')),
        h('span', { class: 'color-row' },
          h('input', { type: 'color', value: colour, 'aria-label': t('Text colour'), dataset: { fk: 'button-color' }, oninput: (event) => store.update(() => void (button.color = event.target.value), `button-color-${button.id}`) }),
          button.color ? h('button', { type: 'button', class: 'text-btn', onclick: () => store.update(() => void delete button.color) }, t('Default (white)')) : h('span', { class: 'faint' }, t('default (white)')))),
      parent ? null : button.children?.length
        ? h('p', { class: 'field-note' }, t('Opens the submenu with {n} buttons.', { n: button.children.length }), ' ', h('button', { type: 'button', class: 'text-btn link', dataset: { action: 'open-submenu' }, onclick: () => ctx.openSubmenu(button.id) }, t('Open')))
        : h('p', { class: 'field-note' }, h('button', { type: 'button', class: 'text-btn link', dataset: { action: 'open-submenu' }, onclick: () => ctx.openSubmenu(button.id) }, t('Create submenu…'))));

    const imageSec = imageSection({
      imageId: button.imageId, slotName: 'button', button, model,
      title: t('Image for the button {name}', { name: button.label || '' }).trim(),
      onSet: (a) => store.update((d) => {
        d.images[a.id] = a;
        const target = live(d);
        if (target) target.imageId = a.id;
      }),
      onClear: () => store.update(() => void delete button.imageId),
    });

    const fixed = Boolean(button.position) && !layout.conflicts.includes(button.id);
    const placeSec = h('section', { class: 'sec' },
      h('p', { class: 'micro' }, t('Position')),
      h('div', { class: 'place-row' },
        h('span', null, t('Page {page}, row {row}, column {column}', { page: where.page, row: where.row, column: where.column }), ' · ', fixed ? t('fixed position') : t('automatic')),
        fixed
          ? h('button', { type: 'button', class: 'text-btn', dataset: { fk: 'button-unfix' }, onclick: () => store.update(() => void delete button.position) }, t('Let it flow'))
          : h('button', { type: 'button', class: 'text-btn', dataset: { fk: 'button-fix' }, onclick: () => store.update(() => void (button.position = { page: where.page, row: where.row, column: where.column })) }, t('Fix the position'))),
      layout.conflicts.includes(button.id) ? warnNote(t('The fixed position is taken or does not exist on {model}. The button has been placed automatically.', { model: model.name })) : null,
      h('p', { class: 'field-note' }, t('Drag the button on the screen to move it; dropped on another button, the two swap places.')));

    let addEvent = 'short';
    const groups = EVENTS.map((event) => {
      const read = (design) => live(design)?.events?.[event.name];
      const write = (design) => {
        const target = live(design);
        if (!target) throw new Error(t('The button no longer exists.'));
        target.events ??= {};
        return (target.events[event.name] ??= []);
      };
      const key = `button-${button.id}-${event.name}`;
      const rows = codeRows(store, { key, read, write, label: event.label, empty: event.name === 'short' ? t('No code') : null });
      return { event, rows, read, write, key };
    });
    const shortGroup = groups[0];
    const eventSelect = select(EVENTS.map((e) => ({ value: e.name, label: e.label })), addEvent, {
      class: 'input sm', 'aria-label': t('Event for the new code'),
      onchange: (event) => { addEvent = event.target.value; },
    });
    const codesSec = h('section', { class: 'sec', dataset: { field: 'codes' } },
      h('p', { class: 'micro' }, t('Codes')),
      h('ul', { class: 'codes' }, groups.map((g) => g.rows)),
      h('div', { class: 'list-actions' },
        h('button', {
          type: 'button', class: 'add-row', dataset: { action: 'add-code' },
          onclick: () => {
            const group = groups.find((g) => g.event.name === addEvent) ?? shortGroup;
            openCodeDialog({ title: t('Add code – {title}', { title: group.event.label }), onAdd: (code) => store.update((design) => void group.write(design).push(code)) });
          },
        }, icon('plus'), t('Add code')),
        h('label', { class: 'event-pick' }, t('on'), ' ', eventSelect),
        h('button', { type: 'button', class: 'add-row', onclick: () => store.update((design) => void (groups.find((g) => g.event.name === addEvent) ?? shortGroup).write(design).push({ type: 'pause', ms: 500 })) }, icon('plus'), t('Pause'))),
      headExtensions(store, { title: shortGroup.event.label, key: shortGroup.key, read: shortGroup.read, write: shortGroup.write }));

    const haCodes = Object.values(button.events || {}).flat().filter((c) => c?.origin?.db === HA_ORIGIN_DB);
    const haSec = haCodes.length
      ? h('section', { class: 'sec' },
          h('p', { class: 'micro' }, 'Home Assistant'),
          haCodes.map((code) => h('div', { class: 'ha-card' },
            h('span', { class: 'ha-ic' }, icon('ha')),
            h('div', null, h('strong', null, triggerName(code)), h('code', null, describeAction(triggerAction(code)) || t('no action chosen'))))),
          h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn sm', onclick: () => openHomeAssistant(store) }, t('Home Assistant…'))))
      : null;

    return [
      head({
        micro: parent ? t('Button in submenu') : t('Button'),
        title: button.label || (asset ? asset.name : t('(no text)')),
        where: t('{source} · page {page}, row {row}, column {column}', { source: parent ? `${source.name} › ${parent.label}` : source.name, page: where.page, row: where.row, column: where.column }),
        actions: [
          iconButton('copy', t('Duplicate'), () => ctx.duplicateButton(button.id), { dataset: { action: 'duplicate-button' } }),
          iconButton('trash', t('Delete'), () => ctx.deleteButton(button.id), { dataset: { action: 'delete-button' } }),
        ],
      }),
      problems.filter((p) => p.kind === 'compile').map((p) => warnNote(p.text)),
      captionSec,
      imageSec,
      codesSec,
      haSec,
      placeSec,
    ];
  }

  // --- Empty cell -------------------------------------------------------------------------

  function renderCell(source, cell) {
    const model = modelOf(store.design);
    const fileInput = h('input', {
      type: 'file', accept: 'image/*', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true',
      onchange: async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
          const asset = await cellAssetFromFile(file, model.cellPx);
          store.update((design) => {
            design.images[asset.id] = asset;
            const button = ctx.newButtonAt(ctx.levelList(), cell, asset.name.slice(0, model.maxCaption));
            button.imageId = asset.id;
            button.imagePosition = 'only';
            Object.assign(store.ui, { buttonId: button.id, select: 'button' });
          });
        } catch (error) {
          ctx.say('error', error.message);
        }
      },
    });
    return [
      head({ micro: t('Empty position'), title: t('Row {row}, column {column}', { row: cell.row, column: cell.column }), where: t('{source} · page {page}', { source: source.name, page: cell.page }) }),
      h('p', { class: 'empty-state' }, t('The position is empty and shows black on the remote.')),
      h('div', { class: 'choice-list' },
        h('button', { type: 'button', dataset: { action: 'add-button' }, onclick: () => ctx.addButton(cell) }, icon('plus'), t('New button with text')),
        h('button', { type: 'button', onclick: () => fileInput.click() }, icon('image'), t('Button with picture from file…')),
        h('button', {
          type: 'button',
          onclick: () => openCodeDialog({
            title: t('New button with code'),
            onAdd: (code) => store.update(() => {
              const button = ctx.newButtonAt(ctx.levelList(), cell, String(code.label || t('New button')).replace(/^.*?:\s*/, '').slice(0, 20));
              button.events = { short: [code] };
              Object.assign(store.ui, { buttonId: button.id, select: 'button' });
            }),
          }),
        }, icon('db'), t('Button with a code…')),
        haInUse(store) ? h('button', { type: 'button', onclick: () => { ctx.addButton(cell); } }, icon('ha'), t('Button for Home Assistant (choose “Trigger in Home Assistant…” afterwards)')) : null,
        fileInput),
      h('p', { class: 'field-note' }, t('You can also drag a picture from your computer straight onto the position.')),
    ];
  }

  function render() {
    const { zone, source, ui } = store;
    let content;
    if (!zone) {
      content = [h('p', { class: 'empty-state' }, t('Choose or add a room.'))];
    } else if (ui.select === 'zone' || !source) {
      content = renderZone(zone);
    } else if (ui.select === 'button' && store.button) {
      content = renderButton(zone, source, store.button);
    } else if (ui.select === 'cell' && ui.cell) {
      content = renderCell(source, ui.cell);
    } else {
      content = renderSource(zone, source);
    }
    node.replaceChildren(...[content].flat(Infinity).filter(Boolean));
  }

  return { node, render };
}
