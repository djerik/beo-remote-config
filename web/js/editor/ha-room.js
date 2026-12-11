// The "Create room from Home Assistant" wizard.
//
// Pick an area in Home Assistant; the wizard shows the area's lights, switches,
// covers, scenes, scripts and media players. The chosen ones become on-screen buttons
// (HA buttons) in a source: a short caption (at most 12 characters; longer ones are shown
// with a warning and can be edited), the entity's icon to the left of the text and a
// default action for its type. The actual building happens in js/ha/room.js.

import { t, tn } from '../i18n.js';
import { actionChoices } from '../ha/actions.js';
import { ALL_OFF_ICON, BUTTONS_PER_PAGE, CAPTION_MAX, buildRoom, captionProblem, roomCandidates, roomRows } from '../ha/room.js';
import { field, h, openDialog, select } from './dom.js';
import { ha } from './ha-connection.js';

const RESET = { parentId: null, buttonId: null, page: 1, hardKey: null, zoneKey: null };

/** Draw mdi icons as 15×15 white images; one per icon name. */
async function drawIcons(names, onProgress) {
  const { iconAssetFromName } = await import('./images.js');
  const icons = {};
  let done = 0;
  for (const name of names) {
    try {
      icons[name] = await iconAssetFromName(name);
    } catch {
      // buildRoom warns about buttons without an icon.
    }
    done += 1;
    onProgress(done, names.length);
  }
  return icons;
}

async function previewInto(img, icon) {
  try {
    const sources = await import('../sources/index.js');
    const [hit] = await sources.searchIcons(icon);
    const svg = await sources.fetchIconSvg(hit);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/currentColor/g, '#888888'))}`;
    img.hidden = false;
  } catch {
    // no preview
  }
}

/**
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} [options.areaId]
 * @param {string|null} [options.zoneId]   the zone the wizard was opened from
 * @param {(summary: {zone:string, source:string, count:number, pages:number, warnings:string[]}) => void} options.onCreated
 * @param {() => void} options.onConnect     open the connection tab
 */
export function openRoomGuide({ store, areaId = '', zoneId = null, onCreated, onConnect }) {
  const dlg = openDialog({ title: t('Create room from Home Assistant'), wide: true });
  dlg.dialog.classList.add('ha-room-dialog');

  if (ha.status !== 'on') {
    dlg.body.append(
      h('p', null, t('The guide fetches areas and entities from your Home Assistant and therefore needs a connection. Without one you can still put HA buttons on buttons one at a time and type the entity ID yourself.')),
    );
    dlg.footer.append(
      h('button', { type: 'button', onclick: () => dlg.close() }, t('Close')),
      h('button', { type: 'button', class: 'primary', dataset: { action: 'ha-room-connect' }, onclick: () => { dlg.close(); onConnect(); } }, t('Connect to Home Assistant…')),
    );
    return;
  }
  if (ha.areaList.length === 0) {
    dlg.body.append(h('p', null, t('Home Assistant has no areas, or the list could not be fetched. Create areas under Settings → Areas, labels & zones.')));
    dlg.footer.append(h('button', { type: 'button', onclick: () => dlg.close() }, t('Close')));
    return;
  }

  const openZone = zoneId ? store.design.zones.find((z) => z.id === zoneId) ?? null : null;
  const byName = (name) => ha.areaList.find((a) => a.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
  const state = {
    areaId: ha.areaList.some((a) => a.id === areaId) ? areaId : byName(openZone?.name)?.id ?? ha.areaList[0].id,
    rows: [],
    allOff: true,
    allOffCaption: t('All off'),
    target: 'new',
    sourceName: 'Home Assistant',
    busy: false,
  };
  const areaName = () => ha.areaList.find((a) => a.id === state.areaId)?.name ?? '';
  // The zone the buttons can go into: the open one, otherwise an existing zone with the area's name.
  let currentZone = openZone;
  const pickZone = () => {
    currentZone = openZone ?? store.design.zones.find((z) => (z.name || '').trim().toLowerCase() === areaName().toLowerCase()) ?? null;
  };
  const loadRows = () => {
    pickZone();
    state.rows = roomRows(roomCandidates(ha.entities, ha.areaOf, state.areaId), areaName());
    state.allOff = state.rows.some((r) => r.domain === 'light');
    // Into the open zone if it is named like the area or is empty; otherwise a new zone.
    state.target = currentZone && (currentZone.sources.length === 0 || byName(currentZone.name)?.id === state.areaId) ? 'current' : 'new';
  };
  loadRows();

  const areaSelect = select(ha.areaList.map((a) => ({ value: a.id, label: a.name })), state.areaId, {
    dataset: { role: 'ha-room-area' },
    onchange: (event) => {
      state.areaId = event.target.value;
      loadRows();
      draw();
    },
  });
  const content = h('div');
  const status = h('p', { class: 'status-line', role: 'status' });
  dlg.body.append(
    h('p', null, t('Choose an area. Each selected entity becomes an on-screen button with an icon and a short caption that triggers an action in Home Assistant through the IR receiver.')),
    h('div', { class: 'form-grid' }, field(t('Area'), areaSelect)),
    content,
    status,
  );

  const count = () => state.rows.filter((r) => r.checked).length + (state.allOff ? 1 : 0);

  function rowNode(row, index) {
    const img = h('img', { class: 'ha-entity-icon', alt: '', width: 20, height: 20, hidden: true });
    if (row.icon) previewInto(img, row.icon);
    const warn = h('div', { class: 'hint ha-caption-warn', dataset: { role: 'ha-caption-warn' } }, row.problem ?? '');
    const caption = h('input', {
      type: 'text',
      value: row.caption,
      maxLength: 40,
      'aria-label': t('Button caption for {name}', { name: row.name }),
      class: row.problem ? 'warn' : '',
      dataset: { role: 'ha-room-caption', index: String(index) },
      oninput: (event) => {
        row.caption = event.target.value;
        row.problem = captionProblem(row.caption);
        warn.textContent = row.problem ?? '';
        event.target.className = row.problem ? 'warn' : '';
        summary();
      },
    });
    const action = select(actionChoices(row.entityId).map((c) => ({ value: c.id, label: c.label })), row.actionId, {
      'aria-label': t('Action for {name}', { name: row.name }),
      dataset: { role: 'ha-room-action' },
      onchange: (event) => void (row.actionId = event.target.value),
    });
    return h(
      'tr',
      null,
      h('td', null, h('input', { type: 'checkbox', checked: row.checked, 'aria-label': row.name, dataset: { role: 'ha-room-pick', entity: row.entityId }, onchange: (event) => { row.checked = event.target.checked; summary(); } })),
      h('td', null, img),
      h('td', { class: 'wrap' }, row.name, h('div', { class: 'hint' }, row.entityId)),
      h('td', null, caption, warn),
      h('td', null, action),
    );
  }

  const summaryNode = h('p', { dataset: { role: 'ha-room-summary' } });
  function summary() {
    const n = count();
    const long = state.rows.filter((r) => r.checked && r.problem).length + (state.allOff && captionProblem(state.allOffCaption) ? 1 : 0);
    const pages = Math.max(1, Math.ceil(n / BUTTONS_PER_PAGE));
    summaryNode.textContent = [
      tn(n, '{n} button', '{n} buttons', {}),
      pages > 1 ? t('spread over {pages} pages ({per} per page)', { pages, per: BUTTONS_PER_PAGE }) : '',
      long ? tn(long, '{n} caption is too long for the button and should be shortened.', '{n} captions are too long for the button and should be shortened.', {}) : '',
    ].filter(Boolean).join(' · ');
    summaryNode.className = long ? 'banner banner-warn' : '';
    createButton.disabled = state.busy || n === 0;
  }

  function draw() {
    const rows = state.rows.map(rowNode);
    const offWarn = h('span', { class: 'hint' }, captionProblem(state.allOffCaption) ?? '');
    content.replaceChildren(
      state.rows.length === 0
        ? h('p', { class: 'banner banner-info' }, t('The area {area} has no lights, switches, covers, scenes, scripts or media players in Home Assistant.', { area: areaName() }))
        : h(
            'div',
            { class: 'ha-table-wrap' },
            h(
              'table',
              { class: 'ha-table ha-room-table' },
              h('thead', null, h('tr', null, h('th', null, ''), h('th', null, ''), h('th', null, t('Entity')), h('th', null, t('Button caption (at most {max} characters)', { max: CAPTION_MAX })), h('th', null, t('Action')))),
              h('tbody', null, rows),
            ),
          ),
      h(
        'p',
        null,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.allOff, dataset: { role: 'ha-room-all-off' }, onchange: (event) => { state.allOff = event.target.checked; summary(); } }), ` ${t('Add a button that turns off all lights in the area (light.turn_off for the area)')}`),
        ' ',
        h('input', { type: 'text', value: state.allOffCaption, maxLength: 40, 'aria-label': t('Caption of the "All off" button'), class: 'ha-all-off-caption', oninput: (event) => { state.allOffCaption = event.target.value; offWarn.textContent = captionProblem(state.allOffCaption) ?? ''; summary(); } }),
        ' ',
        offWarn,
      ),
      h(
        'div',
        { class: 'form-grid' },
        field(
          t('Position'),
          select(
            [
              { value: 'new', label: t('New zone "{name}"', { name: areaName() }) },
              ...(currentZone ? [{ value: 'current', label: currentZone === openZone ? t('The open zone "{name}"', { name: currentZone.name || t('(no name)') }) : t('The existing zone "{name}"', { name: currentZone.name }) }] : []),
            ],
            state.target,
            { dataset: { role: 'ha-room-target' }, onchange: (event) => void (state.target = event.target.value) },
          ),
        ),
        field(t('Source name'), h('input', { type: 'text', value: state.sourceName, maxLength: 40, dataset: { role: 'ha-room-source' }, oninput: (event) => void (state.sourceName = event.target.value) })),
      ),
      summaryNode,
    );
    summary();
  }

  const create = async () => {
    if (state.busy) return;
    const picked = state.rows.filter((r) => r.checked);
    const empty = picked.find((r) => !r.caption.trim());
    if (empty) {
      status.textContent = t('Give the button for {name} a caption.', { name: empty.name });
      status.className = 'status-line error';
      return;
    }
    state.busy = true;
    summary();
    const names = [...new Set([...picked.map((r) => r.icon).filter(Boolean), ...(state.allOff ? [ALL_OFF_ICON] : [])])];
    status.className = 'status-line';
    const icons = await drawIcons(names, (done, total) => { status.textContent = t('Fetching icons … {done} of {total}', { done, total }); });
    let result;
    try {
      store.update((design) => {
        result = buildRoom(design, {
          areaId: state.areaId,
          areaName: areaName(),
          zoneId: state.target === 'current' ? currentZone?.id ?? null : null,
          sourceName: state.sourceName,
          items: picked.map((r) => ({ entityId: r.entityId, caption: r.caption.trim(), actionId: r.actionId, icon: r.icon })),
          allOff: state.allOff ? { caption: state.allOffCaption.trim() || t('All off'), icon: ALL_OFF_ICON } : null,
          icons,
        });
        Object.assign(store.ui, RESET, { zoneId: result.zone.id, sourceId: result.source.id });
      });
    } catch (error) {
      state.busy = false;
      status.textContent = error.message;
      status.className = 'status-line error';
      summary();
      return;
    }
    dlg.close();
    onCreated({ zone: result.zone.name, source: result.source.name, count: result.buttons.length, pages: result.pages, warnings: result.warnings });
  };

  const createButton = h('button', { type: 'button', class: 'primary', dataset: { action: 'ha-room-create' }, onclick: create }, t('Create the buttons'));
  dlg.footer.append(h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), createButton);
  draw();
  areaSelect.focus();
}
