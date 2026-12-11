// "Overview": a readable, printable page with every button and key per zone
// and source, and what they send. Meant as a cheat sheet for the household and as
// documentation of the configuration.
//
// The overview is shown instead of the editor (class "show-overview" on the root);
// the print rules in style.css hide the rest of the page.

import { getLocale, t, tn } from '../i18n.js';
import { h } from './dom.js';
import { describeDesign } from './overview-data.js';

function sendsNode(sends, fallback) {
  if (!sends.length) return h('span', { class: 'muted' }, fallback);
  if (sends.length === 1 && sends[0].event === 'short') return sends[0].text;
  return sends.map((s) => h('div', null, h('span', { class: 'ov-event' }, `${s.label}: `), s.text));
}

function buttonRows(pages, images, depth = 0) {
  const rows = [];
  for (const page of pages) {
    if (pages.length > 1 || depth > 0) {
      rows.push(h('tr', { class: 'ov-page' }, h('th', { colSpan: 2, scope: 'colgroup' }, depth ? t('Submenu, page {n}', { n: page.page }) : t('Page {n}', { n: page.page }))));
    }
    for (const button of page.buttons) {
      const asset = button.imageId ? images[button.imageId] : null;
      rows.push(
        h(
          'tr',
          { class: depth ? 'ov-child' : '' },
          h('th', { scope: 'row' }, asset ? h('img', { class: 'ov-logo', src: asset.dataUrl, alt: '' }) : null, button.label),
          h('td', null, sendsNode(button.sends, button.submenu ? t('opens a submenu') : t('sends nothing'))),
        ),
      );
      if (button.submenu) rows.push(...buttonRows(button.submenu, images, depth + 1));
    }
  }
  return rows;
}

function keyTable(keys, caption) {
  return h(
    'table',
    { class: 'ov-table' },
    h('caption', null, caption),
    h(
      'tbody',
      null,
      keys.map((key) =>
        h('tr', null, h('th', { scope: 'row' }, key.label, key.from === 'zone' ? h('span', { class: 'ov-note' }, ` ${t('(whole room)')}`) : null), h('td', null, sendsNode(key.sends, t('sends nothing')))),
      ),
    ),
  );
}

function renderContent(design) {
  const data = describeDesign(design);
  const date = data.modified ? new Date(data.modified) : null;
  const when = date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  return h(
    'article',
    { class: 'ov-doc' },
    h('header', null, h('h2', null, data.name), h('p', { class: 'ov-meta' }, ['Beo5', tn(data.zones.length, '{n} zone', '{n} zones'), when ? t('changed {when}', { when }) : null].filter(Boolean).join(' · '))),
    data.zones.length === 0 ? h('p', null, t('The design has no zones yet.')) : null,
    data.zones.map((zone) =>
      h(
        'section',
        { class: 'ov-zone' },
        h('h3', null, zone.name),
        zone.keys.length ? keyTable(zone.keys, t('Applies in the whole room, whatever the source')) : null,
        zone.sources.length === 0 ? h('p', { class: 'muted' }, t('No sources.')) : null,
        zone.sources.map((source) =>
          h(
            'section',
            { class: 'ov-source' },
            h('h4', null, source.name, h('span', { class: 'ov-note' }, ` · ${source.kind}`)),
            source.devices.length ? h('p', { class: 'ov-meta' }, t('Controls: {devices}', { devices: source.devices.join(', ') })) : null,
            source.select ? h('p', null, h('strong', null, `${t('When the source is selected:')} `), source.select) : null,
            source.pages.length
              ? h('table', { class: 'ov-table' }, h('caption', null, t('Buttons on the screen')), h('tbody', null, buttonRows(source.pages, design.images || {})))
              : h('p', { class: 'muted' }, t('No buttons on the screen.')),
            source.keys.length ? keyTable(source.keys, t('Keys and wheel')) : null,
            source.defaultKeys.length
              ? h('p', { class: 'ov-meta' }, source.keys.length ? t('The other keys ({n}) work as the remote’s default.', { n: source.defaultKeys.length }) : t('All keys and the wheel work as the remote’s default.'))
              : null,
          ),
        ),
      ),
    ),
    h('p', { class: 'ov-meta' }, t('The codes have not been tested on a real remote.')),
  );
}

/**
 * @param {import('./store.js').Store} store
 * @param {HTMLElement} root   the editor's root; gets the class "show-overview" while the overview is shown
 * @returns {{node: HTMLElement, open: () => void, close: () => void, isOpen: () => boolean}}
 */
export function createOverview(store, root) {
  const body = h('div');
  const node = h('section', { class: 'overview', hidden: true, 'aria-label': t('Overview for printing'), dataset: { role: 'overview' } });
  let shown = false;

  const draw = () => {
    if (shown) body.replaceChildren(renderContent(store.design));
  };
  const close = () => {
    shown = false;
    node.hidden = true;
    root.classList.remove('show-overview');
    document.body.classList.remove('overview-open');
    body.replaceChildren();
  };
  const open = () => {
    shown = true;
    node.hidden = false;
    root.classList.add('show-overview');
    document.body.classList.add('overview-open');
    draw();
    node.scrollIntoView?.({ block: 'start' });
    back.focus({ preventScroll: true });
  };

  const back = h('button', { type: 'button', dataset: { action: 'overview-close' }, onclick: close }, t('← Back to the editor'));
  node.append(
    h(
      'div',
      { class: 'card toolbar overview-tools' },
      back,
      h('button', { type: 'button', class: 'primary', dataset: { action: 'overview-print' }, onclick: () => window.print() }, t('Print…')),
      h('span', { class: 'hint' }, t('Choose "Save as PDF" in the print dialog to save the overview as a file.')),
    ),
    body,
  );
  store.subscribe(draw);
  return { node, open, close, isOpen: () => shown };
}
