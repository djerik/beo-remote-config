// Languages in the tool: English (source language) and Danish.
//
// The English source text in the code is itself the key:
//
//   import { t, tn, tc } from './i18n.js';
//   t('Build configuration')                      // -> "Byg konfiguration" in Danish
//   t('{n} addresses and {m} commands', { n, m })  // placeholders in curly braces
//   tn(count, '{n} button', '{n} buttons', { n: count })   // singular/plural
//   tc('theme', 'Light')                          // same English word, different meaning
//
// When a translation is missing, the English text is shown. Danish texts live in
// js/i18n/da-*.js, one file per part of the tool. The test in web/tests/i18n/ finds
// texts in the code that are missing from the dictionaries.
//
// The language is chosen in this order: ?lang=da|en in the address, the user's
// saved choice, the browser's language, and otherwise English. It is fixed when
// the module loads, so texts in module constants get the right language too.
// Switching language therefore reloads the page (the design is autosaved first).
//
// In HTML:
//   <p data-i18n>English text</p>                  the text content is the key
//   <p data-i18n-html>Text with <b>markup</b></p>  innerHTML is the key (own, fixed HTML only)
//   <input data-i18n-attr="placeholder,title" placeholder="Search" title="Search here">

import shell from './i18n/da-shell.js';
import editor from './i18n/da-editor.js';
import guides from './i18n/da-guides.js';
import core from './i18n/da-core.js';
import backup from './i18n/da-backup.js';
import bo from './i18n/da-bo.js';
import imported from './i18n/da-import.js';
import ha from './i18n/da-ha.js';

export const LANGUAGES = Object.freeze([
  { code: 'da', name: 'Dansk' },
  { code: 'en', name: 'English' },
]);
export const SOURCE_LANGUAGE = 'en';
const STORAGE_KEY = 'beo-language';
const CONTEXT_SEPARATOR = '\u0004';

const DICTIONARIES = { da: Object.assign({}, core, shell, editor, guides, backup, bo, imported, ha) };

const supported = (code) => LANGUAGES.some((l) => l.code === code);

function detect() {
  try {
    if (typeof location !== 'undefined') {
      const fromUrl = new URLSearchParams(location.search).get('lang');
      if (supported(fromUrl)) return fromUrl;
    }
  } catch { /* no address */ }
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (supported(saved)) return saved;
  } catch { /* storage blocked */ }
  if (typeof document === 'undefined') {
    // Outside the browser (Node, tests): English, unless BEO_LANG says otherwise.
    const env = globalThis.process?.env?.BEO_LANG;
    return supported(env) ? env : SOURCE_LANGUAGE;
  }
  const preferred = globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? ''];
  for (const tag of preferred) {
    const code = String(tag).toLowerCase().split('-')[0];
    if (supported(code)) return code;
    // The browser's preferred language decides: anything but Danish gets English.
    if (code) return 'en';
  }
  return SOURCE_LANGUAGE;
}

let current = detect();

/** The active language: 'da' or 'en'. */
export function getLanguage() {
  return current;
}

/** BCP 47 code for number and date formatting. */
export function getLocale() {
  return current === 'da' ? 'da-DK' : 'en-GB';
}

/**
 * Switch language. In the browser the choice is saved and the page reloads, unless
 * `reload: false` (used in tests). Returns false for an unknown language.
 */
export function setLanguage(code, { reload = true } = {}) {
  if (!supported(code)) return false;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, code);
  } catch { /* storage blocked: the choice only applies to this page load */ }
  if (reload && typeof location !== 'undefined' && typeof document !== 'undefined') {
    const url = new URL(location.href);
    // Without storage the choice must be carried in the address; otherwise an old ?lang is removed.
    let stored = null;
    try { stored = globalThis.localStorage?.getItem(STORAGE_KEY); } catch { /* blocked */ }
    if (stored === code) url.searchParams.delete('lang');
    else url.searchParams.set('lang', code);
    location.replace(url);
    return true;
  }
  current = code;
  return true;
}

function fill(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));
}

function lookup(key) {
  if (current === SOURCE_LANGUAGE) return undefined;
  const hit = DICTIONARIES[current]?.[key];
  return typeof hit === 'string' && hit !== '' ? hit : undefined;
}

/** Translate an English source text. `params` fills {name} placeholders. */
export function t(text, params) {
  return fill(lookup(text) ?? text, params);
}

/** Like t(), but with a context, when the same English text must be translated differently. */
export function tc(context, text, params) {
  return fill(lookup(`${context}${CONTEXT_SEPARATOR}${text}`) ?? lookup(text) ?? text, params);
}

/** Singular/plural: picks `one` when count is 1, otherwise `other`. Both are English source texts. */
export function tn(count, one, other, params) {
  return t(count === 1 ? one : other, { n: count, ...params });
}

/** A number with the language's thousands separator. */
export function formatNumber(value, options) {
  return Number(value).toLocaleString(getLocale(), options);
}

/** The key for a text with context (for the dictionaries). */
export function contextKey(context, text) {
  return `${context}${CONTEXT_SEPARATOR}${text}`;
}

/** Is there a translation for this key? Used by the coverage test. */
export function hasTranslation(key, language = 'da') {
  const hit = DICTIONARIES[language]?.[key];
  return typeof hit === 'string' && hit !== '';
}

const collapse = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * Translate fixed text in HTML under `root` (see the top of the file for the attributes).
 * The English source text is remembered on the element, so the function can be called again.
 */
export function translateDocument(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  for (const element of root.querySelectorAll('[data-i18n]')) {
    const key = element.dataset.i18nKey ?? collapse(element.textContent);
    element.dataset.i18nKey = key;
    element.textContent = t(key);
  }
  for (const element of root.querySelectorAll('[data-i18n-html]')) {
    const key = element.dataset.i18nKey ?? collapse(element.innerHTML);
    element.dataset.i18nKey = key;
    element.innerHTML = t(key);
  }
  for (const element of root.querySelectorAll('[data-i18n-attr]')) {
    for (const name of element.dataset.i18nAttr.split(',').map((s) => s.trim()).filter(Boolean)) {
      const store = `i18nAttr${name.replace(/[^a-z0-9]/gi, '')}`;
      const key = element.dataset[store] ?? element.getAttribute(name);
      if (key == null) continue;
      element.dataset[store] = key;
      element.setAttribute(name, t(key));
    }
  }
  if (root === globalThis.document) {
    root.documentElement.lang = current;
    if (root.title) {
      const head = root.querySelector('title');
      const key = head?.dataset.i18nKey ?? root.title;
      if (head) head.dataset.i18nKey = key;
      root.title = t(key);
    }
  }
}

/**
 * Fill a <select> with the languages, and switch language when the user chooses.
 * @param {HTMLSelectElement} select
 */
export function bindLanguageSelect(select) {
  if (!select) return;
  select.replaceChildren(...LANGUAGES.map((language) => {
    const option = select.ownerDocument.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    option.lang = language.code;
    return option;
  }));
  select.value = current;
  select.addEventListener('change', () => setLanguage(select.value));
}

if (typeof document !== 'undefined') {
  const run = () => translateDocument(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
}
