// The example design the page starts with when nothing is saved.
// It only shows what a design looks like and is meant to be
// adjusted or replaced.

import { createButton, createDesign, createSource, createZone } from '../design/model.js';
import { t } from '../i18n.js';

// The names in the example follow the chosen language, so a new example is not Danish
// on an English page. Command and address names (TV, STEP_UP) are B&O's own.
export const EXAMPLE_NAME = t('Example: living room with TV');

const beo = (address, command, label) => ({
  type: 'beo',
  format: 'F0',
  link: false,
  address,
  command,
  follow: 0,
  label,
  origin: { db: 'beo', label: t('B&O {address} / {command} (example)', { address, command }) },
});

// The well-known power code for Samsung TVs (0xE0E040BF), written as a
// pulse-distance code. It is included as an example of a third-party code and
// has not been tried from a Beo5.
const samsungPower = () => ({
  type: 'nec',
  carrierHz: 38000,
  mark: 560,
  space0: 560,
  space1: 1690,
  preMark: 4500,
  preSpace: 4500,
  bits: '11100000111000000100000010111111',
  gap: 46000,
  repeat: 'none',
  label: t('Samsung TV: power'),
  origin: { db: 'example', label: t('Samsung TV / Power (example, untested)'), exact: false },
});

export function createExampleDesign() {
  const design = createDesign(EXAMPLE_NAME);
  const zone = createZone(t('Living room'));
  const tv = createSource('TV', 'video');
  tv.select = [beo('TV', 'TV', 'B&O: TV')];

  const button = (label, codes = [], extra = {}) => {
    const b = createButton(label);
    b.events = { short: codes };
    return Object.assign(b, extra);
  };

  const more = button(t('More'));
  more.children = [button(t('Samsung on'), [samsungPower()]), button(t('Channel up'), [beo('TV', 'STEP_UP', t('B&O: step up'))])];

  tv.buttons = [
    button(t('Channel up'), [beo('TV', 'STEP_UP', t('B&O: step up'))]),
    button(t('All off'), [samsungPower(), { type: 'pause', ms: 300 }, beo('TV', 'STANDBY', 'B&O: standby')], { color: '#ff8a80' }),
    button('Standby', [beo('TV', 'STANDBY', 'B&O: standby')]),
    more,
  ];

  zone.sources.push(tv);
  design.zones.push(zone);
  return design;
}
