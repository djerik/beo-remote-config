// Theme: follow the operating system (default), light or dark.
//
// The choice is saved in the browser and set as data-theme="light|dark" on <html>.
// Without the attribute the page follows the operating system via prefers-color-scheme (see
// style.css and js/emulator/emulator.css). A small script in <head> on each page
// sets the attribute before the page is drawn, so it does not flash in the wrong theme;
// this module handles the selector and switching without a reload.

import { t, tc } from './i18n.js';

const STORAGE_KEY = 'beo-theme';
export const THEMES = Object.freeze(['system', 'light', 'dark']);

/** The saved choice: 'system', 'light' or 'dark'. */
export function getTheme() {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage blocked */ }
  return 'system';
}

/** Set the theme on the page without saving it. */
export function applyTheme(theme, doc = globalThis.document) {
  if (!doc?.documentElement) return;
  if (theme === 'light' || theme === 'dark') doc.documentElement.dataset.theme = theme;
  else delete doc.documentElement.dataset.theme;
  // Tells the browser which colours its own elements (scrollbars, fields) should use.
  const meta = doc.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'light' || theme === 'dark' ? theme : 'light dark';
}

/** Save the choice, and apply it to the page right away. */
export function setTheme(theme) {
  const value = THEMES.includes(theme) ? theme : 'system';
  try {
    if (value === 'system') globalThis.localStorage?.removeItem(STORAGE_KEY);
    else globalThis.localStorage?.setItem(STORAGE_KEY, value);
  } catch { /* storage blocked: the choice only applies to this page load */ }
  applyTheme(value);
  return value;
}

/**
 * Fill a <select> with the themes, and switch theme when the user chooses.
 * @param {HTMLSelectElement} select
 */
export function bindThemeSelect(select) {
  if (!select) return;
  const labels = { system: t('Follow system'), light: tc('theme', 'Light'), dark: t('Dark') };
  select.replaceChildren(...THEMES.map((theme) => {
    const option = select.ownerDocument.createElement('option');
    option.value = theme;
    option.textContent = labels[theme];
    return option;
  }));
  select.value = getTheme();
  select.addEventListener('change', () => setTheme(select.value));
  // A choice made in another tab takes effect here too.
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const theme = getTheme();
    select.value = theme;
    applyTheme(theme);
  });
}

if (typeof document !== 'undefined') applyTheme(getTheme());
