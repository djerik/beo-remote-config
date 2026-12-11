// "Create room from Home Assistant": an area in Home Assistant becomes a zone
// with one source whose screen buttons are HA buttons, one per chosen entity.
//
// Measured on a real Beo5: a cell is 107×50 px, 4×3 cells per page, and a
// text of more than about 12 characters does not fit in a cell. With an icon on the
// left there is a little less room; 12 is therefore an upper limit, not a guarantee.
// The buttons get no fixed position, so the 13th and following flow over to page 2
// etc., which the compilation in js/cfg/ already handles.
//
// Pure logic without DOM; can run in Node. The icons are drawn by the UI
// (images.js) and passed in as finished images.

import { createButton, createSource, createZone } from '../design/model.js';
import { t } from '../i18n.js';
import { defaultActionId, makeAction } from './actions.js';
import { cleanName, makeTriggerCode, nextFreeSlot } from './triggers.js';

/** At most this many characters in a button's caption. */
export const CAPTION_MAX = 12;
/** Buttons per page (4 rows × 3 columns). */
export const BUTTONS_PER_PAGE = 12;
/** Domains the wizard offers, in the order they are shown. */
/** The icon on "All off". */
export const ALL_OFF_ICON = 'mdi:lightbulb-off';
export const ROOM_DOMAINS = Object.freeze(['light', 'switch', 'cover', 'scene', 'script', 'media_player']);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A short suggestion for the button's caption: the area's name is removed from the entity's name
 * ("Living room ceiling" in the area "Living room" → "Ceiling"), and the first letter is capitalised.
 * Not abbreviated; if the text is too long, a warning is shown (captionProblem).
 */
export function shortCaption(name, areaName = '') {
  let text = String(name ?? '').replace(/\s+/g, ' ').trim();
  const area = String(areaName ?? '').trim();
  if (area) {
    const stripped = text
      .replace(new RegExp(`^${escape(area)}(?:\\s*[-–:/]\\s*|\\s+)`, 'i'), '')
      .replace(new RegExp(`(?:\\s*[-–:/]\\s*|\\s+)(?:i\\s+|in\\s+)?${escape(area)}$`, 'i'), '')
      .trim();
    if (stripped) text = stripped;
  }
  return text ? text[0].toLocaleUpperCase('da') + text.slice(1) : '';
}

/** null if the caption can be used; otherwise an explanation. */
export function captionProblem(caption) {
  const text = String(caption ?? '').trim();
  if (!text) return t('The button needs a caption.');
  if ([...text].length > CAPTION_MAX) return t('{n} characters; at most {max} fit on the button.', { n: [...text].length, max: CAPTION_MAX });
  return null;
}

/**
 * Which area each entity belongs to: the entity's own area, otherwise its device's.
 * @param {{entities?: object[]|null, devices?: object[]|null}} registries
 * @returns {Map<string, string>} entity_id → area_id
 */
export function entityAreas({ entities, devices } = {}) {
  const deviceArea = new Map((Array.isArray(devices) ? devices : []).map((d) => [d?.id, d?.area_id ?? null]));
  const out = new Map();
  for (const entry of Array.isArray(entities) ? entities : []) {
    const area = entry?.area_id || (entry?.device_id ? deviceArea.get(entry.device_id) : null);
    if (entry?.entity_id && area) out.set(entry.entity_id, area);
  }
  return out;
}

/**
 * The entities in an area that the wizard offers.
 * @param {{entityId:string, name:string, domain:string, icon:string|null}[]} entities  from listEntityIcons
 * @param {Map<string,string>} areaOf  from entityAreas
 * @param {string} areaId
 */
export function roomCandidates(entities, areaOf, areaId) {
  const order = (d) => ROOM_DOMAINS.indexOf(d);
  return (entities ?? [])
    .filter((e) => ROOM_DOMAINS.includes(e.domain) && areaOf.get(e.entityId) === areaId)
    .sort((a, b) => order(a.domain) - order(b.domain) || a.name.localeCompare(b.name));
}

/**
 * Suggestions for the rows in the wizard: caption, default action and whether the caption is too long.
 * Lights and switches are preselected; the rest are chosen by the user.
 */
export function roomRows(candidates, areaName) {
  return candidates.map((e) => {
    const caption = shortCaption(e.name, areaName);
    return {
      entityId: e.entityId,
      name: e.name,
      domain: e.domain,
      icon: e.icon ?? null,
      caption,
      actionId: defaultActionId(e.entityId),
      checked: ['light', 'switch', 'cover', 'scene'].includes(e.domain),
      problem: captionProblem(caption),
    };
  });
}

/** The button "All off": turn off all lights in the area. */
export function allOffAction(areaId) {
  return makeAction({ actionId: 'light.turn_off', areaId });
}

/**
 * Create the zone (or use an existing one) with the source and the HA buttons.
 * Modifies the design in place; called inside store.update().
 *
 * @param {object} design
 * @param {Object} plan
 * @param {string} plan.areaId
 * @param {string} plan.areaName
 * @param {string|null} [plan.zoneId]       existing zone; otherwise a new one is created with the area's name
 * @param {string} [plan.sourceName]        default "Home Assistant"
 * @param {{entityId:string, caption:string, actionId?:string, data?:object, icon?:string|null}[]} plan.items
 * @param {{caption?:string, icon?:string|null}|null} [plan.allOff]   add "All off"
 * @param {Object.<string, object>} [plan.icons]  icon name ("mdi:…") → finished image (ImageAsset)
 * @returns {{zone:object, source:object, buttons:object[], pages:number, warnings:string[]}}
 */
export function buildRoom(design, plan) {
  const items = (plan.items ?? []).filter((item) => item && item.entityId);
  if (items.length === 0 && !plan.allOff) throw new Error(t('Choose at least one entity.'));
  let zone = plan.zoneId ? design.zones.find((z) => z.id === plan.zoneId) : null;
  if (plan.zoneId && !zone) throw new Error(t('The zone no longer exists.'));
  if (!zone) {
    zone = createZone(cleanName(plan.areaName) || t('Room'));
    design.zones.push(zone);
  }
  const source = createSource(cleanName(plan.sourceName) || 'Home Assistant', 'other');
  zone.sources.push(source);

  const warnings = [];
  const usedImages = new Map(); // icon name → id in design.images (reused)
  const imageFor = (icon) => {
    if (!icon) return null;
    if (usedImages.has(icon)) return usedImages.get(icon);
    const asset = plan.icons?.[icon];
    if (!asset) return null;
    design.images[asset.id] = asset;
    usedImages.set(icon, asset.id);
    return asset.id;
  };
  const addButton = (caption, triggerName, extra, icon) => {
    const label = String(caption ?? '').replace(/\s+/g, ' ').trim();
    const problem = captionProblem(label);
    if (problem) warnings.push(`"${label}": ${problem}`);
    const button = createButton(label);
    const code = makeTriggerCode(nextFreeSlot(design), triggerName, extra);
    button.events.short.push(code);
    const imageId = imageFor(icon);
    if (imageId) {
      button.imageId = imageId;
      button.imagePosition = 'left';
    } else if (icon) {
      warnings.push(t('"{label}": the icon {icon} could not be fetched; the button has text only.', { label, icon }));
    }
    // The code must be in the design before the next free slot is found.
    source.buttons.push(button);
    return button;
  };

  for (const item of items) {
    const action = makeAction({ actionId: item.actionId || defaultActionId(item.entityId), entityId: item.entityId, data: item.data });
    const name = cleanName(`${zone.name} ${item.caption}`.trim()) || item.entityId;
    addButton(item.caption, name, { entity: item.entityId, action }, item.icon ?? null);
  }
  if (plan.allOff) {
    const caption = plan.allOff.caption || t('All off');
    addButton(caption, cleanName(`${zone.name} ${caption}`), { action: allOffAction(plan.areaId) }, plan.allOff.icon ?? null);
  }
  const pages = Math.max(1, Math.ceil(source.buttons.length / BUTTONS_PER_PAGE));
  return { zone, source, buttons: source.buttons, pages, warnings };
}
