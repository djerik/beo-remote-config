// Automatic background build of the design (no "Build" button): compiles after
// every change with js/cfg/ (loadBase, compileDesign, validateConfig) and
// gathers the problems from the editor's own checks and from the compilation.
//
// SAFETY: This module imports neither transport nor protocol. What is built is
// only sent from the "Send to …" drawer (send-drawer.js) after checks and
// explicit confirmation.

import { modelOf } from '../design/models.js';
import { t } from '../i18n.js';
import { createAutoBuilder } from './autobuild.js';
import { errorText } from './dom.js';
import { decodeImage } from './images.js';
import { loadCfg, loadSources } from './modules.js';
import { collectProblems, localProblems } from './problems.js';

const DELAY_MS = 500;

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

/**
 * @param {import('./store.js').Store} store
 * @param {{onChange: () => void}} options
 */
export function createBuildService(store, { onChange }) {
  const bases = new Map(); // model → Promise<Uint8Array|null>
  const decoded = new Map(); // dataUrl → Promise<{width,height,rgba}>
  let beoTable;
  let beoTablePromise = null;
  let untested = null;
  let state = null;
  let problemCache = { revision: -1, compiled: null, list: [] };
  let userBase = null; // { model, name, bytes }

  const cachedDecode = (asset) => {
    const key = asset.dataUrl;
    if (!decoded.has(key)) {
      const promise = decodeImage(asset);
      promise.catch(() => decoded.delete(key));
      decoded.set(key, promise);
      if (decoded.size > 4000) decoded.delete(decoded.keys().next().value);
    }
    return decoded.get(key);
  };

  const loadBeoTable = () => {
    beoTablePromise ??= loadSources().then(async ({ module }) => {
      try {
        beoTable = (await module?.beoCommands?.())?.table;
      } catch {
        beoTable = undefined; // the compiler reports it itself if the table is needed
      }
      return beoTable;
    });
    return beoTablePromise;
  };

  async function build(revision) {
    const design = JSON.parse(store.json);
    const model = modelOf(design);
    const { module: cfg, error: cfgError } = await loadCfg();
    if (!cfg || typeof cfg.compileDesign !== 'function') {
      throw Object.assign(new Error(t('The compiler module could not be loaded: {error}', { error: errorText(cfgError ?? t('unknown error')) })), { kind: 'no-module' });
    }
    untested ??= cfg.UNTESTED_WARNING ?? null;
    if (!model.supported) {
      throw Object.assign(new Error(t('{model} cannot be built yet. The design is still saved, and it can be shown and tried once the compiler supports the model.', { model: model.name })), { kind: 'unsupported' });
    }
    let base = userBase?.model === model.id ? userBase.bytes : null;
    if (!base) {
      if (!bases.has(model.id)) bases.set(model.id, Promise.resolve(cfg.loadBase?.(model.id)).then(toBytes, () => null));
      base = await bases.get(model.id);
    }
    if (!base) {
      bases.delete(model.id);
      throw Object.assign(new Error(t('The base file for {model} is missing. See web/data/README.md.', { model: model.name })), { kind: 'needs-base' });
    }
    await loadBeoTable();
    const result = await cfg.compileDesign(design, base, { decodeImage: cachedDecode, beoTable, configurationDate: cfg.configurationDateText?.() });
    const bytes = toBytes(result?.bytes);
    if (!bytes) throw new Error(t('The compiler returned no data.'));
    let validation = null;
    if (typeof cfg.validateConfig === 'function') {
      try {
        validation = await cfg.validateConfig(bytes);
      } catch (error) {
        validation = { ok: false, errors: [t('The validation failed: {error}', { error: errorText(error) })] };
      }
    }
    return { revision, bytes, stats: result.stats || {}, warnings: (result.warnings || []).map(String), validation, name: design.name, model: model.id, beoTable };
  }

  const builder = createAutoBuilder({
    build,
    delay: DELAY_MS,
    onState: (next) => {
      state = next;
      if (next.phase === 'done' && next.result) {
        // For other parts of the page that want to know a build exists (e.g. trying it out).
        window.beoLastBuild = { bytes: next.result.bytes, name: next.result.name, beoTable: next.result.beoTable, model: next.result.model };
        window.dispatchEvent(new CustomEvent('beo:built', { detail: window.beoLastBuild }));
      }
      onChange();
    },
  });

  let seenRevision = -1;
  store.subscribe(() => {
    if (store.revision !== seenRevision) {
      seenRevision = store.revision;
      builder.schedule(store.revision);
    }
  });
  seenRevision = store.revision;
  builder.schedule(store.revision);

  /** The compiler's errors and warnings from the latest build. */
  function compiled() {
    if (!state) return { warnings: [], issues: [], error: null };
    const error = state.phase === 'failed' ? state.error : null;
    const result = state.result;
    const fromResult = result && !error ? result.warnings : [];
    const validationErrors = result && !error && result.validation && result.validation.ok === false ? (result.validation.errors || []).map(String) : [];
    return {
      warnings: fromResult,
      issues: error ? (Array.isArray(error.issues) ? error.issues.map(String) : []) : validationErrors,
      error: error ? errorText(error) : null,
    };
  }

  return {
    /** The state for the status badge. */
    get state() {
      const s = state ?? builder.state;
      return { ...s, stale: s.built !== store.revision };
    },
    /** All problems in the design now (the editor's checks on the current design + the latest compilation). */
    problems() {
      const c = compiled();
      if (problemCache.revision === store.revision && problemCache.compiled === state) return problemCache.list;
      const model = modelOf(store.design);
      const list = collectProblems(store.design, localProblems(store.design, model), { ...c, ignore: untested ? [untested] : [] });
      problemCache = { revision: store.revision, compiled: state, list };
      return list;
    },
    /** The latest successful result (may be stale; see state), or null. */
    latest() {
      return (state ?? builder.state).result ?? null;
    },
    /** Build the current design now and resolve with the result, or null on failure. */
    async fresh() {
      const s = await builder.now(store.revision);
      return s.phase === 'done' && s.built === store.revision ? s.result : null;
    },
    /** Base file chosen from the computer (for models without a built-in base file). */
    useBase(model, name, bytes) {
      userBase = { model, name, bytes };
      builder.schedule(store.revision);
    },
    untestedText: () => untested,
  };
}
