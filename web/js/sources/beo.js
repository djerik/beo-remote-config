// B&O's own commands (Beo4/Beo5, 455 kHz): names → numbers.
//
// The remote's firmware builds the signal itself; the configuration only stores
// the address and command number. The table here is built from public material:
//
//   [A] aanban/esp32_beo4, src/IrBeo4.h (MIT)
//       https://github.com/aanban/esp32_beo4/blob/main/src/IrBeo4.h
//   [B] christianlykke9/Beomote, Commands.h (no licence stated; only the numbers are used)
//       https://github.com/christianlykke9/Beomote/blob/master/Commands.h
//   [E] ESPHome, remote_base/beo4_protocol.* (frame format: link bit + 8-bit source + 8-bit command)
//       https://github.com/esphome/esphome/blob/dev/esphome/components/remote_base/beo4_protocol.cpp
//
// Each entry has `sources`, saying which of the sources the number appears in, and
// `aliases` with the sources' own names. The main name (`name`) is chosen to
// match the name B&O's own tool uses for the same number (e.g.
// STEP_UP for what the public sources call UP); that way designs and B&O's
// XML files can use the same names. The numbers are not taken from B&O's files.
//
//   [T] B&O's Configuration Tool 6.84: Commands/Commands.txt and the fixed
//       address list (see beo-extra.js). Decided by the owner 2026-11-28: the
//       full table is used, because the public sources only cover 6 addresses
//       and 72 of 243 commands.
//
// The hand-written entries below (sources A/B) have texts in the chosen language (`label`,
// `group`) and aliases. The names (`name`, `aliases`) are data keys and are not translated.
// Everything they do not cover is filled in from [T] with B&O's name as the text. Where a
// number exists in both places, B&O's other names for the number become aliases.

import { TOOL_ADDRESSES, TOOL_COMMANDS } from './beo-extra.js';
import { t, tc } from '../i18n.js';

const A = 'A';
const B = 'B';
const T = 'T';

/** @typedef {{name:string, value:number, label:string, aliases:string[], sources:string[]}} BeoAddress */
/** @type {BeoAddress[]} */
const ADDRESSES = [
  { name: 'TV', value: 0x00, label: t('Video (TV and video sources)'), aliases: ['VIDEO'], sources: [A, B] },
  { name: 'RADIO', value: 0x01, label: t('Audio (radio and music sources)'), aliases: ['AUDIO'], sources: [A, B] },
  { name: 'VTR', value: 0x05, label: t('Video recorder'), aliases: ['VTAPE', 'VIDEOTAPE'], sources: [A, B] },
  { name: 'ALL', value: 0x0f, label: t('All products'), aliases: [], sources: [A, B] },
  { name: 'LIGHT', value: 0x1b, label: t('Light control'), aliases: [], sources: [A, B] },
  { name: 'SPDEMO', value: 0x1d, label: t('Speaker demo'), aliases: ['SP_DEMO'], sources: [A, B] },
];

const G = Object.freeze({
  source: t('Sources'),
  digit: t('Digits'),
  nav: t('Navigation and playback'),
  hold: t('Held (repeat)'),
  // With context: 'Sound' and 'Picture' mean something else elsewhere in the tool (audio source, image file).
  sound: tc('command group', 'Sound'),
  picture: tc('command group', 'Picture'),
  color: t('Colour keys'),
  light: t('Light and control'),
  control: t('Control (CNTL)'),
  func: t('Functions'),
  other: t('Other'),
});

/** @typedef {{name:string, value:number, label:string, group:string, aliases:string[], sources:string[]}} BeoCommand */
const c = (name, value, label, group, aliases = [], sources = [A, B]) => ({ name, value, label, group, aliases, sources });

/** @type {BeoCommand[]} */
const COMMANDS = [
  ...Array.from({ length: 10 }, (_, i) => c(`CIFFER_${i}`, i, t('Digit {i}', { i }), G.digit, [`NUM_${i}`, `NUMBER_${i}`, String(i)])),
  c('CLEAR', 0x0a, 'Clear', G.other),
  c('STORE', 0x0b, t('Store'), G.other),
  c('STANDBY', 0x0c, 'Standby', G.other),
  c('MUTE', 0x0d, 'Mute', G.sound),
  c('RESET', 0x0e, 'Index / reset', G.other, ['INDEX']),
  c('STEP_UP', 0x1e, t('Step up'), G.nav, ['UP']),
  c('STEP_DW', 0x1f, t('Step down'), G.nav, ['STEP_DOWN', 'DOWN']),
  c('GOTO', 0x20, t('Tune / go to'), G.other, ['TUNE']),
  c('SHOW_CLOCK', 0x28, t('Show clock'), G.other, ['CLOCK']),
  c('PICTURE_FORMAT', 0x2a, t('Picture format'), G.picture, ['FORMAT']),
  c('REWIND', 0x32, t('Rewind / left'), G.nav, ['LEFT']),
  c('REC_RETURN', 0x33, 'Return', G.nav, ['RETURN']),
  c('WIND', 0x34, t('Fast forward / right'), G.nav, ['RIGHT']),
  c('PLAY', 0x35, 'GO / play', G.nav, ['GO']),
  c('STOP', 0x36, 'Stop', G.nav),
  c('RECORD', 0x37, 'Record', G.nav),
  // The public sources call 0x3F "SELECT"; that name is not an alias here, because B&O's
  // own tool uses SELECT for a different number (0x13), which is not in the public sources.
  c('MEDIUM_SELECT', 0x3f, 'Select', G.other, ['BEO4_SELECT']),
  c('SOUND', 0x44, t('Speaker / sound settings'), G.sound, ['SPEAKER']),
  c('PICTURE', 0x45, t('Picture settings'), G.picture),
  c('TURN', 0x46, 'Turn', G.other),
  c('LOUDNESS', 0x48, 'Loudness', G.sound),
  c('OPEN_BASS', 0x4d, t('Bass'), G.sound, ['BASS']),
  c('OPEN_TREBLE', 0x4e, t('Treble'), G.sound, ['TREBLE']),
  c('OPEN_BALANCE', 0x4f, 'Balance', G.sound, ['BALANCE']),
  c('PANEL_OFF', 0x58, 'List', G.other, ['LIST']),
  c('MENU', 0x5c, 'Menu', G.nav),
  c('ANALOG_UP_1', 0x60, t('Volume up'), G.sound, ['VOL_UP', 'VOLUME_UP']),
  c('ANALOG_DW_1', 0x64, t('Volume down'), G.sound, ['VOL_DOWN', 'VOLUME_DOWN']),
  c('C_REWIND', 0x70, t('Left held'), G.hold, ['LEFT_REPEAT']),
  c('C_WIND', 0x71, t('Right held'), G.hold, ['RIGHT_REPEAT']),
  c('C_STEP_UP', 0x72, t('Up held'), G.hold, ['UP_REPEAT']),
  c('C_STEP_DW', 0x73, t('Down held'), G.hold, ['DOWN_REPEAT']),
  c('CONTINUE', 0x75, t('GO held'), G.hold, ['GO_REPEAT']),
  c('CNTL_C_REWIND', 0x76, t('Green held'), G.hold, ['GREEN_REPEAT']),
  c('CNTL_C_WIND', 0x77, t('Yellow held'), G.hold, ['YELLOW_REPEAT']),
  c('CNTL_C_STEP_UP', 0x78, t('Blue held'), G.hold, ['BLUE_REPEAT']),
  c('CNTL_C_STEP_DW', 0x79, t('Red held'), G.hold, ['RED_REPEAT']),
  c('EXIT', 0x7f, 'Exit', G.nav),
  c('TV', 0x80, 'TV', G.source),
  c('RADIO', 0x81, 'Radio', G.source),
  c('AUX_V', 0x82, 'V.AUX', G.source, ['VIDEO_AUX']),
  c('AUX_A', 0x83, 'A.AUX', G.source, ['AUDIO_AUX']),
  c('VTR', 0x85, 'V.TAPE / V.MEM', G.source, ['VTAPE', 'VIDEO_TAPE']),
  c('CDV', 0x86, 'DVD', G.source, ['DVD']),
  c('CAMCORDER', 0x87, 'Camcorder', G.source, ['CAMCORD']),
  c('TEXT', 0x88, t('Teletext'), G.source),
  c('TELE', 0x89, t('Speaker demo'), G.other, ['SP_DEMO']),
  c('V_SAT', 0x8a, 'SAT / DTV', G.source, ['SAT', 'DIGITAL_TV', 'DTV']),
  c('PC', 0x8b, 'PC', G.source),
  c('DOORCAMERA', 0x8d, t('Door camera'), G.source, ['DOOR_CAM']),
  c('TP1', 0x91, 'A.TAPE / A.MEM', G.source, ['ATAPE', 'AUDIO_TAPE']),
  c('CD', 0x92, 'CD', G.source),
  c('PH', 0x93, 'Phono / N.RADIO', G.source, ['PHONO']),
  c('TP2', 0x94, 'A.TAPE 2 / N.MUSIC', G.source, ['ATAPE2', 'AUDIO_TAPE_2']),
  c('CD2', 0x97, 'CD 2 / JOIN', G.source),
  c('LIGHT', 0x9b, 'Light', G.light),
  c('FUNC_SELECT', 0xbf, 'AV', G.other, ['AV']),
  c('CNTL_WIND', 0xd4, t('Yellow'), G.color, ['YELLOW']),
  c('CNTL_REWIND', 0xd5, t('Green'), G.color, ['GREEN']),
  c('CNTL_STEP_UP', 0xd8, t('Blue'), G.color, ['BLUE']),
  c('CNTL_STEP_DW', 0xd9, t('Red'), G.color, ['RED']),
  c('OPEN_STAND', 0xf7, t('Stand (turn the stand)'), G.other, ['STAND'], [A]),
];

/** Number of entries that come from the public sources (before filling in from [T]). */
export const PUBLIC_COUNTS = Object.freeze({ addresses: ADDRESSES.length, commands: COMMANDS.length });

// Fill in from B&O's own table.
const groupFor = (name) => {
  if (/^CIFFER_/.test(name)) return G.digit;
  if (/^ANALOG_|^VOL|^MUTE|^BASS|^TREBLE|^BALANCE|^LOUDNESS|SPEAKER|SOUND/.test(name)) return G.sound;
  if (/^C_|^CONTINUE/.test(name)) return G.hold;
  if (/^CNTL_/.test(name)) return G.control;
  if (/^FUNCTION_/.test(name)) return G.func;
  if (/LIGHT/.test(name)) return G.light;
  return G.other;
};
const pretty = (name) => name.replace(/_/g, ' ').toLowerCase().replace(/^./, (ch) => ch.toUpperCase());

function fillFrom(list, extra, make) {
  const byValue = new Map(list.map((item) => [item.value, item]));
  const taken = new Set(list.map((item) => item.name));
  for (const [rawName, value] of extra) {
    const name = rawName.toUpperCase();
    const existing = byValue.get(value);
    if (existing) {
      if (!existing.sources.includes(T)) existing.sources = [...existing.sources, T];
      if (existing.name !== name && !existing.aliases.includes(name) && !taken.has(name)) {
        existing.aliases = [name, ...existing.aliases];
      }
    } else if (!taken.has(name)) {
      const item = make(name, value);
      list.push(item);
      byValue.set(value, item);
      taken.add(name);
    }
  }
}
fillFrom(ADDRESSES, TOOL_ADDRESSES, (name, value) => ({ name, value, label: name, aliases: [], sources: [T] }));
fillFrom(COMMANDS, TOOL_COMMANDS, (name, value) => c(name, value, pretty(name), groupFor(name), [], [T]));
ADDRESSES.sort((x, y) => x.value - y.value);

const ORIGIN = Object.freeze({
  db: 'beo',
  label: t('Beo4/Beo5 commands'),
  url: 'https://github.com/aanban/esp32_beo4/blob/main/src/IrBeo4.h',
  license: t('MIT (aanban/esp32_beo4); Beomote with no stated licence; remaining numbers from B&O\'s Configuration Tool'),
  attribution: t('aanban/esp32_beo4, christianlykke9/Beomote, ESPHome (the beo4 protocol), B&O Configuration Tool 6.84'),
});

/** Source references for the `sources` field on each entry. */
export const BEO_SOURCES = Object.freeze({
  A: { name: 'aanban/esp32_beo4 (IrBeo4.h)', url: 'https://github.com/aanban/esp32_beo4/blob/main/src/IrBeo4.h', license: 'MIT' },
  B: { name: 'christianlykke9/Beomote (Commands.h)', url: 'https://github.com/christianlykke9/Beomote/blob/master/Commands.h', license: t('not stated') },
  T: { name: t('B&O Configuration Tool 6.84 (Commands.txt and address list)'), url: '', license: t('B&O; only name-to-number pairs used') },
});

function buildLookup(list) {
  /** @type {Record<string, number>} */
  const values = {};
  /** @type {Record<string, string>} */
  const canonical = {};
  for (const item of list) {
    for (const key of [item.name, ...item.aliases]) {
      if (key in values) continue; // main names and earlier entries take precedence
      values[key] = item.value;
      canonical[key] = item.name;
    }
  }
  return { values, canonical };
}

// Main names first, so an alias can never shadow a main name.
const byMainFirst = (list) => [
  ...list.map((x) => ({ ...x, aliases: [] })),
  ...list,
];
const ADDRESS_LOOKUP = buildLookup(byMainFirst(ADDRESSES));
const COMMAND_LOOKUP = buildLookup(byMainFirst(COMMANDS));

/** Synchronous version of the table (same content as beoCommands()). */
export const BEO_TABLE = Object.freeze({
  addresses: ADDRESSES,
  commands: COMMANDS,
  table: { addresses: ADDRESS_LOOKUP.values, commands: COMMAND_LOOKUP.values },
  origin: ORIGIN,
});

/**
 * B&O's addresses and commands.
 * `table.addresses` and `table.commands` contain both main names and aliases.
 * @returns {Promise<{addresses: BeoAddress[], commands: BeoCommand[],
 *   table: {addresses: Record<string, number>, commands: Record<string, number>},
 *   origin: import('../design/model.js').CodeOrigin}>}
 */
export async function beoCommands() {
  return BEO_TABLE;
}

const normalise = (name) => String(name ?? '').trim().toUpperCase().replace(/[\s.-]+/g, '_');

/**
 * Make a B&O code for a design.
 * @param {Object} o
 * @param {string} o.address          address name or alias, e.g. 'TV', 'AUDIO', 'LIGHT'
 * @param {string} o.command          command name or alias, e.g. 'STEP_UP', 'VOL_UP'
 * @param {boolean} [o.link=false]    link-room version
 * @param {number} [o.follow=0]       0 = send as given; 1-6 = follow the active source
 * @param {'F0'|'F1'} [o.format='F0']
 * @param {number} [o.unit]           F1 only: unit number 0-7
 * @returns {import('../design/model.js').BeoCode}
 */
export function makeBeoCode({ address, command, link = false, follow = 0, format = 'F0', unit } = {}) {
  const addressName = ADDRESS_LOOKUP.canonical[normalise(address)];
  if (!addressName) {
    throw new Error(t('Unknown B&O address "{name}". Known addresses: {list}.', { name: address, list: ADDRESSES.map((a) => a.name).join(', ') }));
  }
  const commandName = COMMAND_LOOKUP.canonical[normalise(command)];
  if (!commandName) throw new Error(t('Unknown B&O command "{name}".', { name: command }));
  if (format !== 'F0' && format !== 'F1') throw new Error(t('Unknown B&O format "{format}"; use F0 or F1.', { format }));
  if (!Number.isInteger(follow) || follow < 0 || follow > 6) throw new Error(t('"follow" must be a whole number from 0 to 6.'));

  const addressItem = ADDRESSES.find((a) => a.name === addressName);
  const commandItem = COMMANDS.find((x) => x.name === commandName);
  /** @type {import('../design/model.js').BeoCode} */
  const code = { type: 'beo', format, link: Boolean(link), address: addressName, command: commandName };
  if (format === 'F1') {
    if (!Number.isInteger(unit) || unit < 0 || unit > 7) throw new Error(t('F1 codes must have a unit number from 0 to 7.'));
    code.unit = unit;
  } else if (unit !== undefined && unit !== null) {
    throw new Error(t('A unit number is only used in F1 codes.'));
  }
  if (follow) code.follow = follow;
  code.label = `${link ? 'Link ' : ''}${addressItem.name}: ${commandItem.label}`;
  code.origin = { ...ORIGIN, label: `${format}:${addressName}:${format === 'F1' ? `U_${unit}:` : ''}${commandName}` };
  return code;
}
