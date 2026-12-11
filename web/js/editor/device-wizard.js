// The "Add device" wizard: find a device in an IR database, review the
// proposed spread over keys, digits and on-screen buttons, and create a source.

import { HARD_KEYS } from '../design/model.js';
import { devicePicker, setStatus } from './device-picker.js';
import { t, tc, tn } from '../i18n.js';
import { field, h, openDialog, select } from './dom.js';
import { DEFAULT_BUTTON_LIMIT, DIGIT_PLACEMENTS, buildDeviceSource, deviceName, functionLabel, guessKind, mappingSummary, proposeMapping, shortDeviceName } from './keymap.js';
import { loadSources } from './modules.js';

const KINDS = [
  { value: 'video', label: t('Video') },
  { value: 'audio', label: tc('source type', 'Audio') },
  { value: 'other', label: t('Other') },
];

/** Drop-down with all the device's functions; `value` is the index, or '' for none. */
export function functionSelect(functions, value, props = {}, noneLabel = t('(none)')) {
  return select(
    [{ value: '', label: noneLabel }, ...functions.map((fn, index) => ({ value: index, label: String(fn.name) }))],
    value === null || value === undefined ? '' : value,
    props,
  );
}

export const pickedIndex = (control) => (control.value === '' ? null : Number(control.value));

/** Message shown when the lookup module is missing. */
export function sourcesMissing(error) {
  return h(
    'p',
    { class: 'banner banner-error', role: 'alert' },
    t('The lookup module (js/sources/) could not be loaded, so the IR databases cannot be searched right now.'),
    error ? ` ${t('Error: {error}', { error: error.message ?? error })}` : '',
  );
}

/**
 * The review of one mapping. Used by the wizard; returns the node and a function
 * that gives the edited mapping.
 */
function reviewPanel({ entry, functions, unsupported }) {
  const mapping = proposeMapping(functions);
  const summary = mappingSummary(mapping);
  const items = mapping.items;
  const state = {
    keys: { ...mapping.keys },
    select: mapping.select,
    /** index → true/false once the user has chosen; otherwise the button follows the suggestion */
    include: new Map(),
    labels: new Map(),
  };

  const name = h('input', { type: 'text', maxLength: 40, value: shortDeviceName(entry), dataset: { role: 'wizard-name' } });
  const kind = select(KINDS, guessKind(entry), { dataset: { role: 'wizard-kind' } });
  const repeat = h('input', { type: 'checkbox', checked: true, dataset: { role: 'wizard-repeat' } });
  const hasDigits = Object.keys(mapping.digits).length > 0;
  const digits = select(DIGIT_PLACEMENTS, 'first', { dataset: { role: 'wizard-digits' } });

  // --- Keys ---
  const keyRows = HARD_KEYS.map((key) => {
    const control = functionSelect(functions, state.keys[key.name], {
      dataset: { role: 'wizard-key', key: key.name },
      'aria-label': t('Function on {key}', { key: key.label }),
      onchange: () => {
        state.keys[key.name] = pickedIndex(control);
        drawButtons();
      },
    });
    const clear = h(
      'button',
      {
        type: 'button',
        class: 'small',
        'aria-label': t('Clear {key}', { key: key.label }),
        onclick: () => {
          control.value = '';
          state.keys[key.name] = null;
          drawButtons();
        },
      },
      t('Clear'),
    );
    return h('tr', { dataset: { key: key.name } }, h('th', { scope: 'row' }, key.label), h('td', null, control), h('td', { class: 'actions' }, clear));
  });

  const selectControl = functionSelect(functions, state.select, {
    dataset: { role: 'wizard-select' },
    onchange: () => {
      state.select = pickedIndex(selectControl);
      drawButtons();
    },
  });

  // --- On-screen buttons ---
  const buttonList = h('ul', { class: 'review-buttons' });
  const buttonCount = h('span', { class: 'muted', role: 'status' });
  const candidates = items.filter((item) => item.duplicateOf === null).sort((a, b) => a.order - b.order || a.index - b.index);
  const digitGroups = () => new Set(digits.value === 'none' || !hasDigits ? [] : [...Object.values(mapping.digits), ...mapping.digitExtras].map((i) => items[i].group));

  function usedBy(item) {
    for (const key of HARD_KEYS) {
      const index = state.keys[key.name];
      if (index !== null && items[index].group === item.group) return key.label;
    }
    if (state.select !== null && items[state.select].group === item.group) return t('source selection');
    return null;
  }

  function included() {
    const onPad = digitGroups();
    const out = [];
    let auto = 0;
    for (const item of candidates) {
      if (onPad.has(item.group)) continue;
      const choice = state.include.get(item.index);
      // Deselected digits ("leave the digits out") are not suggested as ordinary buttons either.
      const free = (!usedBy(item) || item.id === 'power') && !(hasDigits && String(item.id).startsWith('digit:'));
      const suggested = free && auto < DEFAULT_BUTTON_LIMIT;
      if (free) auto += 1;
      if (choice ?? suggested) out.push(item);
    }
    return out;
  }

  function drawButtons() {
    const onPad = digitGroups();
    const chosen = new Set(included().map((item) => item.index));
    buttonList.replaceChildren(
      ...candidates
        .filter((item) => !onPad.has(item.group))
        .map((item) => {
          const where = usedBy(item);
          const check = h('input', {
            type: 'checkbox',
            checked: chosen.has(item.index),
            dataset: { role: 'wizard-button', index: String(item.index) },
            'aria-label': t('Include {name} as an on-screen button', { name: item.name }),
            onchange: () => {
              state.include.set(item.index, check.checked);
              drawCount();
            },
          });
          const label = h('input', {
            type: 'text',
            maxLength: 40,
            value: state.labels.get(item.index) ?? item.label,
            'aria-label': t('Button text for {name}', { name: item.name }),
            oninput: () => state.labels.set(item.index, label.value),
          });
          const known = functionLabel(item.id);
          return h(
            'li',
            null,
            check,
            label,
            h('span', { class: 'muted review-origin' }, item.name, known && known !== item.label ? ` · ${known}` : '', where ? ` · ${t('assigned to {where}', { where })}` : ''),
          );
        }),
    );
    drawCount();
  }

  function drawCount() {
    const n = buttonList.querySelectorAll('input[type="checkbox"]:checked').length;
    buttonCount.textContent = t('{n} selected', { n });
  }

  const setAll = (value) => {
    for (const item of candidates) state.include.set(item.index, value);
    drawButtons();
  };

  digits.addEventListener('change', drawButtons);
  drawButtons();

  const node = h(
    'div',
    { class: 'review', dataset: { role: 'wizard-review' } },
    h('div', { class: 'form-grid' }, field(t('Source name'), name), field(t('Type'), kind)),
    h(
      'p',
      { class: 'hint', dataset: { role: 'wizard-summary' } },
      summary.duplicates
        ? t('{device}: {n} functions in the database ({same} of them have the same code as another).', { device: deviceName(entry), n: summary.functions, same: summary.duplicates })
        : t('{device}: {n} functions in the database.', { device: deviceName(entry), n: summary.functions }),
      ' ',
      t('{mapped} of {total} keys have been given a function based on the names. Change or clear the rows that do not fit.', { mapped: summary.mappedKeys, total: summary.totalKeys }),
      unsupported.length
        ? ` ${tn(unsupported.length, '{n} function is left out because its protocol cannot be converted yet.', '{n} functions are left out because their protocol cannot be converted yet.')}`
        : '',
    ),
    h('h3', null, t('Keys and wheel')),
    h(
      'div',
      { class: 'table-scroll' },
      h('table', { class: 'keys-table review-keys' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('Key')), h('th', { scope: 'col' }, t('Device function')), h('th', { scope: 'col' }, ''))), h('tbody', null, keyRows)),
    ),
    h('label', { class: 'check' }, repeat, ` ${t('Arrows, step, wind and wheel repeat while held (as in B&O’s own setup)')}`),
    h('h3', null, t('When the source is selected')),
    field(t('Send this function when the source is selected'), selectControl),
    h(
      'p',
      { class: 'hint' },
      mapping.select !== null
        ? t('The device has a separate power-on code, which is suggested here. It turns the device on and can never turn it off, so it is safe to send every time.')
        : t('The device has no separate power-on code in the database. A power on/off code that toggles should not be sent here: it would turn the device off if it is already on.'),
    ),
    hasDigits
      ? [
          h('h3', null, t('Digits')),
          field(t('The digits 0–9'), digits),
          h(
            'p',
            { class: 'hint' },
            t('The Beo5 has no digit keys. The device\'s digits are placed as on-screen buttons laid out as a keypad, and the same buttons are also put on the remote\'s "123" key for this source.'),
          ),
        ]
      : null,
    h(
      'div',
      { class: 'card-heading-row' },
      h('h3', null, t('On-screen buttons')),
      h(
        'div',
        { class: 'button-row compact' },
        buttonCount,
        h('button', { type: 'button', class: 'small', onclick: () => setAll(true) }, t('Select all')),
        h('button', { type: 'button', class: 'small', onclick: () => setAll(false) }, t('Select none')),
      ),
    ),
    h('p', { class: 'hint' }, t('The most used come first. Order and placement can be changed afterwards in the editor.')),
    buttonList,
  );

  return {
    node,
    name,
    build() {
      return buildDeviceSource({
        name: name.value.trim() || shortDeviceName(entry),
        kind: kind.value,
        entry,
        functions,
        mapping: {
          keys: { ...state.keys },
          select: state.select === null ? [] : [state.select],
          digits: mapping.digits,
          digitExtras: mapping.digitExtras,
          buttons: included().map((item) => ({ index: item.index, label: (state.labels.get(item.index) ?? item.label).trim() || item.label })),
        },
        options: { repeat: repeat.checked, digits: hasDigits ? digits.value : 'none' },
      });
    },
  };
}

/**
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} options.zoneId
 * @param {(kind: string, text: string) => void} options.say
 */
export function openDeviceWizard({ store, zoneId, say }) {
  const dlg = openDialog({ title: t('Add device'), wide: true });
  dlg.dialog.dataset.dialog = 'device-wizard';
  dlg.body.append(h('p', { class: 'status-line' }, t('Loading lookup…')));

  loadSources().then(({ module: sources, error }) => {
    if (!sources || typeof sources.searchIrDevices !== 'function' || typeof sources.loadIrDevice !== 'function') {
      dlg.body.replaceChildren(sourcesMissing(error));
      return;
    }
    const status = h('span', { class: 'status-line', role: 'status' });

    function showSearch() {
      const picker = devicePicker({ sources, onPick: showReview, pickHint: t('Choose one to see the suggested keys and buttons.') });
      dlg.body.replaceChildren(
        h('p', null, t('Find the device in an IR database. Its functions are then spread over the remote’s keys, wheel and on-screen buttons, and you can adjust the suggestion before the source is created.')),
        picker.node,
      );
      dlg.footer.replaceChildren(h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')));
      picker.focus();
    }

    function showReview(device) {
      const review = reviewPanel(device);
      dlg.body.replaceChildren(review.node);
      dlg.body.scrollTop = 0;
      setStatus(status, '');
      dlg.footer.replaceChildren(
        status,
        h('button', { type: 'button', onclick: showSearch }, t('← Choose another device')),
        h(
          'button',
          {
            type: 'button',
            class: 'primary',
            dataset: { action: 'wizard-create' },
            onclick: () => {
              try {
                const source = review.build();
                store.update((design) => {
                  const zone = design.zones.find((z) => z.id === zoneId);
                  if (!zone) throw new Error(t('The zone no longer exists.'));
                  zone.sources.push(source);
                  Object.assign(store.ui, { zoneId, sourceId: source.id, parentId: null, buttonId: null, page: 1, hardKey: null, tab: 'keys' });
                });
                dlg.close();
                say('info', t('The source "{name}" has been created with {keys} keys and {buttons} on-screen buttons. The codes are untested; go through them under "Keys and wheel".', { name: source.name, keys: Object.keys(source.hardKeys).length, buttons: source.buttons.length }));
              } catch (failure) {
                setStatus(status, t('The source could not be created: {error}', { error: failure.message }), 'error');
              }
            },
          },
          t('Create source'),
        ),
      );
      review.name.focus();
      review.name.select();
    }

    showSearch();
  });
  return dlg;
}
