// Codes entered by hand: the NEC family (address + command, or custom bits) and
// RC5 (address + command). Pure logic without DOM. Times in microseconds.

import { t } from '../i18n.js';

/** Timing sets for pulse-distance codes. */
export const NEC_PRESETS = Object.freeze([
  {
    id: 'nec',
    label: t('NEC (most brands)'),
    hint: t('9 ms leading pulse; a short repeat frame is sent while held'),
    carrierHz: 38000, mark: 560, space0: 560, space1: 1690, preMark: 9000, preSpace: 4500, repeat: 'nec-repeat', frame: 108000,
  },
  {
    id: 'samsung',
    label: 'Samsung (NECx)',
    hint: t('4.5 ms leading pulse; the whole code is repeated while held'),
    carrierHz: 38000, mark: 560, space0: 560, space1: 1690, preMark: 4500, preSpace: 4500, repeat: 'none', frame: 108000,
  },
]);

/** The explanation of "follow active source" for B&O commands (analysis/02-config-format.md, section 3). */
export const FOLLOW_OPTIONS = Object.freeze([
  { value: 0, label: t('No – send as given'), text: t('The code is sent to the address chosen above, whichever source is active.') },
  { value: 1, label: t('1 – the active source’s address'), text: t('The address above is replaced by the active source’s B&O address. This is how the remote’s own keys are set up. If the active source has no B&O address, nothing is sent.') },
  { value: 2, label: t('2 – like 1, but V.TAPE is replaced'), text: t('Like 1, but if the active source is a video recorder (the address VTR), another address is used instead. Which one has not been investigated.') },
  { value: 3, label: t('3 – active source, otherwise TV'), text: t('Like 1, but if no source is selected, the code is sent to TV.') },
  { value: 4, label: t('4 – active source, otherwise RADIO'), text: t('Like 1, but if no source is selected, the code is sent to RADIO.') },
  { value: 5, label: t('5 – like 3, link room'), text: t('Like 3, but sent as a link room command (to equipment in another room via the main room).') },
  { value: 6, label: t('6 – like 4, link room'), text: t('Like 4, but sent as a link room command.') },
]);

function integer(value, what, min, max) {
  const text = String(value ?? '').trim();
  const n = /^0x[0-9a-f]+$/i.test(text) ? parseInt(text, 16) : /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(t('{what} must be an integer from {min} to {max} (decimal, or hex such as 0x1F).', { what, min, max }));
  return n;
}

/** Eight bits, least significant first (the order NEC sends them in). */
const lsb8 = (value) => Array.from({ length: 8 }, (_, i) => ((value >> i) & 1 ? '1' : '0')).join('');

/**
 * The NEC frame's 32 bits: address, sub-address (or the address's complement), command, the command's complement.
 * @param {number} address 0-255
 * @param {number|null} subAddress 0-255, or null for standard NEC (the complement of the address)
 * @param {number} command 0-255
 */
export function necBits(address, subAddress, command) {
  const sub = subAddress === null || subAddress === undefined ? ~address & 255 : subAddress;
  return lsb8(address) + lsb8(sub) + lsb8(command) + lsb8(~command & 255);
}

/**
 * @param {Object} input
 * @param {string} input.preset            id from NEC_PRESETS
 * @param {number|string} [input.carrierHz]  default from the timing set
 * @param {string} [input.bits]            custom bits ('0'/'1', spaces allowed); otherwise address/command is used
 * @param {number|string} [input.address]
 * @param {number|string} [input.subAddress]  empty = the complement of the address
 * @param {number|string} [input.command]
 * @param {string} [input.label]
 * @returns {import('../design/model.js').NecCode}
 */
export function makeNecCode({ preset, carrierHz, bits, address, subAddress, command, label }) {
  const timing = NEC_PRESETS.find((p) => p.id === preset);
  if (!timing) throw new Error(t('Choose a timing set.'));
  const carrier = carrierHz === undefined || carrierHz === '' ? timing.carrierHz : integer(carrierHz, t('The carrier frequency'), 10000, 500000);
  let pattern;
  let detail;
  if (bits !== undefined && String(bits).trim() !== '') {
    pattern = String(bits).replace(/[\s_.,-]+/g, '');
    if (!/^[01]+$/.test(pattern)) throw new Error(t('The bit string may only contain 0 and 1.'));
    if (pattern.length > 64) throw new Error(t('The bit string may be at most 64 bits.'));
    detail = t('{n} bits', { n: pattern.length });
  } else {
    const a = integer(address, t('The address'), 0, 255);
    const hasSub = subAddress !== undefined && subAddress !== null && String(subAddress).trim() !== '';
    // Samsung sends the address twice where NEC sends its complement.
    const s = hasSub ? integer(subAddress, t('The sub-address'), 0, 255) : timing.id === 'samsung' ? a : null;
    const c = integer(command, t('The command'), 0, 255);
    pattern = necBits(a, s, c);
    detail = t('address {address}, command {command}', { address: `${a}${s !== null ? `.${s}` : ''}`, command: c });
  }
  const duration = timing.preMark + timing.preSpace + timing.mark + [...pattern].reduce((sum, bit) => sum + timing.mark + (bit === '1' ? timing.space1 : timing.space0), 0);
  return {
    type: 'nec',
    carrierHz: carrier,
    mark: timing.mark,
    space0: timing.space0,
    space1: timing.space1,
    preMark: timing.preMark,
    preSpace: timing.preSpace,
    bits: pattern,
    gap: Math.max(20000, timing.frame - duration),
    repeat: timing.repeat,
    label: String(label ?? '').trim() || `${timing.id === 'samsung' ? 'Samsung' : 'NEC'}: ${detail}`,
    origin: { db: 'manual', label: t('Entered by hand ({details})', { details: `${timing.label}, ${detail}` }) },
  };
}

/**
 * @param {Object} input
 * @param {number|string} input.address  0-31
 * @param {number|string} input.command  0-127 (64-127 = extended RC5)
 * @param {number|string} [input.carrierHz=36000]
 * @param {string} [input.label]
 * @returns {import('../design/model.js').Rc5Code}
 */
export function makeRc5Code({ address, command, carrierHz, label }) {
  const a = integer(address, t('The RC5 address'), 0, 31);
  const c = integer(command, t('The RC5 command'), 0, 127);
  const carrier = carrierHz === undefined || carrierHz === '' ? 36000 : integer(carrierHz, t('The carrier frequency'), 10000, 500000);
  return {
    type: 'rc5',
    carrierHz: carrier,
    address: a,
    command: c,
    // An RC5 frame repeats every 114 ms and itself lasts 14 bits of 1.778 ms each.
    gap: 114000 - 14 * 1778,
    label: String(label ?? '').trim() || t('RC5: address {address}, command {command}', { address: a, command: c }),
    origin: { db: 'manual', label: t('Entered by hand (RC5, address {address}, command {command})', { address: a, command: c }) },
  };
}
