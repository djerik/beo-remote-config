// HA buttons: code allocation and uniqueness.
//
//   node --test "web/tests/ha/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { allCodes, createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { toTimings } from '../../js/sources/encoders.js';
import { encodeIrCode } from '../../js/cfg/ir.js';
import {
  HA_CAPACITY, HA_ORIGIN_DB, HA_RANGE, allocateTrigger, esphomeNec, fixDuplicates, listTriggers, makeTriggerCode, nextFreeSlot,
  renameTrigger, slotBytes, slotOf, slotText, triggerName,
} from '../../js/ha/triggers.js';

function sampleDesign() {
  const design = createDesign('Test');
  const zone = createZone('Stue');
  const source = createSource('TV');
  const light = createButton('Lys');
  const film = createButton('Film');
  source.buttons.push(light, film);
  zone.sources.push(source);
  design.zones.push(zone);
  return { design, zone, source, light, film };
}

/** Independent NEC decoding of timings: four bytes, least significant bit first. */
function decodeNec(timings) {
  assert.ok(Math.abs(timings[0] - 9000) < 500 && Math.abs(timings[1] - 4500) < 300, 'NEC preamble');
  const bytes = [0, 0, 0, 0];
  for (let bit = 0; bit < 32; bit += 1) {
    const space = timings[2 + bit * 2 + 1];
    if (space > 1100) bytes[bit >> 3] |= 1 << (bit & 7);
  }
  return bytes;
}

test('the first HA button gets the first code in the reserved range', () => {
  const { design } = sampleDesign();
  const code = allocateTrigger(design, '  Lys   til ');
  assert.equal(code.type, 'nec');
  assert.equal(code.carrierHz, 38000);
  assert.equal(code.bits.length, 32);
  assert.equal(slotOf(code), 0);
  assert.deepEqual(decodeNec(toTimings(code)), [0xb5, 0xe0, 0x00, 0xff]);
  assert.equal(code.origin.db, HA_ORIGIN_DB);
  assert.deepEqual(code.origin.ha, { trigger: true, name: 'Lys til' });
  assert.equal(triggerName(code), 'Lys til');
  assert.equal(code.label, 'HA: Lys til');
  assert.equal(slotText(0), 'B5.E0:00');
});

test('the address cannot be confused with classic NEC or Samsung', () => {
  for (let high = 0; high < HA_RANGE.addressHighCount; high += 1) {
    const second = HA_RANGE.addressHighFirst + high;
    assert.notEqual(second, ~HA_RANGE.addressLow & 0xff, 'not the complement (classic NEC)');
    assert.notEqual(second, HA_RANGE.addressLow, 'not the same byte twice (Samsung)');
  }
  assert.equal(HA_CAPACITY, 4096);
});

test('every allocation is unique in the design, also in submenus, keys and zone keys', () => {
  const { design, zone, source, light, film } = sampleDesign();
  const add = (list, name) => {
    const code = allocateTrigger(design, name);
    list.push(code);
    return code;
  };
  add(light.events.short, 'a');
  add((light.events.long = []), 'b');
  const child = createButton('Under');
  film.children = [child];
  add(child.events.short, 'c');
  add(((source.hardKeys.Red = {}).short = []), 'd');
  add((((zone.hardKeys = {}).Green = {}).hold = []), 'e');
  add(source.select, 'f');

  const triggers = listTriggers(design);
  assert.equal(triggers.length, 6);
  assert.deepEqual(new Set(triggers.map((x) => x.slot)).size, 6);
  assert.deepEqual([...new Set(triggers.map((x) => x.slot))].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);
  assert.ok(triggers.every((x) => !x.duplicate));
  assert.equal([...allCodes(design)].length, 6, 'all codes are also found by the model\'s allCodes()');
  // The places are described correctly.
  const byName = Object.fromEntries(triggers.map((x) => [x.name, x.place]));
  assert.equal(byName.b.event, 'long');
  assert.equal(byName.c.parent, film);
  assert.equal(byName.d.kind, 'key');
  assert.equal(byName.e.kind, 'zone-key');
  assert.equal(byName.e.source, null);
  assert.equal(byName.f.kind, 'select');
});

test('a deleted code frees its slot, and the gap is used first', () => {
  const { design, light } = sampleDesign();
  for (const name of ['a', 'b', 'c']) light.events.short.push(allocateTrigger(design, name));
  light.events.short.splice(1, 1);
  assert.equal(nextFreeSlot(design), 1);
  assert.equal(slotOf(allocateTrigger(design, 'd')), 1);
});

test('a hand-entered code in the range counts, so it is not allocated again', () => {
  const { design, light } = sampleDesign();
  const manual = makeTriggerCode(0, 'x');
  delete manual.origin; // like a code typed in by hand or loaded from a file
  manual.label = 'Min egen';
  light.events.short.push(manual);
  assert.equal(slotOf(allocateTrigger(design, 'ny')), 1);
  assert.equal(listTriggers(design)[0].name, 'Min egen');
});

test('codes outside the range are not HA buttons', () => {
  const code = makeTriggerCode(5, 'x');
  assert.equal(slotOf({ ...code, bits: code.bits.slice(0, 31) }), null, 'wrong length');
  const flipped = code.bits.slice(0, 31) + (code.bits[31] === '1' ? '0' : '1');
  assert.equal(slotOf({ ...code, bits: flipped }), null, 'the complement does not match');
  assert.equal(slotOf({ type: 'rc5', address: 0, command: 0 }), null);
  assert.equal(slotOf(null), null);
});

test('duplicates (e.g. after "Duplicate") are found and get new codes; the first keeps its own', () => {
  const { design, light, film } = sampleDesign();
  const code = allocateTrigger(design, 'Lys til');
  light.events.short.push(code);
  film.events.short.push(structuredClone(code), structuredClone(code));
  light.events.short.push(allocateTrigger(design, 'Anden'));

  let triggers = listTriggers(design);
  assert.deepEqual(triggers.map((x) => x.duplicate), [false, false, true, true]);
  assert.equal(fixDuplicates(design), 2);
  triggers = listTriggers(design);
  assert.ok(triggers.every((x) => !x.duplicate));
  assert.equal(new Set(triggers.map((x) => x.slot)).size, 4);
  assert.equal(slotOf(light.events.short[0]), 0);
  assert.equal(triggerName(film.events.short[0]), 'Lys til', 'the name comes along');
  assert.equal(fixDuplicates(design), 0);
});

test('the range can be used up completely, and then an error is reported', () => {
  const { design, light } = sampleDesign();
  for (let slot = 0; slot < HA_CAPACITY; slot += 1) light.events.short.push(makeTriggerCode(slot, `k${slot}`));
  assert.equal(new Set(light.events.short.map((c) => c.bits)).size, HA_CAPACITY, 'all bit patterns are different');
  assert.throws(() => allocateTrigger(design, 'one too many'), /4096|4\.096/);
  const last = slotBytes(HA_CAPACITY - 1);
  assert.deepEqual([last.addressHigh, last.command], [0xef, 0xff]);
});

test('a name is required and can be changed afterwards', () => {
  assert.throws(() => makeTriggerCode(0, '   '));
  const code = makeTriggerCode(7, 'Gammelt');
  assert.equal(renameTrigger(code, 'Nyt navn'), true);
  assert.equal(triggerName(code), 'Nyt navn');
  assert.equal(slotOf(code), 7);
  assert.equal(renameTrigger(code, ''), false);
});

test('the ESPHome numbers: 16 bits, least significant first from 2021.12, reversed before', () => {
  // Slot 0: bytes B5 E0 00 FF.
  assert.deepEqual(esphomeNec(0), { address: 0xe0b5, command: 0xff00, addressText: '0xE0B5', commandText: '0xFF00' });
  // Slot 258: 2nd address (E1), command 02 (complement FD).
  assert.equal(esphomeNec(258).addressText, '0xE1B5');
  assert.equal(esphomeNec(258).commandText, '0xFD02');
  // Older than 2021.12: the bits in reverse order. The documentation's own example is 0x84ED ↔ 0xB721.
  const reverse16 = (v) => parseInt(v.toString(2).padStart(16, '0').split('').reverse().join(''), 2);
  assert.equal(reverse16(0x84ed), 0xb721, 'check of the test\'s own reversal against the documentation');
  assert.equal(esphomeNec(0, 'msb').address, reverse16(0xe0b5));
  assert.equal(esphomeNec(0, 'msb').command, reverse16(0xff00));
  assert.equal(esphomeNec(0, 'msb').commandText, '0x00FF');
});

test('ESPHome would decode the sent frame to exactly those numbers (decoder written after nec_protocol.cpp)', () => {
  // esphome/components/remote_base/nec_protocol.cpp (2021.12 and newer): for each
  // of the 16 address bits and then the 16 command bits, mask = 1, 2, 4, …
  for (const slot of [0, 1, 255, 256, 1234, HA_CAPACITY - 1]) {
    const timings = toTimings(makeTriggerCode(slot, 'x'));
    let address = 0;
    let command = 0;
    for (let bit = 0; bit < 32; bit += 1) {
      const one = timings[2 + bit * 2 + 1] > 1100;
      if (one && bit < 16) address |= 1 << bit;
      if (one && bit >= 16) command |= 1 << (bit - 16);
    }
    const expected = esphomeNec(slot);
    assert.equal(address, expected.address, `address, slot ${slot}`);
    assert.equal(command, expected.command, `command, slot ${slot}`);
  }
});

test('the code compiles to the remote\'s format like any other NEC code', () => {
  const encoded = encodeIrCode(makeTriggerCode(3, 'x'));
  assert.ok(encoded && Array.isArray(encoded.words));
});
