// The "Add code" dialog: IR database, B&O command, Pronto hex, NEC, RC5, raw
// timings and pause.
//
// Lookups go through js/sources/ (see modules.js). If the module is missing, the
// first three entries cannot be used, but typed-in codes and pause still work.

import { t, tn } from '../i18n.js';
import { errorText, field, h, openDialog, select, tabs } from './dom.js';
import { describeCode, exactBadge } from './codes.js';
import { indexLine } from './device-picker.js';
import { deviceName, functionCode } from './keymap.js';
import { FOLLOW_OPTIONS, NEC_PRESETS, makeNecCode, makeRc5Code } from './manual-codes.js';
import { loadSources } from './modules.js';

// Remembered between openings, so many buttons can be assigned from the same device.
const memory = { tab: 'ir', irQuery: '', irProvider: '', irResults: null, irDevice: null };

function setStatus(node, text, kind = '') {
  node.textContent = text;
  node.className = `status-line${kind ? ` ${kind}` : ''}`;
}

/** A panel that can only be built once the lookup module has loaded. */
function sourcesPanel(requiredFunctions, build) {
  const panel = h('div', null, h('p', { class: 'status-line' }, t('Loading lookup…')));
  loadSources().then(({ module, error }) => {
    const missing = module ? requiredFunctions.filter((name) => typeof module[name] !== 'function') : requiredFunctions;
    if (!module || missing.length) {
      panel.replaceChildren(
        h(
          'p',
          { class: 'banner banner-error', role: 'alert' },
          t('The lookup module (js/sources/) could not be loaded, so this option cannot be used right now. NEC, RC5, raw timings and pause still work.'),
          error ? ` ${t('Error: {error}', { error: error.message ?? error })}` : missing.length ? ` ${t('Missing: {names}.', { names: missing.join(', ') })}` : '',
        ),
      );
      return;
    }
    panel.replaceChildren(build(module));
  });
  return panel;
}

// --- IR database ----------------------------------------------------------------

function irPanel(ctx) {
  return sourcesPanel(['searchIrDevices', 'loadIrDevice'], (sources) => {
    const status = h('p', { class: 'status-line', role: 'status' });
    const results = h('div', { class: 'lookup-results' });
    const query = h('input', { type: 'search', value: memory.irQuery, placeholder: t('e.g. Samsung TV'), dataset: { role: 'ir-query' } });
    const index = indexLine(sources, 'flipper-irdb');
    let token = 0;

    // The list of databases is not part of the agreed interface. If the module
    // offers one (IR_PROVIDERS), a choice is shown; otherwise all are searched.
    const providers = Array.isArray(sources.IR_PROVIDERS) ? sources.IR_PROVIDERS : [];
    const providerSelect = providers.length
      ? select(
          [{ value: '', label: t('All databases') }, ...providers.map((p) => (typeof p === 'string' ? { value: p, label: p } : { value: p.id ?? p.name, label: p.label ?? p.name ?? p.id }))],
          memory.irProvider,
        )
      : null;

    async function search() {
      const text = query.value.trim();
      if (!text) {
        setStatus(status, t('Type a brand or a model first.'), 'error');
        query.focus();
        return;
      }
      memory.irQuery = text;
      memory.irProvider = providerSelect?.value ?? '';
      memory.irDevice = null;
      const mine = (token += 1);
      setStatus(status, t('Searching…'));
      results.replaceChildren();
      try {
        const options = memory.irProvider ? { provider: memory.irProvider } : {};
        const found = await sources.searchIrDevices(text, options);
        if (mine !== token) return;
        memory.irResults = Array.isArray(found) ? found : [];
        showResults();
        // A database that did not respond (e.g. GitHub's hourly limit) must not vanish silently.
        const warnings = Array.isArray(found?.warnings) ? found.warnings : [];
        if (warnings.length) results.prepend(h('p', { class: 'banner banner-warn', role: 'alert' }, t('One of the databases did not respond: {details}', { details: warnings.join(' ') })));
      } catch (error) {
        if (mine !== token) return;
        setStatus(status, t('The search failed: {error}', { error: errorText(error) }), 'error');
      } finally {
        index?.update();
      }
    }

    function showResults() {
      const list = memory.irResults || [];
      if (list.length === 0) {
        setStatus(status, t('No devices found for "{query}". Try the brand alone, or a different spelling.', { query: memory.irQuery }));
        results.replaceChildren();
        return;
      }
      setStatus(status, tn(list.length, '{n} device found. Choose one to see its functions.', '{n} devices found. Choose one to see its functions.'));
      results.replaceChildren(
        h(
          'ul',
          { class: 'pick-list' },
          list.map((entry) =>
            h(
              'li',
              null,
              h(
                'button',
                { type: 'button', class: 'pick', dataset: { role: 'ir-device' }, onclick: () => pickDevice(entry) },
                h('span', { class: 'pick-title' }, deviceName(entry)),
                h('span', { class: 'pick-meta' }, [entry.category, entry.provider].filter(Boolean).join(' · ')),
              ),
            ),
          ),
        ),
      );
    }

    async function pickDevice(entry) {
      const mine = (token += 1);
      setStatus(status, t('Fetching functions for {name}…', { name: entry.label || entry.brand }));
      try {
        const device = await sources.loadIrDevice(entry.ref);
        if (mine !== token) return;
        memory.irDevice = { entry, functions: Array.isArray(device?.functions) ? device.functions : [] };
        showDevice();
      } catch (error) {
        if (mine !== token) return;
        setStatus(status, t('The functions could not be fetched: {error}', { error: errorText(error) }), 'error');
      }
    }

    function showDevice() {
      const { entry, functions } = memory.irDevice;
      const filter = h('input', { type: 'search', placeholder: t('Filter functions'), 'aria-label': t('Filter functions') });
      const list = h('ul', { class: 'pick-list' });
      const draw = () => {
        const needle = filter.value.trim().toLowerCase();
        const shown = functions.filter((fn) => !needle || String(fn.name).toLowerCase().includes(needle));
        list.replaceChildren(
          ...shown.map((fn) =>
            h(
              'li',
              { class: 'function-row' },
              h(
                'div',
                { class: 'pick-text' },
                h('span', { class: 'pick-title' }, fn.name, ' ', exactBadge(fn.exact)),
                h('span', { class: 'pick-meta' }, fn.protocolLabel || describeCode(fn.code).detail),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'small',
                  dataset: { role: 'ir-function' },
                  'aria-label': t('Add {name}', { name: fn.name }),
                  onclick: () => {
                    if (!fn.code) {
                      setStatus(status, t('"{name}" has no usable code.', { name: fn.name }), 'error');
                      return;
                    }
                    ctx.add(functionCode(fn, entry));
                  },
                },
                t('Add'),
              ),
            ),
          ),
        );
        if (shown.length === 0) list.append(h('li', { class: 'muted' }, t('No functions match the filter.')));
      };
      filter.addEventListener('input', draw);
      draw();
      setStatus(status, tn(functions.length, '{n} function. "Not exact" means that the code has been converted and should be tested.', '{n} functions. "Not exact" means that the code has been converted and should be tested.'));
      results.replaceChildren(
        h(
          'div',
          { class: 'device-head' },
          h('button', { type: 'button', class: 'small', onclick: showResults }, t('← Search results')),
          h('strong', null, deviceName(entry)),
          h('span', { class: 'muted' }, [entry.category, entry.provider].filter(Boolean).join(' · ')),
        ),
        filter,
        list,
      );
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
      h('button', { type: 'submit', class: 'primary' }, t('Search')),
    );

    if (memory.irDevice) showDevice();
    else if (memory.irResults) showResults();
    else setStatus(status, t('Search open IR databases for the device’s brand and model.'));

    return h('div', null, form, status, results, index?.node);
  });
}

// --- B&O command ----------------------------------------------------------------

function beoPanel(ctx) {
  return sourcesPanel(['beoCommands', 'makeBeoCode'], (sources) => {
    const status = h('p', { class: 'status-line', role: 'status' }, t('Fetching B&O commands…'));
    const body = h('div');
    const root = h('div', null, status, body);

    async function load() {
      setStatus(status, t('Fetching B&O commands…'));
      body.replaceChildren();
      let data;
      try {
        data = await sources.beoCommands();
      } catch (error) {
        setStatus(status, t('The B&O commands could not be fetched: {error}', { error: errorText(error) }), 'error');
        body.replaceChildren(h('button', { type: 'button', onclick: load }, t('Try again')));
        return;
      }
      const addresses = data?.addresses ?? [];
      const commands = data?.commands ?? [];
      if (!addresses.length || !commands.length) {
        setStatus(status, t('The list of B&O commands is empty.'), 'error');
        return;
      }
      const text = (entry) => (entry.label && entry.label !== entry.name ? `${entry.label} (${entry.name})` : entry.name);
      const address = select(addresses.map((a) => ({ value: a.name, label: text(a) })), addresses[0].name, { dataset: { role: 'beo-address' } });
      const command = select(commands.map((c) => ({ value: c.name, label: text(c), group: c.group })), commands[0].name, { dataset: { role: 'beo-command' } });
      const link = h('input', { type: 'checkbox', dataset: { role: 'beo-link' } });
      const follow = select(FOLLOW_OPTIONS.map((o) => ({ value: o.value, label: o.label })), 0, { dataset: { role: 'beo-follow' } });
      const followText = h('p', { class: 'hint', dataset: { role: 'beo-follow-text' }, 'aria-live': 'polite' });
      const showFollow = () => {
        followText.textContent = FOLLOW_OPTIONS.find((o) => String(o.value) === follow.value)?.text ?? '';
      };
      follow.addEventListener('change', showFollow);
      showFollow();
      const format = select([{ value: 'F0', label: t('F0 (ordinary)') }, { value: 'F1', label: t('F1 (with unit number)') }], 'F0');
      const unit = h('input', { type: 'number', min: 0, max: 7, step: 1, value: 0 });
      const unitField = field(t('Unit (0–7)'), unit);
      unitField.hidden = true;
      format.addEventListener('change', () => {
        unitField.hidden = format.value !== 'F1';
      });

      const add = async () => {
        const options = {
          address: address.value,
          command: command.value,
          link: link.checked,
          follow: Number(follow.value),
          format: format.value,
        };
        if (format.value === 'F1') {
          const n = Number(unit.value);
          if (!Number.isInteger(n) || n < 0 || n > 7) {
            setStatus(status, t('The unit number must be an integer from 0 to 7.'), 'error');
            unit.focus();
            return;
          }
          options.unit = n;
        }
        try {
          const code = await sources.makeBeoCode(options);
          const a = addresses.find((x) => x.name === options.address);
          const c = commands.find((x) => x.name === options.command);
          const name = `${a?.label || options.address} / ${c?.label || options.command}`;
          if (!code.label) code.label = `B&O: ${options.link ? 'link ' : ''}${name}`;
          if (!code.origin) code.origin = { db: 'beo', label: name };
          ctx.add(code);
        } catch (error) {
          setStatus(status, t('The code could not be created: {error}', { error: errorText(error) }), 'error');
        }
      };

      const origin = data.origin;
      const originText = typeof origin === 'string' ? origin : origin?.label || origin?.db || '';
      setStatus(
        status,
        originText
          ? t('{n} addresses and {m} commands · origin: {source}.', { n: addresses.length, m: commands.length, source: originText })
          : t('{n} addresses and {m} commands.', { n: addresses.length, m: commands.length }),
      );
      body.replaceChildren(
        h(
          'div',
          { class: 'form-grid' },
          field(t('Address (who the code is for)'), address),
          field(t('Command'), command),
          field(t('Follow active source (see the explanation below)'), follow),
          field(t('Format'), format),
          unitField,
          h('label', { class: 'check' }, link, ` ${t('Link room version (the command’s "L_" variant)')}`),
        ),
        h('p', { class: 'hint' }, h('strong', null, `${t('Follow active source:')} `), followText),
        h(
          'p',
          { class: 'hint' },
          t('B&O commands are sent by the remote’s own firmware. With "follow active source", the code adapts to the source that is selected when the button is pressed. The meaning of 1–6 has been read out of B&O’s program and has not been tested on a remote.'),
        ),
        h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'beo-add' }, onclick: add }, t('Add B&O command'))),
      );
    }

    load();
    return root;
  });
}

// --- Pronto hex -------------------------------------------------------------------

function prontoPanel(ctx) {
  return sourcesPanel(['parsePronto'], (sources) => {
    const status = h('p', { class: 'status-line', role: 'status' }, t('Paste a Pronto code: four-digit hex numbers separated by spaces, beginning with 0000.'));
    const label = h('input', { type: 'text', placeholder: t('e.g. Projector: on'), dataset: { role: 'pronto-label' } });
    const text = h('textarea', {
      rows: 6,
      spellcheck: false,
      class: 'mono',
      placeholder: '0000 006D 0022 0002 0155 00AA 0015 0015 …',
      dataset: { role: 'pronto-text' },
    });

    async function parse() {
      const code = await sources.parsePronto(text.value);
      if (!code || typeof code !== 'object') throw new Error(t('The code could not be interpreted.'));
      return code;
    }

    let token = 0;
    text.addEventListener('input', async () => {
      const mine = (token += 1);
      if (!text.value.trim()) {
        setStatus(status, t('Paste a Pronto code: four-digit hex numbers separated by spaces, beginning with 0000.'));
        return;
      }
      try {
        const code = await parse();
        if (mine === token) setStatus(status, t('Understood: {detail}.', { detail: describeCode(code).detail }), 'ok');
      } catch (error) {
        if (mine === token) setStatus(status, t('Cannot be read yet: {error}', { error: errorText(error) }), 'error');
      }
    });

    const add = async () => {
      try {
        const code = structuredClone(await parse());
        code.label = label.value.trim() || code.label || t('Pronto code');
        if (!code.origin) code.origin = { db: 'pronto', label: t('Pasted as Pronto hex') };
        ctx.add(code);
      } catch (error) {
        setStatus(status, t('The code could not be used: {error}', { error: errorText(error) }), 'error');
        text.focus();
      }
    };

    return h(
      'div',
      null,
      field(t('Name of the code'), label),
      field(t('Pronto hex'), text),
      status,
      h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'pronto-add' }, onclick: add }, t('Add Pronto code'))),
    );
  });
}

// --- NEC (typed in) ----------------------------------------------------------------

function necPanel(ctx) {
  const status = h('p', { class: 'status-line', role: 'status' }, t('Enter the address and command as they appear in the device’s documentation or in a code list.'));
  const label = h('input', { type: 'text', placeholder: t('e.g. Projector: on'), dataset: { role: 'nec-label' } });
  const preset = select(NEC_PRESETS.map((p) => ({ value: p.id, label: `${p.label} – ${p.hint}` })), NEC_PRESETS[0].id, { dataset: { role: 'nec-preset' } });
  const carrier = h('input', { type: 'number', min: 10000, max: 500000, step: 100, value: NEC_PRESETS[0].carrierHz, dataset: { role: 'nec-carrier' } });
  const mode = select([{ value: 'fields', label: t('Address and command') }, { value: 'bits', label: t('Custom bits') }], 'fields', { dataset: { role: 'nec-mode' } });
  const address = h('input', { type: 'text', inputMode: 'numeric', placeholder: t('e.g. 7 or 0x07'), dataset: { role: 'nec-address' } });
  const sub = h('input', { type: 'text', inputMode: 'numeric', placeholder: t('empty = default'), dataset: { role: 'nec-sub' } });
  const command = h('input', { type: 'text', inputMode: 'numeric', placeholder: t('e.g. 2 or 0x02'), dataset: { role: 'nec-command' } });
  const bits = h('textarea', { rows: 2, spellcheck: false, class: 'mono', placeholder: '11100000 11100000 01000000 10111111', dataset: { role: 'nec-bits' } });
  const fields = h('div', { class: 'form-grid' }, field(t('Address (0–255)'), address), field(t('Sub-address (optional)'), sub), field(t('Command (0–255)'), command));
  const bitsField = field(t('Bits in the order they are sent (at most 64)'), bits);
  const timing = h('p', { class: 'hint' });
  const sync = () => {
    const p = NEC_PRESETS.find((x) => x.id === preset.value);
    fields.hidden = mode.value !== 'fields';
    bitsField.hidden = mode.value !== 'bits';
    timing.textContent = t('Timings: leader {preMark} + {preSpace} µs, pulse {mark} µs, pause {space0} µs for 0 and {space1} µs for 1. Address and command are sent least significant bit first, followed by the complement of the command.', {
      preMark: p.preMark,
      preSpace: p.preSpace,
      mark: p.mark,
      space0: p.space0,
      space1: p.space1,
    });
  };
  preset.addEventListener('change', () => {
    carrier.value = NEC_PRESETS.find((x) => x.id === preset.value).carrierHz;
    sync();
  });
  mode.addEventListener('change', sync);
  sync();

  const read = () =>
    makeNecCode({
      preset: preset.value,
      carrierHz: carrier.value,
      label: label.value,
      ...(mode.value === 'bits' ? { bits: bits.value || ' ' } : { address: address.value, subAddress: sub.value, command: command.value }),
    });
  const add = () => {
    try {
      if (mode.value === 'bits' && !bits.value.trim()) throw new Error(t('Type the bit string first.'));
      ctx.add(read());
      setStatus(status, t('The code has been added. It is untested; check it in the emulator and on the device.'), 'ok');
    } catch (error) {
      setStatus(status, error.message, 'error');
    }
  };

  return h(
    'div',
    null,
    h('div', { class: 'form-grid' }, field(t('Name of the code'), label), field(t('Timing set'), preset), field(t('Carrier frequency (Hz)'), carrier), field(t('Entry'), mode)),
    fields,
    bitsField,
    timing,
    status,
    h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'nec-add' }, onclick: add }, t('Add NEC code'))),
  );
}

// --- RC5 (typed in) ----------------------------------------------------------------

function rc5Panel(ctx) {
  const status = h('p', { class: 'status-line', role: 'status' }, t('RC5 is used mainly by Philips and by many amplifiers and CD players. Address 0 is TV, 20 is CD player, 16 is amplifier.'));
  const label = h('input', { type: 'text', placeholder: t('e.g. Amplifier: volume up'), dataset: { role: 'rc5-label' } });
  const address = h('input', { type: 'text', inputMode: 'numeric', placeholder: '0–31', dataset: { role: 'rc5-address' } });
  const command = h('input', { type: 'text', inputMode: 'numeric', placeholder: '0–127', dataset: { role: 'rc5-command' } });
  const carrier = h('input', { type: 'number', min: 10000, max: 500000, step: 100, value: 36000, dataset: { role: 'rc5-carrier' } });
  const add = () => {
    try {
      ctx.add(makeRc5Code({ address: address.value, command: command.value, carrierHz: carrier.value, label: label.value }));
      setStatus(status, t('The code has been added. It is untested; check it in the emulator and on the device.'), 'ok');
    } catch (error) {
      setStatus(status, error.message, 'error');
    }
  };
  return h(
    'div',
    null,
    h('div', { class: 'form-grid' }, field(t('Name of the code'), label), field(t('Address (0–31)'), address), field(t('Command (0–127)'), command), field(t('Carrier frequency (Hz)'), carrier)),
    h('p', { class: 'hint' }, t('Commands from 64 to 127 are sent as extended RC5. The toggle bit is handled by the remote.')),
    status,
    h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'rc5-add' }, onclick: add }, t('Add RC5 code'))),
  );
}

// --- Raw timings -------------------------------------------------------------------

/** "9000, 4500 560 -560" → [9000, 4500, 560, 560]. Signs (+/−) from other formats are ignored. */
export function parseTimings(text) {
  const parts = String(text).split(/[\s,;]+/).filter(Boolean);
  const values = [];
  for (const part of parts) {
    if (!/^[+-]?\d+$/.test(part)) throw new Error(t('"{value}" is not a whole number.', { value: part }));
    const value = Math.abs(Number(part));
    if (value === 0) throw new Error(t('The timings must be greater than 0.'));
    if (value > 1_000_000) throw new Error(t('{n} microseconds is unrealistically long for a single pulse or pause.', { n: value }));
    values.push(value);
  }
  return values;
}

function rawPanel(ctx) {
  const status = h('p', { class: 'status-line', role: 'status' }, t('Timings in microseconds, alternating pulse and pause. The first is a pulse.'));
  const label = h('input', { type: 'text', placeholder: t('e.g. Amplifier: volume up'), dataset: { role: 'raw-label' } });
  const carrier = h('input', { type: 'number', min: 10000, max: 500000, step: 100, value: 38000, dataset: { role: 'raw-carrier' } });
  const gap = h('input', { type: 'number', min: 0, max: 1000000, step: 1000, value: 40000 });
  const timings = h('textarea', { rows: 5, spellcheck: false, class: 'mono', placeholder: '9000 4500 560 560 560 1690 …', dataset: { role: 'raw-timings' } });
  const repeat = h('textarea', { rows: 2, spellcheck: false, class: 'mono', placeholder: t('Optional, e.g. 9000 2250 560') });

  const add = () => {
    try {
      const carrierHz = Math.round(Number(carrier.value));
      if (!Number.isFinite(carrierHz) || carrierHz < 10000 || carrierHz > 500000) {
        throw new Error(t('The carrier frequency must be between 10,000 and 500,000 Hz (typically 36,000–40,000).'));
      }
      const gapUs = Math.round(Number(gap.value));
      if (!Number.isFinite(gapUs) || gapUs < 0) throw new Error(t('The pause after the signal must be 0 or more.'));
      const values = parseTimings(timings.value);
      if (values.length < 2) throw new Error(t('Enter at least one pulse and one pause.'));
      const repeatValues = parseTimings(repeat.value);
      const code = {
        type: 'raw',
        carrierHz,
        timings: values,
        ...(repeatValues.length ? { repeatTimings: repeatValues } : {}),
        gap: gapUs,
        label: label.value.trim() || t('Raw code'),
        origin: { db: 'manual', label: t('Entered by hand') },
      };
      ctx.add(code);
    } catch (error) {
      setStatus(status, error.message, 'error');
    }
  };

  return h(
    'div',
    null,
    h('div', { class: 'form-grid' }, field(t('Name of the code'), label), field(t('Carrier frequency (Hz)'), carrier), field(t('Pause after the signal (µs)'), gap)),
    field(t('Timings (µs)'), timings),
    field(t('Repeat timings (µs), while the button is held'), repeat),
    status,
    h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'raw-add' }, onclick: add }, t('Add raw code'))),
  );
}

// --- Pause --------------------------------------------------------------------------

function pausePanel(ctx) {
  const status = h('p', { class: 'status-line', role: 'status' });
  const ms = h('input', { type: 'number', min: 0, max: 60000, step: 50, value: 300, dataset: { role: 'pause-ms' } });
  const add = () => {
    const value = Math.round(Number(ms.value));
    if (!Number.isFinite(value) || value < 0 || value > 60000) {
      setStatus(status, t('The pause must be between 0 and 60,000 milliseconds.'), 'error');
      return;
    }
    ctx.add({ type: 'pause', ms: value });
  };
  return h(
    'div',
    null,
    h('p', null, t('A pause between two codes in a macro, e.g. so that a device has time to turn on before the next code is sent.')),
    field(t('Pause (milliseconds)'), ms),
    status,
    h('div', { class: 'button-row' }, h('button', { type: 'button', class: 'primary', dataset: { role: 'pause-add' }, onclick: add }, t('Add pause'))),
  );
}

// --- The dialog ----------------------------------------------------------------------

/**
 * @param {Object} options
 * @param {string} [options.title]
 * @param {(code: object) => void} options.onAdd  called for each code added
 */
export function openCodeDialog({ title = t('Add code'), onAdd }) {
  const dlg = openDialog({ title, wide: true });
  dlg.dialog.dataset.dialog = 'code';
  const added = h('span', { class: 'status-line', role: 'status', 'aria-live': 'polite' });
  let count = 0;
  const ctx = {
    add(code) {
      onAdd(code);
      count += 1;
      const name = code.type === 'pause' ? t('pause {ms} ms', { ms: code.ms }) : describeCode(code).title;
      added.textContent = count > 1
        ? t('Added: {name} ({n} in total). You can add more or close.', { name, n: count })
        : t('Added: {name}. You can add more or close.', { name });
      added.className = 'status-line ok';
    },
  };
  dlg.body.append(
    tabs(
      [
        { id: 'ir', label: t('IR database'), render: () => irPanel(ctx) },
        { id: 'beo', label: t('B&O command'), render: () => beoPanel(ctx) },
        { id: 'pronto', label: t('Pronto hex'), render: () => prontoPanel(ctx) },
        { id: 'nec', label: 'NEC', render: () => necPanel(ctx) },
        { id: 'rc5', label: 'RC5', render: () => rc5Panel(ctx) },
        { id: 'raw', label: t('Raw timings'), render: () => rawPanel(ctx) },
        { id: 'pause', label: t('Pause'), render: () => pausePanel(ctx) },
      ],
      memory.tab,
      (id) => {
        memory.tab = id;
      },
    ),
  );
  dlg.footer.append(added, h('button', { type: 'button', class: 'primary', dataset: { action: 'done' }, onclick: () => dlg.close() }, t('Done')));
  return dlg;
}
