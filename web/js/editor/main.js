// The user interface: top bar, rooms and sources, the screen as editing surface and
// properties, with automatic building, "Try it" and "Send to …". The look
// follows the approved design sketch.
//
// The modules:
//   tree.js           left column (rooms and sources, drag and drop)
//   stage.js          centre (the screen, "When the source is selected", "Keys and wheel")
//   inspector.js      right column (properties)
//   build-service.js  automatic building and problems
//   send-drawer.js    the "Send to …" drawer (the only place that talks to a remote)
//   try-overlay.js    "Try it" (the emulator)
//   add-source.js     "Add source" and its wizards

import { assertDesign, createZone, newId } from '../design/model.js';
import { MODELS, modelOf } from '../design/models.js';
import { LANGUAGES, getLanguage, setLanguage, t, tc, tn } from '../i18n.js';
import { getTheme, setTheme } from '../theme.js';
import { openAddSource } from './add-source.js';
import { createBuildService } from './build-service.js';
import { originNode } from './codes.js';
import { confirmDialog, download, errorText, fileSafe, formatBytes, h, openDialog } from './dom.js';
import { cloneButton } from './duplicate.js';
import { createExampleDesign } from './example.js';
import { haStatusText, initHomeAssistant, openHomeAssistant } from './ha-ui.js';
import { icon } from './icons.js';
import { imageUsage } from './images.js';
import { importButton } from './import-dialog.js';
import { createInspector } from './inspector.js';
import { layoutButtons, setGrid } from './layout.js';
import { closeMenus, menuItem, popoverMenu } from './menus.js';
import { isStubMode } from './modules.js';
import { addButtonAt, firstFreeCell } from './ops.js';
import { createOverview } from './overview.js';
import { localProblems } from './problems.js';
import { createSendDrawer } from './send-drawer.js';
import { createStage } from './stage.js';
import { Store } from './store.js';
import { createSourceSwitcher, createTree } from './tree.js';
import { createTryOverlay } from './try-overlay.js';

/** The tool's name. Deliberately not B&O's own program name ("Beo5 Configuration Tool"). */
const APP_NAME = 'Beo Remote Config';

const KINDS = ['video', 'audio', 'other'];

/** Values that older versions of the tool stored in Danish. */
const LEGACY_KINDS = { andet: 'other' };
const LEGACY_ORIGIN_DBS = { manuel: 'manual', eksempel: 'example', fil: 'file', tekst: 'text' };

/** Rename Danish origin.db values anywhere in the design (codes and images). */
function migrateOrigins(value) {
  if (Array.isArray(value)) {
    for (const item of value) migrateOrigins(item);
  } else if (value && typeof value === 'object') {
    const db = value.origin?.db;
    if (typeof db === 'string' && Object.hasOwn(LEGACY_ORIGIN_DBS, db)) value.origin.db = LEGACY_ORIGIN_DBS[db];
    for (const child of Object.values(value)) if (child && typeof child === 'object') migrateOrigins(child);
  }
}

/** Give loaded designs the fields the UI relies on (ids, names, events). */
export function repairDesign(design) {
  const text = (value, fallback) => (typeof value === 'string' ? value : fallback);
  const fixButtons = (buttons, depth) => {
    for (const button of buttons) {
      if (!button.id) button.id = newId('b');
      button.label = text(button.label, '');
      if (!button.events || typeof button.events !== 'object') button.events = { short: [] };
      for (const [name, list] of Object.entries(button.events)) if (!Array.isArray(list)) delete button.events[name];
      if (depth === 0 && Array.isArray(button.children)) fixButtons(button.children, 1);
      else delete button.children;
    }
  };
  design.name = text(design.name, t('Untitled'));
  migrateOrigins(design);
  for (const zone of design.zones) {
    if (!zone.id) zone.id = newId('z');
    zone.name = text(zone.name, t('Room'));
    for (const source of zone.sources) {
      if (!source.id) source.id = newId('s');
      source.name = text(source.name, t('Source'));
      if (Object.hasOwn(LEGACY_KINDS, source.kind)) source.kind = LEGACY_KINDS[source.kind];
      if (!KINDS.includes(source.kind)) source.kind = 'other';
      fixButtons(source.buttons, 0);
    }
  }
  return design;
}

// --- Focus across redraws ----------------------------------------------------

function captureFocus(root) {
  const active = document.activeElement;
  if (!active || active === document.body || !root.contains(active)) return null;
  let start = null;
  let end = null;
  try {
    start = active.selectionStart;
    end = active.selectionEnd;
  } catch {
    // Field types without a caret.
  }
  return { key: active.dataset?.fk ?? null, id: active.id || null, start, end };
}

function restoreFocus(root, saved) {
  if (!saved || (document.activeElement && document.activeElement !== document.body && root.contains(document.activeElement))) return;
  const target = (saved.key && root.querySelector(`[data-fk="${CSS.escape(saved.key)}"]`)) || (saved.id && root.querySelector(`#${CSS.escape(saved.id)}`));
  if (!target || target.disabled) return;
  target.focus({ preventScroll: true });
  if (saved.start != null) {
    try {
      target.setSelectionRange(saved.start, saved.end);
    } catch {
      // Not a text field.
    }
  }
}

// --- Mounting ------------------------------------------------------------------------

/** Fill a popover with nodes (arrays are flattened, empty slots skipped). */
function fillPop(pop, ...nodes) {
  pop.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false && n !== ''));
}

function mount() {
  const store = new Store();
  const ctx = { store };
  // Redraw: batched to one per frame; postponed while something is dragged so the drag is not interrupted.
  let ready = false;
  let dragging = false;
  let pending = false;
  let frame = null;

  // Messages at the top centre.
  const notices = h('div', { class: 'notices', id: 'notices' });
  let notice = null;
  let noticeTimer = null;
  ctx.say = (kind, text) => {
    notice = text ? { kind, text } : null;
    clearTimeout(noticeTimer);
    if (notice && kind !== 'error') noticeTimer = setTimeout(() => { notice = null; drawNotices(); }, 12000);
    drawNotices();
  };
  ctx.guard = (action) => {
    try {
      action();
    } catch (error) {
      ctx.say('error', error.message);
    }
  };

  ctx.build = createBuildService(store, { onChange: () => scheduleRender() });

  // --- Navigation and actions shared by the modules ---

  ctx.levelList = () => {
    const parent = store.parent;
    if (parent) return (parent.children ??= []);
    return store.source.buttons;
  };
  ctx.newButtonAt = (list, at, label) => addButtonAt(list, at, label);
  ctx.focusField = (field) => {
    requestAnimationFrame(() => {
      const selector = {
        label: '#button-label',
        name: '#source-name, #zone-name',
        image: '[data-field="image"] [data-action="pick-image"]',
        codes: '[data-field="codes"] [data-action="add-code"]',
      }[field];
      const node = selector ? document.querySelector(`#inspector ${selector.split(', ').join(', #inspector ')}`) : null;
      if (!node) return;
      node.scrollIntoView({ block: 'nearest' });
      node.focus();
      if (node.select && field !== 'codes' && field !== 'image') node.select();
    });
  };
  ctx.selectZone = (zoneId) => {
    const zone = store.design.zones.find((z) => z.id === zoneId);
    store.setUi({ zoneId, sourceId: zone?.sources[0]?.id ?? null, select: 'zone', parentId: null, buttonId: null, page: 1, hardKey: null, cell: null });
  };
  ctx.selectSource = (zoneId, sourceId) => {
    store.setUi({ zoneId, sourceId, select: 'source', parentId: null, buttonId: null, page: 1, hardKey: null, cell: null });
  };
  ctx.addZone = () => {
    store.update((design) => {
      const zone = createZone(design.zones.length ? t('New room') : t('Living room'));
      design.zones.push(zone);
      Object.assign(store.ui, { zoneId: zone.id, sourceId: null, select: 'zone', parentId: null, buttonId: null, page: 1 });
    });
    ctx.focusField('name');
  };
  ctx.addButton = (at) => {
    const model = modelOf(store.design);
    store.update(() => {
      const list = ctx.levelList();
      const place = at ?? firstFreeCell(list, store.ui.page, model.grid);
      const button = addButtonAt(list, place, t('New button'));
      store.ui.buttonId = button.id;
      store.ui.select = 'button';
      store.ui.page = layoutButtons(list, model.grid).where.get(button.id).page;
    });
    ctx.focusField('label');
  };
  ctx.deleteButton = (id) => {
    store.update(() => {
      const list = ctx.levelList();
      const index = list.findIndex((b) => b.id === id);
      if (index >= 0) list.splice(index, 1);
      store.ui.select = 'source';
    });
    ctx.say('info', t('The button has been deleted. Undo with Ctrl+Z.'));
  };
  ctx.duplicateButton = (id) => {
    store.update(() => {
      const list = ctx.levelList();
      const index = list.findIndex((b) => b.id === id);
      if (index < 0) return;
      const copy = cloneButton(list[index]);
      list.splice(index + 1, 0, copy);
      store.ui.buttonId = copy.id;
      store.ui.select = 'button';
    });
  };
  ctx.openSubmenu = (id) => store.setUi({ parentId: id, buttonId: null, page: 1, select: 'source', cell: null });
  ctx.closeSubmenu = () => {
    const parent = store.parent;
    if (!parent) return;
    const page = layoutButtons(store.source.buttons, modelOf(store.design).grid).where.get(parent.id)?.page ?? 1;
    store.setUi({ parentId: null, buttonId: parent.id, select: 'button', page, cell: null });
  };
  ctx.goTo = (target) => {
    if (!target) return;
    closeMenus();
    const select = target.buttonId ? 'button' : target.sourceId ? 'source' : 'zone';
    store.setUi({
      zoneId: target.zoneId,
      sourceId: target.sourceId ?? store.design.zones.find((z) => z.id === target.zoneId)?.sources[0]?.id ?? null,
      parentId: target.parentId ?? null,
      buttonId: target.buttonId ?? null,
      page: target.page ?? 1,
      select,
      cell: null,
      tab: target.tab ?? 'buttons',
    });
    ctx.focusField(target.field ?? (select === 'button' ? 'label' : null));
  };
  ctx.openAddSource = (zoneId) => openAddSource(ctx, zoneId);

  // --- Files ---

  const openInput = h('input', {
    type: 'file', accept: '.json,application/json', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true', id: 'design-open-input',
    onchange: async () => {
      const file = openInput.files?.[0];
      openInput.value = '';
      if (file) await openDesignFile(file);
    },
  });
  async function openDesignFile(file) {
    try {
      const design = repairDesign(assertDesign(JSON.parse(await file.text())));
      store.replaceDesign(design);
      ctx.say('info', t('"{name}" has been opened from {file}.', { name: design.name, file: file.name }));
    } catch (error) {
      const reason = error instanceof SyntaxError ? t('The file is not valid JSON.') : error.message;
      ctx.say('error', t('{file} could not be opened: {reason}', { file: file.name, reason }));
    }
  }
  ctx.saveDesignFile = () => {
    const name = `${fileSafe(store.design.name)}.json`;
    download(new Blob([JSON.stringify(store.design, null, 2)], { type: 'application/json' }), name);
    ctx.say('info', t('The design has been saved as {file} in the browser’s downloads folder.', { file: name }));
  };
  async function newDesign() {
    const ok = await confirmDialog({
      title: t('New design'),
      message: t('The current design will be replaced by an empty one. Save it as a file first if you want to keep it. You can undo afterwards, as long as the page stays open.'),
      okLabel: t('Start new design'),
    });
    if (!ok) return;
    store.newDesign();
    ctx.say('info', t('New, empty design. Start by adding a room.'));
  }
  async function exampleDesign() {
    const ok = await confirmDialog({ title: t('Example design'), message: t('The current design will be replaced by the example. You can undo afterwards.'), okLabel: t('Open the example') });
    if (ok) store.replaceDesign(createExampleDesign());
  }
  // The import has its own hidden file picker; the button from import-dialog.js is clicked from the menu.
  const importTrigger = importButton({ store, say: ctx.say, open: (design) => store.replaceDesign(repairDesign(assertDesign(design))) });
  importTrigger.hidden = true;

  function downloadBin() {
    const result = ctx.build.latest();
    const state = ctx.build.state;
    if (!result || state.phase === 'failed') {
      ctx.say('error', t('There is no built configuration to download. See the problems at the status badge at the top.'));
      return;
    }
    if (state.stale) ctx.say('info', t('The downloaded file was built before the latest change; wait a moment and download again to include it.'));
    ctx.send.downloadBuild(result);
  }

  function setModel(id) {
    if (modelOf(store.design).id === id) return;
    store.update((design) => {
      design.remote = { ...(design.remote || {}), model: id };
    });
    const count = localProblems(store.design, MODELS[id]).length;
    ctx.say('info', t('The design is now for {model}. The same design is used; {problems}.', { model: MODELS[id].name, problems: count ? tn(count, 'see {n} problem at the status badge', 'see {n} problems at the status badge') : t('everything fits') }));
  }

  // --- Top bar ---

  const brand = h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }));
  const docName = h('input', {
    class: 'doc-name', size: 14, 'aria-label': t('Design name'), maxLength: 80, dataset: { fk: 'design-name' },
    oninput: (event) => store.update((d) => void (d.name = event.target.value), 'design-name'),
  });

  const filMenu = popoverMenu({
    button: h('button', { type: 'button', class: 'menu-btn', dataset: { menu: 'file' } }, t('File')),
    fill: (pop) => {
      const model = modelOf(store.design);
      const result = ctx.build.latest();
      fillPop(pop,
        menuItem({ text: t('New design'), onclick: newDesign, dataset: { action: 'new' } }),
        menuItem({ text: t('Open…'), kbd: 'Ctrl O', onclick: () => openInput.click(), dataset: { action: 'open' } }),
        menuItem({ text: t('Import from B&O’s tool…'), small: t('XML, .ctx or .bin from Beo5/Beo6 Configuration Tool'), onclick: () => importTrigger.click(), dataset: { action: 'import-bo' } }),
        menuItem({ text: t('Open example design'), onclick: exampleDesign }),
        h('hr'),
        menuItem({ text: t('Save as file'), kbd: 'Ctrl S', onclick: ctx.saveDesignFile, dataset: { action: 'save' } }),
        menuItem({ text: t('Download configuration file (.bin)'), small: result ? `${formatBytes(result.bytes.length)}${ctx.build.state.stale ? ` · ${t('building…')}` : ''}` : t('not built'), disabled: !result, onclick: downloadBin, dataset: { action: 'download-bin' } }),
        h('hr'),
        h('p', { class: 'pop-label' }, t('Remote')),
        Object.values(MODELS).map((m) => menuItem({
          role: 'menuitemradio',
          text: m.name,
          small: m.confirmed ? t('{w} × {h} pixels, {rows} × {columns} buttons per page', { w: m.screenPx.width, h: m.screenPx.height, rows: m.grid.rows, columns: m.grid.columns }) : t('not tried on a real {model}', { model: m.name }),
          checked: model.id === m.id,
          disabled: !m.supported && model.id !== m.id,
          dataset: { model: m.id },
          onclick: () => setModel(m.id),
        })),
        h('p', { class: 'pop-foot' }, { idle: '', saved: t('Saved automatically in the browser.'), blocked: t('Autosave is not possible in this browser – save as a file.') }[store.saveState] || t('Saved automatically in the browser.')),
      );
    },
  });

  const toolsMenu = popoverMenu({
    button: h('button', { type: 'button', class: 'menu-btn', dataset: { menu: 'tools' } }, t('Tools')),
    fill: (pop) => fillPop(pop,
      menuItem({ text: t('Overview'), small: t('All rooms, sources and codes on one page, for printing'), onclick: () => overview.open(), dataset: { action: 'overview' } }),
      menuItem({ text: 'Home Assistant', small: haStatusText(store), onclick: () => openHomeAssistant(store), dataset: { action: 'ha' } }),
      menuItem({ text: t('Pictures in the design'), small: tn(Object.keys(store.design.images).length, '{n} image', '{n} images'), onclick: openImagesDialog, dataset: { action: 'images' } }),
      h('hr'),
      h('a', { role: 'menuitem', href: 'emulator.html', target: '_blank', rel: 'noopener', class: 'menu-link' }, h('span', { class: 'mi-text' }, h('span', null, t('Emulator on its own page')), h('small', null, t('Try a .bin file without the design'))))),
  });

  const undoButton = h('button', { type: 'button', class: 'icon-btn', title: t('Undo (Ctrl+Z)'), 'aria-label': t('Undo'), dataset: { action: 'undo' }, onclick: () => store.undo() }, icon('undo'));
  const redoButton = h('button', { type: 'button', class: 'icon-btn', title: t('Redo (Ctrl+Y)'), 'aria-label': t('Redo'), dataset: { action: 'redo' }, onclick: () => store.redo() }, icon('redo'));

  const badgeText = h('span', { class: 'badge-text' });
  const badgeSize = h('span', { class: 'status-size' });
  const badge = h('button', { type: 'button', class: 'status-badge', dataset: { role: 'build-status' } }, h('span', { class: 'dot', 'aria-hidden': 'true' }), badgeText, badgeSize);
  const problemsMenu = popoverMenu({ button: badge, role: 'dialog', cls: 'popover-wide', label: t('Problems'), fill: fillProblems });
  ctx.openProblems = () => problemsMenu.open();

  function fillProblems(pop) {
    const state = ctx.build.state;
    const result = ctx.build.latest();
    const model = modelOf(store.design);
    const problems = ctx.build.problems();
    const ago = state.finishedAt ? Math.max(0, Math.round((Date.now() - state.finishedAt) / 1000)) : null;
    const headText = state.phase === 'failed'
      ? t('Cannot be built')
      : result
        ? t('Built {s} s ago · {size} of {limit}', { s: ago ?? 0, size: formatBytes(result.bytes.length), limit: formatBytes(model.maxConfigBytes) })
        : t('Building…');
    const baseInput = h('input', {
      type: 'file', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true',
      onchange: async () => {
        const file = baseInput.files?.[0];
        if (file) ctx.build.useBase(model.id, file.name, new Uint8Array(await file.arrayBuffer()));
      },
    });
    fillPop(pop,
      h('p', { class: 'pop-head' }, headText),
      problems.length
        ? problems.map((problem) => h('button', {
            type: 'button',
            class: `problem ${problem.level}`,
            disabled: !problem.target,
            onclick: () => ctx.goTo(problem.target),
          }, icon(problem.level === 'error' ? 'x' : 'alert', 'warn-ic'), h('span', null, problem.where ? h('strong', null, problem.where) : null, problem.text)))
        : h('p', { class: 'pop-empty' }, icon('check'), state.phase === 'failed' ? (state.error?.message ?? '') : t('No problems found.')),
      state.phase === 'failed' && state.error?.kind === 'needs-base' ? h('p', { class: 'pop-foot' }, h('button', { type: 'button', class: 'btn sm', onclick: () => baseInput.click() }, t('Choose base file from the computer…')), baseInput) : null,
      h('p', { class: 'pop-foot' },
        state.phase === 'failed' ? t('Fix the errors before sending or trying.') : problems.length ? t('The problems do not prevent sending.') : '',
        ' ',
        ctx.build.untestedText() ?? ''),
      result ? h('div', { class: 'pop-actions' }, h('button', { type: 'button', class: 'text-btn', onclick: downloadBin }, icon('download'), t('Download .bin'))) : null,
    );
  }

  const themeIcon = h('span', { class: 'theme-ic' });
  const themeMenu = popoverMenu({
    button: h('button', { type: 'button', class: 'icon-btn', title: t('Theme'), 'aria-label': t('Theme'), dataset: { menu: 'theme' } }, themeIcon),
    cls: 'popover-right',
    fill: (pop) => {
      const current = getTheme();
      pop.replaceChildren(...[['system', t('Follow system'), 'auto'], ['light', tc('theme', 'Light'), 'sun'], ['dark', t('Dark'), 'moon']].map(([value, text, ic]) => menuItem({
        role: 'menuitemradio', text, checked: current === value, iconNode: icon(ic), dataset: { themeSet: value },
        onclick: () => { setTheme(value); drawHeader(); },
      })));
    },
  });
  const langButton = h('button', { type: 'button', class: 'icon-btn lang', title: t('Language'), 'aria-label': t('Language'), dataset: { menu: 'lang' } }, getLanguage().toUpperCase());
  const langMenu = popoverMenu({
    button: langButton,
    cls: 'popover-right',
    fill: (pop) => pop.replaceChildren(...LANGUAGES.map((language) => menuItem({
      role: 'menuitemradio', text: language.name, checked: getLanguage() === language.code, dataset: { lang: language.code },
      onclick: () => { store.flushSave(); setLanguage(language.code); },
    }))),
  });
  const sendButton = h('button', { type: 'button', class: 'btn-primary', id: 'open-send', dataset: { action: 'open-send' }, onclick: () => ctx.send.open() }, icon('send'), h('span', { class: 'send-label' }));

  const header = document.getElementById('app-header');
  header.replaceChildren(
    brand,
    h('div', { class: 'doc' }, h('span', { class: 'doc-sep', 'aria-hidden': 'true' }, '/'), docName),
    h('nav', { class: 'menus', 'aria-label': t('Menus') }, filMenu.node, toolsMenu.node, h('span', { class: 'hdr-gap', 'aria-hidden': 'true' }), undoButton, redoButton),
    h('div', { class: 'hdr-right' }, problemsMenu.node, themeMenu.node, langMenu.node, sendButton),
    openInput,
  );

  function drawHeader() {
    const model = modelOf(store.design);
    brand.querySelector('.brand-name').replaceChildren(`${APP_NAME} `, h('span', { class: 'brand-sub' }, model.name));
    if (document.activeElement !== docName) docName.value = store.design.name;
    undoButton.disabled = !store.canUndo;
    redoButton.disabled = !store.canRedo;
    const state = ctx.build.state;
    const result = ctx.build.latest();
    const problems = ctx.build.problems();
    const errors = problems.filter((p) => p.level === 'error').length;
    let cls = 'status-badge';
    let text;
    if (state.phase === 'failed') {
      cls += ' bad';
      text = errors ? tn(errors, '{n} errors', '{n} errors') : t('Cannot be built');
    } else if (!result) {
      cls += ' busy';
      text = t('Building…');
    } else if (problems.length) {
      cls += ' warn';
      text = tn(problems.length, '{n} problem', '{n} problems');
    } else {
      text = t('Ready');
    }
    if (state.stale || state.phase === 'building' || state.phase === 'waiting') cls += ' pending';
    badge.className = cls;
    badgeText.textContent = text;
    badgeSize.textContent = result && state.phase !== 'failed' ? formatBytes(result.bytes.length) : '';
    badgeSize.hidden = !badgeSize.textContent;
    badge.title = state.phase === 'failed' ? state.error?.message ?? '' : t('Built automatically after every change. Click for details.');
    const theme = getTheme();
    themeIcon.replaceChildren(icon(theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'auto'));
    sendButton.querySelector('.send-label').textContent = t('Send to {model}', { model: model.name });
    document.title = `${store.design.name} – ${APP_NAME}`;
  }

  function drawNotices() {
    const nodes = [];
    if (isStubMode) nodes.push(h('div', { class: 'notice warn' }, h('span', null, t('Development mode (?stub): lookups and compilation are replaced by stand-ins. The results are made up and cannot be used on a remote.'))));
    if (store.ui.exampleNote) {
      nodes.push(h('div', { class: 'notice', dataset: { role: 'example-note' } },
        h('span', null, t('This is an example design so the page is not empty. Adapt it, or start over under File → New design.')),
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': t('Hide'), onclick: () => store.setUi({ exampleNote: false }) }, icon('x'))));
    }
    if (store.saveState === 'blocked') nodes.push(h('div', { class: 'notice warn' }, h('span', null, t('Autosave is not possible in this browser – save as a file.'))));
    if (notice) {
      nodes.push(h('div', { class: `notice${notice.kind === 'error' ? ' bad' : ''}`, role: notice.kind === 'error' ? 'alert' : 'status', dataset: { role: 'notice' } },
        h('span', null, notice.text),
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': t('Close'), onclick: () => ctx.say(null, null) }, icon('x'))));
    }
    notices.replaceChildren(...nodes);
  }

  // --- Workspace ---

  const tree = createTree(ctx);
  const switcher = createSourceSwitcher(ctx);
  const stage = createStage(ctx);
  const inspector = createInspector(ctx);
  ctx.send = createSendDrawer(ctx);
  const tryOverlay = createTryOverlay(ctx);
  ctx.openTry = () => tryOverlay.open();

  const remoteCard = h('button', { type: 'button', class: 'remote-card', dataset: { action: 'remote-card' }, onclick: () => ctx.send.open() });
  function drawRemoteCard() {
    const status = ctx.send.status;
    remoteCard.className = `remote-card${status.connected ? ' on' : ''}`;
    remoteCard.replaceChildren(icon('usb'), h('div', null,
      h('strong', null, status.connected ? (status.simulated ? t('Simulated {model}', { model: status.model ?? '' }) : t('{model} connected', { model: status.model ?? t('Remote') })) : t('No remote')),
      h('span', null, status.connected ? [status.firmware ? t('Firmware {firmware}', { firmware: status.firmware }) : t('Reading version…'), ' · USB'].join('') : t('Click to connect over USB'))));
  }
  ctx.send.onChange(drawRemoteCard);

  const tabs = [['buttons', t('Screen')], ['select', t('When the source is selected')], ['keys', t('Keys and wheel')]];
  const tabList = h('div', { class: 'ctabs', role: 'tablist', 'aria-label': t('Source content') });
  const tryButton = h('button', { type: 'button', class: 'btn try-btn', dataset: { action: 'open-try' }, title: t('Try the design in the emulator: the screen, the keys and the codes that are sent'), onclick: () => ctx.openTry() }, icon('play'), t('Test'));
  function drawTabs() {
    const hasSource = Boolean(store.source);
    // The room's screen (the source list) has no tabs: they apply to one source.
    tabList.hidden = store.ui.select === 'zone' && Boolean(store.zone);
    tabList.replaceChildren(...tabs.map(([id, label], index) => {
      const count = id === 'select' ? store.source?.select.length : id === 'keys' ? Object.keys(store.source?.hardKeys ?? {}).length : 0;
      return h('button', {
        type: 'button', role: 'tab', dataset: { tab: id },
        'aria-selected': String(store.ui.tab === id),
        tabIndex: store.ui.tab === id ? 0 : -1,
        disabled: !hasSource,
        onclick: () => store.setUi({ tab: id }),
        onkeydown: (event) => {
          const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          const next = tabs[(index + step + tabs.length) % tabs.length][0];
          store.setUi({ tab: next });
          requestAnimationFrame(() => tabList.querySelector(`[data-tab="${next}"]`)?.focus());
        },
      }, label, count ? h('span', { class: 'tab-count' }, String(count)) : null);
    }));
  }

  const overviewHost = document.getElementById('overview-host');
  const overview = createOverview(store, overviewHost);
  overviewHost.append(overview.node);

  const workspace = document.getElementById('workspace');
  workspace.replaceChildren(
    h('aside', { class: 'col col-left', 'aria-label': t('Rooms and sources') },
      h('div', { class: 'col-head' }, h('h2', { class: 'micro' }, t('Rooms and sources'))),
      tree.node,
      remoteCard,
      h('p', { class: 'fineprint' }, t('Unofficial hobby project with no connection to Bang & Olufsen.'))),
    h('main', { class: 'col col-centre', 'aria-label': t('Screen') },
      notices,
      switcher.node,
      h('div', { class: 'centre-bar' }, tabList, tryButton),
      stage.node),
    h('aside', { class: 'col col-right', 'aria-label': t('Properties') }, inspector.node),
  );

  function openImagesDialog() {
    const dlg = openDialog({ title: t('Pictures in the design'), wide: true });
    const draw = () => {
      const assets = Object.values(store.design.images);
      const usage = imageUsage(store.design);
      const unused = assets.filter((asset) => !usage.get(asset.id));
      dlg.body.replaceChildren(
        assets.length ? h('ul', { class: 'image-list' }, assets.map((asset) => h('li', null,
          h('span', { class: 'screen-tile small' }, h('img', { src: asset.dataUrl, alt: '' })),
          h('span', { class: 'image-list-text' },
            h('strong', null, asset.name),
            h('span', { class: 'muted' }, ` · ${asset.width} × ${asset.height} · ${usage.get(asset.id) ? tn(usage.get(asset.id), 'used in {n} place', 'used in {n} places') : t('not used')}`),
            h('br'),
            h('span', { class: 'hint attribution' }, asset.origin ? originNode(asset.origin, `${t('Credit:')} `) : t('No information about origin.')))))) : h('p', { class: 'hint' }, t('The design has no pictures.')),
      );
      dlg.footer.replaceChildren(unused.length ? h('button', { type: 'button', onclick: () => { store.update((d) => { for (const a of unused) delete d.images[a.id]; }); draw(); } }, t('Remove unused ({n})', { n: unused.length })) : '');
    };
    draw();
  }

  // --- Redraw ---

  document.addEventListener('dragstart', () => { dragging = true; }, true);
  document.addEventListener('dragend', () => {
    dragging = false;
    if (pending) scheduleRender();
  }, true);
  document.addEventListener('drop', () => {
    setTimeout(() => {
      dragging = false;
      if (pending) scheduleRender();
    }, 0);
  }, true);

  function render() {
    frame = null;
    if (dragging) {
      pending = true;
      return;
    }
    pending = false;
    setGrid(modelOf(store.design).grid);
    const saved = captureFocus(document.body);
    drawHeader();
    drawNotices();
    tree.render();
    switcher.render();
    drawTabs();
    stage.render();
    inspector.render();
    drawRemoteCard();
    tryOverlay.refresh();
    ctx.send.refresh();
    restoreFocus(document.body, saved);
  }
  function scheduleRender() {
    if (!ready) return;
    if (frame === null) frame = requestAnimationFrame(render);
  }

  store.subscribe(() => {
    // Changes from the user are drawn immediately so caret and focus keep up.
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    render();
  });
  ready = true;
  render();
  initHomeAssistant({ store });

  // --- Keyboard ---

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      event.preventDefault();
      store.undo();
    } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
      event.preventDefault();
      store.redo();
    } else if (key === 's') {
      event.preventDefault();
      ctx.saveDesignFile();
    } else if (key === 'o') {
      event.preventDefault();
      openInput.click();
    }
  });

  window.addEventListener('beforeunload', () => store.flushSave());
  if (new URLSearchParams(location.search).has('mock')) ctx.send.open();
  return { store, ctx, errorText };
}

const bootNote = document.getElementById('boot-note');
try {
  const app = mount();
  if (bootNote) bootNote.hidden = true;
  // For testing in a browser (developer tools): the state and the actions.
  window.beoApp = app;
} catch (error) {
  console.error(error);
  if (bootNote) {
    bootNote.hidden = false;
    bootNote.textContent = `${t('The user interface could not start.')} ${String(error?.message ?? error)}`;
  }
}
