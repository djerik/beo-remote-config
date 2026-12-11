import test from 'node:test';
import assert from 'node:assert/strict';

import { createSource, createZone } from '../../js/design/model.js';
import { buildActivity, effectiveKey, macro, proposeActivity, volumeKeys } from '../../js/editor/activity.js';
import { KEY_GROUPS, proposeMapping } from '../../js/editor/keymap.js';
import { fixture, fnName } from './helpers.mjs';

const device = (needle) => {
  const d = fixture(needle);
  return { ...d, mapping: proposeMapping(d.functions) };
};
const index = (d, name) => d.functions.findIndex((f) => f.name === name);

test('proposeActivity: sound to the amplifier, navigation to the player, channels to whichever has them', () => {
  const tv = device('Samsung/TV/7,7');
  const amp = device('Denon/Receiver/2,-1');
  const player = device('Panasonic_DMP_BD75');
  const p = proposeActivity([tv, amp, player]);
  assert.deepEqual(p.roles, { volume: 1, navigation: 2, channels: 2 });
  // Only discrete power-on codes are proposed on select; the TV's toggle code is not.
  assert.deepEqual(p.startup.map((s) => [s.device, [tv, amp, player][s.device].functions[s.index].name]), [[1, 'POWER ON']]);
  assert.deepEqual(p.powerOff.map((s) => [tv, amp, player][s.device].functions[s.index].name), ['POWER', 'POWER OFF', 'Power']);

  // TV and set-top box: sound from the TV (no amplifier), navigation and channels from the box.
  const box = device('ARRIS_VIP_4302');
  assert.deepEqual(proposeActivity([tv, box]).roles, { volume: 0, navigation: 1, channels: 1 });
  // Only one device with sound, and it is not an amplifier.
  assert.equal(proposeActivity([device('Apple/Apple TV'), tv]).roles.volume, 1);
});

test('macro puts pauses between the codes and lets a longer pause replace the default one', () => {
  const a = { type: 'rc5', n: 1 };
  const b = { type: 'rc5', n: 2 };
  const c = { type: 'rc5', n: 3 };
  assert.deepEqual(macro([a, b, c], 300), [a, { type: 'pause', ms: 300 }, b, { type: 'pause', ms: 300 }, c]);
  assert.deepEqual(macro([a, { type: 'pause', ms: 3000 }, b], 300), [a, { type: 'pause', ms: 3000 }, b]);
  assert.deepEqual(macro([{ type: 'pause', ms: 100 }, a, { type: 'pause', ms: 100 }], 300), [a]);
  assert.deepEqual(macro([a, b], 0), [a, b]);
  assert.deepEqual(macro([], 300), []);
});

test('buildActivity: keys by role, startup, power-off macro, submenus and devices', () => {
  const tv = device('Samsung/TV/7,7');
  const amp = device('Denon/Receiver/2,-1');
  const player = device('Panasonic_DMP_BD75');
  const devices = [tv, amp, player];
  const proposal = proposeActivity(devices);
  const source = buildActivity({
    name: 'Se film',
    kind: 'video',
    devices,
    roles: proposal.roles,
    startup: [
      { device: 0, index: index(tv, 'POWER') },
      { device: 1, index: index(amp, 'POWER ON') },
      { pauseMs: 3000 },
      { device: 0, index: index(tv, 'HDMI1') },
      { device: 1, index: index(amp, 'INPUT DVD') },
    ],
    powerOff: proposal.powerOff,
    options: { pauseMs: 400 },
  });

  assert.equal(source.name, 'Se film');
  // Sound from the amplifier.
  for (const key of ['WheelRight', 'WheelLeft', 'WheelRightFast', 'WheelLeftFast']) assert.match(source.hardKeys[key].short[0].label, /^Denon: /);
  assert.equal(fnName(source.hardKeys.WheelLeftFast.short[0]), 'MUTING');
  // Navigation, playback and colours from the player.
  for (const key of ['Up', 'Down', 'Left', 'Right', 'Ok', 'Back', 'Play', 'Stop', 'Wind', 'Rewind', 'Red', 'Blue']) assert.match(source.hardKeys[key].short[0].label, /^Panasonic: /);
  assert.equal(fnName(source.hardKeys.StepUp.short[0]), 'Skip');
  // Every key comes from a role or is standby.
  const roleKeys = new Set([...Object.values(KEY_GROUPS).flat(), 'StandBy']);
  assert.ok(Object.keys(source.hardKeys).every((key) => roleKeys.has(key)));

  // On select: power on both, wait, pick inputs.
  assert.deepEqual(
    source.select.map((c) => (c.type === 'pause' ? c.ms : fnName(c))),
    ['POWER', 400, 'POWER ON', 3000, 'HDMI1', 400, 'INPUT DVD'],
  );
  // Standby turns off all three, the amplifier with its discrete power-off code.
  assert.deepEqual(source.hardKeys.StandBy.short.map((c) => (c.type === 'pause' ? c.ms : fnName(c))), ['POWER', 400, 'POWER OFF', 400, 'Power']);
  assert.equal(source.hardKeys.StandBy.hold, undefined);

  // Buttons: "All off", one submenu per other device, the player's own functions and the digits last.
  const tops = source.buttons.filter((b) => !/^\d$/.test(b.label));
  assert.equal(tops[0].label, 'All off');
  assert.deepEqual(tops[0].events.short.map((c) => (c.type === 'pause' ? 'pause' : fnName(c))), ['POWER', 'pause', 'POWER OFF', 'pause', 'Power']);
  const submenus = tops.filter((b) => b.children);
  assert.deepEqual(submenus.map((b) => b.label), ['Samsung TV', 'Denon Receiver']);
  const tvMenu = submenus[0].children.map((b) => b.label);
  assert.ok(tvMenu.includes('Input') && tvMenu.includes('Menu') && tvMenu.includes('Up'), 'the TV\'s arrows are only in the submenu when the player has navigation');
  assert.ok(!submenus[1].children.some((b) => fnName(b.events.short[0]) === 'VOLUME UP'), 'the amplifier\'s volume is on the wheel, not in the submenu');
  assert.ok(tops.some((b) => b.label === 'Home'));
  const digits = source.buttons.filter((b) => /^\d$/.test(b.label));
  assert.equal(digits.length, 10);
  assert.ok(digits.every((b) => /^Panasonic: /.test(b.events.short[0].label)));
  assert.ok(digits.every((b) => b.position.page === Math.ceil(tops.length / 12) + 1));

  assert.deepEqual(source.devices.map((d) => d.role), [undefined, 'sound', 'navigation, channels']);
  assert.deepEqual(source.devices.map((d) => d.ref), devices.map((d) => d.ref));

  // No id is repeated.
  const ids = [];
  const walk = (buttons) => buttons.forEach((b) => { ids.push(b.id); walk(b.children || []); });
  walk(source.buttons);
  assert.equal(new Set(ids).size, ids.length);
});

test('buildActivity: roles can be left out, and channels can come from another device than navigation', () => {
  const tv = device('Samsung/TV/7,7');
  const apple = device('Apple/Apple TV');
  const source = buildActivity({ name: 'Apple', devices: [tv, apple], roles: { volume: null, navigation: 1, channels: 0 }, options: { digits: 'none' } });
  assert.equal(source.hardKeys.WheelRight, undefined);
  assert.match(source.hardKeys.Up.short[0].label, /^Apple: /);
  assert.equal(fnName(source.hardKeys.StepUp.short[0]), 'CHANNEL +');
  assert.equal(source.hardKeys.StandBy, undefined);
  assert.deepEqual(source.select, []);
  assert.ok(source.buttons.every((b) => !/^\d$/.test(b.label)));
});

test('an activity can be compiled and selected in the emulator', async () => {
  const { compileDesign, loadBase, validateConfig } = await import('../../js/cfg/index.js');
  const { createEmulator } = await import('../../js/emulator/index.js');
  const { createDesign } = await import('../../js/design/model.js');
  const devices = [device('Samsung/TV/7,7'), device('Yamaha_HTR3063'), device('Roku3')];
  const proposal = proposeActivity(devices);
  const source = buildActivity({ name: 'Stream', devices, roles: proposal.roles, startup: proposal.startup, powerOff: proposal.powerOff });
  const design = createDesign('Test');
  const zone = createZone('Stue');
  zone.sources.push(source);
  design.zones.push(zone);
  const { bytes } = await compileDesign(design, await loadBase('beo5'), {});
  assert.equal(validateConfig(bytes).ok, true);
  const emu = createEmulator(bytes, {});
  emu.pressSoft(emu.findButton('Stue'));
  emu.pressSoft(emu.findButton('Stream'));
  const standby = emu.pressHard('StandBy').emitted;
  assert.equal(standby.filter((e) => /RC5/.test(e.protocolName ?? '')).length, 3, 'standby sends a power-off code to each of the three devices');
});

test('volumeKeys and effectiveKey: the zone\'s keys apply until the source has its own', () => {
  const amp = device('Yamaha_HTR3063');
  const keys = volumeKeys(amp.entry, amp.functions, { up: amp.mapping.keys.WheelRight, down: amp.mapping.keys.WheelLeft, mute: amp.mapping.keys.WheelLeftFast });
  assert.deepEqual(Object.keys(keys).sort(), ['WheelLeft', 'WheelLeftFast', 'WheelRight', 'WheelRightFast']);
  assert.deepEqual(Object.keys(keys.WheelRight), ['short', 'hold']);
  assert.deepEqual(Object.keys(keys.WheelLeftFast), ['short']);
  assert.equal(fnName(keys.WheelRightFast.short[0]), 'Vol_up');
  assert.deepEqual(volumeKeys(amp.entry, amp.functions, { up: null, down: null, mute: null }), {});

  const zone = createZone('Stue');
  zone.hardKeys = keys;
  const plain = createSource('Radio', 'audio');
  const own = createSource('TV', 'video');
  own.hardKeys.WheelRight = { short: [{ type: 'pause', ms: 1 }] };
  own.hardKeys.Up = {};
  zone.sources.push(plain, own);
  assert.equal(effectiveKey(zone, plain, 'WheelRight').from, 'zone');
  assert.equal(effectiveKey(zone, plain, 'WheelRight').events, keys.WheelRight);
  assert.equal(effectiveKey(zone, own, 'WheelRight').from, 'source');
  assert.equal(effectiveKey(zone, own, 'WheelLeft').from, 'zone');
  assert.equal(effectiveKey(zone, own, 'Up').from, 'default', 'an empty assignment does not count');
  assert.equal(effectiveKey(createZone('Køkken'), plain, 'WheelRight').from, 'default');
});
