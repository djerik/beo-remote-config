// The editor's state: the design, the selected place in it, undo/redo and autosave.
//
// The design is changed only through update(), which takes a snapshot for the
// undo history and saves to localStorage. The selection (zone, source, button,
// page, tab) lives in `ui` and is not part of the history.

import { assertDesign, createDesign } from '../design/model.js';
import { t } from '../i18n.js';
import { createExampleDesign } from './example.js';

const STORAGE_KEY = 'beo-design-autosave-v1';
const MAX_HISTORY = 100;
const COALESCE_MS = 2000;
const SAVE_DELAY_MS = 400;

/** Find a screen button in a source, including in submenus. */
export function findButton(source, id) {
  if (!source || !id) return null;
  for (const button of source.buttons) {
    if (button.id === id) return { button, parent: null, list: source.buttons };
    for (const child of button.children || []) {
      if (child.id === id) return { button: child, parent: button, list: button.children };
    }
  }
  return null;
}

function pruneEvents(events, keepShort) {
  for (const [name, list] of Object.entries(events || {})) {
    if (Array.isArray(list) && list.length === 0 && !(keepShort && name === 'short')) delete events[name];
  }
}

/** Remove empty lists so "no codes" always looks the same in the file. */
export function normalise(design) {
  const tidyButtons = (buttons) => {
    for (const button of buttons || []) {
      if (!button.events) button.events = { short: [] };
      pruneEvents(button.events, true);
      if (button.children && button.children.length === 0) delete button.children;
      tidyButtons(button.children);
    }
  };
  // A key with no codes on any event must not be kept: an empty entry would
  // still take precedence over the zone's key and be compiled into a dead key.
  // "No codes" always means "use the zone's key, otherwise the remote's default".
  const tidyKeys = (hardKeys) => {
    for (const [key, events] of Object.entries(hardKeys)) {
      if (events && typeof events === 'object') {
        for (const [name, list] of Object.entries(events)) {
          if (!Array.isArray(list) || list.length === 0) delete events[name];
        }
      }
      if (!events || typeof events !== 'object' || Object.keys(events).length === 0) delete hardKeys[key];
    }
  };
  for (const zone of design.zones) {
    // The zone's own keys (apply to all of the zone's sources); the field is omitted when empty.
    if (zone.hardKeys && typeof zone.hardKeys === 'object') {
      tidyKeys(zone.hardKeys);
      if (Object.keys(zone.hardKeys).length === 0) delete zone.hardKeys;
    } else if (zone.hardKeys !== undefined) {
      delete zone.hardKeys;
    }
    for (const source of zone.sources) {
      tidyButtons(source.buttons);
      tidyKeys(source.hardKeys);
      if (Array.isArray(source.devices) && source.devices.length === 0) delete source.devices;
    }
  }
}

export class Store {
  constructor() {
    this.listeners = new Set();
    this.past = [];
    this.future = [];
    this.revision = 0;
    /** 'idle' | 'saved' | 'blocked' */
    this.saveState = 'idle';
    this.saveTimer = null;
    this.lastKey = null;
    this.lastTime = 0;
    this.ui = {
      zoneId: null,
      sourceId: null,
      parentId: null, // button whose submenu is shown
      buttonId: null,
      page: 1,
      tab: 'buttons', // 'buttons' | 'select' | 'keys'
      select: 'source', // what the property panel shows: 'zone' | 'source' | 'button' | 'cell'
      cell: null, // { page, row, column } for a selected empty cell
      hardKey: null, // key being edited
      zoneKey: null, // key being edited in the zone's own keys
      zoneKeysOpen: false, // whether the zone's key table is expanded
      exampleNote: false,
    };

    const stored = this.readStored();
    if (stored) {
      // A design saved by an older version is also cleaned of empty keys.
      normalise(stored);
      this.design = stored;
    } else {
      this.design = createExampleDesign();
      this.ui.exampleNote = true;
    }
    this.json = JSON.stringify(this.design);
    this.fixSelection();

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.flushSave());
    }
  }

  // --- Subscription ------------------------------------------------------------

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener();
  }

  // --- Lookups in the selection -----------------------------------------------------

  get zone() {
    return this.design.zones.find((z) => z.id === this.ui.zoneId) ?? null;
  }

  get source() {
    return this.zone?.sources.find((s) => s.id === this.ui.sourceId) ?? null;
  }

  /** The button whose submenu is shown, or null at the top level. */
  get parent() {
    return findButton(this.source, this.ui.parentId)?.button ?? null;
  }

  /** The button list on the shown level. */
  get buttons() {
    const parent = this.parent;
    if (parent) return parent.children || [];
    return this.source?.buttons ?? [];
  }

  get button() {
    return this.buttons.find((b) => b.id === this.ui.buttonId) ?? null;
  }

  fixSelection() {
    const ui = this.ui;
    const zones = this.design.zones;
    let zone = zones.find((z) => z.id === ui.zoneId);
    if (!zone) {
      zone = zones[0] ?? null;
      ui.zoneId = zone?.id ?? null;
      ui.sourceId = null;
      ui.zoneKey = null;
    }
    let source = zone?.sources.find((s) => s.id === ui.sourceId);
    if (!source) {
      source = zone?.sources[0] ?? null;
      ui.sourceId = source?.id ?? null;
      ui.parentId = null;
      ui.buttonId = null;
      ui.page = 1;
      ui.hardKey = null;
    }
    if (ui.parentId) {
      const found = findButton(source, ui.parentId);
      if (!found || found.parent) ui.parentId = null;
    }
    if (ui.buttonId && !this.buttons.some((b) => b.id === ui.buttonId)) ui.buttonId = null;
    if (!Number.isInteger(ui.page) || ui.page < 1) ui.page = 1;
    if (ui.select === 'button' && !ui.buttonId) ui.select = 'source';
    if (ui.select === 'cell' && !ui.cell) ui.select = 'source';
    if (ui.select !== 'cell') ui.cell = null;
    if ((ui.select === 'source' || ui.select === 'button' || ui.select === 'cell') && !source) ui.select = 'zone';
  }

  /** Change the selection without touching the design. */
  setUi(patch) {
    Object.assign(this.ui, patch);
    this.fixSelection();
    this.emit();
  }

  // --- Changes and history -----------------------------------------------------

  /**
   * Change the design. `coalesceKey` merges rapid changes to the same field (e.g.
   * keystrokes in a text field) into one undo step.
   * @param {(design: object) => void} mutate
   * @param {string} [coalesceKey]
   */
  update(mutate, coalesceKey) {
    const before = this.json;
    try {
      mutate(this.design);
      normalise(this.design);
    } catch (error) {
      this.design = JSON.parse(before);
      throw error;
    }
    this.design.modified = new Date().toISOString();
    const now = Date.now();
    const merge = Boolean(coalesceKey) && coalesceKey === this.lastKey && now - this.lastTime < COALESCE_MS;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > MAX_HISTORY) this.past.shift();
    }
    this.lastKey = coalesceKey ?? null;
    this.lastTime = now;
    this.future = [];
    this.changed();
  }

  changed() {
    this.json = JSON.stringify(this.design);
    this.revision += 1;
    this.fixSelection();
    this.scheduleSave();
    this.emit();
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.canUndo) return;
    this.future.push(this.json);
    this.design = JSON.parse(this.past.pop());
    this.lastKey = null;
    this.changed();
  }

  redo() {
    if (!this.canRedo) return;
    this.past.push(this.json);
    this.design = JSON.parse(this.future.pop());
    this.lastKey = null;
    this.changed();
  }

  /** Replace the whole design (new or opened from a file). Can be undone. */
  replaceDesign(design) {
    this.past.push(this.json);
    if (this.past.length > MAX_HISTORY) this.past.shift();
    this.future = [];
    this.lastKey = null;
    normalise(design);
    this.design = design;
    Object.assign(this.ui, { zoneId: null, sourceId: null, parentId: null, buttonId: null, page: 1, hardKey: null, exampleNote: false, select: 'source', cell: null, tab: 'buttons' });
    this.changed();
  }

  newDesign() {
    this.replaceDesign(createDesign(t('New configuration')));
  }

  // --- Autosave -------------------------------------------------------------------

  readStored() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return assertDesign(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
  }

  flushSave() {
    if (this.saveTimer === null) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    let state;
    try {
      localStorage.setItem(STORAGE_KEY, this.json);
      state = 'saved';
    } catch {
      // Storage blocked (private window, settings) or full.
      state = 'blocked';
    }
    if (state !== this.saveState) {
      this.saveState = state;
      this.emit();
    }
  }
}
