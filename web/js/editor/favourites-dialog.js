// The "Favourite channels" dialog: channel name + number become buttons that send
// the digits as a macro. The list can be regenerated without duplicates (see favourites.js).

import { devicePicker, indexLine, loadKnownDevice, setStatus } from './device-picker.js';
import { t, tn } from '../i18n.js';
import { errorText, field, h, openDialog, select } from './dom.js';
import { applyFavourites, findDigitCodes, neededDigits, parseChannelList, readFavourites } from './favourites.js';
import { imageSizes, makeAsset } from './images.js';
import { functionCode, proposeMapping } from './keymap.js';
import { loadSources } from './modules.js';

/**
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} options.zoneId
 * @param {string} options.sourceId
 * @param {(kind: string, text: string) => void} options.say
 */
export function openFavouritesDialog({ store, zoneId, sourceId, say }) {
  const locate = (design) => design.zones.find((z) => z.id === zoneId)?.sources.find((s) => s.id === sourceId) ?? null;
  const source = locate(store.design);
  if (!source) return null;

  const dlg = openDialog({ title: t('Favourite channels – {source}', { source: source.name || t('source') }), wide: true });
  dlg.dialog.dataset.dialog = 'favourites';
  const status = h('span', { class: 'status-line', role: 'status' });

  /** @type {{name:string, number:string, imageId:(string|null|undefined), asset:(object|null)}[]} */
  const rows = readFavourites(source).map((f) => ({ name: f.name, number: f.number, imageId: f.imageId ?? undefined, asset: null }));
  const existing = rows.length;
  /** Digit codes: from the source's buttons, from a device in the database, or B&O's own. */
  const own = findDigitCodes(source);
  let digits = { ...own.digits };
  let enter = own.enter;
  let digitsFrom = t('the source’s digit buttons');
  let sources = null;

  const table = h('tbody');
  const digitStatus = h('p', { class: 'hint', dataset: { role: 'fav-digits' } });
  const digitTools = h('div');
  const logoPanel = h('div', { dataset: { role: 'fav-logos' } });
  const pause = h('input', { type: 'number', min: 0, max: 5000, step: 50, value: 200, dataset: { role: 'fav-pause' } });
  const useEnter = h('input', { type: 'checkbox', dataset: { role: 'fav-enter' } });
  const paste = h('textarea', { rows: 4, spellcheck: false, placeholder: '1 DR1\n2 TV 2\n3 TV3', dataset: { role: 'fav-paste' } });

  function drawRows() {
    table.replaceChildren(
      ...rows.map((row, i) => {
        const name = h('input', { type: 'text', maxLength: 40, value: row.name, placeholder: t('Channel name'), 'aria-label': t('Name of channel {n}', { n: i + 1 }), dataset: { role: 'fav-name' }, oninput: () => void (row.name = name.value) });
        const number = h('input', {
          type: 'text',
          inputMode: 'numeric',
          maxLength: 4,
          size: 5,
          value: row.number,
          placeholder: t('no.'),
          'aria-label': t('Number of channel {n}', { n: i + 1 }),
          dataset: { role: 'fav-number' },
          oninput: () => {
            row.number = number.value.trim();
            drawDigits();
          },
        });
        const asset = row.asset ?? (row.imageId ? store.design.images[row.imageId] : null);
        return h(
          'tr',
          null,
          h('td', null, number),
          h('td', null, name),
          h(
            'td',
            { class: 'fav-logo' },
            asset ? h('span', { class: 'screen-tile small' }, h('img', { src: asset.dataUrl, alt: asset.name })) : null,
            h('button', { type: 'button', class: 'small', dataset: { action: 'fav-find-logo' }, disabled: !sources || typeof sources.searchChannelLogos !== 'function', onclick: () => findLogo(row) }, asset ? t('Change logo…') : t('Find logo…')),
            asset
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'small',
                    onclick: () => {
                      row.asset = null;
                      row.imageId = null;
                      drawRows();
                    },
                  },
                  t('Remove'),
                )
              : null,
          ),
          h(
            'td',
            { class: 'actions' },
            h(
              'button',
              {
                type: 'button',
                class: 'icon',
                title: t('Remove the channel'),
                'aria-label': t('Remove {name}', { name: row.name || t('channel {n}', { n: i + 1 }) }),
                onclick: () => {
                  rows.splice(i, 1);
                  drawRows();
                },
              },
              '×',
            ),
          ),
        );
      }),
    );
    if (!rows.length) table.append(h('tr', null, h('td', { colSpan: 4, class: 'muted' }, t('No channels yet. Add a row, or paste a list below.'))));
    drawDigits();
  }

  function valid() {
    return rows.filter((row) => /^\d{1,4}$/.test(row.number));
  }

  function drawDigits() {
    const needed = neededDigits(valid());
    const missing = needed.filter((d) => !digits[d]?.length);
    const have = Object.keys(digits).sort().join(' ');
    digitStatus.className = missing.length ? 'status-line error' : 'hint';
    digitStatus.textContent = missing.length
      ? tn(missing.length, 'There is no code for the digit {digits}. Get the digits from a device below.', 'There are no codes for the digits {digits}. Get the digits from a device below.', { digits: missing.join(', ') })
      : have
        ? t('The digit codes come from {from} ({digits}).', { from: digitsFrom, digits: have })
        : t('The source has no digit buttons yet. Get the digits from a device below.');
    useEnter.disabled = !enter?.length;
    if (!enter?.length) useEnter.checked = false;
  }

  function useDevice({ entry, functions }) {
    const mapping = proposeMapping(functions);
    const found = {};
    // Even when the device has too few digits for a keypad, the ones it has are used.
    for (const item of mapping.items) {
      const m = /^digit:(\d)$/.exec(item.id || '');
      if (m && !found[m[1]]) found[m[1]] = [functionCode(functions[item.index], entry)];
    }
    if (!Object.keys(found).length) {
      setStatus(status, t('{device} has no functions that look like digits.', { device: entry.label || entry.brand }), 'error');
      return;
    }
    digits = found;
    const ok = mapping.digitExtras.map((i) => mapping.items[i]).find((item) => item.id === 'numenter')?.index ?? mapping.keys.Ok;
    enter = ok !== null && ok !== undefined ? [functionCode(functions[ok], entry)] : null;
    digitsFrom = entry.label || entry.brand || t('the device');
    setStatus(status, t('The digits {digits} were taken from {from}.', { digits: Object.keys(found).sort().join(' '), from: digitsFrom }), 'ok');
    drawDigits();
  }

  // --- Logos ---
  let logoToken = 0;
  async function findLogo(row) {
    const mine = (logoToken += 1);
    const query = h('input', { type: 'search', value: row.name, 'aria-label': t('Search for a logo') });
    const results = h('div', { class: 'image-results' });
    const line = h('p', { class: 'status-line', role: 'status' });
    const index = indexLine(sources, 'tv-logos');
    const close = () => logoPanel.replaceChildren();
    async function search() {
      const text = query.value.trim();
      if (!text) return;
      setStatus(line, t('Searching for logos…'));
      results.replaceChildren();
      try {
        const found = await sources.searchChannelLogos(text, { country: 'dk' });
        if (mine !== logoToken) return;
        const all = found.length ? found : await sources.searchChannelLogos(text, { country: '' });
        if (mine !== logoToken) return;
        const warnings = [...(found.warnings || [])];
        setStatus(line, all.length ? `${t('{n} logos found for "{text}". Choose one.', { n: all.length, text })}${warnings.length ? ` (${warnings.join(' ')})` : ''}` : t('No logos found for "{text}". Try a shorter name.', { text }));
        results.replaceChildren(
          ...all.slice(0, 24).map((item) =>
            h(
              'button',
              { type: 'button', class: 'image-result', dataset: { role: 'fav-logo-result' }, title: item.attribution || item.name, onclick: () => take(item) },
              h('span', { class: 'thumb' }, h('img', { src: item.thumbUrl || item.imageUrl, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })),
              h('span', { class: 'image-result-name' }, item.name || t('(no name)')),
              h('span', { class: 'image-result-meta' }, [item.license, item.db].filter(Boolean).join(' · ') || t('licence not stated')),
            ),
          ),
        );
      } catch (failure) {
        if (mine === logoToken) setStatus(line, t('The search failed: {error}', { error: errorText(failure) }), 'error');
      } finally {
        index?.update();
      }
    }
    async function take(item) {
      setStatus(line, t('Fetching "{name}"…', { name: item.name }));
      try {
        const blob = await sources.fetchImageBlob(item.imageUrl || item.thumbUrl);
        const { sizes } = await imageSizes('button');
        row.asset = await makeAsset(blob, {
          name: item.name || row.name,
          size: sizes[0],
          origin: {
            db: item.db || 'logo',
            label: item.name,
            ...(item.sourceUrl ? { url: item.sourceUrl } : {}),
            ...(item.license ? { license: item.license } : {}),
            ...(item.attribution ? { attribution: item.attribution } : {}),
          },
        });
        row.imageId = undefined;
        close();
        drawRows();
      } catch (failure) {
        setStatus(line, t('The logo could not be fetched: {error}', { error: errorText(failure) }), 'error');
      }
    }
    logoPanel.replaceChildren(
      h(
        'div',
        { class: 'card fav-logo-panel' },
        h('div', { class: 'card-heading-row' }, h('h3', null, t('Logo for {name}', { name: row.name || t('channel {n}', { n: row.number }) })), h('button', { type: 'button', class: 'small', onclick: close }, t('Close'))),
        h(
          'form',
          {
            class: 'search-row',
            onsubmit: (event) => {
              event.preventDefault();
              search();
            },
          },
          field(t('Search'), query, 'grow'),
          h('button', { type: 'submit', class: 'primary' }, t('Search')),
        ),
        line,
        results,
        h('p', { class: 'fineprint' }, t('Logos are the channels’ trademarks. Licence and origin are saved with the image and shown under "Images in the design".')),
        index?.node,
      ),
    );
    logoPanel.scrollIntoView?.({ block: 'nearest' });
    if (row.name.trim()) search();
    else query.focus();
  }

  // --- Create ---
  function create() {
    const list = valid();
    const bad = rows.filter((row) => row.number && !/^\d{1,4}$/.test(row.number));
    if (bad.length) {
      setStatus(status, t('"{text}" is not a channel number (1–4 digits).', { text: bad[0].number }), 'error');
      return;
    }
    const numbers = list.map((row) => row.number);
    const twice = numbers.find((n, i) => numbers.indexOf(n) !== i);
    if (twice) {
      setStatus(status, t('Channel {n} is on the list twice.', { n: twice }), 'error');
      return;
    }
    if (!list.length && !existing) {
      setStatus(status, t('Add at least one channel with a name and a number.'), 'error');
      return;
    }
    const missing = neededDigits(list).filter((d) => !digits[d]?.length);
    if (missing.length) {
      setStatus(status, t('There is no code for {digits}.', { digits: missing.join(', ') }), 'error');
      return;
    }
    try {
      let result;
      store.update((design) => {
        const target = locate(design);
        if (!target) throw new Error(t('The source no longer exists.'));
        const channels = list.map((row) => {
          if (row.asset) design.images[row.asset.id] = row.asset;
          return { name: row.name.trim() || t('Channel {n}', { n: row.number }), number: row.number, imageId: row.asset ? row.asset.id : row.imageId };
        });
        result = applyFavourites(target, channels, digits, {
          pauseMs: Math.max(0, Math.round(Number(pause.value) || 0)),
          enter: useEnter.checked ? enter : null,
        });
        Object.assign(store.ui, { tab: 'buttons', parentId: null, buttonId: null });
      });
      dlg.close();
      say('info', t('Favourite channels: {added} created, {updated} updated, {removed} removed.', result));
    } catch (failure) {
      setStatus(status, t('The favourites could not be created: {error}', { error: failure.message }), 'error');
    }
  }

  dlg.body.append(
    h('p', null, t('Each channel becomes an on-screen button that sends the digits of the channel number one after another. If you open the dialog again, the list can be edited; the buttons are updated without duplicates and keep their place, colour and logo.')),
    h(
      'div',
      { class: 'table-scroll' },
      h('table', { class: 'keys-table fav-table' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('No.')), h('th', { scope: 'col' }, t('Name')), h('th', { scope: 'col' }, t('Logo')), h('th', { scope: 'col' }, ''))), table),
    ),
    h(
      'div',
      { class: 'button-row' },
      h(
        'button',
        {
          type: 'button',
          dataset: { action: 'fav-add-row' },
          onclick: () => {
            rows.push({ name: '', number: '', imageId: undefined, asset: null });
            drawRows();
            table.querySelector('tr:last-child input')?.focus();
          },
        },
        t('Add row'),
      ),
    ),
    logoPanel,
    h(
      'details',
      { class: 'fav-paste', open: rows.length === 0 },
      h('summary', null, t('Paste a list')),
      field(t('One channel per line, number first or last'), paste),
      h(
        'button',
        {
          type: 'button',
          dataset: { action: 'fav-parse' },
          onclick: () => {
            const { channels, errors } = parseChannelList(paste.value);
            let added = 0;
            let changed = 0;
            for (const channel of channels) {
              const row = rows.find((r) => r.number === channel.number);
              if (row) {
                if (row.name !== channel.name) changed += 1;
                row.name = channel.name;
              } else {
                rows.push({ ...channel, imageId: undefined, asset: null });
                added += 1;
              }
            }
            // Empty rows from "Add row" are cleared away.
            for (let i = rows.length - 1; i >= 0; i -= 1) if (!rows[i].name && !rows[i].number) rows.splice(i, 1);
            drawRows();
            if (channels.length) paste.value = '';
            setStatus(status, [changed ? t('{added} channels added, {changed} renamed.', { added, changed }) : t('{added} channels added.', { added }), ...errors].join(' '), errors.length ? 'error' : 'ok');
          },
        },
        t('Read the list'),
      ),
    ),
    h('h3', null, t('Digits')),
    digitStatus,
    digitTools,
    h('div', { class: 'form-grid' }, field(t('Pause between the digits (ms)'), pause), h('label', { class: 'check' }, useEnter, ` ${t('Finish with OK/Enter, so the channel changes at once')}`)),
  );
  dlg.footer.append(
    status,
    h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')),
    h('button', { type: 'button', class: 'primary', dataset: { action: 'fav-create' }, onclick: create }, existing ? t('Update favourites') : t('Create favourites')),
  );
  drawRows();

  loadSources().then(({ module }) => {
    sources = module;
    drawRows();
    if (!module || typeof module.searchIrDevices !== 'function') {
      digitTools.replaceChildren(h('p', { class: 'hint' }, t('The lookup module is not available, so digits can only be taken from the source’s own digit buttons.')));
      return;
    }
    const known = (source.devices || []).filter((d) => d.ref);
    const choice = select(
      [
        { value: 'own', label: own.missing.length === 10 ? t('The source’s digit buttons (none found)') : own.missing.length ? t('The source’s digit buttons (missing {digits})', { digits: own.missing.join(', ') }) : t('The source’s digit buttons') },
        ...known.map((d, i) => ({ value: `known:${i}`, label: t('The device {device}', { device: d.label }) })),
        { value: 'search', label: t('Another device from the database…') },
        ...(typeof module.makeBeoCode === 'function' ? [{ value: 'beo', label: t('B&O’s own digits (follow the active source)') }] : []),
      ],
      'own',
      { dataset: { role: 'fav-digit-source' } },
    );
    const extra = h('div');
    choice.addEventListener('change', async () => {
      extra.replaceChildren();
      setStatus(status, '');
      const value = choice.value;
      if (value === 'own') {
        digits = { ...own.digits };
        enter = own.enter;
        digitsFrom = t('the source’s digit buttons');
        drawDigits();
      } else if (value === 'search') {
        extra.replaceChildren(devicePicker({ sources: module, onPick: useDevice, pickHint: t('Choose the device the digits should be sent to.') }).node);
      } else if (value === 'beo') {
        try {
          const made = {};
          for (let d = 0; d <= 9; d += 1) {
            const code = await module.makeBeoCode({ address: 'TV', command: `CIFFER_${d}`, follow: 1 });
            made[String(d)] = [{ ...code, label: code.label || t('B&O: digit {n}', { n: d }), origin: code.origin || { db: 'beo', label: t('Digit {n} (follows the active source)', { n: d }) } }];
          }
          digits = made;
          enter = null;
          digitsFrom = t('B&O’s own digits');
          drawDigits();
        } catch (failure) {
          setStatus(status, t('The B&O digits could not be made: {error}', { error: errorText(failure) }), 'error');
        }
      } else if (value.startsWith('known:')) {
        const device = known[Number(value.slice(6))];
        setStatus(status, t('Fetching digits from {device}…', { device: device.label }));
        try {
          useDevice(await loadKnownDevice(module, device));
        } catch (failure) {
          setStatus(status, t('The digits could not be fetched: {error}', { error: errorText(failure) }), 'error');
        }
      }
    });
    digitTools.replaceChildren(field(t('Get the digit codes from'), choice), extra);
  });
  return dlg;
}
