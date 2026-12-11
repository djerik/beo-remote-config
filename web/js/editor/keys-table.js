// The table of physical keys and wheels, for one source or for a whole zone.
//
// A source's own keys take precedence. Keys the source does not have itself come
// from the zone (zone.hardKeys), and otherwise from the remote's default. The table
// shows, for each key, where its codes come from.

import { EVENTS, HARD_KEYS } from '../design/model.js';
import { effectiveKey } from './activity.js';
import { renderCodeList, summariseCodes } from './codes.js';
import { t } from '../i18n.js';
import { h } from './dom.js';

const hasCodes = (events) => Boolean(events) && Object.values(events).some((list) => Array.isArray(list) && list.length);

function eventLines(events) {
  return EVENTS.filter((event) => events?.[event.name]?.length).map((event) => h('div', null, h('span', { class: 'muted' }, `${event.label}: `), summariseCodes(events[event.name])));
}

/**
 * @param {import('./store.js').Store} store
 * @param {Object} options
 * @param {object} options.zone
 * @param {object|null} options.source   null = the zone's own keys
 */
export function renderKeysTable(store, { zone, source }) {
  const forZone = !source;
  const ids = { zoneId: zone.id, sourceId: source?.id ?? null };
  const uiKey = forZone ? 'zoneKey' : 'hardKey';
  const locate = (design) => {
    const z = design.zones.find((x) => x.id === ids.zoneId);
    return forZone ? z : z?.sources.find((s) => s.id === ids.sourceId);
  };
  const owner = forZone ? zone : source;
  const rows = [];

  for (const key of HARD_KEYS) {
    const own = owner.hardKeys?.[key.name];
    const mine = hasCodes(own);
    const effective = forZone ? null : effectiveKey(zone, source, key.name);
    const open = store.ui[uiKey] === key.name;
    let sends;
    if (mine) {
      sends = [forZone ? null : h('span', { class: 'badge key-from key-from-source' }, t('the source’s own')), ...eventLines(own)];
    } else if (effective?.from === 'zone') {
      sends = [h('span', { class: 'badge key-from key-from-zone', title: t('The key is set for the whole room and applies because the source does not have it itself.') }, t('from the zone {zone}', { zone: zone.name || '' }).trim()), ...eventLines(effective.events)];
    } else {
      sends = h('span', { class: 'muted' }, t('default'));
    }
    // In the zone's table: which sources have their own version of the key and therefore do not follow the zone.
    const overriding = forZone && mine ? zone.sources.filter((s) => hasCodes(s.hardKeys?.[key.name])).map((s) => s.name || t('(no name)')) : [];
    rows.push(
      h(
        'tr',
        { class: open ? 'open' : '', dataset: { key: key.name, from: mine ? (forZone ? 'zone' : 'source') : (effective?.from ?? 'default') } },
        h('th', { scope: 'row' }, key.label),
        h('td', { class: 'wrap' }, sends, overriding.length ? h('div', { class: 'hint' }, t('Does not apply in {names}, which have their own.', { names: overriding.join(', ') })) : null),
        h(
          'td',
          { class: 'actions' },
          h(
            'button',
            {
              type: 'button',
              class: 'small',
              dataset: { action: forZone ? 'edit-zone-key' : 'edit-key', fk: `${uiKey}-edit-${key.name}` },
              'aria-expanded': String(open),
              onclick: () => store.setUi({ [uiKey]: open ? null : key.name }),
            },
            open ? t('Close') : t('Edit'),
          ),
          mine
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'small',
                  dataset: { fk: `${uiKey}-reset-${key.name}` },
                  onclick: () =>
                    store.update((design) => {
                      const target = locate(design);
                      if (target?.hardKeys) delete target.hardKeys[key.name];
                    }),
                },
                !forZone && hasCodes(zone.hardKeys?.[key.name]) ? t('Use the zone’s') : t('Reset'),
              )
            : null,
        ),
      ),
    );
    if (open) {
      rows.push(
        h(
          'tr',
          { class: 'key-editor' },
          h(
            'td',
            { colSpan: 3 },
            !forZone && !mine && effective?.from === 'zone'
              ? h('p', { class: 'hint' }, t('The key follows the zone. If you add a code here, the source gets its own version of the key, and the zone’s no longer applies to this source.'))
              : null,
            EVENTS.map((event) =>
              renderCodeList(store, {
                title: event.label,
                key: `${forZone ? 'zonekey' : 'key'}-${owner.id}-${key.name}-${event.name}`,
                read: (design) => locate(design)?.hardKeys?.[key.name]?.[event.name],
                write: (design) => {
                  const target = locate(design);
                  if (!target) throw new Error(forZone ? t('The zone no longer exists.') : t('The source no longer exists.'));
                  const keyEvents = ((target.hardKeys ??= {})[key.name] ??= {});
                  return (keyEvents[event.name] ??= []);
                },
              }),
            ),
          ),
        ),
      );
    }
  }

  return h(
    'div',
    { class: 'table-scroll' },
    h(
      'table',
      { class: 'keys-table', dataset: { role: forZone ? 'zone-keys' : 'source-keys' } },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('Key')), h('th', { scope: 'col' }, t('Sends')), h('th', { scope: 'col' }, ''))),
      h('tbody', null, rows),
    ),
  );
}

/** Number of keys the zone has set itself. */
export function zoneKeyCount(zone) {
  return Object.values(zone?.hardKeys || {}).filter(hasCodes).length;
}
