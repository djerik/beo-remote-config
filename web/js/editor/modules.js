// Loading of the two modules the editor builds on but does not own:
//
//   cfg      compiles a design to the remote's binary format
//   sources  looks up IR codes, B&O commands, channel logos and product images
//
// THIS IS THE ONE PLACE THE PATHS ARE WRITTEN. With ?stub in the URL, the
// development versions in dev-stubs/ are used instead of the real modules.
//
// The modules are loaded dynamically so the editor still works if one of them is
// missing or fails while loading. loadCfg()/loadSources() never throw; they
// return { module, error }, where module is null on failure.

const stubMode = new URLSearchParams(location.search).has('stub');

const PATHS = stubMode
  ? { cfg: './dev-stubs/cfg.js', sources: './dev-stubs/sources.js' }
  : { cfg: '../cfg/index.js', sources: '../sources/index.js' };

const cache = new Map();

function load(name) {
  if (!cache.has(name)) {
    cache.set(
      name,
      import(PATHS[name]).then(
        (module) => ({ module, error: null }),
        (error) => {
          console.warn(`Module "${name}" (${PATHS[name]}) could not be loaded:`, error);
          return { module: null, error };
        },
      ),
    );
  }
  return cache.get(name);
}

/** @returns {Promise<{module: object|null, error: Error|null}>} */
export const loadCfg = () => load('cfg');

/** @returns {Promise<{module: object|null, error: Error|null}>} */
export const loadSources = () => load('sources');

export const isStubMode = stubMode;
export const modulePaths = PATHS;
