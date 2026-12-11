// Actions per domain and how they are stored with an HA button's code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { DOMAIN_ACTIONS, actionChoices, defaultActionId, describeAction, isValidAction, makeAction, parseDataText, setTriggerAction, triggerAction } from '../../js/ha/actions.js';
import { allocateTrigger, fixDuplicates, listTriggers, renameTrigger } from '../../js/ha/triggers.js';

test('the default action per domain is the most natural one', () => {
  const expected = {
    light: 'light.toggle',
    switch: 'switch.toggle',
    input_boolean: 'input_boolean.toggle',
    fan: 'fan.toggle',
    scene: 'scene.turn_on',
    script: 'script.turn_on',
    cover: 'cover.toggle',
    media_player: 'media_player.toggle',
    climate: 'climate.toggle',
    lock: 'lock.lock',
    vacuum: 'vacuum.start',
    button: 'button.press',
    input_button: 'input_button.press',
    automation: 'automation.trigger',
  };
  for (const [domain, id] of Object.entries(expected)) {
    assert.equal(defaultActionId(domain), id, domain);
    assert.equal(defaultActionId(`${domain}.noget`), id, `${domain}.noget`);
  }
  // Domains without their own list get Home Assistant's generic actions.
  assert.equal(defaultActionId('humidifier.stue'), 'homeassistant.toggle');
});

test('the lists are short and contain the expected actions', () => {
  const ids = (d) => actionChoices(d).map((c) => c.id);
  assert.deepEqual(ids('cover'), ['cover.toggle', 'cover.open_cover', 'cover.close_cover', 'cover.stop_cover']);
  assert.deepEqual(ids('lock'), ['lock.lock', 'lock.unlock'], 'lock.open (opens the door) is deliberately not offered');
  assert.ok(ids('media_player').includes('media_player.volume_up'));
  assert.ok(ids('media_player').includes('media_player.volume_down'));
  assert.ok(ids('media_player').includes('media_player.media_play_pause'));
  assert.deepEqual(ids('vacuum'), ['vacuum.start', 'vacuum.return_to_base', 'vacuum.pause', 'vacuum.stop']);
  assert.deepEqual(ids('scene'), ['scene.turn_on']);
  assert.deepEqual(ids('button'), ['button.press']);
  for (const [domain, list] of Object.entries(DOMAIN_ACTIONS)) {
    assert.ok(list.length >= 1 && list.length <= 8, domain);
    for (const a of list) assert.match(`${domain}.${a.service}`, /^[a-z_]+\.[a-z_]+$/);
  }
});

test('makeAction: target, data and errors', () => {
  assert.deepEqual(makeAction({ actionId: 'light.toggle', entityId: 'light.stue' }), { action: 'light.toggle', target: { entity_id: 'light.stue' } });
  assert.deepEqual(makeAction({ actionId: 'light.turn_off', areaId: 'stue' }), { action: 'light.turn_off', target: { area_id: 'stue' } });
  assert.deepEqual(makeAction({ actionId: 'climate.set_temperature', entityId: 'climate.stue', data: { temperature: '21,5' } }), { action: 'climate.set_temperature', target: { entity_id: 'climate.stue' }, data: { temperature: 21.5 } });
  assert.deepEqual(makeAction({ actionId: 'climate.set_temperature', entityId: 'climate.stue' }).data, { temperature: 21 });
  assert.throws(() => makeAction({ actionId: 'climate.set_temperature', entityId: 'climate.stue', data: { temperature: 99 } }), /from 5 to 35/);
  // Typed by hand: an unknown action and extra data are kept.
  assert.deepEqual(makeAction({ actionId: 'light.turn_on', entityId: 'light.stue', data: { brightness_pct: 50 } }), { action: 'light.turn_on', target: { entity_id: 'light.stue' }, data: { brightness_pct: 50 } });
  assert.deepEqual(makeAction({ actionId: 'switch.turn_on', entityId: 'switch.x' }).target, { entity_id: 'switch.x' });
  assert.throws(() => makeAction({ actionId: 'toggle', entityId: 'light.stue' }), /action name/);
  assert.throws(() => makeAction({ actionId: 'light.toggle', entityId: 'Stue loft' }), /entity ID/);
  assert.throws(() => makeAction({ actionId: 'light.toggle' }), /Pick an entity/);
});

test('parseDataText and isValidAction', () => {
  assert.equal(parseDataText('  '), undefined);
  assert.deepEqual(parseDataText('{"brightness_pct": 50}'), { brightness_pct: 50 });
  assert.throws(() => parseDataText('[1]'), /JSON/);
  assert.throws(() => parseDataText('{brightness'), /JSON/);
  assert.equal(isValidAction({ action: 'light.toggle', target: { entity_id: 'light.a' } }), true);
  assert.equal(isValidAction({ action: 'light.toggle', target: { entity_id: ['light.a', 'light.b'] } }), true);
  assert.equal(isValidAction({ action: 'light.toggle', target: {} }), false);
  assert.equal(isValidAction({ action: 'light.toggle', target: { entity_id: 'Ikke et id' } }), false);
  assert.equal(isValidAction({ action: 'light', target: { entity_id: 'light.a' } }), false);
  assert.equal(isValidAction(null), false);
  assert.equal(describeAction({ action: 'light.turn_off', target: { area_id: 'stue' } }), 'light.turn_off → the area stue');
});

function designWithTrigger() {
  const design = createDesign('Test');
  const zone = createZone('Stue');
  const source = createSource('HA');
  const button = createButton('Lys');
  source.buttons.push(button);
  zone.sources.push(source);
  design.zones.push(zone);
  const action = makeAction({ actionId: 'light.toggle', entityId: 'light.stue' });
  button.events.short.push(allocateTrigger(design, 'Lys', { entity: 'light.stue', action }));
  return { design, zone, source, button, action };
}

test('the action is stored in the code origin and survives renaming, JSON and duplicates', () => {
  const { design, source, button, action } = designWithTrigger();
  const code = button.events.short[0];
  assert.deepEqual(code.origin.ha, { trigger: true, name: 'Lys', entity: 'light.stue', action });
  assert.equal(code.origin.db, 'home-assistant');
  assert.deepEqual(triggerAction(code), action);
  assert.ok(renameTrigger(code, 'Loftlys'));
  assert.equal(code.origin.ha.name, 'Loftlys');
  assert.deepEqual(code.origin.ha.action, action, 'renaming keeps the action');
  assert.equal(code.origin.ha.entity, 'light.stue');
  // Through JSON (save/open design file).
  const reread = JSON.parse(JSON.stringify(design));
  assert.deepEqual(triggerAction(reread.zones[0].sources[0].buttons[0].events.short[0]), action);
  // "Duplicate": the copy gets a new code but the same action.
  source.buttons.push(structuredClone(button));
  assert.equal(fixDuplicates(design), 1);
  const [first, second] = listTriggers(design);
  assert.notEqual(first.slot, second.slot);
  assert.deepEqual(triggerAction(second.code), action);
});

test('setTriggerAction sets, changes and removes the action', () => {
  const { button } = designWithTrigger();
  const code = button.events.short[0];
  const next = makeAction({ actionId: 'light.turn_off', entityId: 'light.gang' });
  setTriggerAction(code, { action: next });
  assert.deepEqual(code.origin.ha.action, next);
  assert.equal(code.origin.ha.entity, 'light.gang');
  next.target.entity_id = 'light.ændret';
  assert.equal(code.origin.ha.action.target.entity_id, 'light.gang', 'stored as a copy');
  setTriggerAction(code, { action: null, entity: null });
  assert.equal(code.origin.ha.action, undefined);
  assert.equal(code.origin.ha.entity, undefined);
  assert.equal(triggerAction(code), null);
  assert.throws(() => setTriggerAction(code, { action: { action: 'x' } }), /incomplete/);
});
