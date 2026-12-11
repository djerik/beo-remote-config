// Reads a ZIP archive (the B&O tool's .ctx packages are ordinary ZIP files made
// with SharpZipLib). Written in-house; "deflate" is unpacked with the platform's
// DecompressionStream. Supports methods 0 (stored) and 8 (deflate), not
// encryption, ZIP64 or multi-part archives.

import { pipeThrough } from './images.js';
import { t } from '../i18n.js';

/** The file is not a ZIP archive the import can read. The text is in the chosen language. */
export class ZipError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ZipError';
  }
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

export const isZip = (bytes) => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

function decodeName(bytes, utf8) {
  if (utf8) return new TextDecoder('utf-8').decode(bytes);
  // Older archives use the machine's character set; try UTF-8 and fall back to Latin-1.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  }
}

async function inflateRaw(data) {
  if (typeof DecompressionStream !== 'function') {
    throw new ZipError(t('This browser cannot unpack compressed archives (DecompressionStream is missing).'));
  }
  let stream;
  try {
    stream = new DecompressionStream('deflate-raw');
  } catch {
    throw new ZipError(t('This browser cannot unpack compressed archives (DecompressionStream is missing).'));
  }
  try {
    return await pipeThrough(data, stream);
  } catch {
    throw new ZipError(t('The archive’s compressed data is damaged.'));
  }
}

/**
 * Reads the archive's table of contents.
 * @param {Uint8Array} bytes
 * @returns {{name:string, size:number, read:() => Promise<Uint8Array>}[]}
 *          `name` uses "/" as separator (SharpZipLib writes "\" on Windows).
 */
export function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is last, possibly followed by a comment of up to 65535 bytes.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i -= 1) {
    if (dv.getUint32(i, true) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError(t('The archive lacks its table of contents (the file is truncated or not a ZIP archive).'));
  const count = dv.getUint16(end + 10, true);
  let at = dv.getUint32(end + 16, true);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || dv.getUint32(at, true) !== SIG_CENTRAL) throw new ZipError(t('The archive’s table of contents is damaged.'));
    const flags = dv.getUint16(at + 8, true);
    const method = dv.getUint16(at + 10, true);
    const compressedSize = dv.getUint32(at + 20, true);
    const size = dv.getUint32(at + 24, true);
    const nameLength = dv.getUint16(at + 28, true);
    const extraLength = dv.getUint16(at + 30, true);
    const commentLength = dv.getUint16(at + 32, true);
    const localAt = dv.getUint32(at + 42, true);
    const name = decodeName(bytes.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) !== 0).replaceAll('\\', '/');
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // folder
    entries.push({
      name,
      size,
      read: async () => {
        if (flags & 1) throw new ZipError(t('"{name}" is encrypted and cannot be read.', { name }));
        if (localAt + 30 > bytes.length || dv.getUint32(localAt, true) !== SIG_LOCAL) throw new ZipError(t('The archive’s table of contents is damaged.'));
        const dataAt = localAt + 30 + dv.getUint16(localAt + 26, true) + dv.getUint16(localAt + 28, true);
        const data = bytes.subarray(dataAt, dataAt + compressedSize);
        if (data.length !== compressedSize) throw new ZipError(t('The archive is truncated.'));
        if (method === 0) return data.slice();
        if (method === 8) return inflateRaw(data);
        throw new ZipError(t('"{name}" is packed with method {method}, which is not supported.', { name, method }));
      },
    });
  }
  return entries;
}
