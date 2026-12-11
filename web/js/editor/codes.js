// Showing and editing a list of IR codes (a macro when there are several).

import { formatNumber, t } from '../i18n.js';
import { h, safeUrl } from './dom.js';
import { openCodeDialog } from './code-dialog.js';

const kHz = (hz) => `${formatNumber(hz / 1000, { maximumFractionDigits: 1 })} kHz`;

// The origin's `db` is an identifier stored in the design. Those the editor
// sets itself are shown with a name in the chosen language.
const DB_NAMES = { manual: t('manual'), example: t('example'), file: t('file'), text: t('text') };

/**
 * Readable description of a code.
 * @returns {{ kind: string, kindClass: string, title: string, detail: string }}
 */
export function describeCode(code) {
  switch (code?.type) {
    case 'beo': {
      const parts = [code.format || 'F0'];
      if (code.link) parts.push(t('link room'));
      if (code.unit != null) parts.push(t('unit {n}', { n: code.unit }));
      if (code.follow) parts.push(t('follows active source ({n})', { n: code.follow }));
      return {
        kind: 'B&O',
        kindClass: 'beo',
        title: code.label || `${code.address} / ${code.command}`,
        detail: `${code.address} / ${code.command} · ${parts.join(' · ')}`,
      };
    }
    case 'nec':
      return {
        kind: 'IR',
        kindClass: 'ir',
        title: code.label || t('Pulse-distance code'),
        detail: `${t('Pulse distance')} · ${kHz(code.carrierHz)} · ${t('{n} bits', { n: String(code.bits ?? '').length })}`,
      };
    case 'rc5':
      return {
        kind: 'IR',
        kindClass: 'ir',
        title: code.label || t('RC5 code'),
        detail: `RC5 · ${t('address {address}, command {command}', { address: code.address, command: code.command })} · ${kHz(code.carrierHz)}`,
      };
    case 'raw':
      return {
        kind: t('Raw'),
        kindClass: 'raw',
        title: code.label || t('Raw code'),
        detail: `${kHz(code.carrierHz)} · ${t('{n} timings', { n: code.timings?.length ?? 0 })}${code.repeatTimings?.length ? ` · ${t('repeat {n} timings', { n: code.repeatTimings.length })}` : ''}`,
      };
    case 'pause':
      return { kind: t('Pause'), kindClass: 'pause', title: t('Pause'), detail: `${code.ms} ms` };
    default:
      return { kind: '?', kindClass: 'raw', title: t('Unknown code type'), detail: String(code?.type ?? '') };
  }
}

/** "Origin: irdb – Samsung TV / Power", with a link if the origin has a URL. */
export function originNode(origin, prefix = `${t('Origin:')} `) {
  if (!origin) return null;
  const db = Object.hasOwn(DB_NAMES, origin.db) ? DB_NAMES[origin.db] : origin.db;
  const text = [db, origin.label].filter(Boolean).join(' – ');
  const extra = [origin.license, origin.attribution].filter(Boolean).join(' · ');
  const url = safeUrl(origin.url);
  return h(
    'span',
    { class: 'origin' },
    prefix,
    url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text || url) : text,
    extra ? ` · ${extra}` : null,
  );
}

export function exactBadge(exact) {
  if (exact === true) {
    return h('span', { class: 'badge badge-ok', title: t('The database states that the code reproduces the original exactly.') }, t('exact'));
  }
  if (exact === false) {
    return h(
      'span',
      { class: 'badge badge-warn', title: t('The code has been converted or approximated and is not confirmed to be exact.') },
      t('not exact'),
    );
  }
  return null;
}

/** Short text for overviews: "Samsung TV: power + pause + B&O: standby". */
export function summariseCodes(codes) {
  return (codes || []).map((c) => (c.type === 'pause' ? t('pause {ms} ms', { ms: c.ms }) : describeCode(c).title)).join(' → ');
}

// Extensions from other parts of the editor (currently Home Assistant, see ha-ui.js):
// extra buttons in the list header and next to each code. An extension returns a
// node or null; without extensions the list looks as it always did.
const extensions = { head: [], item: [] };

/**
 * @param {Object} extension
 * @param {(ctx: {store, title, key, read, write}) => (Node|null)} [extension.head]
 * @param {(ctx: {store, code, index, info, key, read, write}) => (Node|null)} [extension.item]
 */
export function extendCodeLists({ head, item }) {
  if (head) extensions.head.push(head);
  if (item) extensions.item.push(item);
}

/** The code list extensions (used by the UI's own code lists, code-list.js). */
export function codeListExtensions() {
  return extensions;
}

/**
 * Where a code comes from, for the badge next to it: 'bo' (B&O command), 'ha'
 * (Home Assistant), 'ir' (IR database), 'imp' (B&O's tool), 'man' (manual/file/example).
 */
export function originKind(code) {
  const db = code?.origin?.db;
  if (db === 'home-assistant') return 'ha';
  if (code?.type === 'beo' || db === 'beo') return 'bo';
  if (db === 'bo-tool') return 'imp';
  if (db === 'irdb' || db === 'flipper-irdb' || db === 'pronto') return 'ir';
  return 'man';
}

export const ORIGIN_LABELS = Object.freeze({
  bo: 'B&O',
  ha: 'Home Assistant',
  ir: t('IR database'),
  imp: t('B&O tool'),
  man: t('Manual'),
});

/**
 * Editable code list.
 * @param {import('./store.js').Store} store
 * @param {Object} options
 * @param {string} options.title
 * @param {string} [options.hint]
 * @param {string} options.key                unique key (used for undo merging)
 * @param {(design) => Array|undefined} options.read   the list, without creating anything
 * @param {(design) => Array} options.write            the list, created if missing
 */
export function renderCodeList(store, { title, hint, key, read, write }) {
  const codes = read(store.design) || [];

  const move = (index, delta) =>
    store.update((design) => {
      const list = write(design);
      const [item] = list.splice(index, 1);
      list.splice(index + delta, 0, item);
    });

  const items = codes.map((code, index) => {
    const info = describeCode(code);
    const isPause = code.type === 'pause';
    const text = isPause
      ? h(
          'div',
          { class: 'code-text' },
          h(
            'label',
            { class: 'pause-edit' },
            `${t('Pause')} `,
            h('input', {
              type: 'number',
              min: 0,
              max: 60000,
              step: 50,
              value: code.ms,
              'aria-label': t('Pause in milliseconds'),
              oninput: (event) => {
                const ms = Math.round(Number(event.target.value));
                if (!Number.isFinite(ms) || ms < 0) return;
                store.update((design) => {
                  write(design)[index].ms = ms;
                }, `${key}:pause:${index}`);
              },
            }),
            ' ms',
          ),
        )
      : h(
          'div',
          { class: 'code-text' },
          h(
            'div',
            { class: 'code-title' },
            // The name can be edited in place; it is only for the user's own overview and does not change the code.
            h('input', {
              type: 'text',
              class: 'code-title-input',
              value: code.label ?? '',
              placeholder: info.title,
              maxLength: 80,
              title: t('Name of the code (can be edited)'),
              'aria-label': t('Name of the code {name}', { name: info.title }),
              dataset: { fk: `${key}:label:${index}`, role: 'code-label' },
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
            ' ',
            exactBadge(code.origin?.exact),
          ),
          h('div', { class: 'code-meta' }, info.detail),
          code.origin ? h('div', { class: 'code-meta' }, originNode(code.origin)) : h('div', { class: 'code-meta' }, t('Origin: not stated')),
        );
    return h(
      'li',
      { class: 'code-item' },
      h('span', { class: 'code-index', 'aria-hidden': 'true' }, codes.length > 1 ? `${index + 1}.` : ''),
      h('span', { class: `code-kind kind-${info.kindClass}` }, info.kind),
      text,
      h(
        'div',
        { class: 'code-actions' },
        isPause ? null : extensions.item.map((extend) => extend({ store, code, index, info, key, read, write })),
        h('button', { type: 'button', class: 'icon', title: t('Move up'), 'aria-label': t('Move {name} up', { name: info.title }), disabled: index === 0, onclick: () => move(index, -1) }, '↑'),
        h('button', { type: 'button', class: 'icon', title: t('Move down'), 'aria-label': t('Move {name} down', { name: info.title }), disabled: index === codes.length - 1, onclick: () => move(index, 1) }, '↓'),
        h(
          'button',
          {
            type: 'button',
            class: 'icon',
            title: t('Remove'),
            'aria-label': t('Remove {name}', { name: info.title }),
            onclick: () => store.update((design) => void write(design).splice(index, 1)),
          },
          '×',
        ),
      ),
    );
  });

  return h(
    'div',
    { class: 'code-list', dataset: { codeList: key } },
    h(
      'div',
      { class: 'code-list-head' },
      h('span', { class: 'code-list-title' }, title),
      codes.length > 1 ? h('span', { class: 'badge' }, t('macro · {n} steps', { n: codes.length })) : null,
      codes.length === 0 ? h('span', { class: 'muted' }, t('no codes')) : null,
      h(
        'button',
        {
          type: 'button',
          class: 'small',
          dataset: { action: 'add-code' },
          onclick: () =>
            openCodeDialog({
              title: t('Add code – {title}', { title }),
              onAdd: (code) => store.update((design) => void write(design).push(code)),
            }),
        },
        t('Add code…'),
      ),
      extensions.head.map((extend) => extend({ store, title, key, read, write })),
    ),
    hint ? h('p', { class: 'hint' }, hint) : null,
    items.length ? h('ol', { class: 'code-items' }, items) : null,
  );
}
