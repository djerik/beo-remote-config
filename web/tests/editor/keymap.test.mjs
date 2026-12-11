import test from 'node:test';
import assert from 'node:assert/strict';

import { GRID, HARD_KEYS } from '../../js/design/model.js';
import { layoutButtons } from '../../js/editor/layout.js';
import {
  REPEATING_KEYS, buildDeviceSource, classifyFunction, guessKind, mappingSummary, mappingToInput, nameTokens, prettyName, proposeMapping, remainingButtons,
} from '../../js/editor/keymap.js';
import { fakeCode, fixture, fixtureDevices, fnName } from './helpers.mjs';

const id = (name) => classifyFunction(name)?.id ?? null;

// Names as they appear in the databases (most are taken from fixtures/devices.json).
const SYNONYMS = {
  up: ['CURSOR UP', 'Up', 'KEY_UP', 'UP', 'UP (+)', 'NAV UP', 'Arrow Up', 'DPAD_UP', 'MENU UP', '▲'],
  down: ['CURSOR DOWN', 'Down', 'KEY_DOWN', 'DOWN (-)', 'Dn'],
  left: ['CURSOR LEFT', 'Left', 'KEY_LEFT', 'LEFT (PREV/REW)'],
  right: ['CURSOR RIGHT', 'Right', 'KEY_RIGHT', 'RIGHT (NEXT/FF)'],
  ok: ['OK', 'Ok', 'KEY_OK', 'ENTER', 'SELECT', 'CURSOR ENTER', 'CURSOR OK', 'ENTER / SELECT', 'SELECT (PLAY/PAUSE)', 'OK/Select'],
  play: ['PLAY', 'Play', 'TR PLAY', '>', 'KEY_PLAY'],
  playpause: ['PLAY/PAUSE', 'PLAY / PAUSE', '>||', 'Play_Pause', 'PlayPause'],
  pause: ['PAUSE', 'Pause', 'TR PAUSE', '||'],
  stop: ['STOP', 'Stop', 'TR STOP', 'KEY_STOP'],
  forward: ['FF', 'FWD', '>>', 'Fastforward', 'FastForward', 'FAST FORWARD', 'SCAN>>', 'SCAN FORWARD', 'SCAN +', 'TR SCAN >>', 'FF_Right'],
  rewind: ['REW', '<<', 'Rewind', 'REWIND', 'SCAN<<', 'SCAN BACK', 'SCAN -', 'TR SCAN <<', 'FF_Left'],
  next: ['SKIP >>', '>>|', 'TRACK >>', 'TRACK FORWARD', 'TRACK +', 'TR SKIP >>', 'Skip', 'NEXT', 'Next'],
  prev: ['SKIP <<', '|<<', 'TRACK <<', 'TRACK BACK', 'TRACK -', 'TR SKIP <<', 'Previous', 'PREV'],
  chup: ['CHANNEL +', 'CH+', 'Ch+', 'Ch_next', 'P+', 'KEY_CHANNELUP', 'CHANNEL UP', 'Channel Up', 'PROG +', 'CH UP'],
  chdown: ['CHANNEL -', 'CH-', 'Ch_prev', 'P-', 'KEY_CHANNELDOWN', 'CHANNEL DOWN', 'Channel Down', 'PROG -', 'CH DN'],
  volup: ['VOLUME +', 'VOL+', 'Vol_up', 'Vol+', 'VOL +', 'VOLUME UP', 'Volume Up', 'KEY_VOLUMEUP', 'MASTER VOLUME UP'],
  voldown: ['VOLUME -', 'VOL-', 'Vol_dn', 'Vol-', 'VOL -', 'VOLUME DOWN', 'Volume Down', 'KEY_VOLUMEDOWN', 'Vol_down'],
  mute: ['MUTE', 'Mute', 'KEY_MUTE', 'MUTING', 'MUTING / MUTE TOGGLE', 'Mute Toggle'],
  red: ['RED', 'Red', 'KEY_RED', 'ROT', 'A (RED)', 'RED - A', 'COLOR 1 RED', 'Rød'],
  green: ['GREEN', 'KEY_GREEN', 'B (GREEN)', 'GREEN - B', 'COLOR 2 GREEN', 'GRÜN', 'Grøn'],
  yellow: ['YELLOW', 'KEY_YELLOW', 'GELB', 'C (YELLOW)', 'COLOR 3 YELLOW', 'Gul'],
  blue: ['BLUE', 'KEY_BLUE', 'BLAU', 'D (BLUE)', 'BLUE - D', 'COLOR 4 BLUE', 'Blå'],
  back: ['BACK', 'Back', 'KEY_BACK'],
  return: ['RETURN', 'Return'],
  exit: ['EXIT', 'Exit', 'KEY_EXIT'],
  power: ['POWER', 'Power', 'KEY_POWER', 'POWER TOGGLE', 'Power On/Off', 'ON/OFF', 'STANDBY'],
  poweron: ['POWER ON', 'Power_On', 'MAIN ZONE ON', 'PowerOn'],
  poweroff: ['POWER OFF', 'Power_Off', 'MAIN ZONE OFF', 'PowerOff'],
  input: ['INPUT SOURCE', 'Input', 'Source', 'SOURCE', 'TV/VIDEO', 'TV/AV', 'INPUT'],
  menu: ['MENU', 'Menu', 'KEY_MENU', 'MENY'],
  home: ['HOME', 'Home', 'SMART HUB'],
  guide: ['GUIDE', 'Guide', 'EPG', 'KEY_EPG'],
  info: ['INFO', 'Info', 'INFO / OSD', 'INFO/DISPLAY', 'DISPLAY'],
  list: ['CH LIST', 'LIST'],
  last: ['LAST', 'KEY_AGAIN', 'PREV CH'],
  text: ['TEXT', 'Teletext'],
  subtitle: ['SUBTITLE', 'SUBTITLE ON/OFF', 'AD/SUBT'],
  options: ['Options', 'Option', 'TOOLS', 'OPT+'],
  settings: ['Settings', 'SETUP', 'Setup'],
  record: ['REC', 'Record'],
  eject: ['OPEN/CLOSE', 'Open/Close', 'EJECT'],
  topmenu: ['TopMenu', 'TITLE', 'DISC MENU', 'TITLE/POPUP'],
  popup: ['PopUpMenu', 'POP UP'],
  numenter: ['NumEnter'],
  'digit:0': ['0', 'KEY_0', 'NUM 0', 'Digit 0'],
  'digit:7': ['7', 'KEY_7', 'Num_7'],
  'in:HDMI1': ['HDMI1', 'HDMI 1', 'Hdmi_1'],
  'in:DVD': ['INPUT DVD', 'DVD'],
  'app:NETFLIX': ['Netflix', 'NETFLIX'],
  'app:PRIMEVIDEO': ['Primevideo', 'Prime Video'],
};

test('synonyms: names from the databases are recognised', () => {
  const wrong = [];
  for (const [expected, names] of Object.entries(SYNONYMS)) {
    for (const name of names) if (id(name) !== expected) wrong.push(`${JSON.stringify(name)} → ${id(name)} (expected ${expected})`);
  }
  assert.deepEqual(wrong, []);
});

test('names that belong to another device or another zone are not recognised as the key', () => {
  // E.g. the TV buttons on a Blu-ray remote and zone 2 on an amplifier.
  const names = ['TV_Power', 'TV_Vol+', 'TV_Vol-', 'TV_INPUT', 'ZONE2 POWER ON', 'ZONE3 VOLUME UP', 'ALL POWER TOGGLE', 'TAPE PLAY', 'TAPE REC/PAUSE',
    'CD SKIP >>', 'DAT DECK STOP', 'FL SPEAKER LEVEL UP', 'CURSOR LEFT UP', 'CURSOR', 'VCR_REC', 'MENU EXIT', '1_CD', 'Enter_+10', 'E-MANUAL', '3D', 'Star', '+', '-', ''];
  for (const name of names) {
    const hit = id(name);
    assert.ok(hit === null || hit.startsWith('in:'), `${JSON.stringify(name)} became ${hit}`);
  }
});

test('nameTokens spells symbols out as words', () => {
  assert.deepEqual(nameTokens('VOLUME +'), ['VOLUME', 'PLUS']);
  assert.deepEqual(nameTokens('CH-'), ['CH', 'MINUS']);
  assert.deepEqual(nameTokens('Vol_dn'), ['VOL', 'DN']);
  assert.deepEqual(nameTokens('KEY_CHANNELUP'), ['CHANNELUP']);
  assert.deepEqual(nameTokens('Blu-Ray'), ['BLU', 'RAY']);
  assert.deepEqual(nameTokens('>>|'), ['NEXTTRACK']);
  assert.deepEqual(nameTokens('PopUpMenu'), ['POP', 'UP', 'MENU']);
  assert.deepEqual(nameTokens('-/--'), ['DASH']);
});

test('ranking: the most precise name wins, and the first part of compound names counts less', () => {
  assert.ok(classifyFunction('OK').rank < classifyFunction('ENTER').rank);
  assert.ok(classifyFunction('UP').rank < classifyFunction('CURSOR UP').rank);
  assert.ok(classifyFunction('CURSOR UP').rank < classifyFunction('UP (+)').rank);
});

test('prettyName turns database names into button captions', () => {
  assert.equal(prettyName('SMART HUB'), 'Smart Hub');
  assert.equal(prettyName('KEY_EPG'), 'EPG');
  assert.equal(prettyName('HDMI1'), 'HDMI1');
  assert.equal(prettyName('CAKE_MENU'), 'Cake Menu');
  assert.ok(prettyName('SURROUND MODE DOLBY PL II CINEMA').length <= 24);
});

// --- Real devices ------------------------------------------------------------------------

/** Expected key → function name for each device in the fixtures ('' = none). */
const EXPECTED = {
  'Samsung/TV/7,7': {
    Up: 'CURSOR UP', Down: 'CURSOR DOWN', Left: 'CURSOR LEFT', Right: 'CURSOR RIGHT', Ok: 'ENTER', StepUp: 'CHANNEL +', StepDown: 'CHANNEL -',
    Back: 'RETURN', WheelRight: 'VOLUME +', WheelLeft: 'VOLUME -', WheelRightFast: 'VOLUME +', WheelLeftFast: 'MUTE', StandBy: 'POWER', Play: '', Red: '',
  },
  'Denon/Receiver/2,-1': { WheelRight: 'VOLUME UP', WheelLeft: 'VOLUME DOWN', WheelLeftFast: 'MUTING', StandBy: 'POWER OFF', Ok: 'ENTER / SELECT', Play: '' },
  'Humax/Satellite/0,23': {
    Up: 'CURSOR UP', Ok: 'CURSOR ENTER', StepUp: 'CHANNEL +', Wind: 'FWD', Rewind: 'REW', Play: 'PLAY', Stop: 'STOP', Back: 'EXIT',
    Red: 'ROT', Yellow: 'GELB', Blue: 'BLAU', Green: '', WheelRight: 'VOLUME +', WheelLeftFast: 'MUTE', StandBy: 'POWER',
  },
  'Humax/HDTV Tuner/0,16': { Ok: 'CURSOR OK', StepUp: 'P+', StepDown: 'P-', Back: 'BACK', WheelLeft: 'VOLUME -', StandBy: 'POWER' },
  'Humax/Unknown_lircd.conf': {
    Up: 'KEY_UP', Ok: 'KEY_OK', StepUp: 'KEY_CHANNELUP', StepDown: 'KEY_CHANNELDOWN', Red: 'KEY_RED', Green: 'KEY_GREEN', Yellow: 'KEY_YELLOW', Blue: 'KEY_BLUE',
    WheelRight: 'KEY_VOLUMEUP', WheelLeft: 'KEY_VOLUMEDOWN', WheelLeftFast: 'KEY_MUTE', StandBy: 'KEY_POWER',
  },
  'Apple/Apple TV': {
    Up: 'UP', Down: 'DOWN', Left: 'LEFT', Right: 'RIGHT', Ok: 'SELECT', Play: 'PLAY', Stop: 'STOP', Wind: 'FF', Rewind: 'REW',
    StepUp: 'SKIP >>', StepDown: 'SKIP <<', StandBy: 'POWER', WheelRight: '', Back: '',
  },
  'LG/Blu-Ray/45,45': {
    Up: 'CURSOR UP', Ok: 'CURSOR ENTER', Play: 'PLAY', Stop: 'STOP', Wind: 'SCAN>>', Rewind: 'SCAN<<', StepUp: 'TR SKIP >>', StepDown: 'TR SKIP <<',
    Back: 'RETURN', Red: 'RED', Green: 'GREEN', Yellow: 'YELLOW', Blue: 'BLUE', StandBy: 'POWER OFF', WheelRight: '',
  },
  LG_55UN7300AUD: { StepUp: 'Ch_next', StepDown: 'Ch_prev', Play: 'Play', Stop: 'Pause', Back: 'Back', WheelRight: 'Vol_up', WheelLeft: 'Vol_dn', WheelLeftFast: 'Mute', StandBy: 'Power', Up: '' },
  'Sony_Bravia_KDL-46W905A': { Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right', Ok: 'Ok', StepUp: 'Ch_next', Back: 'Back', WheelRight: 'Vol_up', WheelLeftFast: 'Mute', StandBy: 'Power' },
  Yamaha_RAV203: {
    Up: 'UP', Down: 'DOWN', Left: 'LEFT', Right: 'RIGHT', StepUp: 'Ch+', StepDown: 'CH-', Play: 'Play', Stop: 'Stop', Wind: 'FF_Right', Rewind: 'FF_Left',
    WheelLeftFast: 'MUTE', StandBy: 'Power', WheelRight: '',
  },
  Yamaha_HTR3063: { Up: 'Up', Ok: 'Ok', Back: 'Back', WheelRight: 'Vol_up', WheelLeft: 'Vol_dn', WheelLeftFast: 'Mute', StandBy: 'Power' },
  Roku3: { Up: 'Up', Ok: 'Ok', Back: 'Back', Wind: 'Fastforward', Rewind: 'Rewind', Play: 'Pause', Stop: 'Pause', WheelRight: 'VOL+', WheelLeft: 'VOL-', WheelLeftFast: 'MUTE', StandBy: 'POWER' },
  Panasonic_DMP_BD75: {
    Up: 'Up', Ok: 'OK', Play: 'Play', Stop: 'Stop', Wind: 'FastForward', Rewind: 'Rewind', StepUp: 'Skip', StepDown: 'Previous', Back: 'Return',
    Red: 'Red', Green: 'Green', Yellow: 'Yellow', Blue: 'Blue', StandBy: 'Power', WheelRight: '', WheelLeft: '',
  },
  ARRIS_VIP_4302: {
    Up: 'UP', Down: 'DOWN', Left: 'LEFT', Right: 'RIGHT', Ok: 'OK', StepUp: 'CH+', StepDown: 'CH-', Wind: '>>', Rewind: '<<', Play: '>||', Stop: 'STOP', Back: 'BACK',
    Red: 'RED', Green: 'GREEN', Yellow: 'YELLOW', Blue: 'BLUE', WheelRight: 'VOL+', WheelLeft: 'VOL-', WheelRightFast: 'VOL+', WheelLeftFast: 'MUTE', StandBy: 'POWER',
  },
};

test('the fixtures cover both databases and five kinds of device', () => {
  const devices = fixtureDevices();
  assert.deepEqual([...new Set(devices.map((d) => d.kind))].sort(), ['bluray', 'receiver', 'settop', 'streaming', 'tv']);
  assert.deepEqual([...new Set(devices.map((d) => d.entry.provider))].sort(), ['flipper-irdb', 'irdb']);
  assert.equal(devices.length, Object.keys(EXPECTED).length);
});

for (const [needle, expected] of Object.entries(EXPECTED)) {
  test(`mapping: ${needle}`, () => {
    const device = fixture(needle);
    const mapping = proposeMapping(device.functions);
    const got = {};
    for (const key of Object.keys(expected)) got[key] = mapping.keys[key] === null ? '' : device.functions[mapping.keys[key]].name;
    assert.deepEqual(got, expected);
  });
}

test('mapping: key figures for all fixtures', () => {
  const rows = fixtureDevices().map((device) => {
    const s = mappingSummary(proposeMapping(device.functions));
    return [device.ref.split('/').pop(), s.functions, s.mappedKeys, s.digits, s.buttons];
  });
  // [file, functions, keys with a function (of 21), digits, screen buttons]
  assert.deepEqual(rows, [
    ['7,7.csv', 38, 13, 10, 17],
    ['2,-1.csv', 102, 7, 0, 94],
    ['0,23.csv', 40, 20, 10, 12],
    ['0,16.csv', 35, 13, 10, 14],
    ['0,16.csv', 33, 16, 10, 9],
    ['238,135.csv', 26, 12, 0, 4],
    ['45,45.csv', 90, 17, 10, 29],
    ['LG_55UN7300AUD.ir', 15, 10, 0, 7],
    ['Sony_Bravia_KDL-46W905A.ir', 19, 15, 0, 6],
    ['Yamaha_RAV203_V473170_US.ir', 29, 12, 0, 18],
    ['Yamaha_HTR3063.ir', 23, 11, 10, 3],
    ['Roku3.ir', 16, 15, 0, 4],
    ['Panasonic_DMP_BD75.ir', 44, 17, 10, 18],
    ['ARRIS_VIP_4302.ir', 41, 21, 10, 12],
  ]);
});

test('discrete power on/off codes are preferred over the toggle code', () => {
  for (const needle of ['Denon/Receiver/2,-1', 'LG/Blu-Ray/45,45']) {
    const device = fixture(needle);
    const mapping = proposeMapping(device.functions);
    assert.equal(device.functions[mapping.keys.StandBy].name, 'POWER OFF');
    assert.equal(device.functions[mapping.select].name, 'POWER ON');
    // The toggle code is still included as the first screen button.
    assert.equal(device.functions[mapping.buttons[0]].name, 'POWER');
  }
  const tv = fixture('Samsung/TV/7,7');
  const mapping = proposeMapping(tv.functions);
  assert.equal(mapping.select, null, 'a toggle code must not be sent when the source is selected');
  assert.equal(tv.functions[mapping.keys.StandBy].name, 'POWER');
});

test('the same code under several names becomes one button, but is found under each name', () => {
  const apple = fixture('Apple/Apple TV');
  const mapping = proposeMapping(apple.functions);
  // RIGHT, FF and SKIP >> are the same code on the Apple remote.
  const group = (name) => mapping.items[apple.functions.findIndex((f) => f.name === name)].group;
  assert.equal(group('RIGHT'), group('FF'));
  assert.equal(group('RIGHT'), group('SKIP >>'));
  assert.ok(mapping.duplicates > 10);
  const groups = mapping.buttons.map((i) => mapping.items[i].group);
  assert.equal(new Set(groups).size, groups.length, 'no code appears twice among the screen buttons');
  assert.deepEqual(mapping.buttons.map((i) => apple.functions[i].name), ['POWER', 'MENU', 'ENTER', 'PLAY/PAUSE']);
});

test('screen buttons: the most used first', () => {
  const tv = fixture('Samsung/TV/7,7');
  const mapping = proposeMapping(tv.functions);
  assert.deepEqual(mapping.buttons.map((i) => tv.functions[i].name), [
    'POWER', 'INPUT SOURCE', 'MENU', 'SMART HUB', 'GUIDE', 'INFO', 'EXIT', 'CH LIST', 'LAST', 'AD/SUBT', 'TOOLS', 'HDMI2', 'HDMI3', 'HDMI4', 'HDMI1', 'E-MANUAL', '3D',
  ]);
  assert.deepEqual(mapping.buttons.slice(0, 6).map((i) => mapping.items[i].label), ['Power on/off', 'Input', 'Menu', 'Home', 'Guide', 'Info']);
  // Without keys everything is left as buttons, arrows and sound included.
  assert.ok(remainingButtons(mapping, []).length > mapping.buttons.length);
});

test('too few digits do not give a keypad', () => {
  const device = fixture('Yamaha_RAV203');
  const mapping = proposeMapping(device.functions);
  assert.deepEqual(mapping.digits, {});
  assert.ok(mapping.buttons.some((i) => device.functions[i].name === '0'));
});

test('buildDeviceSource: keys, digit page, buttons and device', () => {
  const tv = fixture('Samsung/TV/7,7');
  const mapping = proposeMapping(tv.functions);
  const source = buildDeviceSource({ name: 'Samsung TV', kind: 'video', entry: tv.entry, functions: tv.functions, mapping: mappingToInput(mapping) });

  assert.equal(source.name, 'Samsung TV');
  assert.deepEqual(Object.keys(source.hardKeys).sort(), Object.keys(mapping.keys).filter((k) => mapping.keys[k] !== null).sort());
  for (const [key, events] of Object.entries(source.hardKeys)) {
    assert.ok(HARD_KEYS.some((k) => k.name === key));
    assert.deepEqual(Object.keys(events), REPEATING_KEYS.includes(key) ? ['short', 'hold'] : ['short']);
    assert.equal(events.short.length, 1);
  }
  assert.equal(fnName(source.hardKeys.WheelRight.short[0]), 'VOLUME +');
  assert.equal(fnName(source.hardKeys.WheelLeftFast.short[0]), 'MUTE');
  assert.deepEqual(source.hardKeys.Up.hold, source.hardKeys.Up.short);
  assert.deepEqual(source.select, []);

  // The codes are copies with a caption and an origin.
  const up = source.hardKeys.Up.short[0];
  assert.equal(up.label, 'Samsung: CURSOR UP');
  assert.equal(up.origin.db, 'irdb');
  assert.equal(up.origin.exact, true);
  assert.notEqual(up, tv.functions[mapping.keys.Up].code);

  // The digits form a keypad on page 1; the other buttons fill the free slots and the next page.
  const layout = layoutButtons(source.buttons);
  const at = (label) => {
    const where = layout.where.get(source.buttons.find((b) => b.label === label).id);
    return [where.page, where.row, where.column];
  };
  assert.deepEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map(at), [
    [1, 1, 1], [1, 1, 2], [1, 1, 3], [1, 2, 1], [1, 2, 2], [1, 2, 3], [1, 3, 1], [1, 3, 2], [1, 3, 3], [1, 4, 2],
  ]);
  assert.deepEqual(at('Power on/off'), [1, 4, 1]);
  assert.deepEqual(at('Input'), [1, 4, 3]);
  assert.deepEqual(at('Menu'), [2, 1, 1]);
  assert.deepEqual(layout.conflicts, []);
  assert.equal(source.buttons.length, 10 + 17);
  assert.equal(new Set(source.buttons.map((b) => b.id)).size, source.buttons.length);

  assert.equal(source.devices.length, 1);
  assert.equal(source.devices[0].ref, 'irdb:Samsung/TV/7,7.csv');
  assert.match(source.devices[0].label, /Samsung/);
});

test('buildDeviceSource: digits last, in a submenu or left out; repeat can be turned off', () => {
  const box = fixture('ARRIS_VIP_4302');
  const mapping = proposeMapping(box.functions);
  const input = mappingToInput(mapping);
  const build = (options) => buildDeviceSource({ name: 'Box', kind: 'video', entry: box.entry, functions: box.functions, mapping: input, options });

  const last = build({ digits: 'last' });
  const perPage = GRID.rows * GRID.columns;
  const digitPage = Math.ceil(input.buttons.length / perPage) + 1;
  assert.ok(last.buttons.filter((b) => /^\d$/.test(b.label)).every((b) => b.position.page === digitPage));

  const sub = build({ digits: 'submenu' });
  assert.equal(sub.buttons[0].label, 'Digits');
  assert.equal(sub.buttons[0].children.length, 10);
  assert.ok(sub.buttons.slice(1).every((b) => !/^\d$/.test(b.label)));

  const none = build({ digits: 'none' });
  assert.ok(none.buttons.every((b) => !/^\d$/.test(b.label)));

  const noRepeat = build({ repeat: false });
  assert.deepEqual(Object.keys(noRepeat.hardKeys.Up), ['short']);
});

test('buildDeviceSource follows an edited mapping: cleared keys and custom button captions', () => {
  const tv = fixture('Sony_Bravia_KDL-46W905A');
  const mapping = proposeMapping(tv.functions);
  const input = mappingToInput(mapping);
  input.keys.Stop = null;
  input.keys.Red = tv.functions.findIndex((f) => f.name === 'Options');
  input.buttons = [{ index: tv.functions.findIndex((f) => f.name === 'Home'), label: 'Start page' }];
  const source = buildDeviceSource({ name: '', kind: undefined, entry: tv.entry, functions: tv.functions, mapping: input });
  assert.equal(source.hardKeys.Stop, undefined);
  assert.equal(fnName(source.hardKeys.Red.short[0]), 'Options');
  assert.deepEqual(source.buttons.map((b) => b.label), ['Start page']);
  assert.equal(source.kind, 'video');
  assert.ok(source.name.length > 0);
});

test('guessKind: amplifiers are audio, the rest video', () => {
  assert.equal(guessKind(fixture('Denon/Receiver/2,-1').entry), 'audio');
  assert.equal(guessKind(fixture('Yamaha_HTR3063').entry), 'audio');
  assert.equal(guessKind(fixture('Samsung/TV/7,7').entry), 'video');
  assert.equal(guessKind(fixture('Roku3').entry), 'video');
});

test('a source from the wizard can be compiled, and the keys send the mapped codes in the emulator', async () => {
  const { compileDesign, loadBase, validateConfig } = await import('../../js/cfg/index.js');
  const { createEmulator } = await import('../../js/emulator/index.js');
  const { createDesign, createZone } = await import('../../js/design/model.js');
  // Real code types instead of the fixture's made-up ones: alternating NEC and RC5.
  const tv = fixture('Samsung/TV/7,7');
  const nec = (i) => ({ type: 'nec', carrierHz: 38000, mark: 560, space0: 560, space1: 1690, preMark: 4500, preSpace: 4500, bits: (0xe0e00000 + i * 257).toString(2).padStart(32, '0'), gap: 46000, repeat: 'none' });
  const functions = tv.functions.map((fn, i) => ({ ...fn, code: i % 2 ? fakeCode(i) : nec(i) }));
  const mapping = proposeMapping(functions);
  const source = buildDeviceSource({ name: 'Samsung TV', kind: 'video', entry: tv.entry, functions, mapping: mappingToInput(mapping) });
  const design = createDesign('Test');
  const zone = createZone('Stue');
  zone.sources.push(source);
  design.zones.push(zone);

  const { bytes } = await compileDesign(design, await loadBase('beo5'), {});
  assert.equal(validateConfig(bytes).ok, true);

  const emu = createEmulator(bytes, {});
  emu.pressSoft(emu.findButton('Stue'));
  emu.pressSoft(emu.findButton('Samsung TV'));
  const wheel = functions[mapping.keys.WheelRight].code;
  const result = emu.pressHard('WheelRight');
  assert.equal(result.emitted.length, 1);
  assert.notEqual(result.emitted[0].trigger.origin, 'default', 'the wheel is the source\'s own, not the remote\'s default');
  assert.match(result.emitted[0].protocolName, wheel.type === 'nec' ? /NEC/ : /RC5/);
  assert.equal(emu.pressSoft(emu.findButton('1')).emitted.length, 1);
});
