// Automatic background build: after each change we wait a moment (debounce)
// and then compile the latest version. If changes arrive while a build is
// running, it builds again afterwards with the latest; results from an
// outdated build are still used but marked as stale.
//
// No DOM; timing and the build itself are passed in, so the module can be tested
// (web/tests/editor/autobuild.test.mjs).

/**
 * @typedef {Object} BuildState
 * @property {'idle'|'waiting'|'building'|'done'|'failed'} phase
 * @property {number} requested   the latest revision requested
 * @property {number} built       the revision the latest result belongs to (-1: none)
 * @property {any} result         the latest successful result (kept on failure)
 * @property {any} error          the error from the latest build, otherwise null
 * @property {boolean} stale      the result belongs to an older revision than the latest
 * @property {number|null} finishedAt  time (ms) of the latest finished build
 */

/**
 * @param {Object} options
 * @param {(revision: number) => Promise<any>} options.build   builds the given revision
 * @param {(state: BuildState) => void} [options.onState]
 * @param {number} [options.delay]    wait after the latest change (ms)
 * @param {{setTimeout: Function, clearTimeout: Function, now?: () => number}} [options.timers]
 */
export function createAutoBuilder({ build, onState = () => {}, delay = 600, timers = globalThis }) {
  const now = timers.now ?? (() => Date.now());
  /** @type {BuildState} */
  const state = { phase: 'idle', requested: -1, built: -1, result: null, error: null, stale: false, finishedAt: null };
  let timer = null;
  let running = null; // the revision being built right now
  let waiters = [];

  const emit = () => {
    state.stale = state.built !== state.requested;
    onState({ ...state });
  };

  async function run() {
    timer = null;
    if (running !== null) return; // called again when the one in progress is done
    const revision = state.requested;
    running = revision;
    state.phase = 'building';
    emit();
    try {
      const result = await build(revision);
      state.result = result;
      state.error = null;
      state.built = revision;
      state.phase = 'done';
    } catch (error) {
      state.error = error;
      state.built = revision;
      state.phase = 'failed';
    } finally {
      running = null;
      state.finishedAt = now();
    }
    if (state.requested !== revision) {
      // Changed meanwhile: build the latest right away (the wait has already passed).
      emit();
      run();
      return;
    }
    emit();
    const done = waiters;
    waiters = [];
    for (const resolve of done) resolve({ ...state });
  }

  return {
    /** Request a build of `revision` after the wait. */
    schedule(revision) {
      state.requested = revision;
      if (timers.clearTimeout && timer !== null) timers.clearTimeout(timer);
      if (running === null) state.phase = 'waiting';
      timer = timers.setTimeout(run, delay);
      emit();
    },
    /** Build `revision` now (no wait), e.g. before sending. Resolves when the latest is built. */
    now(revision = state.requested) {
      state.requested = revision;
      if (timer !== null) {
        timers.clearTimeout(timer);
        timer = null;
      }
      const promise = new Promise((resolve) => waiters.push(resolve));
      if (running === null) {
        if (state.built === revision && (state.phase === 'done' || state.phase === 'failed')) {
          const done = waiters;
          waiters = [];
          for (const resolve of done) resolve({ ...state });
        } else {
          run();
        }
      }
      return promise;
    },
    get state() {
      return { ...state, stale: state.built !== state.requested };
    },
    dispose() {
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
    },
  };
}
