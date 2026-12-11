// "Create room from Home Assistant": captions, icons, pages and "All off".
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesign, createZone } from '../../js/design/model.js';
import { triggerAction } from '../../js/ha/actions.js';
import { buildAutomation } from '../../js/ha/automation.js';
import { listEntityIcons } from '../../js/ha/entity-icons.js';
import { CAPTION_MAX, buildRoom, captionProblem, entityAreas, roomCandidates, roomRows, shortCaption } from '../../js/ha/room.js';
import { listTriggers } from '../../js/ha/triggers.js';
import { FAKE_DEVICES, FAKE_ENTITIES, FAKE_STATES } from './fake-ha.mjs';

const icon = (name) => ({ id: `img-${name}`, name, width: 15, height: 15, dataUrl: 'data:image/png;base64,AAAA' });

test('shortCaption removes the area name and warns about captions that are too long', () => {
  assert.equal(shortCaption('Stue loft', 'Stue'), 'Loft');
  assert.equal(shortCaption('Gulvlampe i stuen', 'Stuen'), 'Gulvlampe');
  assert.equal(shortCaption('Lampe - Stue', 'Stue'), 'Lampe');
  assert.equal(shortCaption('Stue', 'Stue'), 'Stue', 'would become empty: kept');
  assert.equal(shortCaption('køkken spots', 'Stue'), 'Køkken spots');
  assert.equal(shortCaption('Stuehus lampe', 'Stue'), 'Stuehus lampe', 'only whole words are removed');
  assert.equal(captionProblem('Loft'), null);
  assert.equal(captionProblem('x'.repeat(CAPTION_MAX)), null);
  assert.match(captionProblem('Vindueslampe venstre'), /20 characters; at most 12/);
  assert.match(captionProblem('  '), /caption/);
});

test('the entities in an area are found via the entity\'s or the device\'s area', () => {
  const areaOf = entityAreas({ entities: FAKE_ENTITIES, devices: FAKE_DEVICES });
  assert.equal(areaOf.get('light.stue'), 'stue', 'via the device');
  assert.equal(areaOf.get('light.stue_gulvlampe'), 'stue', 'own area');
  assert.equal(areaOf.get('light.kokken_spots'), 'kokken');
  assert.equal(areaOf.has('remote.stue'), false);
  const entities = listEntityIcons({ states: FAKE_STATES, entities: FAKE_ENTITIES });
  const stue = roomCandidates(entities, areaOf, 'stue');
  assert.deepEqual(stue.map((e) => e.entityId), ['light.stue_gulvlampe', 'light.stue', 'light.stue_vindueslampe_venstre', 'switch.stue_juletrae', 'cover.stue_persienne', 'scene.film', 'script.godnat', 'media_player.stue_tv']);
  assert.ok(!stue.some((e) => e.domain === 'climate'), 'only lights, switches, covers, scenes, scripts and media players');
  const rows = roomRows(stue, 'Stue');
  assert.deepEqual(rows.map((r) => r.caption), ['Gulvlampe i stuen', 'Loft', 'Vindueslampe venstre', 'Juletræ', 'Persienne', 'Filmaften', 'Godnat', 'TV']);
  assert.ok(rows[0].problem && rows[2].problem && !rows[1].problem);
  assert.deepEqual(rows.map((r) => r.actionId), ['light.toggle', 'light.toggle', 'light.toggle', 'switch.toggle', 'cover.toggle', 'scene.turn_on', 'script.turn_on', 'media_player.toggle']);
  assert.deepEqual(rows.filter((r) => r.checked).map((r) => r.domain), ['light', 'light', 'light', 'switch', 'cover', 'scene']);
});

test('buildRoom: new zone, source, HA buttons with the icon on the left and the default action', () => {
  const design = createDesign('Test');
  const result = buildRoom(design, {
    areaId: 'stue',
    areaName: 'Stue',
    items: [
      { entityId: 'light.stue', caption: 'Loft', icon: 'mdi:lightbulb' },
      { entityId: 'light.stue_gulvlampe', caption: 'Gulvlampe', icon: 'mdi:lightbulb' },
      { entityId: 'cover.stue_persienne', caption: 'Persienne', actionId: 'cover.close_cover', icon: 'mdi:blinds' },
      { entityId: 'scene.film', caption: 'Vindueslampe venstre', icon: 'mdi:movie-open' },
    ],
    allOff: { caption: 'Alt fra', icon: 'mdi:lightbulb-off' },
    icons: { 'mdi:lightbulb': icon('pære'), 'mdi:blinds': icon('persienne'), 'mdi:lightbulb-off': icon('sluk') },
  });
  assert.equal(design.zones.length, 1);
  assert.equal(result.zone.name, 'Stue');
  assert.equal(result.source.name, 'Home Assistant');
  assert.equal(result.source.kind, 'other');
  assert.deepEqual(result.buttons.map((b) => b.label), ['Loft', 'Gulvlampe', 'Persienne', 'Vindueslampe venstre', 'Alt fra']);
  const [loft, gulv, persienne, film, allOff] = result.buttons;
  assert.equal(loft.imageId, 'img-pære');
  assert.equal(gulv.imageId, 'img-pære', 'the same icon is reused');
  assert.equal(loft.imagePosition, 'left');
  assert.equal(Object.keys(design.images).length, 3);
  assert.equal(film.imageId, undefined, 'the icon could not be fetched');
  assert.ok(result.warnings.some((w) => w.includes('Vindueslampe venstre') && w.includes('at most 12')));
  assert.ok(result.warnings.some((w) => w.includes('mdi:movie-open')));
  for (const b of result.buttons) assert.equal(b.position, undefined, 'floats freely, so pages fill in order');
  assert.deepEqual(triggerAction(loft.events.short[0]), { action: 'light.toggle', target: { entity_id: 'light.stue' } });
  assert.equal(loft.events.short[0].origin.ha.entity, 'light.stue');
  assert.equal(loft.events.short[0].origin.ha.name, 'Stue Loft');
  assert.deepEqual(triggerAction(persienne.events.short[0]).action, 'cover.close_cover');
  assert.deepEqual(triggerAction(allOff.events.short[0]), { action: 'light.turn_off', target: { area_id: 'stue' } });
  // Each button has its own code, and the automation gets one branch per button.
  const slots = listTriggers(design).map((e) => e.slot);
  assert.equal(new Set(slots).size, 5);
  assert.equal(buildAutomation(design).config.actions[0].choose.length, 5);
  assert.equal(result.pages, 1);
});

test('buildRoom: more than 12 buttons overflow onto page 2; added to the chosen zone', () => {
  const design = createDesign('Test');
  const zone = createZone('Min stue');
  design.zones.push(zone);
  const items = Array.from({ length: 14 }, (_, i) => ({ entityId: `light.l${i}`, caption: `Lys ${i + 1}` }));
  const result = buildRoom(design, { areaId: 'stue', areaName: 'Stue', zoneId: zone.id, sourceName: 'Stue', items, allOff: null });
  assert.equal(design.zones.length, 1);
  assert.equal(result.zone, zone);
  assert.equal(result.source.name, 'Stue');
  assert.equal(result.buttons.length, 14);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.warnings, []);
  assert.throws(() => buildRoom(design, { areaId: 'stue', areaName: 'Stue', items: [], allOff: null }), /at least one/);
  assert.throws(() => buildRoom(design, { areaId: 'stue', areaName: 'Stue', zoneId: 'does-not-exist', items }), /no longer exists/);
});
