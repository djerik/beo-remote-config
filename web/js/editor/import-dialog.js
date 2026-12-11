// "Import from B&O's tool…": pick a file from B&O's Beo5/Beo6 Configuration
// Tool (XML configuration, .ctx export package or compiled .bin), see what
// came across, and open the result as a new design.
//
// The import itself is pure logic in js/import/; this is only file picking,
// the dialog and image conversion for the formats that need a browser.
//
// SAFETY: This module imports neither transport nor protocol. The files are read
// locally in the browser and sent nowhere.

import { t, tn } from '../i18n.js';
import { confirmDialog, download, errorText, fileSafe, h, openDialog } from './dom.js';
import { loadCfg, loadSources } from './modules.js';

/** How many entries a group shows before the rest are folded away. */
const OPEN_LIMIT = 6;

let input = null;

/** Decodes JPEG, GIF etc. to RGBA with the browser's own image decoder. */
async function convertImage(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  return { width: bitmap.width, height: bitmap.height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** What the import needs from the other modules; if something is missing, the import manages without it. */
async function importContext() {
  const context = { convertImage };
  const [{ module: sources }, { module: cfg }] = await Promise.all([loadSources(), loadCfg()]);
  try {
    context.beoTable = (await sources?.beoCommands?.())?.table;
  } catch {
    // Without the table, B&O codes in a .bin cannot get names; the import reports that itself.
  }
  try {
    const base = await cfg?.loadBase?.('beo5');
    if (base instanceof Uint8Array) context.baseBytes = base;
  } catch {
    // Without the base file, the zone list's keys are not compared.
  }
  return context;
}

const LEVEL_TEXT = {
  dropped: () => t('Left out'),
  approx: () => t('Approximated'),
  info: () => t('Information'),
};

const LEVEL_HINT = {
  dropped: () => t('In the file, but not in the design.'),
  approx: () => t('In the design, but not exactly as in the file.'),
  info: () => t('For information; does not change the design.'),
};

function renderReport(report) {
  const c = report.counts;
  const totals = report.totals();
  const nodes = [
    h('p', { class: 'import-source' }, report.source.description),
    h(
      'ul',
      { class: 'import-counts', dataset: { role: 'import-counts' } },
      [
        tn(c.zones, '{n} zone', '{n} zones'),
        tn(c.sources, '{n} source', '{n} sources'),
        tn(c.buttons, '{n} screen button', '{n} screen buttons'),
        tn(c.keys, '{n} key', '{n} keys'),
        tn(c.codes, '{n} code', '{n} codes'),
        tn(c.images, '{n} image', '{n} images'),
      ].map((text) => h('li', null, text)),
    ),
  ];
  if (totals.dropped === 0 && totals.approx === 0) {
    nodes.push(h('p', { class: 'banner banner-info', dataset: { role: 'import-clean' } }, t('Everything in the file’s user configuration could be expressed in the design. Nothing was left out or approximated.')));
  } else {
    nodes.push(
      h('p', { class: 'banner banner-warn', dataset: { role: 'import-summary' } }, t('{dropped} items were left out and {approx} were approximated because the design cannot express them. They are listed below, one by one.', { dropped: totals.dropped, approx: totals.approx })),
    );
  }
  if (report.missingImages.length > 0) {
    nodes.push(
      h(
        'div',
        { class: 'import-missing', dataset: { role: 'import-missing' } },
        h('h3', null, tn(report.missingImages.length, '{n} image did not come with the file', '{n} images did not come with the file')),
        h('p', { class: 'hint' }, t('An XML configuration only refers to the image files. Select the image files together with the XML file (they are in the tool’s Images folder), or add the images to the buttons again afterwards.')),
        h('ul', null, report.missingImages.map((m) => h('li', null, h('strong', null, m.name), m.file ? ` (${m.file})` : '', ' – ', m.usedBy.join('; ')))),
      ),
    );
  }
  let level = null;
  for (const group of report.groups()) {
    if (group.level !== level) {
      level = group.level;
      nodes.push(h('h3', { class: `import-level import-level-${level}` }, LEVEL_TEXT[level](), h('span', { class: 'hint' }, ` – ${LEVEL_HINT[level]()}`)));
    }
    nodes.push(
      h(
        'details',
        { class: 'import-group', open: group.items.length <= OPEN_LIMIT && group.level !== 'info', dataset: { kind: group.kind, level: group.level } },
        h('summary', null, `${group.title} (${group.items.length})`),
        h('ul', null, group.items.map((item) => h('li', null, item.where ? h('strong', null, `${item.where}: `) : null, item.text))),
      ),
    );
  }
  return nodes;
}

/**
 * Shows the import report and lets the user open the result.
 * @param {Object} o
 * @param {File[]} o.files            the chosen files
 * @param {import('./store.js').Store} o.store
 * @param {(design: object) => void} o.open   opens the design in the editor
 * @param {(kind: string, text: string) => void} o.say
 */
async function runImport({ files, store, open, say }) {
  let importer;
  try {
    importer = await import('../import/index.js');
  } catch (error) {
    say('error', t('The import module could not be loaded: {error}', { error: errorText(error) }));
    return;
  }
  const loaded = [];
  for (const file of files) loaded.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  // The main file is the first one that looks like a configuration; the rest are its image files.
  const main = loaded.find((f) => ['xml', 'zip', 'bin'].includes(importer.detectFileType(f.bytes))) ?? loaded[0];
  const companions = loaded.filter((f) => f !== main);
  const context = await importContext();

  let hidden = 'skip';
  let result = null;
  const dlg = openDialog({ title: t('Import from B&O’s tool: {file}', { file: main.name }), wide: true });
  dlg.dialog.dataset.role = 'import-dialog';
  const body = h('div', { class: 'import-report' });
  const hiddenBox = h('input', {
    type: 'checkbox',
    dataset: { fk: 'import-hidden' },
    onchange: () => {
      hidden = hiddenBox.checked ? 'include' : 'skip';
      load();
    },
  });
  const openButton = h('button', { type: 'button', class: 'primary', dataset: { action: 'import-open' }, disabled: true }, t('Open as new design'));
  const saveButton = h('button', { type: 'button', dataset: { action: 'import-save-report' }, disabled: true }, t('Save the report as text'));
  const cancel = h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel'));
  dlg.body.append(body);
  dlg.footer.append(
    h('label', { class: 'check import-hidden' }, hiddenBox, ` ${t('Include hidden buttons and sources (as visible)')}`),
    saveButton,
    cancel,
    openButton,
  );

  async function load() {
    openButton.disabled = true;
    saveButton.disabled = true;
    body.replaceChildren(h('p', { role: 'status' }, t('Reading {file} …', { file: main.name })));
    try {
      result = await importer.importFile(main.bytes, { ...context, fileName: main.name, companions, hidden });
    } catch (error) {
      result = null;
      body.replaceChildren(h('p', { class: 'banner banner-error', role: 'alert', dataset: { role: 'import-error' } }, t('{file} could not be imported: {reason}', { file: main.name, reason: errorText(error) })));
      if (!(error instanceof importer.ImportError)) console.error(error);
      return;
    }
    body.replaceChildren(...renderReport(result.report));
    openButton.disabled = false;
    saveButton.disabled = false;
  }

  saveButton.addEventListener('click', () => {
    if (!result) return;
    const text = `${main.name}\n${result.report.source.description}\n\n${result.report.toText()}\n`;
    download(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${fileSafe(result.design.name, 'import')} - ${t('import report')}.txt`);
  });
  openButton.addEventListener('click', async () => {
    if (!result) return;
    // Same confirmation as for "New design" when there is something to lose.
    if (store.design.zones.length > 0) {
      const ok = await confirmDialog({
        title: t('Open the imported design'),
        message: t('The current design will be replaced by the imported one. Save it as a file first if you want to keep it. You can undo afterwards, as long as the page stays open.'),
        okLabel: t('Replace with the imported design'),
      });
      if (!ok) return;
    }
    const { design, report } = result;
    const totals = report.totals();
    try {
      open(design);
    } catch (error) {
      say('error', t('The imported design could not be opened: {error}', { error: errorText(error) }));
      dlg.close();
      return;
    }
    dlg.close();
    const summary = [tn(report.counts.zones, '{n} zone', '{n} zones'), tn(report.counts.sources, '{n} source', '{n} sources'), tn(report.counts.buttons, '{n} screen button', '{n} screen buttons')].join(', ');
    say('info', t('"{name}" has been imported from {file} ({summary}). Left out: {dropped}. Approximated: {approx}. Import the file again to see the report.', {
      name: design.name, file: main.name, summary, dropped: totals.dropped, approx: totals.approx,
    }));
  });

  await load();
}

/**
 * The "Import from B&O's tool…" button for the editor's toolbar.
 * @param {Object} o
 * @param {import('./store.js').Store} o.store
 * @param {(design: object) => void} o.open   opens an imported design (the editor repairs and replaces)
 * @param {(kind: string, text: string) => void} o.say   message below the toolbar
 */
export function importButton({ store, open, say }) {
  let current = { store, open, say };
  if (!input) {
    input = h('input', {
      type: 'file',
      multiple: true,
      // The type is decided by the content; this list is only a hint for the file picker.
      accept: '.xml,.ctx,.bin,.zip,.bmp,.png,.jpg,.jpeg,.gif,application/xml,text/xml,application/octet-stream',
      class: 'visually-hidden',
      id: 'design-import-input',
      tabIndex: -1,
      'aria-hidden': 'true',
    });
    document.body.append(input);
  }
  input.onchange = () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) return;
    runImport({ files, ...current }).catch((error) => {
      console.error(error);
      current.say('error', t('The import failed: {error}', { error: errorText(error) }));
    });
  };
  current = { store, open, say };
  return h(
    'button',
    {
      type: 'button',
      dataset: { action: 'import-bo', fk: 'import-bo' },
      title: t('Open a configuration made with B&O’s Beo5/Beo6 Configuration Tool: the saved XML file, a .ctx export or a compiled .bin'),
      onclick: () => input.click(),
    },
    t('Import from B&O’s tool…'),
  );
}
