// Broadlink's IR packet: codes against published examples and a round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toTimings } from '../../js/sources/encoders.js';
import { makeTriggerCode } from '../../js/ha/triggers.js';
import { broadlinkToTimings, codeToBroadlinkCommand, fromBase64, isSendable, timingsToBroadlink, toBase64 } from '../../js/ha/broadlink.js';
import { blasterCall, blasterNotes, findBlasters, signedTimings } from '../../js/ha/blaster.js';
import { FAKE_ENTITIES, FAKE_SERVICES, FAKE_STATES } from './fake-ha.mjs';

// The example in Home Assistant's Broadlink documentation
// (https://www.home-assistant.io/integrations/broadlink/, read 2026-11-29).
const HA_DOC_CODE = 'JgAcAB0dHB44HhweGx4cHR06HB0cHhwdHB8bHhwADQUAAAAAAAAAAAAAAAA=';

/** RC5 decoded from timings: half-bits of about 889 µs, the first half-bit (a space) is invisible. */
function decodeRc5(timings) {
  const half = [false]; // the first half of the start bit is a space
  timings.forEach((us, index) => {
    const n = Math.round(us / 889);
    assert.ok(n === 1 || n === 2, `duration ${us} µs is neither one nor two half-bits`);
    for (let i = 0; i < n; i += 1) half.push(index % 2 === 0);
  });
  if (half.length % 2) half.push(false);
  const bits = [];
  for (let i = 0; i < half.length; i += 2) {
    assert.notEqual(half[i], half[i + 1], 'every RC5 bit must have a transition in the middle');
    bits.push(half[i + 1] ? 1 : 0);
  }
  assert.equal(bits.length, 14);
  const number = (list) => list.reduce((sum, bit) => sum * 2 + bit, 0);
  return { start: bits[0], field: bits[1], toggle: bits[2], address: number(bits.slice(3, 8)), command: number(bits.slice(8)) };
}

test('the example in python-broadlink protocol.md: 8920 µs → 00 01 24 and 4450 µs → 92', () => {
  // "Example: The header for my Optoma projector is 8920 4450 … So the data starts with 0x00 0x1 0x24 0x92"
  const packet = timingsToBroadlink([8920, 4450]);
  assert.deepEqual([...packet], [0x26, 0x00, 0x04, 0x00, 0x00, 0x01, 0x24, 0x92]);
});

test('packet layout: type, repeats, little-endian length, long values prefixed with 00', () => {
  const packet = timingsToBroadlink([9000, 4500, 560, 560, 560], { gap: 40000, repeat: 2 });
  assert.equal(packet[0], 0x26);
  assert.equal(packet[1], 2);
  assert.equal(packet[2] | (packet[3] << 8), packet.length - 4);
  // 9000 → 295 = 0x0127 (long), 4500 → 147 = 0x93, 560 → 18 = 0x12, 40000 → 1313 = 0x0521 (long)
  assert.deepEqual([...packet.subarray(4)], [0x00, 0x01, 0x27, 0x93, 0x12, 0x12, 0x12, 0x00, 0x05, 0x21]);
  // Without a given gap, the one Broadlink itself ends learned codes with is used.
  assert.deepEqual([...timingsToBroadlink([560]).subarray(4)], [0x12, 0x00, 0x0d, 0x05]);
  // Very long gaps are kept within two bytes.
  assert.deepEqual([...timingsToBroadlink([560, 5_000_000]).subarray(4)], [0x12, 0x00, 0xff, 0xff]);
  assert.throws(() => timingsToBroadlink([]));
  assert.throws(() => timingsToBroadlink([560, -560]));
});

test('the example from Home Assistant\'s documentation reads as a valid RC5 frame', () => {
  const bytes = fromBase64(`b64:${HA_DOC_CODE}`);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x26, 0x00, 0x1c, 0x00]);
  const { kind, repeat, timings } = broadlinkToTimings(bytes);
  assert.equal(kind, 0x26);
  assert.equal(repeat, 0);
  assert.equal(timings.length, 26);
  // The final gap 0x0d05: "The value is about 102 milliseconds" (protocol.md).
  assert.ok(Math.abs(timings.at(-1) - 102000) < 1000, `final gap ${timings.at(-1)} µs`);
  // At 30.45 µs per unit the half-bits are RC5's 889 µs (a measured code, hence a margin).
  const marks = timings.slice(0, -1);
  const singles = marks.filter((us) => us < 1300);
  const mean = singles.reduce((a, b) => a + b, 0) / singles.length;
  assert.ok(Math.abs(mean - 889) < 30, `mean half-bit ${mean.toFixed(0)} µs`);
  assert.deepEqual(decodeRc5(marks), { start: 1, field: 1, toggle: 1, address: 0, command: 63 });
});

test('our encoder matches the published example within measurement accuracy', () => {
  // The same RC5 frame (address 0, command 63, toggle bit 1) with ideal 889 µs timings.
  const published = [...fromBase64(HA_DOC_CODE).subarray(4, 4 + 25)];
  const ideal = published.map((units) => (units > 0x2c ? 1778 : 889));
  const ours = [...timingsToBroadlink(ideal, { gap: 0x0d05 * (8192 / 269) })];
  assert.deepEqual(ours.slice(0, 4), [0x26, 0x00, 0x1c, 0x00]);
  assert.deepEqual(ours.slice(-3), [0x00, 0x0d, 0x05]);
  ours.slice(4, 29).forEach((units, i) => assert.ok(Math.abs(units - published[i]) <= 3, `value ${i}: ${units} vs ${published[i]}`));
});

test('round trip: design code → packet → base64 → timings within one unit (30.5 µs)', () => {
  const codes = [
    makeTriggerCode(0, 'x'),
    { type: 'rc5', carrierHz: 36000, address: 5, command: 53, gap: 89108 },
    { type: 'raw', carrierHz: 40000, timings: [2400, 600, 1200, 600, 600, 600, 1200], gap: 25000 },
  ];
  for (const code of codes) {
    const command = codeToBroadlinkCommand(code);
    assert.match(command, /^b64:[A-Za-z0-9+/]+=*$/);
    const bytes = fromBase64(command);
    assert.equal(toBase64(bytes), command.slice(4));
    const { timings } = broadlinkToTimings(bytes);
    const expected = [...toTimings(code), code.gap];
    assert.equal(timings.length, expected.length);
    timings.forEach((us, i) => assert.ok(expected[i] - us >= -1 && expected[i] - us <= 31, `${code.type} timing ${i}: ${us} vs ${expected[i]}`));
    assert.equal(timings.length % 2, 0, 'pairs of mark and space');
  }
});

test('the NEC preamble of an HA button becomes the bytes seen in learned NEC codes', () => {
  const bytes = fromBase64(codeToBroadlinkCommand(makeTriggerCode(0, 'x')));
  // 9000 µs → 295 (0x0127), 4500 µs → 147 (0x93), 560 µs → 18 (0x12), 1690 µs → 55 (0x37)
  assert.deepEqual([...bytes.subarray(4, 9)], [0x00, 0x01, 0x27, 0x93, 0x12]);
  assert.ok(bytes.includes(0x37));
});

test('only nec, rc5 and raw codes can be sent', () => {
  assert.equal(isSendable({ type: 'nec' }), true);
  assert.equal(isSendable({ type: 'beo' }), false);
  assert.equal(isSendable({ type: 'pause' }), false);
  assert.throws(() => codeToBroadlinkCommand({ type: 'beo', format: 'F0', address: 'TV', command: 'TV' }));
});

test('IR blasters are found in the responses from Home Assistant: Broadlink remote and ESPHome send_raw', () => {
  const blasters = findBlasters({ states: FAKE_STATES, services: FAKE_SERVICES, entities: FAKE_ENTITIES });
  assert.deepEqual(blasters.map((b) => [b.id, b.kind]), [
    ['esphome.ir_stue_send_raw', 'esphome'],
    ['remote.stue', 'broadlink'],
  ]);
  // Without the entity registry the integration is unknown: all remote entities are shown with a caveat.
  const unknown = findBlasters({ states: FAKE_STATES, services: {} });
  assert.deepEqual(unknown.map((b) => [b.id, b.kind]), [['remote.fjernsyn', 'remote'], ['remote.stue', 'remote']]);
  assert.equal(blasterNotes(unknown[0], makeTriggerCode(0, 'x')).length, 1);
  assert.deepEqual(findBlasters({}), []);
});

test('the call to Home Assistant for each kind of blaster', () => {
  const code = makeTriggerCode(1, 'x');
  const broadlink = blasterCall({ id: 'remote.stue', kind: 'broadlink' }, code);
  assert.deepEqual({ domain: broadlink.domain, service: broadlink.service, target: broadlink.target }, { domain: 'remote', service: 'send_command', target: { entity_id: 'remote.stue' } });
  assert.deepEqual(broadlink.serviceData, { command: [codeToBroadlinkCommand(code)] });

  const esphome = blasterCall({ id: 'esphome.ir_stue_send_raw', kind: 'esphome' }, code);
  assert.deepEqual({ domain: esphome.domain, service: esphome.service, target: esphome.target }, { domain: 'esphome', service: 'ir_stue_send_raw', target: undefined });
  assert.equal(esphome.serviceData.carrier_hz, 38000);
  const signed = esphome.serviceData.code;
  assert.deepEqual(signed.slice(0, 6), [9000, -4500, 560, -1690, 560, -560]); // 0xB5 = …0101, least significant bit first
  assert.equal(signed.length, 67);
  assert.ok(signed.every((v, i) => Number.isInteger(v) && (i % 2 === 0 ? v > 0 : v < 0)));
  assert.deepEqual(signedTimings(code), signed);

  assert.throws(() => blasterCall(null, code));
  assert.throws(() => blasterCall({ id: 'remote.stue', kind: 'broadlink' }, { type: 'pause', ms: 100 }));
  assert.equal(blasterNotes({ kind: 'broadlink' }, { type: 'raw', carrierHz: 56000 }).length, 1);
  assert.equal(blasterNotes({ kind: 'esphome' }, { type: 'raw', carrierHz: 56000 }).length, 0);
  assert.equal(blasterNotes({ kind: 'broadlink' }, code).length, 0);
});
