// Shared helpers for the tests of js/editor/ (only the pure logic modules;
// the UI is tried out in a browser).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const fakeCode = (n) => ({ type: 'rc5', carrierHz: 36000, address: (n >> 7) & 31, command: n & 127, gap: 89108 });

/**
 * Real function lists from irdb and Flipper-IRDB (fetched November 2026).
 * Only the names are stored; `codes` tells which functions the database has with
 * exactly the same code. Here each function gets a made-up RC5 code from that number.
 */
export function fixtureDevices() {
  const data = JSON.parse(readFileSync(path.join(HERE, 'fixtures', 'devices.json'), 'utf8'));
  return data.devices.map((device) => {
    const colon = device.ref.indexOf(':');
    const provider = device.ref.slice(0, colon);
    const parts = device.ref.slice(colon + 1).split('/');
    return {
      kind: device.kind,
      ref: device.ref,
      entry: {
        provider,
        brand: provider === 'irdb' ? parts[0] : parts[1],
        category: provider === 'irdb' ? parts[1] : parts[0].replace(/_/g, ' '),
        label: parts.slice(0, -1).join(' '),
        ref: device.ref,
      },
      functions: device.functions.map((name, i) => ({ name, code: fakeCode(device.codes[i]), protocolLabel: 'test', exact: true })),
    };
  });
}

export const fixture = (needle) => {
  const found = fixtureDevices().filter((d) => d.ref.includes(needle));
  if (found.length !== 1) throw new Error(`"${needle}" matches ${found.length} devices`);
  return found[0];
};

/** The function name behind a code from functionCode() ("Samsung TV / POWER" → "POWER"). */
export const fnName = (code) => String(code?.origin?.label ?? '').split(' / ').pop();
