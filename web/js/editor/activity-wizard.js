// The "Activity" wizard: a source built from several devices, each with its own role.

import { ROLES, buildActivity, proposeActivity } from './activity.js';
import { devicePicker, setStatus } from './device-picker.js';
import { functionSelect, pickedIndex, sourcesMissing } from './device-wizard.js';
import { t, tc } from '../i18n.js';
import { field, h, openDialog, select } from './dom.js';
import { DIGIT_PLACEMENTS, deviceName, mappingSummary, proposeMapping, shortDeviceName } from './keymap.js';
import { loadSources } from './modules.js';

const KINDS = [
  { value: 'video', label: t('Video') },
  { value: 'audio', label: tc('source type', 'Audio') },
  { value: 'other', label: t('Other') },
];

/**
 * @param {Object} options
 * @param {import('./store.js').Store} options.store
 * @param {string} options.zoneId
 * @param {(kind: string, text: string) => void} options.say
 */
export function openActivityWizard({ store, zoneId, say }) {
  const dlg = openDialog({ title: t('New activity'), wide: true });
  dlg.dialog.dataset.dialog = 'activity-wizard';
  dlg.body.append(h('p', { class: 'status-line' }, t('Loading lookup…')));

  loadSources().then(({ module: sources, error }) => {
    if (!sources || typeof sources.searchIrDevices !== 'function' || typeof sources.loadIrDevice !== 'function') {
      dlg.body.replaceChildren(sourcesMissing(error));
      return;
    }
    /** @type {{entry:object, functions:object[], unsupported:object[], mapping:object}[]} */
    const devices = [];
    const status = h('span', { class: 'status-line', role: 'status' });

    // --- Step 1: devices ---
    function showDevices() {
      const list = h('ul', { class: 'activity-devices', dataset: { role: 'activity-devices' } });
      const next = h('button', { type: 'button', class: 'primary', dataset: { action: 'activity-next' }, onclick: showRoles }, t('Continue to roles'));
      const draw = () => {
        list.replaceChildren(
          ...devices.map((device, i) => {
            const s = mappingSummary(device.mapping);
            return h(
              'li',
              null,
              h('span', null, h('strong', null, deviceName(device.entry)), h('span', { class: 'muted' }, ` · ${t('{functions} functions · {keys} keys recognised', { functions: s.functions, keys: s.mappedKeys })}`)),
              h(
                'button',
                {
                  type: 'button',
                  class: 'small',
                  'aria-label': t('Remove {name}', { name: deviceName(device.entry) }),
                  onclick: () => {
                    devices.splice(i, 1);
                    draw();
                  },
                },
                t('Remove'),
              ),
            );
          }),
        );
        if (!devices.length) list.append(h('li', { class: 'muted' }, t('No devices chosen yet.')));
        next.disabled = devices.length < 2;
        setStatus(status, devices.length < 2 ? t('Choose at least two devices.') : t('{n} devices chosen.', { n: devices.length }));
      };
      const picker = devicePicker({
        sources,
        pickHint: t('Choose one to include it in the activity.'),
        onPick: (device) => {
          if (devices.some((d) => JSON.stringify(d.entry.ref) === JSON.stringify(device.entry.ref))) {
            setStatus(status, t('{device} is already included.', { device: deviceName(device.entry) }), 'error');
            return;
          }
          devices.push({ ...device, mapping: proposeMapping(device.functions) });
          draw();
        },
      });
      dlg.body.replaceChildren(
        h(
          'p',
          null,
          t('An activity is a source that controls several devices at once, e.g. "Watch a film": picture from the TV, sound from the amplifier and navigation from the player. Find the devices to include.'),
        ),
        h('h3', null, t('Devices in the activity')),
        list,
        h('h3', null, t('Add device')),
        picker.node,
      );
      dlg.footer.replaceChildren(status, h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), next);
      draw();
      picker.focus();
    }

    // --- Step 2: roles and startup ---
    function showRoles() {
      const proposal = proposeActivity(devices);
      const deviceOptions = [{ value: '', label: t('(none – keep the remote’s default)') }, ...devices.map((d, i) => ({ value: i, label: deviceName(d.entry) }))];
      const name = h('input', { type: 'text', maxLength: 40, value: t('Watch a film'), dataset: { role: 'activity-name' } });
      const kind = select(KINDS, 'video');
      const roleControls = Object.fromEntries(
        ROLES.map((role) => [role.id, select(deviceOptions, proposal.roles[role.id] ?? '', { dataset: { role: `activity-role-${role.id}` } })]),
      );
      const hasDigits = devices.some((d) => Object.keys(d.mapping.digits).length);
      const digits = select(DIGIT_PLACEMENTS, 'last');
      const pause = h('input', { type: 'number', min: 0, max: 10000, step: 50, value: 500, dataset: { role: 'activity-pause' } });
      const warmup = h('input', { type: 'number', min: 0, max: 60000, step: 500, value: 3000 });
      const repeat = h('input', { type: 'checkbox', checked: true });

      const rows = devices.map((device, i) => {
        const m = device.mapping;
        const items = m.items;
        const find = (id) => items.find((item) => item.id === id)?.index ?? null;
        const toggle = find('power');
        const onOptions = [{ value: '', label: t('Send nothing') }];
        if (m.select !== null) onOptions.push({ value: m.select, label: t('Power on: {name}', { name: device.functions[m.select].name }) });
        if (toggle !== null) onOptions.push({ value: toggle, label: t('Power on/off (toggles): {name}', { name: device.functions[toggle].name }) });
        const on = select(onOptions, m.select ?? '', { dataset: { role: 'activity-on', device: String(i) }, 'aria-label': t('Power on {device}', { device: deviceName(device.entry) }) });
        // Inputs first in the list; the remaining functions can be chosen too.
        const inputs = items.filter((item) => String(item.id).startsWith('in:') && item.duplicateOf === null).map((item) => item.index);
        const input = select(
          [
            { value: '', label: t('Do not change input') },
            ...inputs.map((index) => ({ value: index, label: device.functions[index].name, group: t('Inputs') })),
            ...device.functions.map((fn, index) => ({ value: index, label: String(fn.name), group: t('All functions') })).filter((o) => !inputs.includes(o.value)),
          ],
          '',
          { dataset: { role: 'activity-input', device: String(i) }, 'aria-label': t('Input on {device}', { device: deviceName(device.entry) }) },
        );
        const offIndex = m.keys.StandBy;
        const off = functionSelect(device.functions, offIndex, { dataset: { role: 'activity-off', device: String(i) }, 'aria-label': t('Power off {device}', { device: deviceName(device.entry) }) }, t('Send nothing'));
        return {
          on,
          input,
          off,
          node: h(
            'tr',
            null,
            h('th', { scope: 'row' }, shortDeviceName(device.entry)),
            h('td', null, on, toggle !== null && m.select === null ? h('div', { class: 'hint' }, t('A toggle code only: it turns the device off if it is already on.')) : null),
            h('td', null, input),
            h('td', null, off),
          ),
        };
      });

      const create = () => {
        try {
          const roles = Object.fromEntries(ROLES.map((role) => [role.id, pickedIndex(roleControls[role.id])]));
          const power = rows.map((row, i) => ({ device: i, index: pickedIndex(row.on) })).filter((s) => s.index !== null);
          const inputs = rows.map((row, i) => ({ device: i, index: pickedIndex(row.input) })).filter((s) => s.index !== null);
          const warmupMs = Math.max(0, Math.round(Number(warmup.value) || 0));
          const startup = [...power, ...(power.length && inputs.length && warmupMs > 0 ? [{ pauseMs: warmupMs }] : []), ...inputs];
          const powerOff = rows.map((row, i) => ({ device: i, index: pickedIndex(row.off) })).filter((s) => s.index !== null);
          const source = buildActivity({
            name: name.value.trim() || t('Activity'),
            kind: kind.value,
            devices,
            roles,
            startup,
            powerOff,
            options: { pauseMs: Math.max(0, Math.round(Number(pause.value) || 0)), repeat: repeat.checked, digits: hasDigits ? digits.value : 'none' },
          });
          store.update((design) => {
            const zone = design.zones.find((z) => z.id === zoneId);
            if (!zone) throw new Error(t('The zone no longer exists.'));
            zone.sources.push(source);
            Object.assign(store.ui, { zoneId, sourceId: source.id, parentId: null, buttonId: null, page: 1, hardKey: null, tab: 'keys' });
          });
          dlg.close();
          say(
            'info',
            t('The activity "{name}" has been created from {devices} devices: {keys} keys, {buttons} on-screen buttons and {codes} codes sent when the source is selected. It is an ordinary source and can be edited by hand.', {
              name: source.name,
              devices: devices.length,
              keys: Object.keys(source.hardKeys).length,
              buttons: source.buttons.length,
              codes: source.select.filter((c) => c.type !== 'pause').length,
            }),
          );
        } catch (failure) {
          setStatus(status, t('The activity could not be created: {error}', { error: failure.message }), 'error');
        }
      };

      dlg.body.replaceChildren(
        h(
          'div',
          { dataset: { role: 'activity-roles' } },
          h('div', { class: 'form-grid' }, field(t('Activity name'), name), field(t('Type'), kind)),
          h('h3', null, t('Who does what')),
          h('div', { class: 'form-grid' }, ROLES.map((role) => field(`${role.label} (${role.hint})`, roleControls[role.id]))),
          h('p', { class: 'hint' }, t('The suggestion is based on the functions each device has. Devices outside the navigation role get a submenu with their other functions.')),
          h('h3', null, t('Power on, input and power off')),
          h(
            'div',
            { class: 'table-scroll' },
            h(
              'table',
              { class: 'keys-table activity-table' },
              h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('Device')), h('th', { scope: 'col' }, t('When the activity is selected')), h('th', { scope: 'col' }, t('Then input')), h('th', { scope: 'col' }, t('The standby key')))),
              h('tbody', null, rows.map((row) => row.node)),
            ),
          ),
          h(
            'div',
            { class: 'form-grid' },
            field(t('Pause between the codes (ms)'), pause),
            field(t('Wait after power on before inputs are selected (ms)'), warmup),
            hasDigits ? field(t('The digits 0–9'), digits) : null,
          ),
          h('label', { class: 'check' }, repeat, ` ${t('Arrows, step, wind and wheel repeat while held')}`),
          h(
            'p',
            { class: 'hint' },
            t('The selection codes are placed under the tab "When the source is selected", and the power-off codes on the standby key and the button "All off". The remote does not know whether a device is on; use separate power-on and power-off codes where the device has them.'),
          ),
        ),
      );
      dlg.body.scrollTop = 0;
      setStatus(status, '');
      dlg.footer.replaceChildren(
        status,
        h('button', { type: 'button', onclick: showDevices }, t('← Devices')),
        h('button', { type: 'button', class: 'primary', dataset: { action: 'activity-create' }, onclick: create }, t('Create activity')),
      );
      name.focus();
      name.select();
    }

    showDevices();
  });
  return dlg;
}
