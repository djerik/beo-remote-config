// B&O products as sources: from "a TV source on a BeoVision" to a finished
// source in the design. Pure logic without DOM, so it can be tested in Node; the
// dialog lives in bo-wizard.js.
//
// WHERE THE INFORMATION COMES FROM. Everything here is facts read from B&O's
// Configuration Tool 6.84 (command names, addresses, which buttons a source has);
// none of B&O's files or texts are copied.
//
//  1. SELECTING THE SOURCE. GlobalKeySpecification.xml has one <source> element per
//     source name with the command (stShortPressCommand, e.g. V_SAT for DTV) and an
//     address per product type and Option setting (stIRVideoOp1 …
//     stIRAudioOp6). The rule engine picks the attribute "stIR" + product type +
//     "Op" + the product's Option (ApplyRules.SetIRForOption). The table collapses
//     to three cases, which are `receiver` here:
//
//       'video'  TV on its own (Video, Option 1 and 5): everything goes to address TV
//       'audio'  music system on its own (Audio, Option 1 and 5): everything to RADIO
//       'auto'   TV and music system connected (Option 2, 4 and 6):
//                video sources to TV, audio sources to RADIO
//
//     V.MEM uses the address VTR instead of TV. Option 4 (the product is in
//     the same room as the main room's) gives the link variant "L_"; that is `link`.
//
//  2. THE ON-SCREEN BUTTONS. The product files (Products\, 158 files) list, for each
//     source, the buttons the product has. For each source kind we counted the buttons
//     that at least half of the products with that source show (not hidden),
//     and that send one command or are a small on/off choice. Menus that
//     depend on the product (AV, P-and-P, channel and station lists, colour lists,
//     Record2 for recorder no. 2) are left out; the user adds those.
//     Product counts are given with each kind below (button and count, finally "/ number of products with the source").
//
//  3. THE BUTTONS' CODES. Same place: the command (stShortPressCommand) and either
//     a number 1-6 (the code's flag: follow the active source's address) or a fixed
//     address. "Menu" is e.g. MENU with flag 2 and CONTINUE while held; "Text"
//     is TEXT to address TV; "Record" is RECORD to VTR (TV) or RADIO
//     (music system).
//
//  4. THE PHYSICAL KEYS. None. The remote's default keys (fixed entries
//     7-27) and its digit page already send to the active source's address
//     (flag 1 and 2), and Standby sends STANDBY and returns to the zone.
//     Verified in the emulator (web/tests/editor/bo-source.test.mjs).
//     The exception is LIGHT, where B&O's own definition (Accessories\LC2)
//     puts "LIGHT + command" on every key.
//
//  5. PRODUCT FAMILIES. The product files' product type (stProductType) and
//     source list, merged per family (size, Mk number and region removed
//     from the name). A source is preselected when at least half of the family's
//     files show it; the rest of the family's sources can be added. Products with
//     stBoCommandType="beo5" use a newer code format (F17/F20) that the
//     design model cannot express; they are in the list but cannot be chosen.

import { createButton, createSource, newId } from '../design/model.js';
import { makeBeoCode } from '../sources/beo.js';
import { t } from '../i18n.js';

/** The address "follow the source" codes are written with; the firmware substitutes the source's address. */
const FOLLOW_PLACEHOLDER = 'TV';

/**
 * The source kinds. `command` selects the source; `type` is B&O's stSourceType
 * ('video', 'audio'); `vtr` = uses the address VTR where other video sources use TV.
 * `items` are the preselected on-screen buttons; `seen` is the count behind them.
 */
export const BO_KINDS = Object.freeze([
  { id: 'TV', name: 'TV', command: 'TV', type: 'video', items: ['menu', 'text', 'clock', 'previous', 'record'], seen: 'Menu 59, Record 59, Previous 49, Clock 49, Text 39 / 59' },
  { id: 'DTV', name: 'DTV', command: 'V_SAT', type: 'video', items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 86, Record 86, Clock 69, Text 67 / 87' },
  { id: 'V.MEM', name: 'V.MEM', command: 'VTR', type: 'video', vtr: true, items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 85, Record 85, Clock 68, Text 65 / 89' },
  { id: 'DVD', name: 'DVD', command: 'CDV', type: 'video', items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 88, Record 88, Clock 71, Text 65 / 89' },
  { id: 'PC', name: 'PC', command: 'PC', type: 'video', items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 86, Record 86, Clock 69, Text 66 / 88' },
  { id: 'CAMERA', name: 'CAMERA', command: 'CAMCORDER', type: 'video', items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 84, Record 84, Clock 67, Text 66 / 84' },
  { id: 'V.AUX', name: 'V.AUX', command: 'AUX_V', type: 'video', items: ['menu', 'text', 'clock', 'record'], seen: 'Menu 46, Record 46, Text 40, Clock 36 / 47' },
  { id: 'RADIO', name: 'RADIO', command: 'RADIO', type: 'audio', items: ['menu', 'clock', 'previous', 'record'], seen: 'Menu 12, Clock 12, Previous 11, Record 11 / 14' },
  { id: 'CD', name: 'CD', command: 'CD', type: 'audio', items: ['menu', 'clock', 'record', 'random', 'repeat'], seen: 'Menu 10, Clock 10, Record 9, Random 8, Repeat 8 / 14' },
  // No button reaches half here; the two most common are included.
  { id: 'A.MEM', name: 'A.MEM', command: 'TP1', type: 'audio', items: ['menu', 'clock'], seen: 'Menu 4, Clock 4 / 9' },
  { id: 'N.MUSIC', name: 'N.MUSIC', command: 'TP2', type: 'audio', items: ['menu', 'mots'], seen: 'Menu 3, MOTS 3 / 5' },
  { id: 'N.RADIO', name: 'N.RADIO', command: 'PH', type: 'audio', items: ['menu', 'clock'], seen: 'Menu 3, Clock 3 / 4' },
  { id: 'A.AUX', name: 'A.AUX', command: 'AUX_A', type: 'audio', items: ['mute'], seen: 'Mute 4 / 8' },
  { id: 'LIGHT', name: 'LIGHT', type: 'other', items: [], seen: 'Accessories: LC2' },
  { id: 'CONTROL', name: 'CONTROL', type: 'other', items: [], seen: '' },
]);

const KIND_BY_ID = new Map(BO_KINDS.map((k) => [k.id, k]));

/** Which product in the room receives the commands (see point 1 at the top). */
export const BO_RECEIVERS = Object.freeze([
  { value: 'auto', label: t('TV for video sources, music system for audio sources (connected, Option 2)') },
  { value: 'video', label: t('The TV for all sources (TV on its own, Option 1)') },
  { value: 'audio', label: t('The music system for all sources (music system on its own, Option 1)') },
]);

/** @returns {typeof BO_KINDS[number]} */
export function boKind(id) {
  const kind = KIND_BY_ID.get(id);
  if (!kind) throw new Error(t('Unknown B&O source "{id}".', { id }));
  return kind;
}

/** The product's address for a source kind: 'TV' or 'RADIO'. */
function productAddress(kind, receiver) {
  if (receiver === 'video') return 'TV';
  if (receiver === 'audio') return 'RADIO';
  return kind.type === 'audio' ? 'RADIO' : 'TV';
}

/** The address the source selection is sent to: the product's, except VTR for V.MEM on a TV. */
export function boAddress(kindId, receiver = 'auto') {
  const kind = boKind(kindId);
  if (kind.type === 'other') return kind.id;
  const address = productAddress(kind, receiver);
  return kind.vtr && address === 'TV' ? 'VTR' : address;
}

/** The code selecting the source in B&O's text form, e.g. "L_F0:RADIO:CD"; empty for LIGHT and CONTROL. */
export function boSelectText(kindId, { link = false, receiver = 'auto' } = {}) {
  const kind = boKind(kindId);
  if (!kind.command) return '';
  return `${link ? 'L_' : ''}F0:${boAddress(kindId, receiver)}:${kind.command}`;
}

// --- On-screen buttons ----------------------------------------------------------------

const follow = (command, flag) => makeBeoCode({ address: FOLLOW_PLACEHOLDER, command, follow: flag });
const fixed = (address, command, link) => makeBeoCode({ address, command, link });

function button(label, events, children) {
  const b = createButton(label);
  b.events = events;
  if (children) b.children = children;
  return b;
}

/**
 * The on-screen buttons a B&O source can get. `make(ctx)` returns the button;
 * ctx = { kind, link, product } where product is the product's address (TV/RADIO).
 * `only` limits a button to 'video' or 'audio'.
 */
const ITEMS = Object.freeze({
  menu: {
    label: t('Menu'),
    note: 'MENU',
    make: () => button(t('Menu'), { short: [follow('MENU', 2)], hold: [follow('CONTINUE', 2)] }),
  },
  text: {
    label: t('Teletext'),
    note: 'TEXT',
    only: 'video',
    // Fixed address TV in all of B&O's variants (also when a music system receives the rest).
    make: ({ link }) => button(t('Teletext'), { short: [fixed('TV', 'TEXT', link)] }),
  },
  clock: {
    label: t('Clock'),
    note: 'SHOW_CLOCK',
    make: () => button(t('Clock'), { short: [follow('SHOW_CLOCK', 2)] }),
  },
  previous: {
    label: t('Previous'),
    note: 'CIFFER_0',
    make: () => button(t('Previous'), { short: [follow('CIFFER_0', 1)] }),
  },
  record: {
    label: t('Record'),
    note: 'RECORD',
    // The recorder: address VTR on a TV, RADIO on a music system.
    make: ({ link, product }) => button(t('Record'), { short: [fixed(product === 'RADIO' ? 'RADIO' : 'VTR', 'RECORD', link)] }),
  },
  random: {
    label: t('Random order (on/off)'),
    note: 'CNTL_1',
    only: 'audio',
    make: () => button(t('Random…'), {}, [
      button(t('On'), { short: [follow('CNTL_1', 1)] }),
      button(t('Off'), { short: [follow('CNTL_1', 1), follow('STEP_DW', 1)] }),
    ]),
  },
  repeat: {
    label: t('Repeat (on/off)'),
    note: 'CNTL_3',
    only: 'audio',
    make: () => button(t('Repeat…'), {}, [
      button(t('On'), { short: [follow('CNTL_3', 1)] }),
      button(t('Off'), { short: [follow('CNTL_3', 1), follow('STEP_DW', 1)] }),
    ]),
  },
  mots: {
    label: 'MOTS',
    note: 'FUNCTION_36',
    only: 'audio',
    make: () => button('MOTS', { short: [follow('FUNCTION_36', 1)] }),
  },
  mute: {
    label: t('Mute'),
    note: 'MUTE',
    make: () => button(t('Mute'), { short: [follow('MUTE', 1)] }),
  },
  // B&O puts the next two under "Scene", not in the source, and B&O only sends
  // the digit when chosen again within 24 seconds ("panel on"). The model cannot
  // express that, so here the whole sequence is sent every time.
  format: {
    label: t('Picture format (Standard, Zoom, Wide)'),
    note: 'PICTURE_FORMAT + CIFFER_1-3',
    only: 'video',
    extra: true,
    make: ({ link }) => button(t('Format…'), {}, ['Standard', 'Zoom', 'Wide'].map((name, i) => (
      button(name, { short: [fixed('TV', 'PICTURE_FORMAT', link), fixed('TV', `CIFFER_${i + 1}`, link)] })))),
  },
  speaker: {
    label: t('Speakers (Mode 1-5)'),
    note: 'SOUND + CIFFER_1-5',
    extra: true,
    make: ({ link, product }) => button(t('Speakers…'), {}, [1, 2, 3, 4, 5].map((n) => (
      button(`Mode ${n}`, { short: [fixed(product, 'SOUND', link), fixed(product, `CIFFER_${n}`, link)] })))),
  },
});

/**
 * The on-screen buttons the wizard offers for a source kind.
 * @returns {{id:string, label:string, note:string, selected:boolean}[]}
 *          preselected first (in the B&O source's order), then the rest
 */
export function boItems(kindId) {
  const kind = boKind(kindId);
  if (kind.type === 'other') return [];
  const fits = (id) => !ITEMS[id].only || ITEMS[id].only === kind.type;
  const rest = Object.keys(ITEMS).filter((id) => !kind.items.includes(id) && fits(id));
  return [...kind.items, ...rest].map((id) => ({ id, label: ITEMS[id].label, note: ITEMS[id].note, selected: kind.items.includes(id) }));
}

// --- LIGHT and CONTROL ----------------------------------------------------------------

/** The keys in B&O's definition of the LC2 light control: key → [command, command while held]. */
const LIGHT_KEYS = Object.freeze({
  StepUp: ['STEP_UP', 'C_STEP_UP'], StepDown: ['STEP_DW', 'C_STEP_DW'], Wind: ['WIND', 'C_WIND'], Rewind: ['REWIND', 'C_REWIND'],
  Up: ['STEP_UP', 'C_STEP_UP'], Down: ['STEP_DW', 'C_STEP_DW'], Right: ['WIND', 'C_WIND'], Left: ['REWIND', 'C_REWIND'],
  Ok: ['PLAY', null], Play: ['PLAY', null], Stop: ['STOP', null],
  Green: ['CNTL_REWIND', 'CNTL_C_REWIND'], Yellow: ['CNTL_WIND', 'CNTL_C_WIND'], Red: ['CNTL_STEP_DW', 'CNTL_C_STEP_DW'], Blue: ['CNTL_STEP_UP', 'CNTL_C_STEP_UP'],
});

function lightSource(source, link) {
  // LC2: every button and key sends LIGHT followed by the command, both to address LIGHT.
  const light = (command) => [fixed('LIGHT', 'LIGHT', link), fixed('LIGHT', command, link)];
  source.buttons = [
    ...Array.from({ length: 9 }, (_, i) => button(t('Light {n}', { n: i + 1 }), { short: light(`CIFFER_${i + 1}`) })),
    button(t('All on'), { short: light('LIGHT') }),
    button(t('All off'), { short: light('STOP') }),
  ];
  for (const [key, [command, held]] of Object.entries(LIGHT_KEYS)) {
    source.hardKeys[key] = { short: light(command), ...(held ? { hold: [fixed('LIGHT', held, link)] } : {}) };
  }
}

function controlSource(source, link) {
  // None of B&O's product files use the address CONTROL. Modelled on Beo4's
  // CONTROL mode: every key is sent with address CONTROL, without a leading command.
  const control = (command) => fixed('CONTROL', command, link);
  source.buttons = Array.from({ length: 9 }, (_, i) => button(t('Function {n}', { n: i + 1 }), { short: [control(`CIFFER_${i + 1}`)] }));
  for (const [key, [command, held]] of Object.entries(LIGHT_KEYS)) {
    source.hardKeys[key] = { short: [control(command)], ...(held ? { hold: [control(held)] } : {}) };
  }
}

// --- Building ------------------------------------------------------------------------

/**
 * Build a B&O source.
 *
 * @param {Object} input
 * @param {string} input.kind                 id from BO_KINDS, e.g. 'TV', 'CD', 'LIGHT'
 * @param {string} [input.name]               the source's name (default: B&O's name for the source)
 * @param {boolean} [input.link=false]        link room: the codes are sent in the "L_" variant
 * @param {('auto'|'video'|'audio')} [input.receiver='auto']  which product receives
 * @param {string[]} [input.items]            on-screen buttons (ids from boItems); default: the preselected ones
 * @returns {import('../design/model.js').Source}
 */
export function buildBoSource({ kind: kindId, name, link = false, receiver = 'auto', items } = {}) {
  const kind = boKind(kindId);
  if (!BO_RECEIVERS.some((r) => r.value === receiver)) throw new Error(t('Unknown receiver "{receiver}".', { receiver }));
  const source = createSource(String(name ?? '').trim() || kind.name, kind.type);
  const isLink = Boolean(link);

  if (kind.id === 'LIGHT') lightSource(source, isLink);
  else if (kind.id === 'CONTROL') controlSource(source, isLink);
  else {
    const product = productAddress(kind, receiver);
    source.select = [fixed(boAddress(kind.id, receiver), kind.command, isLink)];
    const offered = boItems(kind.id);
    const chosen = Array.isArray(items) ? offered.filter((item) => items.includes(item.id)) : offered.filter((item) => item.selected);
    const unknown = Array.isArray(items) ? items.filter((id) => !offered.some((item) => item.id === id)) : [];
    if (unknown.length) throw new Error(t('The source {kind} has no button "{id}".', { kind: kind.name, id: unknown[0] }));
    source.buttons = chosen.map((item) => ITEMS[item.id].make({ kind, link: isLink, product }));
  }
  source.devices = [{
    id: newId('d'),
    label: `B&O ${kind.name}${isLink ? ` (${t('link room')})` : ''}`,
    ref: { provider: 'beo', kind: kind.id, link: isLink, receiver: kind.type === 'other' ? null : receiver },
  }];
  return source;
}

// --- Product families --------------------------------------------------------------------
//
// [name, type, preselected sources, other sources]. Type: 'v' = TV (stProductType
// video), 'a' = music system (audio); 'n' after the type = the product uses the new
// code format (stBoCommandType="beo5") and cannot be chosen. Generated mechanically
// from the product files; see point 5 at the top.
const PRODUCT_TABLE = [
  ['BeoVision 1', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 3', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 4', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 5', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 6', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 7', 'v', 'TV DVD', 'DTV V.MEM PC CAMERA V.AUX'],
  ['BeoVision 8', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 9', 'v', 'TV V.MEM', 'DTV DVD PC CAMERA'],
  ['BeoVision 10', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA'],
  ['BeoVision 10 PUC', 'v', 'CAMERA', 'DTV V.MEM DVD PC'],
  ['BeoVision 11', 'vn', '', 'TV DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision 12', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoVision Avant', 'vn', '', 'TV DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoPlay V1', 'vn', '', 'TV DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoSystem 1', 'v', '', 'TV DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoSystem 2', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoSystem 3', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoSystem 4', 'vn', '', 'TV DTV V.MEM DVD PC CAMERA V.AUX'],
  ['BeoCenter 1', 'v', 'TV DVD RADIO', 'DTV V.MEM PC CAMERA V.AUX'],
  ['BeoCenter 6', 'v', 'TV RADIO', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['Avant', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['Avant 32 DVD', 'v', 'TV DVD', 'DTV V.MEM PC CAMERA V.AUX'],
  ['MX4200', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['MX8000', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['L-LS-LE-LX', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['Video 1', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['Video 2', 'v', 'TV', 'DTV V.MEM DVD PC CAMERA V.AUX'],
  ['Video 3', 'v', 'TV', 'DTV V.MEM DVD PC V.AUX'],
  ['BeoSound 1', 'a', 'RADIO CD', 'A.AUX'],
  ['BeoSound 4', 'a', 'RADIO CD A.MEM', ''],
  ['BeoSound 5', 'a', 'N.MUSIC N.RADIO A.AUX', ''],
  ['BeoSound 5 Encore', 'a', 'RADIO CD A.MEM N.MUSIC A.AUX', ''],
  ['BeoSound 3000', 'a', 'RADIO CD', ''],
  ['BeoSound 3200', 'a', 'RADIO CD A.MEM', ''],
  ['BeoSound 9000', 'a', 'RADIO CD', ''],
  ['BeoCenter 2', 'a', 'DVD RADIO CD', ''],
  ['BeoCenter 2 Audio', 'a', 'RADIO CD', ''],
  ['BeoCenter 9500', 'a', 'RADIO CD A.MEM', ''],
  ['BeoLit 12', 'a', 'CD A.MEM A.AUX', 'RADIO N.MUSIC'],
  ['BeoPlay A8', 'a', 'CD A.MEM A.AUX', ''],
  ['BeoPlay A9', 'a', 'CD A.MEM A.AUX', ''],
  ['Playmaker', 'a', 'A.MEM A.AUX', ''],
  ['Audio 1', 'a', 'RADIO CD A.MEM N.RADIO', ''],
];

const words = (text) => (text ? text.split(' ') : []);

/**
 * B&O product families with the sources B&O's definitions give them.
 * `receiver` is what a product of that type receives when on its own (Option 1).
 * @type {ReadonlyArray<{name:string, type:('video'|'audio'), receiver:('video'|'audio'),
 *   supported:boolean, shown:string[], hidden:string[]}>}
 */
export const BO_PRODUCTS = Object.freeze(PRODUCT_TABLE.map(([name, flags, shown, hidden]) => Object.freeze({
  name,
  type: flags[0] === 'v' ? 'video' : 'audio',
  receiver: flags[0] === 'v' ? 'video' : 'audio',
  supported: !flags.includes('n'),
  shown: Object.freeze(words(shown)),
  hidden: Object.freeze(words(hidden)),
})));

/** @returns {typeof BO_PRODUCTS[number]|null} */
export function boProduct(name) {
  return BO_PRODUCTS.find((p) => p.name === name) ?? null;
}

/**
 * Build the sources for a product.
 * @param {Object} input
 * @param {string} input.product             name from BO_PRODUCTS
 * @param {string[]} [input.kinds]           source kinds (default: the product's preselected ones)
 * @param {boolean} [input.link=false]
 * @param {('auto'|'video'|'audio')} [input.receiver]  default: the product's own type
 * @returns {import('../design/model.js').Source[]}
 */
export function buildBoProductSources({ product: productName, kinds, link = false, receiver } = {}) {
  const product = boProduct(productName);
  if (!product) throw new Error(t('Unknown B&O product "{name}".', { name: productName }));
  if (!product.supported) throw new Error(t('{name} uses a newer code format (F17/F20) that the design cannot express yet.', { name: product.name }));
  const all = [...product.shown, ...product.hidden];
  const chosen = Array.isArray(kinds) ? all.filter((id) => kinds.includes(id)) : product.shown.slice();
  return chosen.map((kind) => {
    const source = buildBoSource({ kind, link, receiver: receiver ?? product.receiver });
    source.devices[0].label = `${product.name}: ${source.devices[0].label.replace(/^B&O /, '')}`;
    source.devices[0].ref.product = product.name;
    return source;
  });
}
