// The "B&O source" wizard: choose a B&O product and/or the sources the room has, and
// get finished sources with the correct select code and a first page of on-screen buttons.
// The logic (and where the information comes from) is in bo-source.js.

import { t, tn } from '../i18n.js';
import { BO_KINDS, BO_PRODUCTS, BO_RECEIVERS, boItems, boKind, boProduct, boSelectText, buildBoSource } from './bo-source.js';
import { field, h, openDialog, select } from './dom.js';

const KIND_GROUPS = [
  { type: 'video', label: t('Video sources') },
  { type: 'audio', label: t('Audio sources') },
  { type: 'other', label: t('Light and control') },
];

const NO_PRODUCT = '';

/**
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} options.zoneId
 * @param {(kind: string, text: string) => void} options.say
 */
export function openBoWizard({ store, zoneId, say }) {
  const dlg = openDialog({ title: t('B&O source'), wide: true });
  dlg.dialog.dataset.dialog = 'bo-wizard';

  /** Chosen source kinds, in the order they appear in BO_KINDS. */
  const chosen = new Set();
  /** source kind → { name, items:Set } once the user has edited it; otherwise the default is used. */
  const edits = new Map();
  const edit = (id) => {
    if (!edits.has(id)) edits.set(id, { name: boKind(id).name, items: new Set(boItems(id).filter((item) => item.selected).map((item) => item.id)) });
    return edits.get(id);
  };

  const product = select(
    [
      { value: NO_PRODUCT, label: t('(none in particular – I will pick the sources myself)') },
      ...BO_PRODUCTS.map((p) => ({
        value: p.name,
        label: p.supported ? p.name : t('{name} (newer code format, cannot be chosen)', { name: p.name }),
        group: p.type === 'video' ? t('TVs and video systems') : t('Music systems'),
      })),
    ],
    NO_PRODUCT,
    { dataset: { role: 'bo-product' } },
  );
  for (const option of product.querySelectorAll('option')) {
    const p = boProduct(option.value);
    if (p && !p.supported) option.disabled = true;
  }
  const receiver = select(BO_RECEIVERS, 'auto', { dataset: { role: 'bo-receiver' } });
  const link = h('input', { type: 'checkbox', dataset: { role: 'bo-link' } });
  const productNote = h('p', { class: 'hint', dataset: { role: 'bo-product-note' } });
  const kindBox = h('div', { class: 'bo-kinds', dataset: { role: 'bo-kinds' } });
  const detail = h('div', { class: 'bo-detail', dataset: { role: 'bo-detail' } });
  const status = h('span', { class: 'status-line', role: 'status' });
  const create = h('button', { type: 'button', class: 'primary', dataset: { action: 'bo-create' } }, t('Create sources'));

  const options = () => ({ link: link.checked, receiver: receiver.value });
  const ordered = () => BO_KINDS.filter((kind) => chosen.has(kind.id));

  function drawKinds() {
    const p = boProduct(product.value);
    kindBox.replaceChildren(
      ...KIND_GROUPS.map((group) =>
        h(
          'fieldset',
          { class: 'bo-kind-group' },
          h('legend', null, group.label),
          BO_KINDS.filter((kind) => kind.type === group.type).map((kind) => {
            const inProduct = !p || kind.type === 'other' || p.shown.includes(kind.id) || p.hidden.includes(kind.id);
            const check = h('input', {
              type: 'checkbox',
              checked: chosen.has(kind.id),
              dataset: { role: 'bo-kind', kind: kind.id },
              onchange: () => {
                if (check.checked) chosen.add(kind.id);
                else chosen.delete(kind.id);
                drawDetail();
              },
            });
            return h('label', { class: `check bo-kind${inProduct ? '' : ' bo-kind-other'}`, title: inProduct ? null : t('Not a source on {name} in B&O’s definition', { name: p.name }) }, check, ` ${kind.name}`);
          }),
        ),
      ),
    );
  }

  function drawDetail() {
    const kinds = ordered();
    create.disabled = kinds.length === 0;
    create.textContent = kinds.length > 1 ? t('Create {n} sources', { n: kinds.length }) : t('Create source');
    status.textContent = kinds.length === 0 ? t('Choose at least one source.') : '';
    detail.replaceChildren(
      ...kinds.map((kind) => {
        const state = edit(kind.id);
        const name = h('input', {
          type: 'text',
          maxLength: 40,
          value: state.name,
          dataset: { role: 'bo-name', kind: kind.id },
          'aria-label': t('Name of the source {kind}', { kind: kind.name }),
          oninput: () => {
            state.name = name.value;
          },
        });
        const code = boSelectText(kind.id, options());
        const items = boItems(kind.id);
        let body;
        if (kind.id === 'LIGHT') {
          body = h('p', { class: 'hint' }, t('As in B&O’s definition of the LC2 light control: 9 light settings, all on and all off, and the arrows, GO, stop and colour keys send "LIGHT + command" to the LIGHT address. So here the keys do get codes of their own. The wheel is unchanged.'));
        } else if (kind.id === 'CONTROL') {
          body = h('p', { class: 'hint' }, t('B&O’s product files have no source that uses the CONTROL address. The source is built like the Beo4’s CONTROL mode: 9 function buttons, and the arrows, GO, stop and colour keys are sent to the CONTROL address. Adjust it to the equipment that receives the commands.'));
        } else {
          body = h(
            'div',
            { class: 'bo-items' },
            items.map((item) => {
              const check = h('input', {
                type: 'checkbox',
                checked: state.items.has(item.id),
                dataset: { role: 'bo-item', kind: kind.id, item: item.id },
                onchange: () => {
                  if (check.checked) state.items.add(item.id);
                  else state.items.delete(item.id);
                },
              });
              return h('label', { class: 'check', title: item.note }, check, ` ${item.label}`);
            }),
          );
        }
        return h(
          'section',
          { class: 'bo-source', dataset: { kind: kind.id } },
          h(
            'div',
            { class: 'bo-source-head' },
            name,
            code ? h('code', { class: 'bo-code', dataset: { role: 'bo-code', kind: kind.id }, title: t('Sent when the source is selected') }, code) : null,
            kind.seen && kind.type !== 'other' ? h('span', { class: 'muted bo-seen', title: t('How many of B&O’s products with this source have the button') }, kind.seen) : null,
          ),
          body,
        );
      }),
    );
  }

  function applyProduct() {
    const p = boProduct(product.value);
    if (p) {
      chosen.clear();
      for (const id of p.shown) chosen.add(id);
      receiver.value = p.receiver;
      productNote.textContent = [
        p.shown.length
          ? t('{name}: B&O’s definition shows {shown} by default.', { name: p.name, shown: p.shown.join(', ') })
          : t('{name}: B&O’s definition shows no sources by default.', { name: p.name }),
        p.hidden.length ? t('Can also be added: {hidden}.', { hidden: p.hidden.join(', ') }) : '',
        p.type === 'video'
          ? t('A TV on its own receives all sources on the TV address; if it is connected to a music system, choose that under "Who receives".')
          : t('A music system on its own receives all sources on the audio address; if it is connected to a TV, choose that under "Who receives".'),
      ].filter(Boolean).join(' ');
    } else {
      productNote.textContent = t('Choose a product to have its sources suggested, or tick the sources below yourself.');
    }
    drawKinds();
    drawDetail();
  }

  product.addEventListener('change', applyProduct);
  receiver.addEventListener('change', drawDetail);
  link.addEventListener('change', drawDetail);

  create.addEventListener('click', () => {
    try {
      const sources = ordered().map((kind) => {
        const state = edit(kind.id);
        const source = buildBoSource({ kind: kind.id, name: state.name, ...options(), items: [...state.items] });
        const p = boProduct(product.value);
        if (p && kind.type !== 'other') {
          source.devices[0].label = `${p.name}: ${source.devices[0].label.replace(/^B&O /, '')}`;
          source.devices[0].ref.product = p.name;
        }
        return source;
      });
      if (!sources.length) return;
      store.update((design) => {
        const zone = design.zones.find((z) => z.id === zoneId);
        if (!zone) throw new Error(t('The zone no longer exists.'));
        zone.sources.push(...sources);
        Object.assign(store.ui, { zoneId, sourceId: sources[0].id, parentId: null, buttonId: null, page: 1, hardKey: null, tab: 'buttons' });
      });
      dlg.close();
      say('info', `${tn(sources.length, '{n} B&O source created: {names}.', '{n} B&O sources created: {names}.', { names: sources.map((s) => s.name).join(', ') })} ${t('Not tried on a real remote; try them in the emulator.')}`);
    } catch (failure) {
      status.textContent = t('The sources could not be created: {error}', { error: failure.message });
      status.classList.add('error');
    }
  });

  dlg.body.append(
    h('p', null, t('Sources on B&O products: TV, radio, CD and the other sources the remote selects with B&O’s own commands. Each source gets the correct select code and a first page of on-screen buttons, as B&O’s own product definitions give a source of that kind.')),
    h('div', { class: 'form-grid' }, field(t('B&O product (optional)'), product), field(t('Who receives the commands'), receiver)),
    productNote,
    h('label', { class: 'check' }, link, ` ${t('Link room: the product is in a room connected to the main room and needs the link variant of the commands (L_)')}`),
    h('h3', null, t('Sources')),
    kindBox,
    detail,
    h(
      'p',
      { class: 'hint', dataset: { role: 'bo-keys-note' } },
      t('The physical keys, the wheel and the digits (123) need no setup for a B&O source: the remote’s own default keys send to the source that is selected, and Standby switches it off and returns to the room. That is why the guide creates no keys. This has been checked in the emulator, not on a real Beo5.'),
    ),
  );
  dlg.footer.append(status, h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), create);
  applyProduct();
  product.focus();
  return dlg;
}
