// Fixed facts about the Beo5/Beo6 as USB devices.
//
// Everything here comes from static analysis of B&O's driver package and firmware files
// (see analysis/01-driver-and-tool.md). Nothing has yet been confirmed against a
// real remote.

import { t } from './i18n.js';

export const VENDOR_ID = 0x0cd4;

/** Known product ids under VENDOR_ID. */
export const PRODUCTS = [
  { productId: 0x6124, model: 'Beo5', note: '' },
  { productId: 0x6125, model: 'Beo6', note: t('older USB mode') },
  { productId: 0x7134, model: 'Beo6', note: '' },
  { productId: 0x7135, model: 'Beo6', note: t('listed in B&O\'s driver file, but not seen in any firmware') },
  { productId: 0x7136, model: 'Beo5', note: t('listed in B&O\'s driver file, but not seen in any firmware') },
];

/** Filters for navigator.usb.requestDevice(). */
export const USB_FILTERS = PRODUCTS.map((p) => ({
  vendorId: VENDOR_ID,
  productId: p.productId,
}));

/** The remote has one configuration with one interface. */
export const INTERFACE_NUMBER = 0;

/**
 * Channels and their endpoints.
 *
 * THIS IS THE ONE PLACE WHERE THE ASSIGNMENT IS DEFINED. The firmware calls the two channels
 * "data" and "debug". That the 64-byte pair is data and the 32-byte pair is debug is
 * a guess based on the packet sizes. If it turns out to be the other way round, swap the two
 * entries here, and the rest of the code follows.
 *
 * `in`/`out` are endpoint addresses as they appear in the USB descriptor
 * (bit 7 set = IN, i.e. from remote to computer).
 */
export const CHANNELS = {
  data: { label: 'data', in: 0x81, out: 0x02, packetSize: 64 },
  debug: { label: 'debug', in: 0x83, out: 0x04, packetSize: 32 },
};

export const CHANNEL_NAMES = Object.keys(CHANNELS);

/** Format a number as hex with a fixed width, e.g. hex(0xcd4, 4) -> "0CD4". */
export function hex(value, width = 2) {
  return value.toString(16).toUpperCase().padStart(width, '0');
}

/** Look up the model from the product id. Returns null for unknown ids. */
export function describeProduct(productId) {
  return PRODUCTS.find((p) => p.productId === productId) ?? null;
}

export function matchesKnownDevice(vendorId, productId) {
  return vendorId === VENDOR_ID && describeProduct(productId) !== null;
}

/** Endpoint address from number and direction ("in"/"out"). */
export function endpointAddress(number, direction) {
  return direction === 'in' ? 0x80 | number : number;
}

/**
 * Compare the endpoints the device actually has with those we expect.
 *
 * @param {Array<{number:number, direction:'in'|'out', type:string, packetSize:number}>} found
 * @returns {{
 *   endpoints: Array<{address:number, number:number, direction:string, type:string,
 *                     packetSize:number, channel:string|null, missing:boolean, ok:boolean}>,
 *   problems: string[],   // errors: the channel cannot be used
 *   warnings: string[],   // deviations that do not prevent use
 * }}
 */
export function checkEndpoints(found) {
  const problems = [];
  const warnings = [];
  const endpoints = [];
  const seen = new Set();

  for (const [name, channel] of Object.entries(CHANNELS)) {
    for (const direction of ['in', 'out']) {
      const address = channel[direction];
      const actual = found.find(
        (e) => endpointAddress(e.number, e.direction) === address,
      );
      const label = `0x${hex(address)} (${name}, ${direction.toUpperCase()})`;
      if (!actual) {
        problems.push(t('Endpoint {label} is missing.', { label }));
        endpoints.push({
          address,
          number: address & 0x0f,
          direction,
          type: '',
          packetSize: 0,
          channel: name,
          missing: true,
          ok: false,
        });
        continue;
      }
      seen.add(actual);
      let ok = true;
      if (actual.type !== 'bulk') {
        problems.push(t('Endpoint {label} is of type "{type}", expected "bulk".', { label, type: actual.type }));
        ok = false;
      }
      if (actual.packetSize !== channel.packetSize) {
        warnings.push(
          t('Endpoint {label} has packet size {actual}, expected {expected}.', { label, actual: actual.packetSize, expected: channel.packetSize }),
        );
      }
      endpoints.push({
        address,
        number: actual.number,
        direction,
        type: actual.type,
        packetSize: actual.packetSize,
        channel: name,
        missing: false,
        ok,
      });
    }
  }

  for (const e of found) {
    if (seen.has(e)) continue;
    const address = endpointAddress(e.number, e.direction);
    warnings.push(t('Unexpected endpoint 0x{address} ({direction}, {type}).', { address: hex(address), direction: e.direction.toUpperCase(), type: e.type }));
    endpoints.push({
      address,
      number: e.number,
      direction: e.direction,
      type: e.type,
      packetSize: e.packetSize,
      channel: null,
      missing: false,
      ok: false,
    });
  }

  return { endpoints, problems, warnings };
}
