// A small XML reader for the B&O tool's configuration files.
//
// Written in-house, so the import works the same in the browser and in Node (DOMParser does
// not exist in Node), and so an error in the file can be reported with a line number. Reads
// elements, attributes, text, comments, CDATA and the five predefined entities
// as well as numeric references. DTDs and namespaces are not interpreted; the files do not use them.

import { t } from '../i18n.js';

/** The file is not well-formed XML. The text is in the chosen language. */
export class XmlError extends Error {
  constructor(message) {
    super(message);
    this.name = 'XmlError';
  }
}

/**
 * @typedef {Object} XmlElement
 * @property {string} name
 * @property {Record<string, string>} attrs
 * @property {XmlElement[]} children   elements only
 * @property {string} text             the element's own text (without the children's)
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });
}

/**
 * Reads an XML document and returns the root element.
 * @param {string} source
 * @returns {XmlElement}
 * @throws {XmlError}
 */
export function parseXml(source) {
  const text = String(source ?? '').replace(/^﻿/, '');
  let i = 0;
  const n = text.length;
  const lineAt = (index) => text.slice(0, index).split('\n').length;
  const fail = (message, index = i) => {
    throw new XmlError(t('Line {line}: {message}', { line: lineAt(index), message }));
  };
  const isNameChar = (ch) => /[A-Za-z0-9_:.\-À-￿]/.test(ch);

  /** @type {XmlElement[]} */
  const stack = [];
  /** @type {XmlElement|null} */
  let root = null;

  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      if (stack.length) stack[stack.length - 1].text += decodeEntities(text.slice(i));
      break;
    }
    if (lt > i && stack.length) stack[stack.length - 1].text += decodeEntities(text.slice(i, lt));
    i = lt;
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) fail(t('the comment is not terminated'));
      i = end + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      if (end < 0) fail(t('the CDATA section is not terminated'));
      if (stack.length) stack[stack.length - 1].text += text.slice(i + 9, end);
      i = end + 3;
    } else if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end < 0) fail(t('the processing instruction is not terminated'));
      i = end + 2;
    } else if (text.startsWith('<!', i)) {
      // DOCTYPE and the like: skip to the closing '>' (possibly after an internal subset in []).
      let depth = 0;
      let k = i + 2;
      for (; k < n; k += 1) {
        if (text[k] === '[') depth += 1;
        else if (text[k] === ']') depth -= 1;
        else if (text[k] === '>' && depth <= 0) break;
      }
      if (k >= n) fail(t('the declaration is not terminated'));
      i = k + 1;
    } else if (text[i + 1] === '/') {
      const end = text.indexOf('>', i + 2);
      if (end < 0) fail(t('the end tag is not terminated'));
      const name = text.slice(i + 2, end).trim();
      const open = stack.pop();
      if (!open) fail(t('the end tag </{name}> has no start tag', { name }));
      if (open.name !== name) fail(t('the end tag </{name}> does not match <{open}>', { name, open: open.name }));
      i = end + 1;
    } else {
      const start = i;
      i += 1;
      let k = i;
      while (k < n && isNameChar(text[k])) k += 1;
      const name = text.slice(i, k);
      if (!name) fail(t('unexpected character after "<"'));
      i = k;
      /** @type {XmlElement} */
      const element = { name, attrs: {}, children: [], text: '' };
      let selfClosing = false;
      for (;;) {
        while (i < n && /\s/.test(text[i])) i += 1;
        if (i >= n) fail(t('the element <{name}> is not closed', { name }), start);
        if (text[i] === '>') {
          i += 1;
          break;
        }
        if (text[i] === '/' && text[i + 1] === '>') {
          selfClosing = true;
          i += 2;
          break;
        }
        k = i;
        while (k < n && isNameChar(text[k])) k += 1;
        const attr = text.slice(i, k);
        if (!attr) fail(t('unexpected character "{ch}" in <{name}>', { ch: text[i], name }));
        i = k;
        while (i < n && /\s/.test(text[i])) i += 1;
        if (text[i] !== '=') fail(t('the attribute {attr} in <{name}> has no value', { attr, name }));
        i += 1;
        while (i < n && /\s/.test(text[i])) i += 1;
        const quote = text[i];
        if (quote !== '"' && quote !== "'") fail(t('the value of {attr} in <{name}> is not in quotes', { attr, name }));
        const end = text.indexOf(quote, i + 1);
        if (end < 0) fail(t('the value of {attr} in <{name}> is not terminated', { attr, name }));
        // Line breaks and tabs in an attribute value become spaces (XML's rule).
        if (!(attr in element.attrs)) element.attrs[attr] = decodeEntities(text.slice(i + 1, end).replace(/[\t\r\n]/g, ' '));
        i = end + 1;
      }
      if (stack.length) stack[stack.length - 1].children.push(element);
      else if (root) fail(t('the document has more than one root element'), start);
      else root = element;
      if (!selfClosing) stack.push(element);
    }
  }
  if (stack.length) fail(t('the element <{name}> is not closed', { name: stack[stack.length - 1].name }), n);
  if (!root) throw new XmlError(t('The file contains no XML elements.'));
  return root;
}

/** The element's children with one of the given names. */
export function childrenNamed(element, ...names) {
  return element.children.filter((c) => names.includes(c.name));
}
