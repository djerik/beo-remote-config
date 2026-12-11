// Display of raw bytes as hex and ASCII.

const BYTES_PER_ROW = 16;

function byteHex(b) {
  return b.toString(16).padStart(2, '0');
}

/** "48 65 6c 6c 6f" */
export function toHex(bytes) {
  return Array.from(bytes, byteHex).join(' ');
}

/** Printable ASCII characters as they are, everything else as a dot. */
export function toAscii(bytes) {
  return Array.from(bytes, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
}

/**
 * Classic hex dump, one string per row:
 * "0000  53 49 4d ...  |SIM...|"
 * @param {Uint8Array} bytes
 * @returns {string[]}
 */
export function hexDump(bytes) {
  const rows = [];
  for (let offset = 0; offset < bytes.length; offset += BYTES_PER_ROW) {
    const row = bytes.subarray(offset, offset + BYTES_PER_ROW);
    const hex = toHex(row).padEnd(BYTES_PER_ROW * 3 - 1, ' ');
    rows.push(`${offset.toString(16).padStart(4, '0')}  ${hex}  |${toAscii(row)}|`);
  }
  return rows;
}
