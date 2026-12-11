// "Try it": the emulator (js/emulator/) in an overlay above the workspace, with the
// most recently built configuration, the physical keys and the log of sent codes.
// Esc or "Close" closes it. New builds show up immediately while the overlay is open.

import { modelOf } from '../design/models.js';
import { t } from '../i18n.js';
import { h } from './dom.js';
import { icon } from './icons.js';

export function createTryOverlay(ctx) {
  const { store } = ctx;
  const dialog = h('dialog', { class: 'try-overlay', 'aria-labelledby': 'try-title' });
  const status = h('p', { class: 'try-status', role: 'status' });
  const host = h('div', { class: 'try-host' });
  let view = null;
  let shown = null;
  let loading = null;
  let viewModel = null;

  dialog.append(
    h('header', { class: 'try-head' },
      h('div', null,
        h('p', { class: 'micro' }, t('Test')),
        h('h2', { id: 'try-title' }, '')),
      status,
      h('button', { type: 'button', class: 'btn', dataset: { action: 'close-try' }, onclick: () => close() }, icon('x'), t('Close (Esc)'))),
    h('p', { class: 'try-note' }, t('The appearance is approximate, and the behaviour is an interpretation of the configuration file that has not been compared with a real remote.')),
    host,
  );
  document.body.append(dialog);
  dialog.addEventListener('close', () => document.body.classList.remove('trying'));

  async function ensure(bytes, beoTable, model) {
    if (view && viewModel !== model) {
      // New model: the emulator is redrawn from scratch.
      view.destroy?.();
      view = null;
      loading = null;
    }
    if (view) return view;
    viewModel = model;
    loading ??= (async () => {
      const { mountEmulator } = await import('../emulator/index.js');
      host.replaceChildren();
      view = mountEmulator(host, bytes, { beoTable, note: false, injectCss: false, model });
      shown = bytes;
      return view;
    })();
    return loading;
  }

  async function refresh() {
    if (!dialog.open) return;
    const design = store.design;
    const model = modelOf(design);
    dialog.querySelector('#try-title').textContent = t('{name} on {model}', { name: design.name, model: model.name });
    const state = ctx.build.state;
    let result = ctx.build.latest();
    if (result && result.model !== model.id) result = null;
    try {
      if (!result) {
        // Nothing built for the model yet: show the remote's base configuration.
        const cfg = await import('../cfg/index.js');
        const base = await cfg.loadBase(model.id);
        await ensure(base, undefined, model.id);
        status.textContent = state.phase === 'failed'
          ? t('The design cannot be built ({error}). Showing the remote’s base configuration.', { error: state.error?.message ?? '' })
          : t('Building… Showing the remote’s base configuration until then.');
        status.className = 'try-status warn';
        return;
      }
      const v = await ensure(result.bytes, result.beoTable, model.id);
      if (shown !== result.bytes) {
        v.update(result.bytes);
        shown = result.bytes;
      }
      if (state.phase === 'failed') {
        status.textContent = t('The latest change cannot be built; showing the previous version.');
        status.className = 'try-status warn';
      } else if (state.stale || state.phase === 'building' || state.phase === 'waiting') {
        status.textContent = t('Building the latest change…');
        status.className = 'try-status';
      } else {
        status.textContent = t('Showing the design as it is now.');
        status.className = 'try-status ok';
      }
    } catch (error) {
      status.textContent = t('The emulator could not be started: {error}', { error: error?.message ?? error });
      status.className = 'try-status warn';
    }
  }

  function open() {
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('trying');
    refresh();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  return { open, close, refresh, get isOpen() { return dialog.open; } };
}
