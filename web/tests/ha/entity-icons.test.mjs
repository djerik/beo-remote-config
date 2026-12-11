// Icons for entities in Home Assistant. Run with: node --test "web/tests/ha/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONABLE_DOMAINS, entityIcon, listEntityIcons } from '../../js/ha/entity-icons.js';

test('the entity\'s own icon takes precedence, in the order registry, attribute, integration', () => {
  const state = { entity_id: 'light.stue', attributes: { icon: 'mdi:floor-lamp' } };
  assert.deepEqual(entityIcon(state, { icon: 'mdi:sofa', original_icon: 'mdi:lamp' }), { icon: 'mdi:sofa', own: true });
  assert.deepEqual(entityIcon(state, { icon: null, original_icon: 'mdi:lamp' }), { icon: 'mdi:floor-lamp', own: true });
  assert.deepEqual(entityIcon({ entity_id: 'light.stue', attributes: {} }, { original_icon: 'mdi:lamp' }), { icon: 'mdi:lamp', own: true });
  assert.deepEqual(entityIcon({ entity_id: 'light.stue', attributes: { icon: ' MDI:Ceiling-Light ' } }), { icon: 'mdi:ceiling-light', own: true });
});

test('without its own icon, a guess based on the domain is given, marked as a guess', () => {
  assert.deepEqual(entityIcon({ entity_id: 'light.gang', attributes: {} }), { icon: 'mdi:lightbulb', own: false });
  assert.deepEqual(entityIcon({ entity_id: 'cover.stue', attributes: { device_class: 'blind' } }), { icon: 'mdi:blinds', own: false });
  assert.deepEqual(entityIcon({ entity_id: 'cover.port', attributes: { device_class: 'garage' } }), { icon: 'mdi:garage', own: false });
  assert.deepEqual(entityIcon({ entity_id: 'cover.ukendt', attributes: { device_class: 'noget-nyt' } }), { icon: 'mdi:window-shutter', own: false });
  assert.deepEqual(entityIcon({ entity_id: 'media_player.tv', attributes: { device_class: 'tv' } }), { icon: 'mdi:television', own: false });
  assert.deepEqual(entityIcon({ entity_id: 'scene.film', attributes: {} }), { icon: 'mdi:palette', own: false });
  assert.equal(entityIcon({ entity_id: 'ukendt_type.x', attributes: {} }), null);
  assert.equal(entityIcon({}), null);
});

test('icons outside mdi and odd values are not used as the own icon', () => {
  for (const icon of ['hass:lightbulb', 'phu:hue-bulb', 'mdi:', 'mdi:Has Space', '<svg>', 42, null]) {
    assert.deepEqual(entityIcon({ entity_id: 'light.x', attributes: { icon } }), { icon: 'mdi:lightbulb', own: false }, String(icon));
  }
});

test('every selectable domain has a default icon', () => {
  for (const domain of ACTIONABLE_DOMAINS) {
    const found = entityIcon({ entity_id: `${domain}.x`, attributes: {} });
    assert.ok(found && /^mdi:[a-z0-9-]+$/.test(found.icon), domain);
  }
});

test('listEntityIcons: only triggerable domains, without hidden and disabled ones, sorted', () => {
  const states = [
    { entity_id: 'sensor.temperatur', attributes: { friendly_name: 'Temperatur' } },
    { entity_id: 'scene.film', attributes: { friendly_name: 'Filmaften' } },
    { entity_id: 'light.stue_loft', attributes: { friendly_name: 'Loftlampe stue', icon: 'mdi:ceiling-light' } },
    { entity_id: 'light.gang', attributes: { friendly_name: 'Gang' } },
    { entity_id: 'light.skjult', attributes: { friendly_name: 'Skjult' } },
    { entity_id: 'switch.slaaet_fra', attributes: { friendly_name: 'Slået fra' } },
    { entity_id: 'light.uden_navn', attributes: {} },
  ];
  const entities = [
    { entity_id: 'light.skjult', hidden_by: 'user' },
    { entity_id: 'switch.slaaet_fra', disabled_by: 'user' },
    { entity_id: 'light.gang', icon: 'mdi:coat-rack' },
  ];
  const list = listEntityIcons({ states, entities });
  // By domain (lights before scenes) and then by name; an entity without a name uses its id as the name.
  assert.deepEqual(list.map((e) => e.entityId), ['light.gang', 'light.uden_navn', 'light.stue_loft', 'scene.film']);
  assert.deepEqual(list[0], { entityId: 'light.gang', name: 'Gang', domain: 'light', icon: 'mdi:coat-rack', own: true });
  assert.equal(list[1].name, 'light.uden_navn');
  assert.deepEqual(list[2], { entityId: 'light.stue_loft', name: 'Loftlampe stue', domain: 'light', icon: 'mdi:ceiling-light', own: true });
  assert.deepEqual(list[3], { entityId: 'scene.film', name: 'Filmaften', domain: 'scene', icon: 'mdi:palette', own: false });
  // The registry may be missing, and empty responses give an empty list.
  assert.equal(listEntityIcons({ states, entities: null }).length, 6);
  assert.deepEqual(listEntityIcons(), []);
  assert.deepEqual(listEntityIcons({ states: null }), []);
});
