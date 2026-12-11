// Favourite channels: buttons that send a channel number as a macro of digits.
// Pure logic, no DOM.
//
// A favourite button is recognised by its id, which has the form "fav-<channel number>-<random>".
// That lets the list be regenerated without duplicates, and a button the user
// has moved, coloured or given a different image keeps that.

import { createButton, newId } from '../design/model.js';
import { t } from '../i18n.js';

const FAV_ID = /^fav-(\d{1,6})-/;

/** The channel number of a favourite button, or null if the button is not a favourite. */
export function favouriteNumber(button) {
  const m = FAV_ID.exec(String(button?.id ?? ''));
  return m ? m[1] : null;
}

/**
 * Read a pasted list, one channel per line. The number may come first or last:
 * "1 DR1", "1. DR1", "DR1 1", "DR1;1", "TV 2 Danmark<tab>2".
 * @returns {{channels: {name:string, number:string}[], errors: string[]}}
 */
export function parseChannelList(text) {
  const channels = [];
  const errors = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    let m = /^(\d{1,4})\s*[.):;,=\t-]?\s+(.+)$/.exec(line) || /^(\d{1,4})\s*[.):;,=\t-]\s*(.+)$/.exec(line);
    if (m) {
      channels.push({ number: m[1], name: m[2].trim() });
      return;
    }
    m = /^(.+?)\s*[\s:;,=\t-]\s*(\d{1,4})$/.exec(line);
    if (m) {
      channels.push({ number: m[2], name: m[1].trim() });
      return;
    }
    errors.push(t('Line {n} ("{line}") does not have both a name and a channel number.', { n: i + 1, line: line.slice(0, 40) }));
  });
  return { channels, errors };
}

/**
 * Find the source's digit codes: on-screen buttons (also in submenus) whose text is a single digit.
 * The "OK"/"Enter" button is found too, for use as a terminator.
 * @returns {{digits: Object.<string, object[]>, enter: (object[]|null), missing: string[]}}
 */
export function findDigitCodes(source) {
  const digits = {};
  let enter = null;
  const visit = (buttons) => {
    for (const button of buttons || []) {
      const label = String(button.label ?? '').trim();
      const codes = (button.events?.short || []).filter((c) => c.type !== 'pause');
      if (/^[0-9]$/.test(label) && codes.length && !digits[label] && favouriteNumber(button) === null) digits[label] = codes;
      else if (/^(ok|enter)$/i.test(label) && codes.length && !enter) enter = codes;
      visit(button.children);
    }
  };
  visit(source?.buttons);
  // The GO key is the device's OK when the source was made with the device wizard.
  const go = (source?.hardKeys?.Ok?.short || []).filter((c) => c.type !== 'pause');
  if (!enter && go.length) enter = go;
  const missing = '0123456789'.split('').filter((d) => !digits[d]);
  return { digits, enter, missing };
}

/** The digits a list of channels needs. */
export function neededDigits(channels) {
  return [...new Set(channels.flatMap((c) => String(c.number).split('')))].sort();
}

/**
 * The macro for one channel number.
 * @param {string} number
 * @param {Object.<string, object[]>} digits   digit → codes
 * @param {{pauseMs?: number, enter?: (object[]|null)}} [options]
 */
export function channelMacro(number, digits, { pauseMs = 200, enter = null } = {}) {
  const text = String(number);
  if (!/^\d{1,6}$/.test(text)) throw new Error(t('"{text}" is not a channel number.', { text }));
  const out = [];
  const add = (codes) => {
    if (out.length && pauseMs > 0) out.push({ type: 'pause', ms: pauseMs });
    out.push(...codes.map((c) => structuredClone(c)));
  };
  for (const d of text) {
    if (!digits[d]?.length) throw new Error(t('The source has no code for the digit {digit}.', { digit: d }));
    add(digits[d]);
  }
  if (enter?.length) add(enter);
  return out;
}

/** The favourites the source already has, in their current order. */
export function readFavourites(source) {
  return (source?.buttons || [])
    .filter((b) => favouriteNumber(b) !== null)
    .map((b) => ({ name: b.label, number: favouriteNumber(b), imageId: b.imageId ?? null }));
}

/**
 * Put the favourites into the source. If a favourite button already exists for a number,
 * it is updated (and keeps its position, colour and image); favourites no longer
 * on the list are removed; new ones are appended. Other buttons are not touched.
 *
 * @param {import('../design/model.js').Source} source   modified in place
 * @param {{name:string, number:string, imageId?:(string|null)}[]} channels
 * @param {Object.<string, object[]>} digits
 * @param {{pauseMs?: number, enter?: (object[]|null)}} [options]
 * @returns {{added:number, updated:number, removed:number}}
 */
export function applyFavourites(source, channels, digits, options = {}) {
  const wanted = new Map();
  for (const channel of channels) {
    const number = String(channel.number).trim();
    if (!wanted.has(number)) wanted.set(number, { ...channel, number });
  }
  const result = { added: 0, updated: 0, removed: 0 };
  const done = new Set();
  const fill = (button, channel) => {
    button.label = String(channel.name ?? '').trim().slice(0, 40) || channel.number;
    button.events = { short: channelMacro(channel.number, digits, options) };
    if (channel.imageId) button.imageId = channel.imageId;
    else if (channel.imageId === null) delete button.imageId;
  };
  source.buttons = source.buttons.filter((button) => {
    const number = favouriteNumber(button);
    if (number === null) return true;
    const channel = wanted.get(number);
    if (!channel || done.has(number)) {
      result.removed += 1;
      return false;
    }
    fill(button, channel);
    done.add(number);
    result.updated += 1;
    return true;
  });
  for (const [number, channel] of wanted) {
    if (done.has(number)) continue;
    const button = createButton('');
    button.id = newId(`fav-${number}`);
    fill(button, channel);
    source.buttons.push(button);
    result.added += 1;
  }
  return result;
}
