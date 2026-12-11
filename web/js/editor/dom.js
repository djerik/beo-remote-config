// Small DOM helpers for the editor. The only dependency is translation (i18n.js).

import { formatNumber, t } from '../i18n.js';

/**
 * Create an element. Text is always set as text nodes, never as HTML.
 * @param {string} tag
 * @param {Object|null} [props]  class, dataset, style (object), on<event>, properties and attributes
 * @param  {...any} children     nodes, strings, numbers, arrays; null/false are skipped
 */
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') Object.assign(node.style, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (!key.includes('-') && key in node) node[key] = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/**
 * Split a translated sentence at its {name} placeholders and put nodes in
 * their places, so word order can follow the language. The caller translates
 * the text, e.g. "See {file} for details." with { file: h('code', null, 'README') }.
 * @param {string} text                 already translated text with {name} placeholders
 * @param {Object<string, Node|string>} nodes
 * @returns {Array<Node|string>}        for use as children in h()
 */
export function fillNodes(text, nodes) {
  return String(text)
    .split(/\{(\w+)\}/)
    .map((part, index) => (index % 2 === 1 ? (part in nodes ? nodes[part] : `{${part}}`) : part))
    .filter((part) => part !== '');
}

/** <select> with options [{ value, label, group? }] and a selected value. */
export function select(options, value, props = {}) {
  const node = h('select', props);
  const groups = new Map();
  for (const option of options) {
    const element = h('option', { value: String(option.value) }, option.label);
    if (option.group) {
      if (!groups.has(option.group)) {
        const group = h('optgroup', { label: option.group });
        groups.set(option.group, group);
        node.append(group);
      }
      groups.get(option.group).append(element);
    } else {
      node.append(element);
    }
  }
  if (value != null) node.value = String(value);
  return node;
}

/** Field with a caption: <label class="field"><span>…</span>control</label>. */
export function field(label, control, extraClass = '') {
  return h('label', { class: `field ${extraClass}`.trim() }, h('span', { class: 'field-label' }, label), control);
}

/** Only http(s) URLs may become links. */
export function safeUrl(url) {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Readable text in the chosen language for an error from a lookup or a compilation. */
export function errorText(error) {
  const message = error?.message ? String(error.message) : String(error ?? t('unknown error'));
  const status = error?.status ?? error?.response?.status;
  const code = String(error?.code ?? error?.kind ?? '');
  // The lookup module's own errors already carry a text for the user.
  if (error?.name === 'SourceError') return message;
  if (status === 429 || /rate.?limit|too many requests|\b429\b/i.test(`${code} ${message}`)) {
    return t('The service has too many requests right now. Wait a moment and try again. ({message})', { message });
  }
  if (error instanceof TypeError && /fetch|network|load failed/i.test(message)) {
    return t('Could not connect to the service. Check your network connection and try again. ({message})', { message });
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return t('The computer appears to be offline. ({message})', { message });
  }
  return message;
}

/**
 * Modal dialog built on <dialog>: Esc closes it, focus is kept inside the dialog,
 * and focus returns to the element that opened it.
 */
export function openDialog({ title, wide = false, onClose } = {}) {
  const opener = document.activeElement;
  const body = h('div', { class: 'dlg-body' });
  const footer = h('div', { class: 'dlg-footer' });
  const titleId = `dlg-title-${Math.random().toString(36).slice(2, 8)}`;
  const closeButton = h('button', { type: 'button', class: 'small', onclick: () => dialog.close() }, t('Close'));
  const dialog = h(
    'dialog',
    { class: `dlg${wide ? ' dlg-wide' : ''}`, 'aria-labelledby': titleId },
    h('div', { class: 'dlg-header' }, h('h2', { id: titleId }, title), closeButton),
    body,
    footer,
  );
  // Clicking the backdrop (the <dialog> element itself) closes it.
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
    if (opener?.isConnected) opener.focus?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, footer, close: () => dialog.open && dialog.close() };
}

/** Confirmation dialog. Resolves to true if the user confirms. */
export function confirmDialog({ title, message, okLabel = t('OK'), cancelLabel = t('Cancel') }) {
  return new Promise((resolve) => {
    let answer = false;
    const dlg = openDialog({ title, onClose: () => resolve(answer) });
    dlg.body.append(h('p', null, message));
    const cancel = h('button', { type: 'button', onclick: () => dlg.close() }, cancelLabel);
    const ok = h(
      'button',
      {
        type: 'button',
        class: 'primary',
        dataset: { action: 'confirm' },
        onclick: () => {
          answer = true;
          dlg.close();
        },
      },
      okLabel,
    );
    dlg.footer.append(cancel, ok);
    cancel.focus();
  });
}

/**
 * Tabs with arrow-key navigation. tabs: [{ id, label, render() → Node }].
 * A panel's content is built the first time its tab is shown and reused after that.
 */
export function tabs(items, activeId, onSelect) {
  const uid = Math.random().toString(36).slice(2, 8);
  const list = h('div', { class: 'tabs', role: 'tablist' });
  const panels = h('div', { class: 'tab-panels' });
  const built = new Map();
  const buttons = new Map();

  function show(id, focus = false) {
    for (const item of items) {
      const button = buttons.get(item.id);
      const selected = item.id === id;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected && !built.has(item.id)) {
        const panel = h(
          'div',
          { class: 'tab-panel', role: 'tabpanel', id: `panel-${uid}-${item.id}`, 'aria-labelledby': `tab-${uid}-${item.id}` },
          item.render(),
        );
        built.set(item.id, panel);
        panels.append(panel);
      }
      if (built.has(item.id)) built.get(item.id).hidden = !selected;
      if (selected && focus) button.focus();
    }
    onSelect?.(id);
  }

  items.forEach((item, index) => {
    const button = h(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `tab-${uid}-${item.id}`,
        class: 'tab',
        dataset: { tab: item.id },
        'aria-controls': `panel-${uid}-${item.id}`,
        onclick: () => show(item.id),
        onkeydown: (event) => {
          const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          show(items[(index + step + items.length) % items.length].id, true);
        },
      },
      item.label,
    );
    buttons.set(item.id, button);
    list.append(button);
  });

  const root = h('div', { class: 'tabbed' }, list, panels);
  show(activeId ?? items[0].id);
  return root;
}

/** Offer a Blob as a download. */
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: filename, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** File name without characters that file systems dislike. */
export function fileSafe(name, fallback = 'design') {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '–';
  if (n < 1024) return t('{n} bytes', { n });
  if (n < 1024 * 1024) return `${formatNumber(n / 1024, { maximumFractionDigits: 1 })} KB`;
  return `${formatNumber(n / 1024 / 1024, { maximumFractionDigits: 2 })} MB`;
}
