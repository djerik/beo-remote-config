// Pronto hex ("CCF") to IR codes.
//
// Supported:
//   0000  learned code with carrier (the format nearly all Pronto codes on the web use)
//   0100  learned code without carrier (times are read as for 0000; the carrier frequency is only the time unit)
//   5000  RC5   (5000 0073 0000 0001 <system> <command>)
//   5001  RC5x  (5001 0073 0000 0002 <system> <command> <data> 0000) – only commands without a data byte
//   6000  RC6 mode 0 (6000 0073 0000 0001 <system> <command>)
// Not supported: 6001 (RC6A), 7000, 8000 and 900x (database formats).

import { IRDB_PROTOCOLS } from './encoders.js';
import { t } from '../i18n.js';

/** The Pronto clock unit in microseconds (1/4.145146 MHz). */
const PRONTO_UNIT_US = 0.241246;

/**
 * @param {string} hexText  Pronto hex: four-digit hex words separated by spaces or line breaks
 * @returns {import('../design/model.js').IrCode}  raw code (RC5 yields the model's 'rc5' type)
 */
export function parsePronto(hexText) {
  const tokens = String(hexText || '').trim().split(/[\s,;]+/).filter(Boolean);
  if (tokens.length < 4) throw new Error(t('The Pronto code is too short; it must consist of at least four hex words.'));
  for (const token of tokens) {
    if (!/^[0-9a-fA-F]{4}$/.test(token)) {
      throw new Error(t('"{word}" is not a valid Pronto word (four hex digits).', { word: token }));
    }
  }
  const words = tokens.map((token) => parseInt(token, 16));
  const format = words[0];
  const origin = { db: 'pronto', label: 'Pronto-hex' };

  if (format === 0x0000 || format === 0x0100) {
    const [, freqWord, onceCount, repeatCount] = words;
    if (freqWord === 0) throw new Error(t('The Pronto code has frequency word 0 and cannot be converted to times.'));
    const expected = 4 + 2 * (onceCount + repeatCount);
    if (words.length < expected) {
      throw new Error(t('The Pronto code is truncated: the header promises {expected} words, but there are {actual}.', { expected, actual: words.length }));
    }
    if (onceCount + repeatCount === 0) throw new Error(t('The Pronto code contains no pulses.'));
    const period = freqWord * PRONTO_UNIT_US;
    const us = (list) => list.map((w) => Math.max(1, Math.round(w * period)));
    const once = us(words.slice(4, 4 + 2 * onceCount));
    const repeat = us(words.slice(4 + 2 * onceCount, expected));

    // Without a once sequence, the repeat sequence is the signal itself.
    const main = once.length ? once : repeat;
    const code = {
      type: 'raw',
      carrierHz: Math.round(1e6 / period),
      timings: main.slice(0, -1),
      gap: main[main.length - 1],
      origin,
    };
    if (once.length && repeat.length) code.repeatTimings = repeat.slice(0, -1);
    return code;
  }

  if (format === 0x5000 || format === 0x5001) {
    if (words.length < 6) throw new Error(t('The Pronto RC5 code is missing system and command.'));
    const [, , , , system, command] = words;
    if (system > 31 || command > 127) throw new Error(t('The Pronto RC5 code has a system or command out of range.'));
    if (format === 0x5001 && words.length >= 7 && words[6] !== 0) {
      throw new Error(t('Pronto RC5x codes with a data byte are not supported.'));
    }
    return { type: 'rc5', carrierHz: 36000, address: system, command, gap: 114000 - 14 * 1778, origin };
  }

  if (format === 0x6000) {
    if (words.length < 6) throw new Error(t('The Pronto RC6 code is missing system and command.'));
    const [, , , , system, command] = words;
    if (system > 255 || command > 255) throw new Error(t('The Pronto RC6 code has a system or command out of range.'));
    return { ...IRDB_PROTOCOLS.RC6.encode({ D: system, S: -1, F: command }), origin };
  }

  const name = tokens[0].toUpperCase();
  throw new Error(t('Pronto format {name} is not supported. Supported: 0000 and 0100 (learned codes), 5000/5001 (RC5) and 6000 (RC6).', { name }));
}
