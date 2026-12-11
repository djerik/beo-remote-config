// Icons for entities in Home Assistant.
//
// An entity can have its own icon (set by the user or by the integration); it
// appears as "mdi:name" in the entity's attributes or in the entity registry. If it does
// not have one, Home Assistant shows a default icon based on the domain. The table
// below imitates those default icons from memory; it is NOT
// checked against Home Assistant's source code and may differ in details. Therefore
// each suggestion is marked with whether it is the entity's own icon or a guess.

/** Domains that make sense to trigger from a button, in the order they are shown. */
export const ACTIONABLE_DOMAINS = Object.freeze([
  'light', 'switch', 'scene', 'script', 'cover', 'media_player', 'fan', 'climate', 'lock',
  'vacuum', 'input_boolean', 'automation', 'button', 'input_button', 'humidifier',
  'water_heater', 'siren', 'valve', 'lawn_mower', 'remote', 'alarm_control_panel', 'group',
]);

const DOMAIN_ICONS = Object.freeze({
  light: 'lightbulb',
  switch: 'toggle-switch-variant',
  scene: 'palette',
  script: 'script-text',
  cover: 'window-shutter',
  media_player: 'cast',
  fan: 'fan',
  climate: 'thermostat',
  lock: 'lock',
  vacuum: 'robot-vacuum',
  input_boolean: 'toggle-switch-outline',
  automation: 'robot',
  button: 'button-pointer',
  input_button: 'button-pointer',
  humidifier: 'air-humidifier',
  water_heater: 'water-boiler',
  siren: 'bullhorn',
  valve: 'pipe-valve',
  lawn_mower: 'robot-mower',
  remote: 'remote',
  alarm_control_panel: 'shield',
  group: 'google-circles-communities',
});

const DEVICE_CLASS_ICONS = Object.freeze({
  cover: {
    blind: 'blinds', curtain: 'curtains', garage: 'garage', gate: 'gate', door: 'door',
    shade: 'roller-shade', shutter: 'window-shutter', window: 'window-closed', awning: 'awning-outline',
  },
  media_player: { tv: 'television', speaker: 'speaker', receiver: 'audio-video' },
  switch: { outlet: 'power-plug', switch: 'toggle-switch-variant' },
});

const ICON_NAME = /^mdi:([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/**
 * The icon for one entity.
 * @param {{entity_id: string, attributes?: object}} state  from get_states
 * @param {{icon?: string|null, original_icon?: string|null}} [entry]  from the entity registry
 * @returns {{icon: string, own: boolean}|null}  icon = "mdi:name"; own = the entity's own icon (otherwise a guess based on the domain)
 */
export function entityIcon(state, entry) {
  const candidates = [entry?.icon, state?.attributes?.icon, entry?.original_icon];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && ICON_NAME.test(candidate.trim().toLowerCase())) {
      return { icon: candidate.trim().toLowerCase(), own: true };
    }
  }
  const domain = String(state?.entity_id ?? '').split('.')[0];
  const deviceClass = String(state?.attributes?.device_class ?? '');
  const name = DEVICE_CLASS_ICONS[domain]?.[deviceClass] ?? DOMAIN_ICONS[domain];
  return name ? { icon: `mdi:${name}`, own: false } : null;
}

/**
 * Entities that can be chosen for an HA button, with name and icon.
 * @param {{states?: object[], entities?: object[]|null}} answers  replies from get_states and the entity registry
 * @returns {{entityId: string, name: string, domain: string, icon: string|null, own: boolean}[]}
 */
export function listEntityIcons({ states, entities } = {}) {
  const registry = new Map((Array.isArray(entities) ? entities : []).map((e) => [e?.entity_id, e]));
  const out = [];
  for (const state of Array.isArray(states) ? states : []) {
    const entityId = String(state?.entity_id ?? '');
    const domain = entityId.split('.')[0];
    if (!ACTIONABLE_DOMAINS.includes(domain)) continue;
    const entry = registry.get(entityId);
    if (entry && (entry.disabled_by || entry.hidden_by)) continue;
    const found = entityIcon(state, entry);
    const name = String(state.attributes?.friendly_name ?? entry?.name ?? entry?.original_name ?? entityId).trim() || entityId;
    out.push({ entityId, name, domain, icon: found?.icon ?? null, own: found?.own ?? false });
  }
  const order = (d) => ACTIONABLE_DOMAINS.indexOf(d);
  return out.sort((a, b) => order(a.domain) - order(b.domain) || a.name.localeCompare(b.name));
}
