// From a device's function list (from an IR database) to keys and buttons on
// Beo5: recognising function names, proposing key assignments and building
// a source. Pure logic without DOM, so it can be tested in Node.
//
// The names in the databases are messy ("CURSOR UP", "Up", "KEY_UP", "VOLUME +",
// "Vol_dn", "CH-", ">>|", "GELB"). classifyFunction() normalises them and looks
// them up in a table of synonyms.
//
// DIGITS: Beo5 has no physical digit keys. The screen key "Cifre" (Digits) opens
// the remote's own digit page (fixed entries in the base configuration), which
// sends the B&O commands CIFFER_0-9 to the active source's B&O address. That
// page cannot be changed from a design (the model has no digit keys), and a
// source without a B&O address gets nothing out of it. A device's digits are therefore
// placed as screen buttons on a page of their own, laid out as a keypad.

import { GRID, HARD_KEYS, createButton, createSource, newId } from '../design/model.js';
import { t, tc } from '../i18n.js';

// --- Synonyms ------------------------------------------------------------------------
//
// The key is the recognised function; the values are names without spaces and symbols,
// in upper case. The order is a ranking: if two of the device's functions
// mean the same thing, the one whose name comes first wins. The lists include
// Danish, German and French names (HØJRE, RECHTS, ROUGE ...) because the databases do.

const SYNONYMS = {
  up: ['UP', 'UPARROW', 'OP', 'PILOP', 'HOCH', 'UPP', 'OBEN'],
  down: ['DOWN', 'DN', 'DOWNARROW', 'NED', 'PILNED', 'RUNTER', 'UNTEN', 'DWN'],
  left: ['LEFT', 'LEFTARROW', 'VENSTRE', 'LINKS', 'LFT'],
  right: ['RIGHT', 'RIGHTARROW', 'HØJRE', 'HOJRE', 'RECHTS', 'RGT'],
  ok: ['OK', 'SELECT', 'OKSELECT', 'SELECTOK', 'ENTER', 'ENTERSELECT', 'OKENTER', 'ENTEROK', 'SEL', 'CENTER', 'CENTRE', 'CONFIRM', 'VÆLG', 'GO'],
  play: ['PLAY', 'PLAYFWD', 'PLAYFORWARD', 'AFSPIL'],
  playpause: ['PLAYPAUSE', 'PAUSEPLAY', 'PLAYPAUSETOGGLE'],
  pause: ['PAUSE', 'PAUSESTILL', 'STILL', 'STILLPAUSE'],
  stop: ['STOP', 'STOPP'],
  forward: ['FF', 'FFWD', 'FWD', 'FASTFORWARD', 'FORWARD', 'FASTFWD', 'FFORWARD', 'SCANFWD', 'SCANFORWARD', 'SCANPLUS', 'SEARCHFWD', 'SEARCHFORWARD', 'FFRIGHT', 'CUE', 'SPOLFREM', 'VORLAUF'],
  rewind: ['REW', 'RW', 'RWD', 'REWIND', 'FASTREWIND', 'FREWIND', 'FASTBACKWARD', 'FASTREVERSE', 'SCANREW', 'SCANBACK', 'SCANMINUS', 'SCANREVERSE', 'SEARCHREW', 'SEARCHBACK', 'SEARCHBACKWARD', 'SEARCHREVERSE', 'FFLEFT', 'REVIEW', 'SPOLTILBAGE', 'RÜCKLAUF'],
  next: ['NEXT', 'NEXTTRACK', 'SKIPFWD', 'SKIPFORWARD', 'SKIPPLUS', 'SKIPNEXT', 'SKIP', 'TRACKFWD', 'TRACKFORWARD', 'TRACKPLUS', 'TRACKNEXT', 'TRACKUP', 'NEXTCHAPTER', 'CHAPTERNEXT', 'CHAPTERPLUS', 'CHAPTERUP', 'SKIPUP', 'NÆSTE'],
  prev: ['PREV', 'PREVIOUS', 'PREVTRACK', 'PREVIOUSTRACK', 'SKIPREW', 'SKIPBACK', 'SKIPBACKWARD', 'SKIPMINUS', 'SKIPPREV', 'SKIPPREVIOUS', 'TRACKREW', 'TRACKBACK', 'TRACKMINUS', 'TRACKPREV', 'TRACKDOWN', 'PREVCHAPTER', 'PREVIOUSCHAPTER', 'CHAPTERPREV', 'CHAPTERMINUS', 'CHAPTERDOWN', 'SKIPDOWN', 'FORRIGE'],
  chup: ['CHANNELUP', 'CHUP', 'CHPLUS', 'CHANNELPLUS', 'CHNEXT', 'CHANNELNEXT', 'NEXTCHANNEL', 'NEXTCH', 'PPLUS', 'PUP', 'PRPLUS', 'PRUP', 'PROGPLUS', 'PROGUP', 'PROGRAMPLUS', 'PROGRAMUP', 'PROGRAMMEUP', 'PROGRAMMEPLUS', 'KANALOP', 'KANALPLUS', 'PRESETPLUS', 'PRESETUP'],
  chdown: ['CHANNELDOWN', 'CHDOWN', 'CHDN', 'CHMINUS', 'CHANNELMINUS', 'CHANNELDN', 'CHPREV', 'CHANNELPREV', 'CHANNELPREVIOUS', 'PMINUS', 'PDOWN', 'PRMINUS', 'PRDOWN', 'PROGMINUS', 'PROGDOWN', 'PROGRAMMINUS', 'PROGRAMDOWN', 'PROGRAMMEDOWN', 'PROGRAMMEMINUS', 'KANALNED', 'KANALMINUS', 'PRESETMINUS', 'PRESETDOWN'],
  volup: ['VOLUMEUP', 'VOLUP', 'VOLPLUS', 'VOLUMEPLUS', 'VOLINC', 'VOLUMEINC', 'MASTERVOLUMEUP', 'MASTERVOLUP', 'MASTERVOLUMEPLUS', 'MASTERVOLPLUS', 'MAINVOLUMEUP', 'LYDOP', 'LAUTER'],
  voldown: ['VOLUMEDOWN', 'VOLDOWN', 'VOLDN', 'VOLUMEDN', 'VOLMINUS', 'VOLUMEMINUS', 'VOLDEC', 'VOLUMEDEC', 'MASTERVOLUMEDOWN', 'MASTERVOLDOWN', 'MASTERVOLUMEMINUS', 'MASTERVOLMINUS', 'MAINVOLUMEDOWN', 'LYDNED', 'LEISER'],
  mute: ['MUTE', 'MUTING', 'AUDIOMUTE', 'VOLUMEMUTE', 'VOLMUTE', 'MUTEUNMUTE', 'LYDLØS', 'STUMM'],
  red: ['RED', 'ROT', 'RØD', 'ROD', 'ROUGE'],
  green: ['GREEN', 'GRÜN', 'GRUN', 'GRUEN', 'GRØN', 'GRON', 'VERT'],
  yellow: ['YELLOW', 'GELB', 'GUL', 'JAUNE'],
  blue: ['BLUE', 'BLAU', 'BLÅ', 'BLA', 'BLEU'],
  back: ['BACK', 'GOBACK', 'TILBAGE', 'ZURÜCK', 'ZURUCK', 'BACKRETURN', 'RETURNBACK'],
  return: ['RETURN', 'RET', 'RTN'],
  exit: ['EXIT', 'QUIT', 'ESC', 'ESCAPE', 'AFSLUT', 'BACKEXIT', 'RETURNEXIT', 'EXITCANCEL'],
  power: ['POWER', 'PWR', 'POWERONOFF', 'ONOFF', 'STANDBY', 'STANDBYON', 'ONSTANDBY', 'POWERSTANDBY', 'TÆNDSLUK', 'EINAUS'],
  poweron: ['POWERON', 'PWRON', 'ON', 'DISCRETEON', 'MAINZONEON', 'SYSTEMON', 'TÆND'],
  poweroff: ['POWEROFF', 'PWROFF', 'OFF', 'DISCRETEOFF', 'MAINZONEOFF', 'SYSTEMOFF', 'SLUK'],
  input: ['INPUT', 'SOURCE', 'INPUTSOURCE', 'SRC', 'INPUTS', 'INPUTSELECT', 'SOURCESELECT', 'TVAV', 'TVVIDEO', 'AV', 'AVINPUT', 'EXTERNALINPUT', 'EXT', 'KILDE'],
  menu: ['MENU', 'MENY', 'MENÜ', 'MAINMENU'],
  home: ['HOME', 'SMARTHUB', 'SMART', 'HOMEMENU', 'HJEM', 'SMARTTV'],
  guide: ['GUIDE', 'EPG', 'TVGUIDE', 'PROGRAMGUIDE', 'PROGRAMMEGUIDE'],
  info: ['INFO', 'INFORMATION', 'INFODISPLAY', 'OSD', 'DISPLAY', 'STATUS'],
  list: ['LIST', 'CHLIST', 'CHANNELLIST', 'KANALLISTE'],
  last: ['LAST', 'LASTCH', 'LASTCHANNEL', 'PREVCH', 'PREVCHANNEL', 'PREVIOUSCHANNEL', 'RECALL', 'JUMP', 'AGAIN', 'PRECH', 'FLASHBACK'],
  favourites: ['FAV', 'FAVORITE', 'FAVORITES', 'FAVOURITE', 'FAVOURITES', 'FAVORITTER'],
  text: ['TEXT', 'TELETEXT', 'TXT', 'TTX', 'TEKSTTV'],
  subtitle: ['SUBTITLE', 'SUBTITLES', 'SUBT', 'SUB', 'CC', 'CLOSEDCAPTION', 'UNDERTEKSTER', 'ADSUBT'],
  audio: ['AUDIO', 'LANGUAGE', 'AUDIOLANGUAGE', 'SAP', 'LYDSPOR'],
  options: ['OPTIONS', 'OPTION', 'OPT', 'OPTPLUS', 'TOOLS'],
  settings: ['SETTINGS', 'SETTING', 'SETUP', 'INDSTILLINGER'],
  search: ['SEARCH', 'SØG', 'FIND'],
  record: ['REC', 'RECORD', 'OPTAG'],
  eject: ['EJECT', 'OPENCLOSE', 'OPEN'],
  topmenu: ['TOPMENU', 'TITLE', 'TITLEMENU', 'DISCMENU', 'TITLEPOPUP'],
  popup: ['POPUP', 'POPUPMENU'],
  numenter: ['NUMENTER', 'NUMBERENTER', 'ENT', 'DIGITENTER'],
  dash: ['DASH', 'DOT', 'MINUSMINUS', 'DIGITS', 'TENPLUS', '10PLUS', 'PLUS10', '100PLUS', 'PLUS100'],
};

const APPS = ['NETFLIX', 'PRIMEVIDEO', 'PRIME', 'AMAZON', 'AMAZONPRIME', 'YOUTUBE', 'DISNEY', 'DISNEYPLUS', 'HULU', 'HBO', 'HBOMAX', 'MAX', 'SPOTIFY', 'VIAPLAY', 'RAKUTEN', 'APPS', 'INTERNET', 'APPLETV', 'PLEX', 'SLING', 'VUDU'];
const INPUT_PATTERN = /^(HDMI|AV|COMPONENT|COMP|COMPOSITE|VIDEO|SCART|EXT|PC|USB|DVI|VGA|RGB|OPTICAL|COAX|COAXIAL|AUX|ANALOG|DIGITAL|PHONO|TUNER|CD|DVD|BD|BLURAY|SAT|CBL|CABLE|GAME|TV|DTV|ATV|RADIO|FM|AM|DAB|BLUETOOTH|BT|NET|NETWORK|TAPE|VCR|MD|LINE)(IN)?[0-9]{0,2}$/;

const LOOKUP = new Map();
for (const [id, names] of Object.entries(SYNONYMS)) {
  names.forEach((name, rank) => {
    if (!LOOKUP.has(name)) LOOKUP.set(name, { id, rank });
  });
}

/** Words that only tell where on the remote the key sits, or that it toggles on/off. */
const NOISE_BEFORE = new Set(['CURSOR', 'NAV', 'NAVIGATE', 'NAVIGATION', 'ARROW', 'DPAD', 'KEY', 'BTN', 'BUTTON', 'TR', 'TRANSPORT', 'COLOR', 'COLOUR', 'MENU']);
const NOISE_AFTER = new Set(['KEY', 'BTN', 'BUTTON', 'TOGGLE', 'ARROW', 'ONOFF']);

/** The name as upper-case words; "+", "-" and arrow symbols are spelled out. */
export function nameTokens(name) {
  let s = String(name ?? '').trim();
  if (s === '>') return ['PLAY'];
  if (/^-\s*\/\s*--$|^--$/.test(s)) return ['DASH'];
  s = s.replace(/([a-zæøåäöü])([A-ZÆØÅÄÖÜ])/g, '$1 $2').toUpperCase();
  s = s.replace(/^(KEY|BTN)_/, '');
  s = s
    .replace(/\|<<|\|◀◀|⏮/g, ' PREVTRACK ')
    .replace(/>>\||▶▶\||⏭/g, ' NEXTTRACK ')
    .replace(/>\s*\/?\s*\|\||▶\s*\/?\s*⏸|⏯/g, ' PLAYPAUSE ')
    .replace(/<<|◀◀|⏪/g, ' REW ')
    .replace(/>>|▶▶|⏩/g, ' FWD ')
    .replace(/\|\||⏸/g, ' PAUSE ')
    .replace(/[▲↑]/g, ' UP ')
    .replace(/[▼↓]/g, ' DOWN ')
    .replace(/[◀←]/g, ' LEFT ')
    .replace(/[→]/g, ' RIGHT ')
    .replace(/▶/g, ' PLAY ')
    .replace(/[■⏹]/g, ' STOP ')
    .replace(/ON\s*\/\s*OFF/g, ' ONOFF ')
    .replace(/\+/g, ' PLUS ')
    // A minus on its own or at the end of a word means "down"; inside a word it is a hyphen.
    .replace(/(^|[\s_])-+(?=$|[\s_])/g, '$1 MINUS ')
    .replace(/([A-Z0-9ÆØÅÄÖÜ])-+(?=$|[\s_)])/g, '$1 MINUS ')
    .replace(/[^A-Z0-9ÆØÅÄÖÜ]+/g, ' ')
    .trim();
  return s ? s.split(' ') : [];
}

function lookupTokens(tokens) {
  if (!tokens.length) return null;
  const tryList = (list) => {
    const key = list.join('');
    const hit = LOOKUP.get(key);
    if (hit) return hit;
    let m = /^(?:DIGIT|NUM|NUMBER|CIFFER|NUMERIC)?([0-9])$/.exec(key);
    if (m) return { id: `digit:${m[1]}`, rank: 0 };
    if (APPS.includes(key)) return { id: `app:${key}`, rank: 0 };
    m = /^(?:INPUT|SOURCE|SELECT)?(.+)$/.exec(key);
    if (INPUT_PATTERN.test(key) || (m && /^(INPUT|SOURCE)/.test(key) && key.length > 6 && list.length <= 4 && !/MODE|LEVEL|SELECT$/.test(key))) {
      return { id: `in:${key.replace(/^(INPUT|SOURCE)/, '')}`, rank: INPUT_PATTERN.test(key) ? 0 : 1 };
    }
    return null;
  };
  let hit = tryList(tokens);
  if (hit) return hit;
  // Strip words like CURSOR, KEY and TOGGLE at the ends, and try again.
  let list = tokens.slice();
  let changed = false;
  while (list.length > 1 && NOISE_BEFORE.has(list[0])) {
    const colour = list[0] === 'COLOR' || list[0] === 'COLOUR';
    list.shift();
    if (colour && list.length > 1 && /^\d+$/.test(list[0])) list.shift();
    changed = true;
  }
  while (list.length > 1 && NOISE_AFTER.has(list[list.length - 1])) {
    list.pop();
    changed = true;
  }
  if (changed) {
    hit = tryList(list);
    // A leading "MENU" is only noise for arrows and OK ("MENU UP"), not for e.g. "MENU EXIT".
    if (hit && tokens[0] === 'MENU' && !['up', 'down', 'left', 'right', 'ok'].includes(hit.id)) return null;
    if (hit && hit.id.startsWith('digit:')) return null;
    if (hit) return { id: hit.id, rank: hit.rank + 0.5 };
  }
  return null;
}

/**
 * Recognise a function name.
 * @param {string} name
 * @returns {{id: string, rank: number}|null}  id is e.g. 'up', 'volup', 'digit:7', 'in:HDMI1', 'app:NETFLIX'
 */
export function classifyFunction(name) {
  const raw = String(name ?? '');
  const whole = lookupTokens(nameTokens(raw));
  if (whole) return whole;
  // "UP (+)" → "UP"; "A (RED)" → "RED"; "INFO / OSD" and "RED - A" → the first part.
  const inner = [];
  const outer = raw.replace(/\(([^)]*)\)/g, (_, text) => {
    inner.push(text);
    return ' ';
  });
  const firstPart = (text) => text.split(/\/|\s-\s+(?=\S)/)[0];
  const candidates = [];
  if (inner.length) candidates.push(outer);
  if (firstPart(outer) !== raw) candidates.push(firstPart(outer));
  candidates.push(...inner);
  for (const [i, text] of candidates.entries()) {
    const hit = lookupTokens(nameTokens(text));
    if (hit && !hit.id.startsWith('in:') && !hit.id.startsWith('digit:')) return { id: hit.id, rank: hit.rank + 1 + i * 0.1 };
  }
  return null;
}

// --- Texts ---------------------------------------------------------------------------

const LABELS = {
  up: t('Up'), down: t('Down'), left: t('Left'), right: t('Right'), ok: t('OK'),
  play: t('Play'), playpause: t('Play/pause'), pause: t('Pause'), stop: t('Stop'),
  forward: t('Fast forward'), rewind: t('Rewind'), next: t('Next'), prev: t('Previous'),
  chup: t('Channel up'), chdown: t('Channel down'), volup: t('Volume up'), voldown: t('Volume down'), mute: t('Mute'),
  red: t('Red'), green: t('Green'), yellow: t('Yellow'), blue: t('Blue'),
  back: t('Back'), return: t('Return'), exit: t('Exit'),
  power: t('Power on/off'), poweron: t('Power on'), poweroff: t('Power off'),
  input: t('Input'), menu: t('Menu'), home: t('Home'), guide: t('Guide'), info: t('Info'),
  list: t('Channel list'), last: t('Previous channel'), favourites: t('Favourites'), text: t('Teletext'),
  subtitle: t('Subtitles'), audio: t('Audio track'), options: tc('function', 'Options'), settings: t('Settings'),
  search: t('Search'), record: t('Record'), eject: t('Open/close'), topmenu: t('Top menu'), popup: t('Pop-up menu'),
  numenter: t('Enter'), dash: '-/--',
};

/** What a recognised function is called in the UI language, e.g. for the review. */
export function functionLabel(id) {
  if (!id) return '';
  if (id.startsWith('digit:')) return t('Digit {n}', { n: id.slice(6) });
  return LABELS[id] ?? '';
}

/** A tidy button label from the database's function name. */
export function prettyName(name) {
  let text = String(name ?? '').replace(/^(KEY|BTN)_/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (text && text === text.toUpperCase() && /[A-ZÆØÅ]{3}/.test(text)) {
    text = text.toLowerCase().replace(/(^|[\s/(-])([a-zæøå])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Hdmi|Tv|Dvd|Cd|Usb|Pc|Av|Epg|Vcr|Dts|Thx|Dsp|Fm|Am|Sat|Bd|Pip|Osd)(?=\d|\b)/g, (w) => w.toUpperCase());
  }
  return text.slice(0, 24) || t('Button');
}

function buttonLabel(item) {
  const id = item.id;
  if (id && LABELS[id]) return LABELS[id];
  return prettyName(item.name);
}

/** "Samsung – UE series"; the brand is not repeated if the model name already starts with it. */
export function deviceName(entry, separator = ' – ') {
  const brand = String(entry?.brand ?? '').trim();
  const label = String(entry?.label ?? '').trim();
  if (!brand || label.toLowerCase().startsWith(brand.toLowerCase())) return label || brand || t('(no name)');
  return label ? `${brand}${separator}${label}` : brand;
}

/** Short name for the source and for the codes' text: "Samsung TV". */
export function shortDeviceName(entry) {
  const brand = String(entry?.brand ?? '').trim();
  const category = String(entry?.category ?? '').replace(/^Unknown[_ ]?/i, '').replace(/^(?:konverteret fra|converted from) .*/, '').replace(/s$/, '').trim();
  const text = [brand, category && !/^\d/.test(category) ? category.replace(/_/g, ' ') : ''].filter(Boolean).join(' ');
  return (text || deviceName(entry)).slice(0, 40);
}

/** A function's code, ready to put in the design (a copy with text and origin). */
export function functionCode(fn, entry) {
  const code = structuredClone(fn.code);
  const brand = String(entry?.brand || '').trim();
  if (!code.label || code.label === fn.name) code.label = `${brand || entry?.label || ''}: ${fn.name}`.replace(/^: /, '');
  code.origin = {
    db: entry?.provider || 'ir-database',
    label: `${deviceName(entry, ' ')} / ${fn.name}`,
    ...(code.origin || {}),
    ...(fn.protocolLabel ? { protocol: fn.protocolLabel } : {}),
    ...(typeof fn.exact === 'boolean' ? { exact: fn.exact } : {}),
  };
  return code;
}

/** Guess the source type from the device's name. */
export function guessKind(entry) {
  const text = `${entry?.category ?? ''} ${entry?.label ?? ''}`.toLowerCase();
  if (/receiver|amplif|forstærker|audio|soundbar|speaker|cd|radio|tuner|hi-?fi|stereo/.test(text) && !/tv|video|blu|dvd/.test(text.replace(/audio[ _]and[ _]video/g, ''))) return 'audio';
  return 'video';
}

// --- Proposed assignment ---------------------------------------------------------------

/** Keys that, as in B&O's base configuration, also send while held down. */
export const REPEATING_KEYS = Object.freeze(['Up', 'Down', 'Left', 'Right', 'StepUp', 'StepDown', 'Wind', 'Rewind', 'WheelRight', 'WheelLeft']);

/** The keys in groups, as they are distributed across devices in an activity. */
export const KEY_GROUPS = Object.freeze({
  volume: ['WheelRight', 'WheelLeft', 'WheelRightFast', 'WheelLeftFast'],
  navigation: ['Up', 'Down', 'Left', 'Right', 'Ok', 'Back', 'Red', 'Green', 'Yellow', 'Blue', 'Play', 'Stop', 'Wind', 'Rewind'],
  channels: ['StepUp', 'StepDown'],
});

/** Which recognised functions a key should preferably get, in order of priority. */
const KEY_WANTS = {
  Up: ['up'], Down: ['down'], Left: ['left'], Right: ['right'], Ok: ['ok'],
  Play: ['play', 'playpause', 'pause'],
  Stop: ['stop', 'pause'],
  Back: ['back', 'return', 'exit'],
  Red: ['red'], Green: ['green'], Yellow: ['yellow'], Blue: ['blue'],
  WheelRight: ['volup'], WheelLeft: ['voldown'], WheelRightFast: ['volup'], WheelLeftFast: ['mute'],
  StandBy: ['poweroff', 'power'],
};

/** The order of screen buttons: the most used first. */
const BUTTON_ORDER = ['power', 'poweron', 'poweroff', 'input', 'menu', 'home', 'guide', 'info', 'back', 'return', 'exit', 'ok', 'playpause', 'play', 'pause', 'stop', 'record', 'prev', 'next', 'rewind', 'forward', 'chup', 'chdown', 'list', 'last', 'favourites', 'text', 'subtitle', 'audio', 'options', 'settings', 'search', 'volup', 'voldown', 'mute', 'red', 'green', 'yellow', 'blue', 'up', 'down', 'left', 'right', 'topmenu', 'popup', 'eject'];

/** Fewer digits than this do not make a keypad. */
const MIN_DIGITS = 8;

/** This many screen buttons are included by default (the rest can be added in the review). */
export const DEFAULT_BUTTON_LIMIT = GRID.rows * GRID.columns * 3;

function buttonOrder(item) {
  if (!item.id) return 500;
  const at = BUTTON_ORDER.indexOf(item.id);
  if (at >= 0) return at;
  if (item.id.startsWith('app:')) return 100;
  if (item.id.startsWith('in:')) return 110 + item.rank;
  return 200;
}

const codeKey = (code) => {
  if (!code) return null;
  const { label, origin, ...rest } = code;
  return JSON.stringify(rest);
};

/**
 * @typedef {Object} MappingItem
 * @property {number} index      position in the function list
 * @property {string} name       the database's name
 * @property {string|null} id    recognised function, or null
 * @property {number} rank
 * @property {number} group      functions with exactly the same code share a group number
 * @property {number|null} duplicateOf  the function in the group that is shown as a button (null for that one itself)
 * @property {string} label      proposed button label
 * @property {number} order      position in the order of screen buttons (lowest first)
 *
 * @typedef {Object} Mapping
 * @property {MappingItem[]} items
 * @property {Object.<string, number|null>} keys   key name → function index
 * @property {number|null} select                  function sent when the source is selected (discrete power on)
 * @property {Object.<string, number>} digits      '0'-'9' → function index
 * @property {number[]} digitExtras                at most two functions for the empty slots in the digit rows
 * @property {number[]} buttons                    screen buttons in proposed order (all other functions)
 * @property {number} duplicates                   number of duplicates left out
 * @property {number} recognised                   number of distinct codes whose name was recognised
 */

/**
 * Propose how a device's functions are distributed across keys, digits and screen buttons.
 * @param {{name:string, code:object}[]} functions
 * @returns {Mapping}
 */
export function proposeMapping(functions) {
  // The databases often have the same code under several names ("RIGHT", "FF" and "SKIP >>"
  // on an Apple remote). Functions with identical codes are collected in a group, so
  // the code becomes only one button but can still be found under each of the names.
  const groupOf = new Map(); // code → group number
  const items = [];
  (functions || []).forEach((fn, index) => {
    const hit = classifyFunction(fn.name);
    const key = codeKey(fn.code) ?? `#${index}`;
    if (!groupOf.has(key)) groupOf.set(key, groupOf.size);
    const item = { index, name: String(fn.name ?? ''), id: hit?.id ?? null, rank: hit?.rank ?? 99, group: groupOf.get(key), duplicateOf: null, label: '' };
    item.label = buttonLabel(item);
    item.order = buttonOrder(item);
    items.push(item);
  });

  const byId = new Map();
  for (const item of items) {
    if (!item.id) continue;
    const best = byId.get(item.id);
    if (!best || item.rank < best.rank) byId.set(item.id, item);
  }
  const find = (id) => byId.get(id)?.index ?? null;
  const has = (id) => byId.has(id);

  const keys = Object.fromEntries(HARD_KEYS.map((k) => [k.name, null]));
  const used = new Set();
  const assign = (key, index) => {
    if (index === null || index === undefined) return;
    keys[key] = index;
    used.add(items[index].group);
  };
  for (const [key, wants] of Object.entries(KEY_WANTS)) {
    assign(key, wants.map(find).find((index) => index !== null));
  }
  // If the device has separate play, pause and stop, Stop becomes stop and pause a button.
  // The wind keys: winding if the device has it; otherwise next/previous.
  const wind = has('forward') || has('rewind') ? ['forward', 'rewind'] : ['next', 'prev'];
  assign('Wind', find(wind[0]));
  assign('Rewind', find(wind[1]));
  // Step up/down: channels if the device has them; otherwise next/previous if they are free.
  const step = has('chup') || has('chdown') ? ['chup', 'chdown'] : wind[0] === 'forward' ? ['next', 'prev'] : [null, null];
  assign('StepUp', step[0] ? find(step[0]) : null);
  assign('StepDown', step[1] ? find(step[1]) : null);

  const select = find('poweron');
  if (select !== null) used.add(items[select].group);

  // Digits: only as a keypad when the device has (almost) all ten; otherwise they are ordinary buttons.
  const digits = {};
  for (let d = 0; d <= 9; d += 1) {
    const index = find(`digit:${d}`);
    if (index !== null) digits[String(d)] = index;
  }
  if (Object.keys(digits).length < MIN_DIGITS) for (const d of Object.keys(digits)) delete digits[d];
  for (const index of Object.values(digits)) used.add(items[index].group);
  const digitExtras = Object.keys(digits).length ? ['dash', 'numenter'].map(find).filter((index) => index !== null) : [];
  for (const index of digitExtras) used.add(items[index].group);

  // Each group is shown under whichever of its names comes first in the order.
  const leaders = new Map();
  for (const item of items) {
    const leader = leaders.get(item.group);
    if (!leader || item.order < leader.order) leaders.set(item.group, item);
  }
  for (const item of items) {
    const leader = leaders.get(item.group);
    if (leader !== item) item.duplicateOf = leader.index;
  }
  const live = [...leaders.values()];
  // Screen buttons: everything not on a key or in the digit rows. Power on/off
  // (the toggle code) is always included, even when it is also on the standby key.
  const buttons = live
    .filter((item) => !used.has(item.group) || item.id === 'power')
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map((item) => item.index);
  const recognisedGroups = new Set(items.filter((item) => item.id).map((item) => item.group));

  return {
    items,
    keys,
    select,
    digits,
    digitExtras,
    buttons,
    duplicates: items.length - live.length,
    recognised: recognisedGroups.size,
  };
}

// --- Building the source ---------------------------------------------------------------------

/** The events for a key: short press, and for arrows, step, wind and wheel also "held down". */
export function keyEvents(codes, keyName, repeat = true) {
  const list = Array.isArray(codes) ? codes : [codes];
  const events = { short: list.map((c) => structuredClone(c)) };
  if (repeat && REPEATING_KEYS.includes(keyName)) events.hold = list.map((c) => structuredClone(c));
  return events;
}

export const DIGIT_PLACEMENTS = Object.freeze([
  { value: 'first', label: t('On the first page (the other buttons follow)') },
  { value: 'last', label: t('On a page of their own after the other buttons') },
  { value: 'submenu', label: t('In a submenu called "Digits"') },
  { value: 'none', label: t('Leave the digits out') },
]);

/** The digits' positions as on a keypad: 1 2 3 / 4 5 6 / 7 8 9 / · 0 · */
const KEYPAD = Object.freeze({
  1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 1], 5: [2, 2], 6: [2, 3], 7: [3, 1], 8: [3, 2], 9: [3, 3], 0: [4, 2],
});
const KEYPAD_EXTRA = Object.freeze([[4, 1], [4, 3]]);

/**
 * The digit buttons with fixed positions on page `page`.
 * @param {(index:number) => object} codeOf  function index → code
 */
export function keypadButtons(digits, digitExtras, labelOf, codeOf, page) {
  const out = [];
  const make = (label, index, [row, column]) => {
    const button = createButton(label);
    button.events = { short: [codeOf(index)] };
    button.position = { page, row, column };
    out.push(button);
  };
  for (const d of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
    if (digits[d] !== undefined && digits[d] !== null) make(d, digits[d], KEYPAD[d]);
  }
  (digitExtras || []).slice(0, 2).forEach((index, i) => make(labelOf(index), index, KEYPAD_EXTRA[i]));
  return out;
}

/**
 * Build a source from a device and an (optionally edited) assignment.
 *
 * @param {Object} input
 * @param {string} input.name
 * @param {'video'|'audio'|'other'} input.kind
 * @param {object} input.entry              hit from searchIrDevices()
 * @param {{name:string, code:object}[]} input.functions
 * @param {Object} input.mapping
 * @param {Object.<string, number|null>} input.mapping.keys
 * @param {number[]} [input.mapping.select]        functions sent when the source is selected
 * @param {Object.<string, number>} [input.mapping.digits]
 * @param {number[]} [input.mapping.digitExtras]
 * @param {{index:number, label:string}[]} input.mapping.buttons   in the order they should appear
 * @param {Object} [input.options]
 * @param {boolean} [input.options.repeat=true]
 * @param {('first'|'last'|'submenu'|'none')} [input.options.digits='first']
 * @returns {import('../design/model.js').Source}
 */
export function buildDeviceSource({ name, kind, entry, functions, mapping, options = {} }) {
  const repeat = options.repeat !== false;
  const placement = options.digits ?? 'first';
  const codeOf = (index) => functionCode(functions[index], entry);
  const source = createSource(name || shortDeviceName(entry), kind || guessKind(entry));

  for (const key of HARD_KEYS) {
    const index = mapping.keys?.[key.name];
    if (index === null || index === undefined || !functions[index]?.code) continue;
    source.hardKeys[key.name] = keyEvents(codeOf(index), key.name, repeat);
  }
  source.select = (mapping.select || []).filter((index) => functions[index]?.code).map(codeOf);

  const plain = (mapping.buttons || []).filter((b) => functions[b.index]?.code).map((b) => {
    const button = createButton(String(b.label || prettyName(functions[b.index].name)).slice(0, 40));
    button.events = { short: [codeOf(b.index)] };
    return button;
  });
  const digits = mapping.digits || {};
  const hasDigits = placement !== 'none' && Object.values(digits).some((index) => index !== null && index !== undefined);
  const labelOf = (index) => LABELS[classifyFunction(functions[index].name)?.id] ?? prettyName(functions[index].name);
  if (!hasDigits) {
    source.buttons = plain;
  } else if (placement === 'submenu') {
    const parent = createButton(t('Digits'));
    parent.children = keypadButtons(digits, mapping.digitExtras, labelOf, codeOf, 1);
    source.buttons = [parent, ...plain];
  } else {
    const perPage = GRID.rows * GRID.columns;
    const page = placement === 'last' ? Math.ceil(plain.length / perPage) + 1 : 1;
    source.buttons = [...keypadButtons(digits, mapping.digitExtras, labelOf, codeOf, page), ...plain];
  }

  source.devices = [{ id: newId('d'), label: deviceName(entry, ' '), ref: entry?.ref ?? null }];
  return source;
}

/** The assignment from proposeMapping() in the form buildDeviceSource() accepts. */
export function mappingToInput(mapping, limit = DEFAULT_BUTTON_LIMIT) {
  return {
    keys: { ...mapping.keys },
    select: mapping.select === null ? [] : [mapping.select],
    digits: { ...mapping.digits },
    digitExtras: mapping.digitExtras.slice(),
    buttons: mapping.buttons.slice(0, limit).map((index) => ({ index, label: mapping.items[index].label })),
  };
}

/** Counts for the review and for tests: how many keys got a function. */
export function mappingSummary(mapping) {
  const mappedKeys = Object.values(mapping.keys).filter((index) => index !== null).length;
  return {
    functions: mapping.items.length,
    duplicates: mapping.duplicates,
    recognised: mapping.recognised,
    mappedKeys,
    totalKeys: HARD_KEYS.length,
    digits: Object.keys(mapping.digits).length,
    buttons: mapping.buttons.length,
  };
}

/**
 * The functions left for screen buttons once `usedIndexes` are on
 * keys: one per code, the most used first.
 * @param {Mapping} mapping
 * @param {number[]} usedIndexes
 * @returns {number[]}
 */
export function remainingButtons(mapping, usedIndexes) {
  const usedGroups = new Set(usedIndexes.filter((i) => i !== null && i !== undefined).map((i) => mapping.items[i].group));
  return mapping.items
    .filter((item) => item.duplicateOf === null && (!usedGroups.has(item.group) || item.id === 'power'))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map((item) => item.index);
}
