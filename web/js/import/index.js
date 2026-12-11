// Import of configurations from B&O's "Beo5/Beo6 Configuration Tool".
//
//   const { design, report, type } = await importFile(bytes, { fileName, beoTable, baseBytes });
//
// Three kinds of file are recognised by their content (not by the file name):
//   'xml'  the tool's saved configuration
//   'ctx'  the tool's export package (ZIP with the configuration and its images)
//   'bin'  a compiled configuration, as the remote holds it
// The result is a design (js/design/model.js) and a report of what was
// included, what was approximated and what was left out.
//
// Pure logic without DOM: works in the browser and in Node.

import { ConfigFormatError } from '../cfg/format.js';
import { MAGIC } from '../cfg/binary.js';
import { t } from '../i18n.js';
import { ImportReport } from './report.js';
import { XmlError } from './xml-parse.js';
import { readToolXml, NotAConfigurationError } from './tool-xml.js';
import { readBinary } from './binary.js';
import { readCtx, decodeText } from './ctx.js';
import { isZip, ZipError } from './zip.js';
import { buildDesign } from './build.js';

export { ImportReport, wherePath } from './report.js';
export { codeFromText, codeFromRecord, recordFromThirdPartyText, bitstreamToTimings, splitIrAttribute, thirdPartyProtocol } from './codes.js';
export { parseXml, XmlError } from './xml-parse.js';
export { readZip, ZipError } from './zip.js';
export { readCtx } from './ctx.js';
export { encodePng, assetFromImageBytes } from './images.js';

/** The file cannot be imported. The text is in the chosen language and can be shown directly. */
export class ImportError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImportError';
  }
}

/**
 * What kind of file is it? Decided by the content.
 * @param {Uint8Array} bytes
 * @returns {('bin'|'zip'|'xml'|'design'|'ole'|'unknown')}
 */
export function detectFileType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return 'unknown';
  if (bytes.length >= 15 && Array.from(MAGIC).every((ch, i) => bytes[8 + i] === ch.charCodeAt(0))) return 'bin';
  if (isZip(bytes)) return 'zip';
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'ole';
  let head;
  try {
    head = decodeText(bytes.subarray(0, 4096)).trimStart();
  } catch {
    return 'unknown';
  }
  if (head.startsWith('<')) return 'xml';
  if (head.startsWith('{') && head.includes('beo-design')) return 'design';
  return 'unknown';
}

const stem = (fileName) => String(fileName ?? '').replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]{1,5}$/, '');

/**
 * Imports a file from B&O's tool.
 *
 * @param {Uint8Array} bytes
 * @param {Object} [options]
 * @param {string} [options.fileName]     used for the design's name
 * @param {{name:string, bytes:Uint8Array}[]} [options.companions]
 *        Files chosen together with an XML file (the images from the tool's Images folder).
 * @param {('skip'|'include')} [options.hidden]   hidden buttons and sources (default: leave out)
 * @param {{addresses: Record<string, number>, commands: Record<string, number>}} [options.beoTable]
 * @param {Uint8Array} [options.baseBytes]        the base file (for comparing the zone list's keys)
 * @param {(bytes:Uint8Array)=>Promise<{width:number,height:number,rgba:Uint8Array|Uint8ClampedArray}>} [options.convertImage]
 * @returns {Promise<{design: import('../design/model.js').Design, report: ImportReport, type: ('xml'|'ctx'|'bin')}>}
 * @throws {ImportError}
 */
export async function importFile(bytes, options = {}) {
  const kind = detectFileType(bytes);
  const report = new ImportReport();
  const name = stem(options.fileName);
  const common = { name, beoTable: options.beoTable, convertImage: options.convertImage };
  const files = new Map();
  for (const companion of options.companions ?? []) files.set(String(companion.name).replace(/^.*[\\/]/, '').toLowerCase(), companion.bytes);
  try {
    let tree;
    let type;
    if (kind === 'bin') {
      type = 'bin';
      tree = await readBinary(bytes, report, common);
    } else if (kind === 'xml') {
      type = 'xml';
      tree = await readToolXml(decodeText(bytes), report, { ...common, files });
    } else if (kind === 'zip') {
      type = 'ctx';
      const ctx = await readCtx(bytes);
      for (const [key, value] of ctx.files) files.set(key, value);
      let lastError = null;
      for (const xml of ctx.xmlFiles) {
        const attempt = new ImportReport();
        try {
          tree = await readToolXml(xml.text, attempt, { ...common, name: name || stem(xml.name), files });
          report.items.push(...attempt.items);
          break;
        } catch (e) {
          if (!(e instanceof XmlError) && !(e instanceof NotAConfigurationError)) throw e;
          lastError = e;
        }
      }
      if (!tree) {
        const what = ctx.metadata?.type && !['Configuration', 'AutoSave'].includes(ctx.metadata.type)
          ? t('The package is a {type}, not a configuration.', { type: ctx.metadata.typeText })
          : ctx.xmlFiles.length === 0 ? t('The package contains no XML file.') : (lastError?.message ?? '');
        throw new ImportError(t('The archive contains no configuration from B&O’s tool. {what}', { what }).trim());
      }
      const m = ctx.metadata;
      report.source = {
        type: 'ctx',
        description: m
          ? t('Export package from B&O’s tool (.ctx: {type}, version {version}, {n} files)', { type: m.typeText || '?', version: m.version || '?', n: ctx.entries.length })
          : t('ZIP archive with a configuration from B&O’s tool ({n} files, without metadata.mtx)', { n: ctx.entries.length }),
      };
      if (m?.description) report.info('general', [], t('The package’s description: {text}', { text: m.description }));
    } else if (kind === 'design') {
      throw new ImportError(t('The file is a design from this tool. Use "Open…" instead.'));
    } else if (kind === 'ole') {
      throw new ImportError(t('The file is an old Office/OLE document, not a configuration. The tool’s own files are XML, .ctx (ZIP) or a compiled .bin.'));
    } else {
      throw new ImportError(t('The file type is unknown. The import reads the B&O tool’s XML configuration, its .ctx export package and a compiled configuration (.bin).'));
    }
    const design = buildDesign(tree, report, { hidden: options.hidden, beoTable: options.beoTable, baseBytes: options.baseBytes });
    return { design, report, type };
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (e instanceof XmlError) throw new ImportError(t('The file is not well-formed XML. {message}', { message: e.message }));
    if (e instanceof NotAConfigurationError || e instanceof ZipError || e instanceof ConfigFormatError) throw new ImportError(e.message);
    throw e;
  }
}
