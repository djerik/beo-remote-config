// Reads a configuration saved by B&O's "Beo5/Beo6 Configuration Tool" (XML) and
// builds the shared button tree that build.js turns into a design.
//
// The interpretation of elements and attributes follows the tool's own serializer
// (BUTTON_T.ParseButtonRecursively and ParseButtonIrs), so what is imported is
// what the tool itself would have put on the remote:
//   root > zones > zone > (product >) source > source_item > source_subItem ...
//   hardKey on every level; scene under zone.

import { parseXml, childrenNamed } from './xml-parse.js';
import { codeFromText, splitIrAttribute } from './codes.js';
import { assetFromImageBytes } from './images.js';
import { t, tn } from '../i18n.js';

/** The file is XML, but not a configuration from the tool. */
export class NotAConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotAConfigurationError';
  }
}

const ITEM_TAGS = new Set(['source_item', 'source_subItem', 'source_subSubItem']);

/** XmlParserBase.ConvertFromXml + TrimExtraCharacters, as the tool does with texts. */
function captionText(value) {
  if (value === undefined) return '';
  let s = value.replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const cut = s.indexOf('@#$');
  if (cut >= 0) s = s.slice(0, cut);
  return s;
}

const int = (value) => (value !== undefined && /^\s*-?\d+\s*$/.test(value) ? parseInt(value, 10) : null);
const isSet = (el, name) => (int(el.attrs[name]) ?? 0) !== 0;
const lastSegment = (name) => String(name ?? '').slice(String(name ?? '').lastIndexOf('\\') + 1);
const baseName = (file) => String(file ?? '').replaceAll('\\', '/').split('/').pop().toLowerCase();

function colorOf(value) {
  if (value === undefined) return null;
  const parts = value.split(':').map((p) => int(p));
  if (parts.length !== 3 || parts.some((p) => p === null || p < 0 || p > 255)) return null;
  if (parts.every((p) => p === 255)) return null;
  return `#${parts.map((p) => p.toString(16).padStart(2, '0')).join('')}`;
}

class Reader {
  constructor(report, options) {
    this.report = report;
    this.options = options;
    this.ctx = { beoTable: options.beoTable };
  }

  codes(irValue, commandValue) {
    return splitIrAttribute(irValue, commandValue).map(({ text, follow }) => codeFromText(text, follow, this.ctx));
  }

  events(el) {
    const a = el.attrs;
    const events = {};
    const put = (name, list) => {
      if (list.length > 0) events[name] = [...(events[name] || []), ...list];
    };
    let channel = null;
    if (a.nChannelNumber !== undefined) {
      // Channel button: the remote sends the digits itself; stIR is replaced by stEndCommand.
      const number = a.nChannelNumber.trim();
      channel = { number, delay: int(a.stChannelDelay) ?? 0 };
      const digits = /^\d+$/.test(number) ? [...number].map((d) => codeFromText(`F0:TV:CIFFER_${d}`, 2, this.ctx)) : [];
      const end = a.stIR !== undefined && a.stEndCommand !== undefined && a.stEndCommand.toUpperCase() !== 'NONE'
        ? a.stEndCommand.split('+').filter((c) => c.trim() !== '').map((c) => codeFromText(`F0:TV:${c.trim()}`, 0, this.ctx))
        : [];
      put('short', [...digits, ...end]);
      if (a.stIR === undefined) put('short', this.codes(a.stIR, a.stShortPressCommand));
    } else {
      put('short', this.codes(a.stIR, a.stShortPressCommand));
    }
    put('hold', this.codes(a.stIRContinuous, a.stContinuousPressCommand));
    put('long', this.codes(a.stIRLong, a.stLongPressCommand));
    // stIRDelay is always sent as "follow the active source" (flag 1); stIRDelayTimer is a pause in ms.
    put('delay', splitIrAttribute(a.stIRDelay, undefined).map(({ text }) => codeFromText(text, 1, this.ctx)));
    put('delay', splitIrAttribute(a.stIRDelayTimer, undefined).map(({ text }) => codeFromText(`Delay: ${text}ms`, 0, this.ctx)));
    put('short2', this.codes(a.stIR2, a.stShortPressCommand2));
    put('hold2', this.codes(a.stIRContinuous2, a.stContinuousPressCommand2));
    put('long2', this.codes(a.stIRLong2, a.stLongPressCommand2));
    put('app', this.codes(a.stAppEventSendIr, a.stAppEventSendIrShortPressIR));
    return { events, channel };
  }

  extras(el) {
    const a = el.attrs;
    const out = [];
    if (a.stHiddenId) out.push(t('The button belongs to the hide group "{id}" (shown and hidden together with others); the model has no hide groups.', { id: a.stHiddenId }));
    if (a.stDisabled) out.push(t('The condition for when the button is disabled (stDisabled="{value}") was left out.', { value: a.stDisabled }));
    if (a.nIRStrength !== undefined && a.nIRStrength !== '') out.push(t('The IR strength (nIRStrength={value}) was left out; the built file uses the default strength.', { value: a.nIRStrength }));
    if (a.stLinkChannel) out.push(t('The channel group "{id}" (stLinkChannel) was left out.', { id: a.stLinkChannel }));
    const screen = int(a.stScreenType);
    if (screen !== null && screen >= 1 && screen <= 6) out.push(t('The screen layout (stScreenType={value}) was left out; the model uses the grid of 4 × 3 buttons.', { value: screen }));
    const segments = String(a.stName ?? '').toUpperCase().split('\\');
    if (segments.includes('AV')) out.push(t('The tool marks the screen as an AV screen (audio and video source at once) based on its name; that mark was left out.'));
    else if (segments.includes('PANDP')) out.push(t('The tool marks the screen as a picture-in-picture screen based on its name; that mark was left out.'));
    return out;
  }

  /**
   * @param {import('./xml-parse.js').XmlElement} el
   * @param {('zone'|'source'|'item'|'key'|'softkey'|'scene')} role
   * @param {string[]} path   the place above the element
   * @param {string} parentTag
   * @returns {import('./build.js').ImportNode|null}
   */
  node(el, role, path, parentTag) {
    const a = el.attrs;
    const segment = lastSegment(a.stName);
    /** @type {import('./build.js').ImportNode} */
    const node = { role, caption: captionText(a.stCaption), children: [] };
    if (role === 'key' || role === 'softkey') {
      const digit = segment.search(/[0-9]/);
      node.keyName = digit >= 0 ? segment.slice(0, digit) : segment;
      node.keyPage = digit >= 0 ? int(segment.slice(digit)) ?? 0 : 0;
      node.caption = node.keyName;
    }
    const here = [...path, node.caption || segment];
    if (isSet(el, 'nNoDisplay')) {
      this.report.dropped('no-display', here, t('The element is marked nNoDisplay in the file. B&O’s tool does not put it on the remote, so it was not imported either.'));
      return null;
    }
    if (segment.toUpperCase() === 'FASTZONESWITCHING') {
      // Without its own placement it changes nothing (the serializer skips it), as in
      // the scene B&O's tool makes for a new zone.
      if (parentTag === 'scene' && a.nRowFinal === undefined && a.nColumnFinal === undefined && a.nX === undefined) return null;
      this.report.dropped('attributes', here, t('Fast zone switching (FastZoneSwitching) is a fixed function in the remote; the file’s placement of it was left out.'));
      return null;
    }
    if (role !== 'key' && role !== 'softkey') {
      if (a.stMenuCaption !== undefined) node.menuCaption = captionText(a.stMenuCaption);
      node.color = colorOf(a.stTextColor);
      if (a.stImage) {
        node.image = a.stImage;
        const position = int(a.nImagePosition);
        node.imagePosition = position === 1 ? 'left' : position === 2 ? 'right' : 'only';
      }
      const row = int(a.nRowFinal);
      const column = int(a.nColumnFinal);
      if (row !== null && column !== null) node.place = { page: int(a.nPage) ?? 1, row, column: column + 1 };
      const rect = { left: int(a.nX), top: int(a.nY), width: int(a.nWidth), height: int(a.nHeight) };
      if (Object.values(rect).every((v) => v !== null)) node.rect = rect;
      node.extras = this.extras(el);
    }
    if (el.name === 'source') {
      node.sourceType = a.stSourceType ?? null;
      node.nestedSource = role === 'item';
    }
    const { events, channel } = this.events(el);
    node.events = events;
    node.channel = channel;
    const leave = (a.stLeave ?? '').trim();
    node.leave = leave === '' ? null : { stay: /^rel\s+1$/i.test(leave), text: leave };
    node.leaveLong = (a.stLeaveLong ?? '').trim() || null;
    node.longPress = { onRelease: int(a.nActionOnKeyRelease) ?? 0, timeout: int(a.nLongPressTimeout) ?? 0 };
    node.hidden = isSet(el, 'nHidden');

    // Children, as the serializer selects them for each element type.
    const unknown = [];
    const add = (child, childRole, product = null) => {
      const made = this.node(child, childRole, here, el.name);
      if (!made) return;
      if (product) made.product = product;
      node.children.push(made);
    };
    const keyRole = (child) => (child.attrs.stButtonType === 'softKey' ? 'softkey' : 'key');
    let sceneSeen = false;
    for (const child of el.children) {
      if (child.name === 'hardKey') {
        add(child, keyRole(child));
      } else if (el.name === 'zone') {
        if (child.name === 'scene') {
          if (!sceneSeen) add(child, 'scene');
          sceneSeen = true;
        } else if (child.name === 'source') add(child, 'source');
        else if (child.name === 'source_item') add(child, 'item');
        else if (child.name === 'product') this.product(child, here, add);
        else unknown.push(child.name);
      } else if (el.name === 'scene') {
        if (child.name === 'source' || child.name === 'source_item') add(child, 'item');
        else unknown.push(child.name);
      } else if (el.name === 'source' && role === 'source') {
        if (child.name === 'source_item' || child.name === 'source_subItem') add(child, 'item');
        else unknown.push(child.name);
      } else if (ITEM_TAGS.has(child.name) || child.name === 'source') {
        // Under a button the serializer takes all children (child::*).
        add(child, 'item');
      } else {
        unknown.push(child.name);
      }
    }
    void parentTag;
    this.unknown(unknown, here);
    return node;
  }

  product(el, path, add) {
    const name = captionText(el.attrs.stCaption) || lastSegment(el.attrs.stName);
    const unknown = [];
    for (const child of el.children) {
      if (child.name === 'source') add(child, 'source', name);
      else if (child.name === 'source_item') add(child, 'item', name);
      else unknown.push(child.name);
    }
    this.unknown(unknown, [...path, name]);
  }

  unknown(names, path) {
    if (names.length === 0) return;
    const counts = new Map();
    for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
    const list = [...counts].map(([n, c]) => (c > 1 ? `<${n}> × ${c}` : `<${n}>`)).join(', ');
    this.report.dropped('unknown-element', path, t('The elements {list} are not read by B&O’s serializer in this place (for example the product’s settings and screen choices) and were not imported.', { list }));
  }
}

/**
 * Reads the tool's XML into a button tree.
 *
 * @param {string} xmlText
 * @param {import('./report.js').ImportReport} report
 * @param {Object} [options]
 * @param {string} [options.name]                 the design's name (e.g. the file name)
 * @param {Map<string, Uint8Array>} [options.files]  image files supplied with it: file name (lower case, no folder) -> bytes
 * @param {(bytes:Uint8Array)=>Promise<Object>} [options.convertImage]  decodes formats other than BMP/PNG to RGBA
 * @param {Object} [options.beoTable]
 * @returns {Promise<import('./build.js').ImportTree>}
 * @throws {import('./xml-parse.js').XmlError|NotAConfigurationError}
 */
export async function readToolXml(xmlText, report, options = {}) {
  const root = parseXml(xmlText);
  if (root.name !== 'root') throw new NotAConfigurationError(t('The root element is <{name}>; a configuration from B&O’s tool has <root>.', { name: root.name }));
  const zonesElements = childrenNamed(root, 'zones');
  if (zonesElements.length === 0) {
    const what = root.children.find((c) => ['channel', 'button', 'product', 'resent', 'history'].includes(c.name));
    throw new NotAConfigurationError(what
      ? t('The file is one of the tool’s helper files (<{name}>), not a configuration: it has no zones (<zones>).', { name: what.name })
      : t('The file has no zones (<zones>), so it is not a configuration from B&O’s tool.'));
  }

  // Images: <resource><image stName stFile>.
  const images = new Map();
  const files = options.files ?? new Map();
  let n = 0;
  for (const resource of childrenNamed(root, 'resource')) {
    for (const image of childrenNamed(resource, 'image')) {
      const name = image.attrs.stName;
      if (!name || images.has(name)) continue;
      const file = image.attrs.stFile ?? '';
      const entry = { name, file, asset: null };
      const bytes = files.get(baseName(file));
      if (bytes) {
        n += 1;
        try {
          entry.asset = await assetFromImageBytes(bytes, { id: `img-imp${n}`, name, convert: options.convertImage });
        } catch (e) {
          entry.problem = e.message;
        }
      }
      images.set(name, entry);
    }
  }

  const reader = new Reader(report, options);
  const zones = [];
  const rootKeys = [];
  for (const zonesElement of zonesElements) {
    for (const child of zonesElement.children) {
      if (child.name === 'zone') {
        const node = reader.node(child, 'zone', [], 'zones');
        if (node) zones.push(node);
      } else if (child.name === 'hardKey') {
        const node = reader.node(child, child.attrs.stButtonType === 'softKey' ? 'softkey' : 'key', [], 'zones');
        if (node) rootKeys.push(node);
      } else {
        reader.unknown([child.name], []);
      }
    }
  }

  const setup = childrenNamed(root, 'setup').reduce((sum, el) => sum + el.children.length, 0);
  if (setup > 0) {
    report.info('limits', [], tn(setup,
      'The file’s setup menu (<setup>) has {n} element. The setup and service menus are not imported; they come from the remote’s base configuration.',
      'The file’s setup menu (<setup>) has {n} elements. The setup and service menus are not imported; they come from the remote’s base configuration.'));
  }
  const version = root.attrs.stVersion;
  report.source = { type: 'xml', description: version ? t('Configuration from B&O’s tool (XML, version {version})', { version }) : t('Configuration from B&O’s tool (XML)') };
  return { name: options.name || t('Imported configuration'), zones, rootKeys, images };
}
