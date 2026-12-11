// Reads a .ctx package from B&O's tool ("Export"): an ordinary ZIP archive
// (SharpZipLib, deflate) containing
//   metadata.mtx        XML with the package's type, version, description and origin (CtxFileProperties)
//   <path>\<name>.xml   the configuration itself, with the path it had under the program folder
//   images\logos\...    the image files the configuration refers to (own logos only)
//   Cl.xml              the customer register's record for the configuration (only for "AutoSave")
// See CompressionHelperBase, CompressionHelper and ImportExportBL in the decompiled code.

import { readZip } from './zip.js';
import { parseXml } from './xml-parse.js';
import { t } from '../i18n.js';

/**
 * Text from bytes: UTF-8 (with or without BOM) or UTF-16 with BOM; otherwise the
 * character set named in the XML declaration.
 */
export function decodeText(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const head = Array.from(bytes.subarray(0, 200), (b) => String.fromCharCode(b)).join('');
  const declared = /<\?xml[^>]*encoding=["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1];
  if (declared && !/^utf-?8$/i.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      // Unknown character set: read as UTF-8.
    }
  }
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
}

const TYPE_TEXT = {
  Configuration: () => t('configuration'),
  AutoSave: () => t('automatically saved configuration'),
  Logo_template: () => t('logo template'),
  Zone_template: () => t('zone template'),
  Button_template: () => t('button template'),
};

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<{xmlFiles:{name:string, text:string}[], files:Map<string, Uint8Array>,
 *   metadata:{type:string, typeText:string, version:string, description:string, createdBy:string, releaseType:string}|null,
 *   entries:string[]}>}
 *   `files` is every file other than XML and metadata: file name (lower case, no folder) -> bytes.
 */
export async function readCtx(bytes) {
  const entries = readZip(bytes);
  const xmlFiles = [];
  const files = new Map();
  let metadata = null;
  for (const entry of entries) {
    const base = entry.name.split('/').pop().toLowerCase();
    if (base === 'metadata.mtx') {
      try {
        const root = parseXml(decodeText(await entry.read()));
        const field = (name) => root.children.find((c) => c.name === name)?.text.trim() ?? '';
        const type = field('Type');
        metadata = { type, typeText: (TYPE_TEXT[type] ?? (() => type))(), version: field('Version'), description: field('Description'), createdBy: field('CreatedBy'), releaseType: field('ReleaseType') };
      } catch {
        metadata = null;
      }
    } else if (base === 'cl.xml') {
      // The customer register's record: name and address of the dealer's customer. Not read.
    } else if (base.endsWith('.xml')) {
      xmlFiles.push({ name: entry.name, text: decodeText(await entry.read()) });
    } else {
      files.set(base, await entry.read());
    }
  }
  return { xmlFiles, files, metadata, entries: entries.map((e) => e.name) };
}
