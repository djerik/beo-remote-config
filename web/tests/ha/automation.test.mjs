// The managed automation "Beo5 buttons": YAML/JSON, branches and event matching.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { makeAction } from '../../js/ha/actions.js';
import { DEFAULT_ALIAS, DEFAULT_AUTOMATION_ID, MANAGED_MARKER, buildAutomation, codesIn, isManaged, managedAutomationYaml, normaliseAutomationId, sameAutomation, toYaml } from '../../js/ha/automation.js';
import { ESPHOME_VERSIONS, receiverYaml } from '../../js/ha/esphome-yaml.js';
import { allocateTrigger } from '../../js/ha/triggers.js';
import { parseYaml } from './mini-yaml.mjs';

function sampleDesign() {
  const design = createDesign('Hjemme "hos os"');
  const zone = createZone('Stue');
  const source = createSource('Home Assistant', 'other');
  zone.sources.push(source);
  design.zones.push(zone);
  const add = (label, extra) => {
    const button = createButton(label);
    source.buttons.push(button);
    button.events.short.push(allocateTrigger(design, label, extra));
    return button;
  };
  add('Loft', { entity: 'light.stue', action: makeAction({ actionId: 'light.toggle', entityId: 'light.stue' }) });
  add('Film', { entity: 'scene.film', action: makeAction({ actionId: 'scene.turn_on', entityId: 'scene.film' }) });
  add('Uden handling', null);
  add('Varme', { entity: 'climate.stue', action: makeAction({ actionId: 'climate.set_temperature', entityId: 'climate.stue', data: { temperature: 21.5 } }) });
  // A key and a duplicate (the same code in two places) count only once.
  source.hardKeys.Red = { short: [allocateTrigger(design, 'Alt fra', { action: makeAction({ actionId: 'light.turn_off', areaId: 'stue' }) })] };
  source.hardKeys.Blue = { short: [structuredClone(source.hardKeys.Red.short[0])] };
  return design;
}

test('one trigger and one branch per HA button with an action; buttons without an action are skipped', () => {
  const { config, entries, skipped } = buildAutomation(sampleDesign());
  assert.equal(config.id, DEFAULT_AUTOMATION_ID);
  assert.equal(config.alias, DEFAULT_ALIAS);
  assert.ok(isManaged(config));
  assert.ok(config.description.includes(MANAGED_MARKER));
  assert.equal(entries.length, 4);
  assert.deepEqual(skipped.map((s) => s.name), ['Uden handling']);
  assert.equal(config.triggers.length, 4);
  const branches = config.actions[0].choose;
  assert.equal(branches.length, 4);
  config.triggers.forEach((trigger, i) => {
    assert.equal(trigger.trigger, 'event');
    assert.equal(trigger.event_type, 'esphome.beo5_button');
    assert.equal(trigger.id, trigger.event_data.code);
    assert.deepEqual(branches[i].conditions, [{ condition: 'trigger', id: trigger.id }]);
  });
  assert.deepEqual(config.triggers.map((x) => x.id), ['B5.E0:00', 'B5.E0:01', 'B5.E0:03', 'B5.E0:04']);
  assert.deepEqual(branches[0].sequence, [{ action: 'light.toggle', target: { entity_id: 'light.stue' } }]);
  assert.deepEqual(branches[3].sequence, [{ action: 'light.turn_off', target: { area_id: 'stue' } }]);
  assert.deepEqual(codesIn(config), new Set(['B5.E0:00', 'B5.E0:01', 'B5.E0:03', 'B5.E0:04']));
});

test('id, alias, event and ESPHome device can be chosen', () => {
  const { config } = buildAutomation(sampleDesign(), { id: ' My Beo5 buttons! ', alias: 'Remote control', event: 'beo5 living room', deviceId: 'abc123' });
  assert.equal(config.id, 'my_beo5_buttons');
  assert.equal(config.alias, 'Remote control');
  assert.equal(config.triggers[0].event_type, 'esphome.beo5_living_room');
  assert.deepEqual(config.triggers[0].event_data, { code: 'B5.E0:00', device_id: 'abc123' });
  assert.equal(normaliseAutomationId(''), DEFAULT_AUTOMATION_ID);
  assert.equal(normaliseAutomationId('***'), DEFAULT_AUTOMATION_ID);
  // The same design gives the same id and content every time (stable).
  assert.ok(sameAutomation(buildAutomation(sampleDesign()).config, buildAutomation(sampleDesign()).config));
});

test('YAML: reads back to exactly the same object that is sent as JSON', () => {
  const design = sampleDesign();
  const { config } = buildAutomation(design);
  const list = parseYaml(managedAutomationYaml(design));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], config);
  const editor = parseYaml(managedAutomationYaml(design, { form: 'editor' }));
  assert.deepEqual(editor, config);
  const text = managedAutomationYaml(design);
  assert.match(text, /^# .*2024\.10/m);
  assert.match(text, /B5\.E0:02 = Uden handling: no action chosen/);
  assert.match(text, /^    - trigger: "event"$/m);
});

test('empty design: valid YAML without triggers', () => {
  const design = createDesign('Tom');
  const { config } = buildAutomation(design);
  assert.deepEqual(config.triggers, []);
  assert.deepEqual(config.actions, []);
  const parsed = parseYaml(managedAutomationYaml(design));
  assert.deepEqual(parsed[0].triggers, []);
  assert.match(managedAutomationYaml(design), /No HA buttons have an action yet/);
});

test('the event code in the ESPHome YAML matches the automation for every ESPHome version', () => {
  const design = sampleDesign();
  const { config } = buildAutomation(design, { event: 'esphome.beo5_button' });
  const wanted = new Map(config.triggers.map((x) => [x.event_data.code, x.event_type]));
  for (const version of ESPHOME_VERSIONS) {
    const rx = parseYaml(receiverYaml(design, { version: version.id }));
    const sent = rx.remote_receiver.on_nec.then.map((step) => step.if.then[0]['homeassistant.event']);
    for (const event of sent) {
      if (!wanted.has(event.data.code)) continue;
      assert.equal(event.event, wanted.get(event.data.code), `${version.id}: same event name`);
      wanted.delete(event.data.code);
    }
    assert.equal(wanted.size, 0, `${version.id}: every branch is reachable`);
    config.triggers.forEach((x) => wanted.set(x.event_data.code, x.event_type));
  }
});

test('isManaged and sameAutomation', () => {
  assert.equal(isManaged({ description: 'Min egen' }), false);
  assert.equal(isManaged({}), false);
  assert.equal(isManaged(null), false);
  const a = { alias: 'x', mode: 'parallel', triggers: [{ trigger: 'event', id: 'a' }], actions: [] };
  const b = { actions: [], triggers: [{ id: 'a', trigger: 'event' }], mode: 'parallel', alias: 'x', description: 'other' };
  assert.ok(sameAutomation(a, b), 'key order does not matter');
  assert.ok(!sameAutomation(a, { ...b, triggers: [] }));
});

test('toYaml: strings are quoted, numbers and empty lists', () => {
  assert.equal(toYaml({ a: 'x: y', b: 1.5, c: [], d: { e: [{ f: true }] } }), 'a: "x: y"\nb: 1.5\nc: []\nd:\n  e:\n    - f: true');
  assert.deepEqual(parseYaml(toYaml({ a: 'x: y', b: 1.5, c: [], d: { e: [{ f: true, g: 'æ"ø' }] } })), { a: 'x: y', b: 1.5, c: [], d: { e: [{ f: true, g: 'æ"ø' }] } });
});
