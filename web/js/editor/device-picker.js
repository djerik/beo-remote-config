// Search for a device in the IR databases and fetch its functions. Used by
// the device wizard, activities, "sound for the whole room" and favourite channels.

import { formatNumber, getLocale, t, tc, tn } from '../i18n.js';
import { errorText, field, h, select } from './dom.js';
import { deviceName } from './keymap.js';

export function setStatus(node, text, kind = '') {
  node.textContent = text;
  node.className = `status-line${kind ? ` ${kind}` : ''}`;
}

const stamp = (date) =>
  date instanceof Date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(getLocale(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';

/**
 * A line about a file list kept in the browser (Flipper-IRDB, tv-logos), with
 * a "Refresh" button. Returns null if the lookup module lacks the function.
 * @param {object} sources   the lookup module
 * @param {'flipper-irdb'|'tv-logos'} id
 * @returns {{node: HTMLElement, update: () => void}|null}
 */
export function indexLine(sources, id) {
  if (typeof sources?.indexInfo !== 'function' || typeof sources?.refreshIndex !== 'function') return null;
  const label = (sources.INDEXES || []).find((x) => x.id === id)?.label ?? id;
  const text = h('span');
  const button = h('button', { type: 'button', class: 'small', dataset: { action: 'refresh-index', index: id } }, tc('list', 'Refresh'));
  const node = h('p', { class: 'hint index-line', dataset: { role: 'index-line', index: id }, hidden: true }, text, ' ', button);
  let busy = false;

  function update(note = '') {
    let info = null;
    try {
      info = sources.indexInfo(id);
    } catch {
      info = null;
    }
    if (!info && !note) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    const when = stamp(info?.savedAt);
    let message = '';
    if (info?.from === 'stale') message = t('{label} could not be fetched ({error}), so the copy from {when} kept in the browser is used.', { label, error: info.error ?? t('unknown error'), when });
    else if (info?.from === 'store') message = t('{label} was read from the browser’s storage (fetched {when}) and is renewed after 24 hours.', { label, when });
    else if (info?.stored) message = t('{label} was fetched {when} and is kept in the browser for 24 hours.', { label, when });
    else if (info) message = t('{label} was fetched {when}; it could not be kept in the browser and will be fetched again next time.', { label, when });
    text.textContent = [note, message].filter(Boolean).join(' ');
    text.className = info?.from === 'stale' ? 'bad' : '';
  }

  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    update(t('Fetching the list again…'));
    try {
      const count = await sources.refreshIndex(id);
      update(t('Refreshed: {n} entries.', { n: formatNumber(count) }));
    } catch (error) {
      update(t('The list could not be refreshed: {error}', { error: errorText(error) }));
      text.className = 'bad';
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  update();
  return { node, update: () => update() };
}

// The search is remembered between dialogs, so the same device is easy to find again.
const memory = { query: '', provider: '', results: null };

/**
 * Search field and result list. onPick is called with { entry, functions, unsupported }
 * once a device's functions have been fetched.
 * @param {Object} options
 * @param {object} options.sources     the lookup module (searchIrDevices, loadIrDevice)
 * @param {(device: {entry:object, functions:object[], unsupported:object[]}) => void} options.onPick
 * @param {string} [options.pickHint]
 * @returns {{node: HTMLElement, focus: () => void}}
 */
export function devicePicker({ sources, onPick, pickHint = t('Choose one to fetch its functions.') }) {
  const status = h('p', { class: 'status-line', role: 'status' });
  const results = h('div', { class: 'lookup-results' });
  const query = h('input', { type: 'search', value: memory.query, placeholder: t('e.g. Samsung TV'), dataset: { role: 'device-query' } });
  const providers = Array.isArray(sources.IR_PROVIDERS) ? sources.IR_PROVIDERS : [];
  const providerSelect = providers.length
    ? select(
        [{ value: '', label: t('All databases') }, ...providers.map((p) => (typeof p === 'string' ? { value: p, label: p } : { value: p.id ?? p.name, label: p.label ?? p.name ?? p.id }))],
        memory.provider,
        { dataset: { role: 'device-provider' } },
      )
    : null;
  const index = indexLine(sources, 'flipper-irdb');
  let token = 0;

  async function search() {
    const text = query.value.trim();
    if (!text) {
      setStatus(status, t('Type a brand or a model first.'), 'error');
      query.focus();
      return;
    }
    memory.query = text;
    memory.provider = providerSelect?.value ?? '';
    const mine = (token += 1);
    setStatus(status, t('Searching…'));
    results.replaceChildren();
    try {
      const found = await sources.searchIrDevices(text, memory.provider ? { provider: memory.provider } : {});
      if (mine !== token) return;
      memory.results = Array.isArray(found) ? found : [];
      memory.warnings = Array.isArray(found?.warnings) ? found.warnings : [];
      showResults();
    } catch (error) {
      if (mine !== token) return;
      setStatus(status, t('The search failed: {error}', { error: errorText(error) }), 'error');
    } finally {
      index?.update();
    }
  }

  function showResults() {
    const list = memory.results || [];
    const warnings = (memory.warnings || []).map((w) => h('p', { class: 'banner banner-warn', role: 'alert' }, t('One of the databases did not respond: {warning}', { warning: w })));
    if (list.length === 0) {
      setStatus(status, t('No devices found for "{query}". Try the brand alone, or a different spelling.', { query: memory.query }));
      results.replaceChildren(...warnings);
      return;
    }
    setStatus(status, tn(list.length, '{n} device found. {hint}', '{n} devices found. {hint}', { hint: pickHint }));
    results.replaceChildren(
      ...warnings,
      h(
        'ul',
        { class: 'pick-list' },
        list.map((entry) =>
          h(
            'li',
            null,
            h(
              'button',
              { type: 'button', class: 'pick', dataset: { role: 'device-result' }, onclick: () => pick(entry) },
              h('span', { class: 'pick-title' }, deviceName(entry)),
              h('span', { class: 'pick-meta' }, [entry.category, entry.provider].filter(Boolean).join(' · ')),
            ),
          ),
        ),
      ),
    );
  }

  async function pick(entry) {
    const mine = (token += 1);
    setStatus(status, t('Fetching functions for {device}…', { device: deviceName(entry) }));
    try {
      const device = await sources.loadIrDevice(entry.ref);
      if (mine !== token) return;
      const functions = (Array.isArray(device?.functions) ? device.functions : []).filter((fn) => fn?.code);
      const unsupported = Array.isArray(device?.unsupported) ? device.unsupported : [];
      if (functions.length === 0) {
        setStatus(
          status,
          unsupported.length
            ? t('{device} has {n} functions, but none of them can be converted yet ({reason}). Choose another code set.', {
                device: deviceName(entry),
                n: unsupported.length,
                reason: unsupported[0].reason ?? unsupported[0].protocolLabel ?? t('unknown protocol'),
              })
            : t('{device} has no functions in the database. Choose another code set.', { device: deviceName(entry) }),
          'error',
        );
        return;
      }
      setStatus(status, tn(functions.length, '{n} function fetched for {device}.', '{n} functions fetched for {device}.', { device: deviceName(entry) }), 'ok');
      onPick({ entry, functions, unsupported });
    } catch (error) {
      if (mine !== token) return;
      setStatus(status, t('The functions could not be fetched: {error}', { error: errorText(error) }), 'error');
    }
  }

  const form = h(
    'form',
    {
      class: 'search-row',
      onsubmit: (event) => {
        event.preventDefault();
        search();
      },
    },
    field(t('Brand and model'), query, 'grow'),
    providerSelect ? field(t('Database'), providerSelect) : null,
    h('button', { type: 'submit', class: 'primary', dataset: { action: 'device-search' } }, t('Search')),
  );

  if (memory.results) showResults();
  else setStatus(status, t('Search open IR databases for the device’s brand and model.'));

  return { node: h('div', { class: 'device-picker' }, form, status, results, index?.node), focus: () => query.focus() };
}

/**
 * Fetch a device already used in the design (source.devices) from its reference.
 * @returns {Promise<{entry:object, functions:object[], unsupported:object[]}>}
 */
export async function loadKnownDevice(sources, device) {
  const ref = device?.ref;
  if (!ref) throw new Error(t('The device has no reference to the database.'));
  const text = typeof ref === 'string' ? ref : '';
  const provider = text.includes(':') ? text.slice(0, text.indexOf(':')) : (ref?.provider ?? '');
  const loaded = await sources.loadIrDevice(ref);
  const label = String(device.label ?? '');
  // The brand is the first path segment in irdb and the third from last in Flipper-IRDB; the label is enough for the texts.
  const brand = label.split(/\s+[–-]\s+|\s/)[0] || '';
  return {
    entry: { provider, brand, category: '', label, ref },
    functions: (loaded?.functions || []).filter((fn) => fn?.code),
    unsupported: loaded?.unsupported || [],
  };
}
