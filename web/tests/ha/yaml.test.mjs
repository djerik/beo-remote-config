// ESPHome and Home Assistant YAML generated from the design's HA buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { allocateTrigger } from '../../js/ha/triggers.js';
import { ESPHOME_VERSIONS, automationYaml, normaliseEventName, normalisePin, receiverYaml, transmitterYaml, triggerEvents } from '../../js/ha/esphome-yaml.js';
import { parseYaml } from './mini-yaml.mjs';

function sampleDesign() {
  const design = createDesign('Hjemme "hos os"');
  const zone = createZone('Stue');
  const source = createSource('Apple TV');
  const light = createButton('Lys: æøå #1');
  source.buttons.push(light);
  zone.sources.push(source);
  design.zones.push(zone);
  light.events.short.push(allocateTrigger(design, 'Lys til')); // slot 0
  light.events.long = [allocateTrigger(design, 'Lys "fra"')]; // slot 1
  source.hardKeys.Red = { short: [allocateTrigger(design, 'Rød')] }; // slot 2
  zone.hardKeys = { Green: { hold: [allocateTrigger(design, 'Grøn holdt')] } }; // slot 3
  return design;
}

const ifs = (yaml) => parseYaml(yaml).remote_receiver.on_nec.then.map((step) => step.if);

test('the mini YAML reader rejects what it does not know', () => {
  assert.deepEqual(parseYaml('a:\n  b: 1 # x\n  c: "to: #"\nd:\n  - e: f\n    g: h\n  - i\n'), { a: { b: 1, c: 'to: #' }, d: [{ e: 'f', g: 'h' }, 'i'] });
  assert.throws(() => parseYaml('a: 1\na: 2\n'), /appears twice/);
  assert.throws(() => parseYaml('a:\n\tb: 1\n'), /Tab/);
  assert.throws(() => parseYaml('a: b: c\n'), /Ambiguous/);
  assert.throws(() => parseYaml('a: "unterminated\n'));
  assert.throws(() => parseYaml('a:\n  b: 1\n   c: 2\n'));
});

test('receiver YAML: remote_receiver with one condition and one event per HA button', () => {
  const design = sampleDesign();
  const yaml = receiverYaml(design);
  const doc = parseYaml(yaml);
  assert.deepEqual(Object.keys(doc), ['remote_receiver'], 'no api: block, which would clash with the device\'s own');
  const rx = doc.remote_receiver;
  assert.deepEqual(rx.pin, { number: 'GPIO14', inverted: true, mode: { input: true, pullup: true } });
  assert.equal(rx.dump, 'nec');
  const steps = ifs(yaml);
  assert.equal(steps.length, 4);
  // The order follows the design: the zone's keys, then the source's buttons and keys.
  assert.deepEqual(steps.map((s) => s.condition.lambda), [
    'return x.address == 0xE0B5 && x.command == 0xFC03;',
    'return x.address == 0xE0B5 && x.command == 0xFF00;',
    'return x.address == 0xE0B5 && x.command == 0xFE01;',
    'return x.address == 0xE0B5 && x.command == 0xFD02;',
  ]);
  for (const step of steps) {
    assert.equal(step.then.length, 1);
    assert.equal(step.then[0]['homeassistant.event'].event, 'esphome.beo5_button');
  }
  assert.deepEqual(steps[1].then[0]['homeassistant.event'].data, {
    name: 'Lys til', zone: 'Stue', source: 'Apple TV', button: 'Lys: æøå #1', press: 'short', code: 'B5.E0:00',
  });
  assert.deepEqual(steps[2].then[0]['homeassistant.event'].data, {
    name: 'Lys "fra"', zone: 'Stue', source: 'Apple TV', button: 'Lys: æøå #1', press: 'long', code: 'B5.E0:01',
  });
  assert.equal(steps[3].then[0]['homeassistant.event'].data.button, 'Red');
  assert.deepEqual(steps[0].then[0]['homeassistant.event'].data, { name: 'Grøn holdt', zone: 'Stue', source: '', button: 'Green', press: 'hold', code: 'B5.E0:03' });
  // Event data appears as quoted strings in the text itself.
  assert.match(yaml, /^ {18}name: "Lys \\"fra\\""$/m);
  // The caveat is in the file.
  assert.match(yaml, /^# .*38 kHz/m);
  assert.ok(yaml.endsWith('\n'));
  assert.ok(yaml.split('\n').every((line) => !/\s$/.test(line)), 'no trailing whitespace on the lines');
});

test('receiver YAML: version, pin, event name and options take effect', () => {
  const design = sampleDesign();
  const old = receiverYaml(design, { version: 'old', pin: 'd5', event: 'Min Knap!', dump: false, inverted: false });
  const doc = parseYaml(old);
  assert.deepEqual(doc.remote_receiver.pin, { number: 'D5' });
  assert.equal(doc.remote_receiver.dump, undefined);
  // Older than 2021.12: 0xE0B5 and 0xFF00 with the 16 bits in reverse order.
  assert.equal(ifs(old)[1].condition.lambda, 'return x.address == 0xAD07 && x.command == 0x00FF;');
  assert.equal(ifs(old)[1].then[0]['homeassistant.event'].event, 'esphome.min_knap');
  // The two newer versions give the same receiver YAML apart from the comment about the version.
  const strip = (text) => text.split('\n').filter((l) => !l.startsWith('#')).join('\n');
  assert.equal(strip(receiverYaml(design, { version: 'current' })), strip(receiverYaml(design, { version: '2021.12' })));
  assert.deepEqual(ESPHOME_VERSIONS.map((v) => v.bitOrder), ['lsb', 'lsb', 'msb']);
});

test('receiver YAML: a duplicate gives only one condition, and an empty design is still valid', () => {
  const design = sampleDesign();
  const source = design.zones[0].sources[0];
  const copy = createButton('Kopi');
  copy.events.short.push(structuredClone(source.buttons[0].events.short[0]));
  source.buttons.push(copy);
  assert.equal(triggerEvents(design).length, 4);
  assert.equal(ifs(receiverYaml(design)).length, 4);

  const empty = parseYaml(receiverYaml(createDesign('Tom')));
  assert.equal(empty.remote_receiver.on_nec, undefined);
  assert.equal(empty.remote_receiver.pin.number, 'GPIO14');
});

test('event name and pin are cleaned', () => {
  assert.equal(normaliseEventName('esphome.beo5_button'), 'esphome.beo5_button');
  assert.equal(normaliseEventName('Beo5 Knap'), 'esphome.beo5_knap');
  assert.equal(normaliseEventName('esphome.'), 'esphome.beo5_button');
  assert.equal(normaliseEventName(''), 'esphome.beo5_button');
  assert.equal(normalisePin('14', 'GPIO1'), 'GPIO14');
  assert.equal(normalisePin('gpio 27', 'GPIO1'), 'GPIO27');
  assert.equal(normalisePin('D2', 'GPIO1'), 'D2');
  assert.equal(normalisePin('x: y', 'GPIO1'), 'GPIO1');
  assert.equal(normalisePin('', 'GPIO1'), 'GPIO1');
});

test('the example automation reacts to the first HA button', () => {
  const doc = parseYaml(automationYaml(sampleDesign()));
  assert.equal(doc.length, 1);
  assert.equal(doc[0].alias, 'Beo5: Grøn holdt');
  assert.deepEqual(doc[0].triggers, [{ trigger: 'event', event_type: 'esphome.beo5_button', event_data: { name: 'Grøn holdt' } }]);
  assert.equal(doc[0].actions[0].action, 'light.toggle');
  assert.equal(parseYaml(automationYaml(sampleDesign(), { event: 'esphome.x' }))[0].triggers[0].event_type, 'esphome.x');
  assert.equal(parseYaml(automationYaml(createDesign('Tom'))).length, 1);
});

test('transmitter YAML: send_raw with carrier_hz and code, under actions or services depending on version', () => {
  const current = parseYaml(transmitterYaml());
  assert.deepEqual(current.remote_transmitter, { id: 'beo5_ir_tx', pin: 'GPIO4', carrier_duty_percent: '50%' });
  assert.deepEqual(Object.keys(current.api), ['actions']);
  const action = current.api.actions[0];
  assert.equal(action.action, 'send_raw');
  assert.deepEqual(action.variables, { carrier_hz: 'int', code: 'int[]' });
  const lambda = action.then[0].lambda;
  assert.match(lambda, /^auto call = id\(beo5_ir_tx\)\.transmit\(\);$/m);
  assert.match(lambda, /data->set_carrier_frequency\(carrier_hz\);/);
  assert.match(lambda, /data->space\(-value\);/);
  assert.match(lambda, /data->mark\(value\);/);
  assert.match(lambda, /call\.perform\(\);$/);
  assert.equal((lambda.match(/{/g) || []).length, (lambda.match(/}/g) || []).length);

  for (const version of ['2021.12', 'old']) {
    const older = parseYaml(transmitterYaml({ version, pin: '5' }));
    assert.deepEqual(Object.keys(older.api), ['services']);
    assert.equal(older.api.services[0].service, 'send_raw');
    assert.equal(older.remote_transmitter.pin, 'GPIO5');
  }
});
