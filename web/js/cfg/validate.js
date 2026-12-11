// Checks a finished configuration file before it is sent to the remote.
//
// The first part mimics the firmware's own validation (Beo5.bin, the routine at
// 0x0800A040; Beo6: T9.bin, the routine at 0x080D1B58; see
// analysis/02-config-format.md). The second part is extra cross-checks that
// the firmware does not do, but that catch errors in a home-made file. They are
// marked "(extra check)".

import {
  HEADER_SIZE, BUTTON_SIZE, IMAGE_ENTRY_SIZE, CODE_ENTRY_SIZE, MAGIC,
  VERSION_MAJOR, VERSION_MINOR, MAX_FILE_SIZE, MAX_BUTTONS, TYPE, crc32Beo,
  HEADER_SIZE_BEO6, CONTAINER_SIZE_BEO6, ACTION_ENTRY_SIZE, VERSION_MINOR_BEO6,
  MIN_FILE_SIZE_BEO6, MAX_FILE_SIZE_BEO6,
} from './binary.js';
import { t } from '../i18n.js';

const MAX_REPORTED = 50;

/**
 * @param {Uint8Array} bytes
 * @returns {{ok: boolean, errors: string[], info: Object}}
 *          `info` holds the numbers that could be read (size, version, entry counts).
 */
export function validateConfig(bytes) {
  const errors = [];
  const info = {};
  let suppressed = 0;
  const err = (text) => {
    if (errors.length < MAX_REPORTED) errors.push(text);
    else suppressed += 1;
  };
  const done = () => {
    if (suppressed > 0) errors.push(t('... and {n} more errors.', { n: suppressed }));
    return { ok: errors.length === 0, errors, info };
  };

  if (!(bytes instanceof Uint8Array) || bytes.length < HEADER_SIZE) {
    err(t('The configuration file is too short.'));
    return done();
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o) => dv.getUint16(o, true);
  const u32 = (o) => dv.getUint32(o, true);
  // Beo6 files are recognized by the screen width 320 or format version 0.23 (the header is identical up to 0x2C).
  if (u16(0x1a) === 320 || (u16(0x10) === 0 && u16(0x12) === VERSION_MINOR_BEO6)) {
    validateBeo6(bytes, dv, err, info);
    return done();
  }

  const size = u32(4);
  info.size = size;
  if (size <= 0x80) {
    err(t('The configuration file is too short (the size field is {size}; at least 129 bytes are required).', { size }));
    return done();
  }
  if (size > MAX_FILE_SIZE) {
    err(t('The configuration file is too long ({size} bytes; the remote takes at most {max}).', { size, max: MAX_FILE_SIZE }));
    return done();
  }
  if (size !== bytes.length) {
    err(t('The size field ({size}) does not match the file\'s length ({length}).', { size, length: bytes.length }));
    return done();
  }
  const crc = crc32Beo(bytes, 4, size);
  info.crc = u32(0);
  if (crc !== info.crc) {
    err(t('Wrong checksum (CRC): the file says {stored}, computed {computed}.', { stored: info.crc.toString(16).padStart(8, '0'), computed: crc.toString(16).padStart(8, '0') }));
  }
  let magicOk = true;
  for (let i = 0; i < MAGIC.length; i += 1) if (bytes[8 + i] !== MAGIC.charCodeAt(i)) magicOk = false;
  if (!magicOk) {
    err(t('Wrong signature (expected "Beo5Cfg").'));
    return done();
  }
  info.version = `${u16(0x10)}.${u16(0x12)}`;
  if (u32(0x10) !== ((VERSION_MINOR << 16) | VERSION_MAJOR) >>> 0) {
    err(t('Wrong format version {version}; the Beo5 firmware requires exactly {required}.', { version: info.version, required: `${VERSION_MAJOR}.${VERSION_MINOR}` }));
  }

  const start = u32(0x14);
  const startButton = u16(0x24);
  const nButtons = u32(0x2c);
  const nStrings = u32(0x34);
  const nImages = u32(0x3c);
  const nCodes = u32(0x44);
  Object.assign(info, {
    startAddress: start,
    startButtonId: startButton,
    beo4StartButtonId: u16(0x26),
    beo5StartButtonId: u16(0x28),
    buttons: nButtons,
    strings: nStrings,
    images: nImages,
    codes: nCodes,
    glyphs: u16(0x4c),
  });

  if (nButtons > MAX_BUTTONS) {
    err(t('Too many buttons ({count}; at most {max}).', { count: nButtons, max: MAX_BUTTONS }));
    return done();
  }
  if (startButton > nButtons) err(t('The start button ({id}) does not exist; there are {count} buttons.', { id: startButton, count: nButtons }));

  // The table pointers must lie within the file.
  const table = (ptr, count, entrySize, name) => {
    const o = (ptr - start) >>> 0;
    if (count === 0) return 0;
    if (ptr < start || o + count * entrySize > size) {
      err(t('The pointer to {what} points outside the file.', { what: name() }));
      return -1;
    }
    return o;
  };
  const bBase = table(u32(0x30), nButtons, BUTTON_SIZE, () => t('the button table'));
  const sBase = table(u32(0x38), nStrings, 4, () => t('the string index'));
  const iBase = table(u32(0x40), nImages, IMAGE_ENTRY_SIZE, () => t('the image table'));
  const cBase = table(u32(0x48), nCodes, CODE_ENTRY_SIZE, () => t('the code table'));
  if (bBase < 0 || sBase < 0 || iBase < 0 || cBase < 0) return done();

  const inFile = (ptr, bytesNeeded) => ptr >= start && (ptr - start) + bytesNeeded <= size;
  const signed = (v) => (v > 0x7fff ? v - 0x10000 : v);

  for (let i = 0; i < nButtons; i += 1) {
    const o = bBase + i * BUTTON_SIZE;
    // --- the firmware's checks ---
    if (u16(o) >= nButtons) err(t('Button {i}: id {id} is outside the table.', { i, id: u16(o) }));
    const left = signed(u16(o + 2));
    const top = signed(u16(o + 4));
    if (left < -1000 || left > 1000) err(t('Button {i}: horizontal position {position} is outside -1000 to 1000.', { i, position: left }));
    if (top < -1000 || top > 1000) err(t('Button {i}: vertical position {position} is outside -1000 to 1000.', { i, position: top }));
    if (u16(o + 0x0c) >= nStrings) err(t('Button {i}: the text ({id}) does not exist.', { i, id: u16(o + 0x0c) }));
    const imgCount = u32(o + 0x24);
    const irCount = u32(o + 0x34);
    const type = u32(o + 0x40);
    const childCount = u32(o + 0x48);
    if (childCount > nButtons) err(t('Button {i}: has more children ({count}) than there are buttons.', { i, count: childCount }));
    const imagesOk = imgCount === 0 || (imgCount <= 0xffff && inFile(u32(o + 0x28), 2 * imgCount));
    if (!imagesOk) err(t('Button {i}: the image list points outside the file.', { i }));
    if (imagesOk) {
      for (let k = 0; k < imgCount; k += 1) {
        const img = u16(u32(o + 0x28) - start + 2 * k);
        if (img > nImages) err(t('Button {i}: image {id} does not exist.', { i, id: img }));
        else if (img === nImages) err(t('Button {i}: image {id} does not exist (extra check).', { i, id: img }));
      }
    }
    const leave = u16(o + 0x14);
    const leave2 = u16(o + 0x16);
    switch (type & TYPE.LEAVE_MASK) {
      case TYPE.LEAVE_BACK:
        if (leave > 0xfe) err(t('Button {i}: the number of steps back ({steps}) is too large.', { i, steps: leave }));
        break;
      case TYPE.LEAVE_RELATIVE:
      case TYPE.LEAVE_ABSOLUTE:
      case TYPE.LEAVE_ABSS:
        if (leave >= nButtons) err(t('Button {i}: jumps to button {target}, which does not exist.', { i, target: leave }));
        break;
      case TYPE.LEAVE_ABSD:
        if (leave >= nButtons) err(t('Button {i}: jumps to button {target}, which does not exist.', { i, target: leave }));
        if (leave2 >= nButtons) err(t('Button {i}: jumps to button {target}, which does not exist.', { i, target: leave2 }));
        break;
      default:
        break;
    }
    // --- extra checks ---
    if (u16(o) !== i) err(t('Button {i}: id {id} does not equal the record\'s number (extra check).', { i, id: u16(o) }));
    if (u16(o + 0x20) >= nStrings) err(t('Button {i}: the menu text ({id}) does not exist (extra check).', { i, id: u16(o + 0x20) }));
    if (irCount > 0) {
      if (irCount > 0xffff || !inFile(u32(o + 0x38), 2 * irCount) || !inFile(u32(o + 0x3c), 2 * irCount)) {
        err(t('Button {i}: the code list points outside the file (extra check).', { i }));
      } else {
        for (let k = 0; k < irCount; k += 1) {
          const code = u16(u32(o + 0x38) - start + 2 * k);
          if (code >= nCodes) err(t('Button {i}: IR code {id} does not exist (extra check).', { i, id: code }));
        }
      }
    }
    if (childCount > 0 && childCount <= nButtons) {
      if (!inFile(u32(o + 0x4c), 2 * childCount)) {
        err(t('Button {i}: the child list points outside the file (extra check).', { i }));
      } else {
        for (let k = 0; k < childCount; k += 1) {
          const child = u16(u32(o + 0x4c) - start + 2 * k);
          if (child >= nButtons) err(t('Button {i}: the child {id} does not exist (extra check).', { i, id: child }));
        }
      }
    }
  }

  for (let i = 0; i < nImages; i += 1) {
    const o = iBase + i * IMAGE_ENTRY_SIZE;
    const len = u32(o + 8);
    const ptr = u32(o + 12);
    if (!inFile(ptr, Math.max(len, 2))) {
      err(t('Image {i}: the data points outside the file.', { i }));
    } else if (bytes[ptr - start] !== 0x42 || bytes[ptr - start + 1] !== 0x4d) {
      err(t('Image {i}: the data is not a BMP file (must begin with "BM").', { i }));
    }
  }

  for (let i = 0; i < nStrings; i += 1) {
    if (!inFile(u32(sBase + 4 * i), 2)) err(t('Text {i}: points outside the file (extra check).', { i }));
  }
  for (let i = 0; i < nCodes; i += 1) {
    const o = cBase + i * CODE_ENTRY_SIZE;
    const len = u32(o + 4);
    if (len > 0 && !inFile(u32(o + 8), len)) err(t('IR code {i}: the data block points outside the file (extra check).', { i }));
  }

  return done();
}

/**
 * Beo6 ("T9"): the firmware's checks (T9.bin 3.40, the routine at 0x080D1B58, read with
 * analysis/cfg6_fw_validate.py) in the same order as the firmware, followed by extra
 * cross-checks. The firmware does not check the image, code and action ids in the
 * records; they are therefore extra checks here.
 */
function validateBeo6(bytes, dv, err, info) {
  const u16 = (o) => dv.getUint16(o, true);
  const u32 = (o) => dv.getUint32(o, true);
  info.model = 'beo6';
  if (bytes.length < HEADER_SIZE_BEO6) {
    err(t('The configuration file is too short.'));
    return;
  }
  info.version = `${u16(0x10)}.${u16(0x12)}`;
  if (u32(0x10) !== ((VERSION_MINOR_BEO6 << 16) | VERSION_MAJOR) >>> 0) {
    err(t('Wrong format version {version}; the Beo6 firmware requires exactly {required}.', { version: info.version, required: `${VERSION_MAJOR}.${VERSION_MINOR_BEO6}` }));
    return;
  }
  const size = u32(4);
  info.size = size;
  if (size <= MIN_FILE_SIZE_BEO6) {
    err(t('The configuration file is too short (the size field is {size}; at least {min} bytes are required).', { size, min: MIN_FILE_SIZE_BEO6 + 1 }));
    return;
  }
  if (size > MAX_FILE_SIZE_BEO6) {
    err(t('The configuration file is too long ({size} bytes; the remote takes at most {max}).', { size, max: MAX_FILE_SIZE_BEO6 }));
    return;
  }
  if (size !== bytes.length) {
    err(t('The size field ({size}) does not match the file\'s length ({length}).', { size, length: bytes.length }));
    return;
  }
  const crc = crc32Beo(bytes, 4, size);
  info.crc = u32(0);
  if (crc !== info.crc) {
    err(t('Wrong checksum (CRC): the file says {stored}, computed {computed}.', { stored: info.crc.toString(16).padStart(8, '0'), computed: crc.toString(16).padStart(8, '0') }));
    return;
  }
  for (let i = 0; i < MAGIC.length; i += 1) {
    if (bytes[8 + i] !== MAGIC.charCodeAt(i)) {
      err(t('Wrong signature (expected "Beo5Cfg").'));
      return;
    }
  }

  const start = u32(0x14);
  const startButton = u16(0x24);
  const nButtons = u32(0x2c);
  const nStatic = u16(0x30);
  const dynamicOffset = u16(0x32);
  const nStrings = u32(0x38);
  const nImages = u32(0x40);
  const nCodes = u32(0x48);
  const nActions = u32(0x50);
  Object.assign(info, {
    startAddress: start,
    startButtonId: startButton,
    beo4StartButtonId: u16(0x26),
    beo5StartButtonId: u16(0x28),
    buttons: nButtons,
    staticButtons: nStatic,
    dynamicButtonsOffset: dynamicOffset,
    strings: nStrings,
    images: nImages,
    codes: nCodes,
    actions: nActions,
    glyphs: u16(0x58),
  });
  if (startButton > nButtons) {
    err(t('The start button ({id}) does not exist; there are {count} buttons.', { id: startButton, count: nButtons }));
    return;
  }
  // The firmware only requires the tables' start to lie within the file; here their end too.
  const table = (ptr, count, entrySize, name) => {
    const o = (ptr - start) >>> 0;
    if (ptr < start || o > size || (count > 0 && o + count * entrySize > size)) {
      err(t('The pointer to {what} points outside the file.', { what: name() }));
      return -1;
    }
    return o;
  };
  const bBase = table(u32(0x34), nButtons, CONTAINER_SIZE_BEO6, () => t('the button table'));
  const sBase = table(u32(0x3c), nStrings, 4, () => t('the string index'));
  const iBase = table(u32(0x44), nImages, IMAGE_ENTRY_SIZE, () => t('the image table'));
  const cBase = table(u32(0x4c), nCodes, CODE_ENTRY_SIZE, () => t('the code table'));
  if (bBase < 0 || sBase < 0 || iBase < 0 || cBase < 0) return;
  if (nButtons > MAX_BUTTONS) {
    err(t('Too many buttons ({count}; at most {max}).', { count: nButtons, max: MAX_BUTTONS }));
    return;
  }

  const inFile = (ptr, bytesNeeded) => ptr >= start && (ptr - start) + bytesNeeded <= size;
  const signed = (v) => (v > 0x7fff ? v - 0x10000 : v);
  const record = (k) => bBase + k * CONTAINER_SIZE_BEO6;

  for (let i = 0; i < nButtons; i += 1) {
    const o = record(i);
    // --- the firmware's checks ---
    const id = u16(o);
    if (id >= nButtons) err(t('Button {i}: id {id} is outside the table.', { i, id }));
    const left = signed(u16(o + 4));
    const top = signed(u16(o + 6));
    if (left < -1000 || left > 1000) err(t('Button {i}: horizontal position {position} is outside -1000 to 1000.', { i, position: left }));
    if (top < -1000 || top > 1000) err(t('Button {i}: vertical position {position} is outside -1000 to 1000.', { i, position: top }));
    if (u16(o + 0x0e) >= nStrings) err(t('Button {i}: the text ({id}) does not exist.', { i, id: u16(o + 0x0e) }));
    const containerClass = bytes[o + 2] & 0x7f;
    if (containerClass === 0) {
      const imgCount = u32(o + 0x30);
      const imgPtr = u32(o + 0x34);
      if (!inFile(imgPtr, 0)) err(t('Button {i}: the image list points outside the file.', { i }));
      const childCount = u32(o + 0x54);
      const childPtr = u32(o + 0x58);
      if (childCount > nButtons) err(t('Button {i}: has more children ({count}) than there are buttons.', { i, count: childCount }));
      if (!inFile(childPtr, 0)) err(t('Button {i}: the child list points outside the file.', { i }));
      const type = u32(o + 0x4c);
      const leaveType = type & TYPE.LEAVE_MASK;
      const leave = u16(o + 0x20);
      if (leaveType === TYPE.LEAVE_RELATIVE || leaveType === TYPE.LEAVE_ABSOLUTE || (type & (TYPE.NAV_LEFT | TYPE.NAV_RIGHT)) !== 0) {
        if (leave >= nButtons) {
          err(t('Button {i}: jumps to button {target}, which does not exist.', { i, target: leave }));
        } else if (leave === id) {
          err(t('Button {i}: jumps to itself.', { i }));
        } else {
          const back = u16(record(leave) + 0x20);
          if (back !== 0 && back === id) err(t('Button {i}: jumps to button {target}, which jumps straight back.', { i, target: leave }));
        }
      }
      if (leaveType === TYPE.LEAVE_BACK && leave > 0xfe) err(t('Button {i}: the number of steps back ({steps}) is too large.', { i, steps: leave }));
      // --- extra checks ---
      if (u16(o + 0x2c) >= nStrings) err(t('Button {i}: the menu text ({id}) does not exist (extra check).', { i, id: u16(o + 0x2c) }));
      if (imgCount > 0) {
        if (imgCount > 0xffff || !inFile(imgPtr, 2 * imgCount)) {
          err(t('Button {i}: the image list points outside the file.', { i }));
        } else {
          for (let k = 0; k < imgCount; k += 1) {
            const img = u16(imgPtr - start + 2 * k);
            if (img >= nImages) err(t('Button {i}: image {id} does not exist (extra check).', { i, id: img }));
          }
        }
      }
      const irCount = u32(o + 0x40);
      if (irCount > 0) {
        if (irCount > 0xffff || !inFile(u32(o + 0x44), 2 * irCount) || !inFile(u32(o + 0x48), 2 * irCount)) {
          err(t('Button {i}: the code list points outside the file (extra check).', { i }));
        } else {
          for (let k = 0; k < irCount; k += 1) {
            const code = u16(u32(o + 0x44) - start + 2 * k);
            if (code >= nCodes) err(t('Button {i}: IR code {id} does not exist (extra check).', { i, id: code }));
          }
        }
      }
      if (childCount > 0 && childCount <= nButtons) {
        if (!inFile(childPtr, 2 * childCount)) {
          err(t('Button {i}: the child list points outside the file (extra check).', { i }));
        } else {
          for (let k = 0; k < childCount; k += 1) {
            const child = u16(childPtr - start + 2 * k);
            if (child >= nButtons) err(t('Button {i}: the child {id} does not exist (extra check).', { i, id: child }));
          }
        }
      }
    }
    const actionCount = u32(o + 0x14);
    if (actionCount > 0) {
      if (actionCount > 0xffff || !inFile(u32(o + 0x18), 2 * actionCount) || !inFile(u32(o + 0x1c), 2 * actionCount)) {
        err(t('Button {i}: the action list points outside the file (extra check).', { i }));
      } else {
        for (let k = 0; k < actionCount; k += 1) {
          const action = u16(u32(o + 0x18) - start + 2 * k);
          if (action >= nActions) err(t('Button {i}: action {id} does not exist (extra check).', { i, id: action }));
        }
      }
    }
  }

  for (let i = 0; i < nStrings; i += 1) {
    if (!inFile(u32(sBase + 4 * i), 2)) err(t('Text {i}: points outside the file.', { i }));
  }
  for (let i = 0; i < nImages; i += 1) {
    const o = iBase + i * IMAGE_ENTRY_SIZE;
    const ptr = u32(o + 12);
    if (!inFile(ptr, Math.max(u32(o + 8), 2))) {
      err(t('Image {i}: the data points outside the file.', { i }));
    } else if (bytes[ptr - start] !== 0x42 || bytes[ptr - start + 1] !== 0x4d) {
      err(t('Image {i}: the data is not a BMP file (must begin with "BM").', { i }));
    }
  }

  // --- extra checks ---
  if (nStatic > nButtons || dynamicOffset !== nStatic) {
    err(t('The number of static containers ({count}) or the start of the dynamic ones ({offset}) is inconsistent (extra check).', { count: nStatic, offset: dynamicOffset }));
  }
  for (let i = 0; i < nCodes; i += 1) {
    const o = cBase + i * CODE_ENTRY_SIZE;
    const len = u32(o + 4);
    if (len > 0 && !inFile(u32(o + 8), len)) err(t('IR code {i}: the data block points outside the file (extra check).', { i }));
  }
  const aBase = table(u32(0x54), nActions, ACTION_ENTRY_SIZE, () => t('the action table'));
  if (aBase >= 0) {
    for (let i = 0; i < nActions; i += 1) {
      const o = aBase + i * ACTION_ENTRY_SIZE;
      const n = u32(o + 4);
      if (n > 0 && !inFile(u32(o + 8), 2 * n)) err(t('Action {i}: the parameters point outside the file (extra check).', { i }));
    }
  }
}
