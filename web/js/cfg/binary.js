// Shared constants and small helpers for the binary configuration file ("Beo5Cfg").
// The format is described in analysis/02-config-format.md.

/** Base address that every pointer in the file is relative to (the tool's value). */
export const START_ADDRESS = 0x08010000;
/** Header length on Beo5 = offset of the first button record. */
export const HEADER_SIZE = 0x64;
/** Length of a button record on Beo5. */
export const BUTTON_SIZE = 84;
export const IMAGE_ENTRY_SIZE = 16;
export const CODE_ENTRY_SIZE = 12;
export const MAGIC = 'Beo5Cfg';
/** Format version the Beo5 firmware requires exactly (0.46). */
export const VERSION_MAJOR = 0;
export const VERSION_MINOR = 46;
export const MAX_FILE_SIZE = 0x200000;
export const MAX_BUTTONS = 30000;

/** Beo6 ("T9"): header length = offset of the first container record. */
export const HEADER_SIZE_BEO6 = 0x70;
/** Length of a container record on Beo6. */
export const CONTAINER_SIZE_BEO6 = 104;
/** Length of an action record on Beo6. */
export const ACTION_ENTRY_SIZE = 12;
/** Format version the Beo6 firmware (T9.bin) requires exactly (0.23). */
export const VERSION_MINOR_BEO6 = 23;
/**
 * Beo6 firmware limits (T9.bin 3.40, validation routine at 0x080D1B58; see
 * analysis/cfg6_fw_validate.py): the file must be larger than 0x8C bytes and at most
 * 16 MB (= the configuration area in flash from 0x106C0000 up to the animation at
 * 0x116C0000); at most 30 000 containers ("Too many containers").
 */
export const MIN_FILE_SIZE_BEO6 = 0x8c;
export const MAX_FILE_SIZE_BEO6 = 0x01000000;
/** Container classes on Beo6 (Beo5Config_T9.CONTAINER_CLASS_*). */
export const CONTAINER_CLASS = Object.freeze({ BUTTON: 0, TEXTEDIT: 1, LISTVIEW: 2, TEXTBOX: 3 });

/** Bits in the button record's `type` field. */
export const TYPE = Object.freeze({
  HARD_KEY: 0x1,
  HOOVER: 0x2,
  DISPLAYABLE: 0x4,
  IS_DIGITS_PAGE: 0x8,
  BACK_BTN: 0x10,
  OVERWRITE_STACK_TOP: 0x20,
  HIDDEN: 0x40,
  UNHIDEABLE: 0x80,
  IS_CHANNEL: 0x100,
  SOFT_KEY: 0x200,
  DEST_MASK: 0x1c00,
  IS_SOURCE: 0x400,
  IS_ZONE: 0x800,
  IS_SCENE: 0xc00,
  IS_DEST2: 0x1000,
  IS_ZONES: 0x1400,
  LEAVE_MASK: 0xe000,
  LEAVE_BACK: 0x2000,
  LEAVE_RELATIVE: 0x4000,
  LEAVE_ABSOLUTE: 0x6000,
  LEAVE_LAST: 0x8000,
  LEAVE_ABSD: 0xa000,
  LEAVE_ABSS: 0xc000,
  IMAGE_LEFT_OF_TEXT: 0x10000,
  IMAGE_RIGHT_OF_TEXT: 0x20000,
  NAV_LEFT: 0x40000,
  NAV_RIGHT: 0x80000,
  SETUP_ONLY_BACK: 0x100000,
  SENDS_PANEL_OFF: 0x200000,
  LEAVE_LONG_MASK: 0x1c00000,
  ENTER_VIDEO: 0x02000000,
  ENTER_AUDIO: 0x04000000,
});

/** Protocol numbers in the IR code table. */
export const PROTOCOL = Object.freeze({
  BEO_F0: 0,
  BEO_F1: 1,
  BEO_F17: 2,
  BEO_F20: 3,
  BEO_FDA: 4,
  NEC: 5,
  RC5: 6,
  BITSTREAM: 7,
  RAW: 8,
  DELAY: 9,
  /** Beo6 only: Wi-Fi command (one word). */
  WIFI: 30,
});

/** Event types in a button's code list. */
export const IR_EVENT = Object.freeze({
  SHORT: 0,
  LONG: 1,
  CONTINUOUS: 2,
  RELEASE: 3,
  DELAY: 4,
});

let crcTable = null;

/**
 * CRC-32/BZIP2: polynomial 0x04C11DB7, MSB first, init 0xFFFFFFFF, final XOR 0xFFFFFFFF.
 * Computed over bytes[from, to); the file's CRC covers everything after the CRC field itself (from = 4).
 */
export function crc32Beo(bytes, from = 4, to = bytes.length) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i << 24;
      for (let k = 0; k < 8; k += 1) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = from; i < to; i += 1) {
    crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Rounds up to the nearest multiple of `n`. */
export function align(offset, n) {
  const remainder = offset % n;
  return remainder === 0 ? offset : offset + (n - remainder);
}

/** Byte buffer that grows as needed. Little-endian. */
export class ByteWriter {
  constructor(initial = 1024) {
    this.buf = new Uint8Array(initial);
    this.length = 0;
  }

  ensure(extra) {
    const need = this.length + extra;
    if (need <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }

  /** Zero-fill up to an address divisible by `n`. */
  pad(n) {
    const target = align(this.length, n);
    this.ensure(target - this.length);
    this.length = target; // the buffer starts out zeroed
  }

  u8(v) {
    this.ensure(1);
    this.buf[this.length] = v & 0xff;
    this.length += 1;
  }

  u16(v) {
    this.pad(2);
    this.ensure(2);
    this.buf[this.length] = v & 0xff;
    this.buf[this.length + 1] = (v >>> 8) & 0xff;
    this.length += 2;
  }

  u32(v) {
    this.pad(4);
    this.ensure(4);
    const x = v >>> 0;
    this.buf[this.length] = x & 0xff;
    this.buf[this.length + 1] = (x >>> 8) & 0xff;
    this.buf[this.length + 2] = (x >>> 16) & 0xff;
    this.buf[this.length + 3] = (x >>> 24) & 0xff;
    this.length += 4;
  }

  bytes(src) {
    this.ensure(src.length);
    this.buf.set(src, this.length);
    this.length += src.length;
  }

  toUint8Array() {
    return this.buf.slice(0, this.length);
  }
}

/** Are two byte arrays equal? */
export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
