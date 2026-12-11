// YAML for ESPHome and Home Assistant, generated from the design's HA buttons.
//
// Sources (read 2026-11-29, the documentation for ESPHome 2026.11.1):
//   https://esphome.io/components/remote_receiver/     pin, dump, on_nec; NECData has address/command (16 bits)
//   https://esphome.io/components/remote_transmitter/  transmit_raw, "Lambda calls" (.transmit(), get_data(), perform())
//   https://esphome.io/components/api/                 homeassistant.event (the name must start with "esphome."),
//                                                      user-defined actions under api: actions:
//   ESPHome's source code (github.com/esphome/esphome), checked per version:
//     - NEC sends/reads least significant bit first from 2021.12.0; before that most significant first.
//     - `api: actions:` / `- action:` exist from 2024.8.0; before that `services:` / `- service:`
//       (which is still accepted as an alias in 2026.12-dev).
//     - `int[]` variables are std::vector<int32_t> up to and including at least 2025.6 and a
//       FixedVector reference in 2026.12-dev; the loop below works with both.
//   Home Assistant (homeassistant/components/esphome/manager.py): events from
//     ESPHome are always passed on (they do not require "Allow the device to perform
//     Home Assistant actions") and get the field device_id added.
//
// The YAML is not compiled with ESPHome here; see the report in the UI.
//
// Pure logic without DOM; can run in Node.

import { t } from '../i18n.js';
import { esphomeNec, listTriggers, placeControl, placeText, slotText } from './triggers.js';

/** ESPHome versions the YAML can be generated for. The differences are in the sources above. */
export const ESPHOME_VERSIONS = Object.freeze([
  { id: 'current', label: t('ESPHome 2024.8 or newer'), bitOrder: 'lsb', actionsKey: 'actions', actionKey: 'action' },
  { id: '2021.12', label: t('ESPHome 2021.12 to 2024.7'), bitOrder: 'lsb', actionsKey: 'services', actionKey: 'service' },
  { id: 'old', label: t('ESPHome older than 2021.12'), bitOrder: 'msb', actionsKey: 'services', actionKey: 'service' },
]);

export const DEFAULT_EVENT = 'esphome.beo5_button';
export const DEFAULT_RX_PIN = 'GPIO14';
export const DEFAULT_TX_PIN = 'GPIO4';
export const TRANSMITTER_ID = 'beo5_ir_tx';
export const SEND_RAW_ACTION = 'send_raw';

const versionOf = (id) => ESPHOME_VERSIONS.find((v) => v.id === id) ?? ESPHOME_VERSIONS[0];

/** YAML string in double quotes (JSON's form is valid YAML). */
export const quote = (text) => JSON.stringify(String(text ?? ''));

/** Comment line without line breaks. */
const comment = (text, indent = '') => `${indent}# ${String(text).replace(/\s+/g, ' ').trim()}`;

/** An event name that ESPHome and Home Assistant accept: "esphome." + lower-case letters, digits and _. */
export function normaliseEventName(name) {
  const tail = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/^esphome\./, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `esphome.${tail || 'beo5_button'}`;
}

/** GPIO name as ESPHome writes it; everything other than letters and digits is removed. */
export function normalisePin(pin, fallback) {
  const text = String(pin ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d+$/.test(text)) return `GPIO${text}`;
  return /^[A-Z]{1,4}\d{1,2}$/.test(text) ? text : fallback;
}

/**
 * The data each HA button sends with the event. One entry per code; if the same
 * code appears in several places in the design, the first place is used.
 */
export function triggerEvents(design) {
  return listTriggers(design)
    .filter((entry) => !entry.duplicate)
    .map((entry) => ({
      slot: entry.slot,
      where: `${entry.place.zone?.name ?? ''}${entry.place.source ? ` / ${entry.place.source.name}` : ''} – ${placeText(entry.place)}`,
      data: {
        name: entry.name,
        zone: entry.place.zone?.name ?? '',
        source: entry.place.source?.name ?? '',
        button: placeControl(entry.place),
        press: entry.place.event ?? 'select',
        code: slotText(entry.slot),
      },
    }));
}

/**
 * ESPHome configuration for the IR receiver: `remote_receiver` with one condition
 * per HA button, which fires an event in Home Assistant.
 *
 * @param {object} design
 * @param {Object} [options]
 * @param {string} [options.version='current']  id from ESPHOME_VERSIONS
 * @param {string} [options.pin='GPIO14']
 * @param {string} [options.event='esphome.beo5_button']
 * @param {boolean} [options.dump=true]         write received NEC codes to the log
 * @param {boolean} [options.inverted=true]     the receiver module's output is active low (the usual case)
 * @returns {string}
 */
export function receiverYaml(design, options = {}) {
  const version = versionOf(options.version);
  const pin = normalisePin(options.pin, DEFAULT_RX_PIN);
  const event = normaliseEventName(options.event ?? DEFAULT_EVENT);
  const inverted = options.inverted !== false;
  const events = triggerEvents(design);
  const lines = [
    comment(t('Beo5 → Home Assistant: HA buttons from the design "{name}".', { name: design?.name ?? '' })),
    comment(t('Generated for {version}. Paste into the configuration of an ESP device that has already been added to Home Assistant (it then has an "api:" block).', { version: version.label })),
    comment(t('Hardware: a 38 kHz IR receiver (e.g. TSOP38238 or VS1838B) with its output on {pin}, in line of sight of the remote.', { pin })),
    comment(t('Not tested: whether a Beo5 actually emits these codes at 38 kHz has not been measured on a real remote.')),
    '',
    'remote_receiver:',
    '  pin:',
    `    number: ${pin}`,
  ];
  if (inverted) lines.push('    inverted: true', '    mode:', '      input: true', '      pullup: true');
  if (options.dump !== false) lines.push(`  dump: nec  ${comment(t('shows received NEC codes in the log; can be removed once it works'))}`);
  if (events.length === 0) {
    lines.push(comment(t('The design has no HA buttons yet.'), '  '));
  } else {
    lines.push('  on_nec:', '    then:');
    for (const entry of events) {
      const nec = esphomeNec(entry.slot, version.bitOrder);
      lines.push(
        comment(`${entry.data.name}: ${entry.where}`, '      '),
        '      - if:',
        '          condition:',
        `            lambda: 'return x.address == ${nec.addressText} && x.command == ${nec.commandText};'`,
        '          then:',
        '            - homeassistant.event:',
        `                event: ${event}`,
        '                data:',
        ...Object.entries(entry.data).map(([key, value]) => `                  ${key}: ${quote(value)}`),
      );
    }
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Example of an automation in Home Assistant that reacts to an HA button.
 * Written with the keys from Home Assistant 2024.10 and newer (triggers/actions);
 * older versions use "trigger: - platform: event" and "action: - service:".
 */
export function automationYaml(design, options = {}) {
  const event = normaliseEventName(options.event ?? DEFAULT_EVENT);
  const events = triggerEvents(design);
  const first = events[0]?.data ?? { name: t('The name of the HA button') };
  return [
    comment(t('Example for automations.yaml in Home Assistant 2024.10 or newer. Change the action to your own device.')),
    comment(t('The other event data can also be used as a condition: zone, source, button, press and code.')),
    `- alias: ${quote(`Beo5: ${first.name}`)}`,
    '  triggers:',
    '    - trigger: event',
    `      event_type: ${event}`,
    '      event_data:',
    `        name: ${quote(first.name)}`,
    '  actions:',
    '    - action: light.toggle',
    '      target:',
    '        entity_id: light.example',
    '',
  ].join('\n');
}

/**
 * ESPHome configuration for an IR transmitter that can test codes from the tool:
 * an action `send_raw` with carrier frequency and timings, which Home Assistant sees as
 * `esphome.<device name>_send_raw`.
 *
 * @param {Object} [options]
 * @param {string} [options.version='current']
 * @param {string} [options.pin='GPIO4']
 * @returns {string}
 */
export function transmitterYaml(options = {}) {
  const version = versionOf(options.version);
  const pin = normalisePin(options.pin, DEFAULT_TX_PIN);
  return [
    comment(t('IR transmitter for testing codes from the Beo5 tool. Generated for {version}.', { version: version.label })),
    comment(t('Hardware: an IR LED on {pin} (through a transistor if it needs to reach far).', { pin })),
    comment(t('If the configuration already has an "api:" block, move "{key}:" into it; "api:" may only appear once.', { key: version.actionsKey })),
    comment(t('In Home Assistant the action is called esphome.<device name>_{action}.', { action: SEND_RAW_ACTION })),
    '',
    'remote_transmitter:',
    `  id: ${TRANSMITTER_ID}`,
    `  pin: ${pin}`,
    '  carrier_duty_percent: 50%',
    '',
    'api:',
    `  ${version.actionsKey}:`,
    `    - ${version.actionKey}: ${SEND_RAW_ACTION}`,
    '      variables:',
    '        carrier_hz: int',
    '        code: int[]',
    '      then:',
    '        - lambda: |-',
    `            auto call = id(${TRANSMITTER_ID}).transmit();`,
    '            auto *data = call.get_data();',
    '            data->set_carrier_frequency(carrier_hz);',
    '            for (int32_t value : code) {',
    '              if (value < 0) {',
    '                data->space(-value);',
    '              } else {',
    '                data->mark(value);',
    '              }',
    '            }',
    '            call.perform();',
    '',
  ].join('\n');
}
