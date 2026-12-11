// Code lists in the new UI: the codes on one event (a macro when there are
// several), with a badge for where the code comes from, an editable name, pauses,
// drag to reorder and "Add code". The extensions from codes.js (Home
// Assistant: "Try" next to each code and "Trigger in Home Assistant…") are shown too.

import { t } from '../i18n.js';
import { ORIGIN_LABELS, codeListExtensions, describeCode, exactBadge, originKind, originNode } from './codes.js';
import { openCodeDialog } from './code-dialog.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { moveInList } from './ops.js';

const DRAG_TYPE = 'application/x-beo-code';
let dragging = null; // { key, index }

/** The badge for the code's origin. */
export function originBadge(code) {
  const kind = originKind(code);
  return h('span', { class: `origin ${kind}`, title: code?.origin ? originNode(code.origin)?.textContent ?? '' : '' }, ORIGIN_LABELS[kind]);
}

/** The extensions' buttons in the UI's look. */
function restyle(node, cls = 'text-btn') {
  if (node instanceof Element) node.className = cls;
  return node;
}

/**
 * Rows for one code list.
 * @param {import('./store.js').Store} store
 * @param {Object} o
 * @param {string} o.key                     unique key (undo merging, dragging)
 * @param {(design) => Array|undefined} o.read
 * @param {(design) => Array} o.write
 * @param {string} [o.label]                 the event's name, shown at the first code
 * @param {boolean} [o.numbered]             number the steps (When the source is selected)
 * @param {string} [o.empty]                 text when the list is empty (otherwise no rows)
 * @returns {HTMLElement[]}
 */
export function codeRows(store, { key, read, write, label = '', numbered = false, empty = null }) {
  const codes = read(store.design) || [];
  const ext = codeListExtensions();
  if (codes.length === 0) {
    return empty ? [h('li', { class: 'code none' }, h('span', { class: 'ev none' }, label), h('div', { class: 'what' }, h('strong', null, empty)))] : [];
  }
  return codes.map((code, index) => {
    const info = describeCode(code);
    const isPause = code.type === 'pause';
    const ev = numbered ? String(index + 1) : index === 0 ? label : codes.length > 1 ? `${index + 1}.` : '';
    const row = h('li', {
      class: `code${numbered ? ' num' : ''}${isPause ? ' pause' : ''}`,
      dataset: { codeKey: key, index: String(index) },
      ondragstart: (event) => {
        dragging = { key, index };
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(DRAG_TYPE, `${key}|${index}`);
        row.classList.add('dragging');
      },
      ondragend: () => {
        dragging = null;
        row.draggable = false;
        row.classList.remove('dragging');
        document.querySelectorAll('.code.drop-before, .code.drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
      },
      ondragover: (event) => {
        if (!dragging || dragging.key !== key) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const after = event.offsetY > row.offsetHeight / 2;
        row.classList.toggle('drop-after', after);
        row.classList.toggle('drop-before', !after);
      },
      ondragleave: () => row.classList.remove('drop-before', 'drop-after'),
      ondrop: (event) => {
        if (!dragging || dragging.key !== key) return;
        event.preventDefault();
        const from = dragging.index;
        const after = row.classList.contains('drop-after');
        row.classList.remove('drop-before', 'drop-after');
        let to = index + (after ? 1 : 0);
        if (to > from) to -= 1;
        dragging = null;
        if (to !== from) store.update((design) => void moveInList(write(design), from, to));
      },
    });
    const grip = h('span', {
      class: 'grip-handle',
      title: t('Drag to change the order'),
      'aria-hidden': 'true',
      onmousedown: () => { row.draggable = true; },
      onmouseup: () => { row.draggable = false; },
    }, icon('grip'));

    let what;
    if (isPause) {
      what = h('div', { class: 'what' },
        h('label', { class: 'pause-edit' },
          `${t('Wait')} `,
          h('input', {
            type: 'number', min: 0, max: 60000, step: 50, value: code.ms, class: 'input sm',
            'aria-label': t('Pause in milliseconds'),
            dataset: { fk: `${key}:pause:${index}` },
            oninput: (event) => {
              const ms = Math.round(Number(event.target.value));
              if (!Number.isFinite(ms) || ms < 0) return;
              store.update((design) => { write(design)[index].ms = ms; }, `${key}:pause:${index}`);
            },
          }),
          ' ms'));
    } else {
      what = h('div', { class: 'what' },
        h('div', { class: 'top' },
          h('input', {
            type: 'text',
            class: 'code-name',
            value: code.label ?? '',
            placeholder: info.title,
            maxLength: 80,
            title: t('Name of the code (can be edited)'),
            'aria-label': t('Name of the code {name}', { name: info.title }),
            dataset: { fk: `${key}:label:${index}` },
            oninput: (event) => {
              const text = event.target.value;
              store.update((design) => {
                const target = write(design)[index];
                if (!target) return;
                if (text.trim()) target.label = text;
                else delete target.label;
              }, `${key}:label:${index}`);
            },
          }),
          exactBadge(code.origin?.exact),
          originBadge(code)),
        h('span', { class: 'detail', title: code.origin ? originNode(code.origin)?.textContent : '' }, info.detail));
    }
    const actions = h('div', { class: 'code-actions' },
      isPause ? null : ext.item.map((extend) => restyle(extend({ store, code, index, info, key, read, write }))),
      h('button', {
        type: 'button', class: 'icon-btn sm', title: t('Remove'), 'aria-label': t('Remove {name}', { name: info.title }),
        onclick: () => store.update((design) => void write(design).splice(index, 1)),
      }, icon('x')));
    row.append(grip, h('span', { class: 'ev' }, ev), what, actions);
    return row;
  });
}

/** "+ Add code" and "+ Pause" for a list. */
export function addCodeButtons(store, { title, write, pause = true }) {
  return h('div', { class: 'add-rows' },
    h('button', {
      type: 'button', class: 'add-row', dataset: { action: 'add-code' },
      onclick: () => openCodeDialog({ title: t('Add code – {title}', { title }), onAdd: (code) => store.update((design) => void write(design).push(code)) }),
    }, icon('plus'), t('Add code')),
    pause ? h('button', {
      type: 'button', class: 'add-row', dataset: { action: 'add-pause' },
      onclick: () => store.update((design) => void write(design).push({ type: 'pause', ms: 500 })),
    }, icon('plus'), t('Pause')) : null);
}

/** The extensions' buttons in the list header (e.g. "Trigger in Home Assistant…"). */
export function headExtensions(store, { title, key, read, write }) {
  return codeListExtensions().head.map((extend) => restyle(extend({ store, title, key, read, write }), 'btn sm'));
}
