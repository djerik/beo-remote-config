// "Sound for the whole room": keys that apply to every source in a zone
// (zone.hardKeys), typically the wheel and mute on the amplifier or TV.

import { volumeKeys } from './activity.js';
import { summariseCodes } from './codes.js';
import { devicePicker, loadKnownDevice, setStatus } from './device-picker.js';
import { functionSelect, pickedIndex, sourcesMissing } from './device-wizard.js';
import { t, tn } from '../i18n.js';
import { append, errorText, h, openDialog } from './dom.js';
import { KEY_GROUPS, deviceName, proposeMapping } from './keymap.js';
import { renderKeysTable, zoneKeyCount } from './keys-table.js';
import { loadSources } from './modules.js';

const WHEEL = KEY_GROUPS.volume;
/** Like replaceChildren, but tolerates null and arrays (as in h()). */
const fill = (node, ...children) => {
  node.replaceChildren();
  append(node, children);
};
/** A translated sentence with {name} placeholders, some of which are filled with nodes (e.g. bold text). */
const sentence = (text, parts) => text.split(/(\{\w+\})/).map((piece) => (/^\{\w+\}$/.test(piece) && piece.slice(1, -1) in parts ? parts[piece.slice(1, -1)] : piece));
const names = (sources) => sources.map((s) => s.name || t('(no name)')).join(', ');
const hasCodes = (events) => Boolean(events) && Object.values(events).some((list) => Array.isArray(list) && list.length);

/** Sources in the zone that have one of the wheel's keys themselves and therefore do not follow the zone. */
export function sourcesWithOwnWheel(zone) {
  return zone.sources.filter((source) => WHEEL.some((key) => hasCodes(source.hardKeys?.[key])));
}

/** Short description of the zone's sound, or '' if the wheel is not set for the zone. */
export function zoneSoundSummary(zone) {
  const up = zone.hardKeys?.WheelRight?.short;
  return up?.length ? summariseCodes(up) : '';
}

/**
 * The "Keys for the whole room" card below the zone's name.
 * @param {import('./store.js').Store} store
 * @param {object} zone
 * @param {(kind: string, text: string) => void} say
 */
export function renderZoneKeysCard(store, zone, say) {
  const count = zoneKeyCount(zone);
  const open = Boolean(store.ui.zoneKeysOpen);
  const sound = zoneSoundSummary(zone);
  const own = sourcesWithOwnWheel(zone);
  return h(
    'div',
    { class: 'card zone-keys', dataset: { role: 'zone-keys-card' } },
    h(
      'div',
      { class: 'card-heading-row' },
      h('h3', null, t('Sound and keys for the whole room')),
      h(
        'div',
        { class: 'button-row compact' },
        h('button', { type: 'button', class: 'small', dataset: { action: 'zone-sound', fk: 'zone-sound' }, onclick: () => openZoneSoundDialog({ store, zoneId: zone.id, say }) }, sound ? t('Change sound device…') : t('Choose sound device…')),
        h(
          'button',
          { type: 'button', class: 'small', dataset: { action: 'zone-keys-toggle', fk: 'zone-keys-toggle' }, 'aria-expanded': String(open), onclick: () => store.setUi({ zoneKeysOpen: !open, zoneKey: null }) },
          open ? t('Hide the keys') : count ? t('Show all keys ({n})', { n: count }) : t('Show all keys'),
        ),
      ),
    ),
    h(
      'p',
      { class: 'hint', dataset: { role: 'zone-sound-summary' } },
      sound
        ? sentence(t('The wheel controls {device} in all the zone’s sources ({codes}).'), { device: h('strong', null, sound.replace(/:.*$/, '') || sound), codes: sound })
        : t('The sound follows each source separately. Choose one device, e.g. the amplifier, if the wheel and mute should always control it, whichever source is selected.'),
      sound ? ` ${t('This applies inside the sources; on the zone’s own screen, before a source is selected, the wheel uses the remote’s default.')}` : '',
      sound && own.length ? ` ${tn(own.length, 'Except {names}, which has its own wheel.', 'Except {names}, which have their own wheel.', { names: names(own) })}` : '',
    ),
    open ? renderKeysTable(store, { zone, source: null }) : null,
  );
}

/**
 * The dialog where the sound device is chosen.
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} options.zoneId
 * @param {(kind: string, text: string) => void} options.say
 */
export function openZoneSoundDialog({ store, zoneId, say }) {
  const zone = store.design.zones.find((z) => z.id === zoneId);
  if (!zone) return null;
  const dlg = openDialog({ title: t('Sound for the whole room – {zone}', { zone: zone.name || t('zone') }), wide: true });
  dlg.dialog.dataset.dialog = 'zone-sound';
  dlg.body.append(h('p', { class: 'status-line' }, t('Loading lookup…')));

  loadSources().then(({ module: sources, error }) => {
    if (!sources || typeof sources.searchIrDevices !== 'function' || typeof sources.loadIrDevice !== 'function') {
      dlg.body.replaceChildren(sourcesMissing(error));
      return;
    }
    const status = h('span', { class: 'status-line', role: 'status' });
    const chosen = h('div', { dataset: { role: 'zone-sound-chosen' } });
    let apply = null;

    // Devices already used in the zone's sources can be picked without searching.
    const known = [];
    for (const source of zone.sources) {
      for (const device of source.devices || []) {
        if (device.ref && !known.some((k) => JSON.stringify(k.ref) === JSON.stringify(device.ref))) known.push(device);
      }
    }

    function show(device) {
      const { entry, functions } = device;
      const mapping = proposeMapping(functions);
      const up = functionSelect(functions, mapping.keys.WheelRight, { dataset: { role: 'zone-sound-up' } });
      const down = functionSelect(functions, mapping.keys.WheelLeft, { dataset: { role: 'zone-sound-down' } });
      const mute = functionSelect(functions, mapping.keys.WheelLeftFast, { dataset: { role: 'zone-sound-mute' } });
      const repeat = h('input', { type: 'checkbox', checked: true });
      const own = sourcesWithOwnWheel(store.design.zones.find((z) => z.id === zoneId) ?? zone);
      const clearOwn = h('input', { type: 'checkbox', checked: own.length > 0, dataset: { role: 'zone-sound-clear' } });
      const row = (label, control) => h('tr', null, h('th', { scope: 'row' }, label), h('td', null, control));
      fill(
        chosen,
        h('h3', null, t('Sound from {device}', { device: deviceName(entry) })),
        mapping.keys.WheelRight === null && mapping.keys.WheelLeft === null
          ? h('p', { class: 'banner banner-warn', role: 'alert' }, t('None of the device’s functions look like volume. Choose them yourself in the lists, or find another device.'))
          : null,
        h(
          'table',
          { class: 'keys-table' },
          h(
            'tbody',
            null,
            row(t('Wheel clockwise (volume up)'), up),
            row(t('Wheel anticlockwise (volume down)'), down),
            row(t('Wheel fast anticlockwise (mute)'), mute),
          ),
        ),
        h('label', { class: 'check' }, repeat, ` ${t('The wheel repeats while it is turned')}`),
        own.length
          ? h('label', { class: 'check' }, clearOwn, ` ${tn(own.length, 'Remove the wheel’s own assignments in {names}, so that it follows the zone too', 'Remove the wheel’s own assignments in {names}, so that they follow the zone too', { names: names(own) })}`)
          : null,
        h('p', { class: 'hint' }, t('Wheel fast clockwise gets the same code as volume up, as in B&O’s own setup. Other keys can be set for the whole room under "Show all keys".')),
      );
      apply = () => {
        const keys = volumeKeys(entry, functions, { up: pickedIndex(up), down: pickedIndex(down), mute: pickedIndex(mute) }, repeat.checked);
        if (!Object.keys(keys).length) {
          setStatus(status, t('Choose at least one function for the wheel.'), 'error');
          return;
        }
        let cleared = 0;
        store.update((design) => {
          const target = design.zones.find((z) => z.id === zoneId);
          if (!target) throw new Error(t('The zone no longer exists.'));
          const next = { ...(target.hardKeys || {}) };
          for (const key of WHEEL) delete next[key];
          target.hardKeys = { ...next, ...keys };
          if (clearOwn.checked) {
            for (const source of target.sources) {
              for (const key of WHEEL) {
                if (source.hardKeys?.[key]) {
                  delete source.hardKeys[key];
                  cleared += 1;
                }
              }
            }
          }
        });
        dlg.close();
        say(
          'info',
          cleared
            ? t('The wheel now controls {device} throughout the zone; {n} assignments in the sources have been removed. Sources with their own wheel keep it.', { device: deviceName(entry), n: cleared })
            : t('The wheel now controls {device} throughout the zone. Sources with their own wheel keep it.', { device: deviceName(entry) }),
        );
      };
      applyButton.disabled = false;
      setStatus(status, '');
      chosen.scrollIntoView?.({ block: 'nearest' });
    }

    async function useKnown(device, button) {
      button.disabled = true;
      setStatus(status, t('Fetching functions for {device}…', { device: device.label }));
      try {
        show(await loadKnownDevice(sources, device));
      } catch (failure) {
        setStatus(status, t('The functions could not be fetched: {error}', { error: errorText(failure) }), 'error');
      } finally {
        button.disabled = false;
      }
    }

    const applyButton = h('button', { type: 'button', class: 'primary', disabled: true, dataset: { action: 'zone-sound-apply' }, onclick: () => apply?.() }, t('Use throughout the zone'));
    const live = store.design.zones.find((z) => z.id === zoneId) ?? zone;
    const current = zoneSoundSummary(live);
    const picker = devicePicker({ sources, onPick: show, pickHint: t('Choose the device that should control the sound.') });

    fill(
      dlg.body,
      h('p', null, t('Choose the device that the wheel and mute should always control in this room, e.g. the amplifier or the TV. The assignment is saved on the zone and applies inside all its sources, unless a source has its own wheel. On the zone’s own screen, before a source is selected, the wheel still uses the remote’s default.')),
      current
        ? h(
            'div',
            { class: 'banner banner-info banner-row' },
            h('span', null, t('Now: {codes}', { codes: current })),
            h(
              'button',
              {
                type: 'button',
                class: 'small',
                dataset: { action: 'zone-sound-remove' },
                onclick: () => {
                  store.update((design) => {
                    const target = design.zones.find((z) => z.id === zoneId);
                    for (const key of WHEEL) delete target?.hardKeys?.[key];
                  });
                  dlg.close();
                  say('info', t('The wheel follows each source separately again.'));
                },
              },
              t('Remove, so the sound follows the source'),
            ),
          )
        : null,
      known.length
        ? [
            h('h3', null, t('Devices already used in the zone')),
            h(
              'div',
              { class: 'button-row' },
              known.map((device) => {
                const button = h('button', { type: 'button', dataset: { role: 'zone-sound-known' }, onclick: () => useKnown(device, button) }, device.label);
                return button;
              }),
            ),
            h('h3', null, t('Or find another device')),
          ]
        : null,
      picker.node,
      chosen,
    );
    dlg.footer.replaceChildren(status, h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), applyButton);
  });
  return dlg;
}
