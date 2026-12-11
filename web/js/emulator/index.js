// The Beo5/Beo6 emulator: try out a compiled configuration on screen before it is sent.
//
//   import { mountEmulator } from './js/emulator/index.js';
//   const view = mountEmulator(container, bytes, { beoTable });
//   view.update(newBytes);
//
// The state machine alone (without DOM, e.g. in Node):
//
//   import { createEmulator } from './js/emulator/machine.js';
//
// See README.md for what is modelled and what is assumed.

export {
  createEmulator, EmulatorError, HARD_KEY_CODES, SOFT_SLOTS, FIXED, FIXED_BEO6, PRESS_KINDS,
} from './machine.js';
export { detectModel, parseBeo6Config, uprightImage, CONTAINER_CLASS, ACTION_NAMES } from './beo6-format.js';
export { mountEmulator } from './view.js';
export { decodeCode, makeNameLookup, PROTOCOL_NAMES } from './ircode.js';
export { decodeBmp, BmpDecodeError } from './bmp.js';
