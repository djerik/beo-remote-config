// Shared data model for the design tool ("a design").
//
// A design is a plain JSON object that can be saved, opened and shared without a
// remote being connected. It describes WHAT the user wants on the remote;
// the translation to the binary Beo5Cfg file happens in js/cfg/.
//
// This file is the contract between three parts:
//   js/cfg/      compiles a design to a binary configuration
//   js/sources/  looks up IR codes, channel logos and product images online
//   js/editor/   the user interface
// Do not change field names here without fixing all three.

import { t } from '../i18n.js';

export const DESIGN_FORMAT = 'beo-design';
export const DESIGN_VERSION = 1;

/**
 * The screen grid for the user's screen buttons on the Beo5 (rows × columns per page).
 * The screen has 5 lines, but the top one is the title/navigation bar and the
 * bottom one the fixed soft keys, so there are 4 rows for the user's own buttons.
 */
export const GRID = Object.freeze({ rows: 4, columns: 3 });

/**
 * Physical keys and wheel on the Beo5, with the names B&O's own configuration uses.
 * `label` is user-interface text in the selected language; `name` is the data key.
 */
export const HARD_KEYS = Object.freeze([
  { name: 'Up', label: t('Arrow up') },
  { name: 'Down', label: t('Arrow down') },
  { name: 'Left', label: t('Arrow left') },
  { name: 'Right', label: t('Arrow right') },
  { name: 'Ok', label: t('GO / centre button') },
  { name: 'StepUp', label: t('Step up') },
  { name: 'StepDown', label: t('Step down') },
  { name: 'Wind', label: t('Fast forward') },
  { name: 'Rewind', label: t('Rewind') },
  { name: 'Play', label: 'Play' },
  { name: 'Stop', label: 'Stop' },
  { name: 'Back', label: 'Back' },
  { name: 'Red', label: t('Red') },
  { name: 'Green', label: t('Green') },
  { name: 'Yellow', label: t('Yellow') },
  { name: 'Blue', label: t('Blue') },
  { name: 'WheelRight', label: t('Wheel clockwise (volume up)') },
  { name: 'WheelLeft', label: t('Wheel anticlockwise (volume down)') },
  { name: 'WheelRightFast', label: t('Wheel fast clockwise') },
  { name: 'WheelLeftFast', label: t('Wheel fast anticlockwise') },
  { name: 'StandBy', label: 'Standby' },
]);

/** Events a button or key can send codes on. */
export const EVENTS = Object.freeze([
  { name: 'short', label: t('Short press') },
  { name: 'long', label: t('Long press') },
  { name: 'hold', label: t('Held (repeats)') },
  { name: 'release', label: t('Release') },
]);

/**
 * @typedef {Object} CodeOrigin  Where a code or an image comes from.
 * @property {string} db           e.g. 'irdb', 'flipper-irdb', 'pronto', 'manual', 'beo'
 * @property {string} [label]      readable description, e.g. "Samsung TV / Power"
 * @property {string} [url]        the source's address
 * @property {string} [license]
 * @property {string} [attribution]
 */

/**
 * IR codes. All times are in microseconds, carrier frequency in Hz.
 *
 * @typedef {Object} BeoCode   B&O's own command (455 kHz, handled by the firmware)
 * @property {'beo'} type
 * @property {'F0'|'F1'} format
 * @property {boolean} link            true = link-room version ("L_")
 * @property {string} address          e.g. 'TV', 'RADIO', 'LIGHT' (see sources: beoCommands())
 * @property {string} command          e.g. 'TV', 'STEP_UP', 'STANDBY'
 * @property {number} [unit]           F1 only: unit number 0-7
 * @property {number} [follow]         0 = send as given (default); 1-6 = follow the active source
 * @property {string} [label]
 * @property {CodeOrigin} [origin]
 *
 * @typedef {Object} NecCode   pulse-distance coding (the NEC family, Samsung and others)
 * @property {'nec'} type
 * @property {number} carrierHz
 * @property {number} mark             pulse length
 * @property {number} space0           space for bit 0
 * @property {number} space1           space for bit 1
 * @property {number} preMark          leading pulse
 * @property {number} preSpace         leading space
 * @property {string} bits             '0'/'1', sent in the order they appear
 * @property {number} gap              space after the signal
 * @property {('none'|'nec-repeat')} [repeat]  what is sent while the button is held
 * @property {string} [label]
 * @property {CodeOrigin} [origin]
 *
 * @typedef {Object} Rc5Code
 * @property {'rc5'} type
 * @property {number} carrierHz
 * @property {number} address          0-31
 * @property {number} command          0-127 (64-127 = extended RC5)
 * @property {number} gap
 * @property {string} [label]
 * @property {CodeOrigin} [origin]
 *
 * @typedef {Object} RawCode   arbitrary sequence of pulse/space times
 * @property {'raw'} type
 * @property {number} carrierHz
 * @property {number[]} timings        alternating pulse and space, the first is a pulse
 * @property {number[]} [repeatTimings] sent on repeat, if given
 * @property {number} gap
 * @property {string} [label]
 * @property {CodeOrigin} [origin]
 *
 * @typedef {Object} PauseCode
 * @property {'pause'} type
 * @property {number} ms
 *
 * @typedef {BeoCode|NecCode|Rc5Code|RawCode|PauseCode} IrCode
 */

/**
 * @typedef {Object.<string, IrCode[]>} EventCodes
 *   Keys are event names from EVENTS ('short', 'long', 'hold', 'release').
 *   Several codes on the same event form a macro and are sent in order.
 */

/**
 * @typedef {Object} ImageAsset
 * @property {string} id
 * @property {string} name
 * @property {number} width
 * @property {number} height
 * @property {string} dataUrl          PNG as a data URL, already scaled for use
 * @property {CodeOrigin} [origin]
 */

/**
 * @typedef {Object} SoftButton   A button on the screen.
 * @property {string} id
 * @property {string} label
 * @property {string} [imageId]        key in design.images
 * @property {('only'|'left'|'right')} [imagePosition]
 *            'only' (default): only the image is shown, as on B&O's channel buttons;
 *            'left'/'right': the image sits to the left/right of the text
 * @property {string} [color]          text colour '#rrggbb' (default white)
 * @property {{page:number,row:number,column:number}} [position]
 *            1-based; omit for automatic placement in order
 * @property {EventCodes} events
 * @property {SoftButton[]} [children] submenu (at most one level)
 */

/**
 * @typedef {Object} Source   A source or a device in a zone, e.g. "TV" or "Apple TV".
 * @property {string} id
 * @property {string} name
 * @property {'video'|'audio'|'other'} kind
 * @property {string} [imageId]
 * @property {IrCode[]} select         sent when the source is selected
 * @property {SoftButton[]} buttons
 * @property {Object.<string, EventCodes>} hardKeys
 *            keys are names from HARD_KEYS; keys not listed here use the
 *            zone's keys (zone.hardKeys) and otherwise the remote's default
 * @property {SourceDevice[]} [devices]
 *            the devices the source is built from (user interface only; not compiled)
 */

/**
 * @typedef {Object} SourceDevice   A device from an IR database, used in a source.
 * @property {string} id
 * @property {string} label           e.g. "Samsung TV"
 * @property {any} ref                the lookup module's reference (IrDeviceRef.ref) with provider
 * @property {string} [role]          e.g. 'screen', 'sound', 'player'
 */

/**
 * @typedef {Object} Zone   A room.
 * @property {string} id
 * @property {string} name
 * @property {Source[]} sources
 * @property {Object.<string, EventCodes>} [hardKeys]
 *            keys that apply to all the zone's sources, e.g. volume on the wheel
 *            ("the amplifier always controls the volume"); a source's own keys take precedence
 */

/**
 * @typedef {Object} Design
 * @property {'beo-design'} format
 * @property {number} version
 * @property {string} name
 * @property {{model:'beo5'|'beo6', hardwareRevision:(string|null)}} remote
 * @property {Zone[]} zones
 * @property {Object.<string, ImageAsset>} images
 * @property {string} modified         ISO timestamp
 */

let counter = 0;
/** New unique id for zones, sources, buttons and images. */
export function newId(prefix = 'x') {
  counter += 1;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${rnd}`;
}

/** @returns {Design} */
export function createDesign(name = t('New configuration')) {
  return {
    format: DESIGN_FORMAT,
    version: DESIGN_VERSION,
    name,
    remote: { model: 'beo5', hardwareRevision: null },
    zones: [],
    images: {},
    modified: new Date().toISOString(),
  };
}

/** @returns {Zone} */
export function createZone(name = t('Living room')) {
  return { id: newId('z'), name, sources: [] };
}

/** @returns {Source} */
export function createSource(name = 'TV', kind = 'video') {
  return { id: newId('s'), name, kind, select: [], buttons: [], hardKeys: {} };
}

/** @returns {SoftButton} */
export function createButton(label = t('Button')) {
  return { id: newId('b'), label, events: { short: [] } };
}

/**
 * Light structural check of a loaded design. Throws an Error with text in the selected language on failure.
 * Does not check whether the design can be compiled; js/cfg/ does that.
 * @param {any} d
 * @returns {Design}
 */
export function assertDesign(d) {
  if (!d || typeof d !== 'object') throw new Error(t('The file does not contain a design.'));
  if (d.format !== DESIGN_FORMAT) throw new Error(t('Unknown file format (expected "beo-design").'));
  if (d.version !== DESIGN_VERSION) throw new Error(t('The design is version {version}; this tool reads version {expected}.', { version: d.version, expected: DESIGN_VERSION }));
  if (!Array.isArray(d.zones)) throw new Error(t('The design is missing its list of zones.'));
  if (!d.images || typeof d.images !== 'object') d.images = {};
  if (!d.remote) d.remote = { model: 'beo5', hardwareRevision: null };
  for (const zone of d.zones) {
    if (!Array.isArray(zone.sources)) throw new Error(t('The zone "{name}" is missing its list of sources.', { name: zone.name }));
    for (const source of zone.sources) {
      if (!Array.isArray(source.buttons)) source.buttons = [];
      if (!Array.isArray(source.select)) source.select = [];
      if (!source.hardKeys || typeof source.hardKeys !== 'object') source.hardKeys = {};
    }
  }
  return d;
}

/** All IR codes in a design, for counting and validation. */
export function* allCodes(design) {
  const fromEvents = function* (events) {
    for (const list of Object.values(events || {})) yield* list;
  };
  const fromButtons = function* (buttons) {
    for (const b of buttons || []) {
      yield* fromEvents(b.events);
      yield* fromButtons(b.children);
    }
  };
  for (const zone of design.zones) {
    for (const events of Object.values(zone.hardKeys || {})) yield* fromEvents(events);
    for (const source of zone.sources) {
      yield* source.select;
      yield* fromButtons(source.buttons);
      for (const events of Object.values(source.hardKeys)) yield* fromEvents(events);
    }
  }
}
