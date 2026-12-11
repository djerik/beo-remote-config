// The two file lists that are kept in the browser between visits (net.js: persistent()),
// gathered in one place so the UI can show their age and offer "refresh".

import { flipperIndexInfo, refreshFlipperIndex } from './flipper.js';
import { tvLogosIndexInfo, refreshTvLogosIndex } from './images.js';
import { t } from '../i18n.js';

export const INDEXES = Object.freeze([
  { id: 'flipper-irdb', label: t('The device list from Flipper-IRDB') },
  { id: 'tv-logos', label: t('The logo list from tv-logos') },
]);

const INFO = { 'flipper-irdb': flipperIndexInfo, 'tv-logos': tvLogosIndexInfo };
const REFRESH = { 'flipper-irdb': refreshFlipperIndex, 'tv-logos': refreshTvLogosIndex };

/**
 * Information about a stored file list.
 * @param {'flipper-irdb'|'tv-logos'} id
 * @returns {import('./net.js').PersistentInfo|null}  null until the list has been used in this session
 */
export function indexInfo(id) {
  if (!INFO[id]) throw new Error(t('Unknown file list "{id}".', { id }));
  return INFO[id]();
}

/**
 * Fetch a file list anew from GitHub (one anonymous API call) and store it in the browser.
 * @param {'flipper-irdb'|'tv-logos'} id
 * @returns {Promise<number>} number of entries in the new list
 */
export function refreshIndex(id) {
  if (!REFRESH[id]) throw new Error(t('Unknown file list "{id}".', { id }));
  return REFRESH[id]();
}
