// The protocol layer: the remote's USB commands, as mapped in
// analysis/04-usb-protocol.md.
//
// STATUS: The read-only commands (version info, extended version info and
// service counters) were confirmed against a real Beo5 with firmware 1.45b on
// 2026-11-29. The button state (code 0xA) is built from the firmware's code
// (analysis/05-reading-back.md) and has not yet been tried on a real
// remote. Sending a configuration (code 1 with progress via code 3) is
// built from the analysis but has not yet been tried on a real remote.
//
// The protocol in brief (the data channel):
//   request:  u32 command code (+ optional data), little-endian
//   reply:    u32 status (0 = OK), u32 length N, N bytes of data
// A message is one USB transfer and ends with a short packet.
//
// SAFETY: The same endpoints accept a configuration (code 1), new firmware
// (code 0) and a new boot loader (code 2, which must NEVER be sent to a Beo5).
// That is why the transport is created with a write guard. `readOnlyWriteGuard`
// only lets the four read-only commands through. `createWriteGuard()` also allows
// the progress request and exactly the one configuration file that
// sendConfiguration() has checked and armed immediately before.
// Codes 0 and 2 cannot pass through either guard.
//
// BEO6 (NOT TESTED ON A REAL BEO6): the application does not accept files.
// sendConfiguration() asks it to restart in the loader BeoLo with 0xD + type 2
// ("configuration"), waits until the same device is back on USB, checks
// with 0xF (byte 97 = 0) that BeoLo is running, sends code 1 + the file, follows
// BeoLo's unsolicited progress messages and finally sends the text command "reset" on
// the debug channel. The write guard allows 0xD only as exactly "0xD, type 2" and only once
// after armReboot(), and "reset" only as exactly those five characters and only once after
// armReset(), which requires that a configuration file has passed the guard. All
// other text and all other types for 0xD are rejected.

import { crc32Beo } from './cfg/binary.js';
import { CHANNELS } from './devices.js';
import { t } from './i18n.js';

export const COMMAND = Object.freeze({
  SEND_CONFIGURATION: 0x01,
  FLASH_PROGRESS: 0x03,
  VERSION_INFO: 0x09,
  BUTTON_STATE: 0x0a,
  SERVICE_COUNTERS: 0x0b,
  ENTER_LOADER: 0x0d,
  EXTENDED_VERSION_INFO: 0x0f,
});

/**
 * The type in 0xD ("go to BeoLo for upgrade"): 0 application, 1 BeoLo,
 * 2 configuration, 3 Wi-Fi, 4 animation (analysis/04-usb-protocol.md). Only
 * configuration is used, and the write guard lets no other type through.
 */
export const LOADER_TYPE_CONFIGURATION = 2;

/** The configuration version that Beo6 firmware 3.40a requires (T9.bin). */
export const BEO6_CONFIG_VERSION = '0.23';
/** The configuration version that Beo5 firmware 1.45b requires (Beo5.bin). */
export const BEO5_CONFIG_VERSION = '0.46';

/** BeoLo's reply to 0xD: "Ready for upgrade". */
export const STATUS_READY_FOR_UPGRADE = 0x10;
/** "Battery too LOW": the Beo6 refuses the upgrade. */
export const STATUS_BATTERY_LOW = 0x2025;

/**
 * Sending to a Beo6 is built from the static analysis and has NOT been tested
 * on a real Beo6. The UI must show BEO6_UNTESTED_NOTICE before sending.
 */
export const BEO6_SEND_TESTED = false;
export const BEO6_UNTESTED_NOTICE = t('Sending to a Beo6 has NOT been tested on a real Beo6. It follows B&O\'s own sequence as read in their program and firmware: the remote restarts in its loader, receives the file and restarts again. If something goes wrong on the way, it stays in loader mode, and sending again can fix it.');

/** The text that makes BeoLo restart after a transfer. The only text ever sent. */
const RESET_TEXT = 'reset';

/** Which model a configuration file is for, judged by its version (from checkConfigurationFile). */
export function configurationModel(version) {
  if (version === BEO6_CONFIG_VERSION) return 'Beo6';
  if (version === BEO5_CONFIG_VERSION) return 'Beo5';
  return null;
}

/**
 * Commands that only read. B&O's own tool sends version info, extended version
 * info and service counters on every connection or on request. B&O's tool does
 * not use the button state (0xA); in firmware 1.45b it copies 120,004 bytes
 * from working memory into the reply and does nothing else
 * (analysis/05-reading-back.md, section 2).
 */
export const READ_ONLY_COMMANDS = Object.freeze([
  COMMAND.VERSION_INFO,
  COMMAND.EXTENDED_VERSION_INFO,
  COMMAND.SERVICE_COUNTERS,
  COMMAND.BUTTON_STATE,
]);

/** The only firmware in which code 0xA has been reviewed in the code. */
export const BUTTON_STATE_FIRMWARE = '1.45b';
export const BUTTON_STATE_LENGTH = 120004;

export const STATUS_INVALID_COMMAND = 0x2018;

/**
 * Write guard for the transport: allows only a request of exactly 4 bytes on
 * the data channel carrying one of the read-only command codes. Everything else,
 * including any file, any text command on the debug channel and empty packets,
 * is rejected.
 * @param {string} channel
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function readOnlyWriteGuard(channel, bytes) {
  if (channel !== 'data') return false;
  if (!(bytes instanceof Uint8Array) || bytes.length !== 4) return false;
  const code = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
  return READ_ONLY_COMMANDS.includes(code);
}

const u32at = (bytes, offset) => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;

/**
 * Check a configuration file on the same points the remote itself rejects on,
 * before anything is written: size, length field, signature and checksum.
 * @param {Uint8Array} file
 * @returns {{ok: boolean, reason: string, version: (string|null)}}
 */
export function checkConfigurationFile(file) {
  const fail = (reason) => ({ ok: false, reason, version: null });
  if (!(file instanceof Uint8Array)) return fail(t('The configuration is not a byte file.'));
  if (file.length <= 0x80) return fail(t('The configuration file is too short ({n} bytes).', { n: file.length }));
  const version = `${file[0x10] | (file[0x11] << 8)}.${file[0x12] | (file[0x13] << 8)}`;
  // The limits are the firmware's own: Beo5 (1.45b) at most 2 MB; Beo6 (T9.bin 3.40,
  // configuration version 0.23) more than 0x8C bytes and at most 16 MB
  // (analysis/02-config-format.md and analysis/cfg6_fw_validate.py).
  const isBeo6 = version === '0.23';
  if (isBeo6 && file.length <= 0x8c) return fail(t('The configuration file is too short ({n} bytes).', { n: file.length }));
  if (!isBeo6 && file.length > 0x200000) return fail(t('The configuration file is too large ({n} bytes; the limit is 2 MB).', { n: file.length }));
  if (isBeo6 && file.length > 0x01000000) return fail(t('The configuration file is too large ({n} bytes; the limit is 16 MB on a Beo6).', { n: file.length }));
  if (u32at(file, 4) !== file.length) return fail(t('The file\'s length field does not match the size of the file.'));
  const magic = String.fromCharCode(...file.subarray(8, 15));
  if (magic !== 'Beo5Cfg') return fail(t('The file does not have the signature "Beo5Cfg" and is not a configuration.'));
  if (crc32Beo(file) !== u32at(file, 0)) return fail(t('The file\'s checksum does not match; the file is damaged.'));
  return { ok: true, reason: '', version };
}

/**
 * Write guard that permits sending a configuration. On the data channel it allows:
 *  - the read-only commands and the progress request (exactly 4 bytes),
 *  - one "code 1 + file" message, but only if the file was armed with
 *    armConfiguration() just before, is identical byte for byte and passes
 *    checkConfigurationFile(),
 *  - one empty packet right after such a message, when its length is a
 *    multiple of the packet size (the protocol's end of a transfer).
 * Everything else is rejected: firmware (code 0), loader (code 2), text commands etc.
 */
export function createWriteGuard() {
  let armed = null;
  let emptyPacketAllowed = false;
  // Beo6: 0xD (restart in BeoLo) and "reset" are each allowed once, when armed.
  let rebootArmed = false;
  let configurationPassed = false;
  let resetArmed = false;
  const guard = (channel, bytes) => {
    if (!(bytes instanceof Uint8Array)) return false;
    if (channel === 'debug') {
      // Only exactly "reset", only once, and only after armReset().
      const allowed = resetArmed && bytes.length === RESET_TEXT.length
        && [...RESET_TEXT].every((c, i) => bytes[i] === c.charCodeAt(0));
      resetArmed = false;
      return allowed;
    }
    if (channel !== 'data') return false;
    if (bytes.length === 0) {
      const allowed = emptyPacketAllowed;
      emptyPacketAllowed = false;
      return allowed;
    }
    emptyPacketAllowed = false;
    if (bytes.length < 4) return false;
    const code = u32at(bytes, 0);
    if (bytes.length === 4) return READ_ONLY_COMMANDS.includes(code) || code === COMMAND.FLASH_PROGRESS;
    if (code === COMMAND.ENTER_LOADER) {
      // Only "0xD, type configuration" (8 bytes), only once after armReboot().
      const allowed = rebootArmed && bytes.length === 8 && u32at(bytes, 4) === LOADER_TYPE_CONFIGURATION;
      rebootArmed = false;
      return allowed;
    }
    if (code !== COMMAND.SEND_CONFIGURATION || !armed) return false;
    const expected = armed;
    armed = null; // valid only once
    if (bytes.length !== expected.length + 4) return false;
    for (let i = 0; i < expected.length; i += 1) if (bytes[i + 4] !== expected[i]) return false;
    if (!checkConfigurationFile(bytes.subarray(4)).ok) return false;
    emptyPacketAllowed = bytes.length % CHANNELS.data.packetSize === 0;
    configurationPassed = true;
    return true;
  };
  /**
   * Beo6: allow one "0xD, type 2" (restart in BeoLo to receive a configuration).
   * Called only by sendConfiguration().
   */
  guard.armReboot = () => {
    rebootArmed = true;
  };
  /**
   * Beo6: allow one text command "reset" on the debug channel. Requires that a
   * configuration file has passed the guard since last time; called only by
   * sendConfiguration() once BeoLo has reported the transfer complete.
   */
  guard.armReset = () => {
    if (!configurationPassed) {
      throw new ProtocolError('refused', t('"reset" is only sent right after a completed configuration transfer.'));
    }
    configurationPassed = false;
    resetArmed = true;
  };
  /** Arm the file that the next configuration message must contain. */
  guard.armConfiguration = (file) => {
    const check = checkConfigurationFile(file);
    if (!check.ok) throw new ProtocolError('refused', check.reason);
    armed = file.slice();
  };
  guard.disarm = () => {
    armed = null;
    emptyPacketAllowed = false;
    rebootArmed = false;
    configurationPassed = false;
    resetArmed = false;
  };
  return guard;
}

/** Thrown by methods that are not implemented yet. */
export class NotImplementedError extends Error {
  constructor(method, why = t('not implemented yet')) {
    super(`${method}: ${why}.`);
    this.name = 'NotImplementedError';
    this.method = method;
  }
}

/** An error in the conversation with the remote. `code`: 'timeout' | 'busy' | 'malformed' | 'status'. */
export class ProtocolError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'ProtocolError';
    this.code = code;
    Object.assign(this, extra);
  }
}

const hex = (value, width = 2) => value.toString(16).toUpperCase().padStart(width, '0');

function utf16(bytes, from, to) {
  let text = '';
  for (let i = from; i + 1 < to; i += 2) {
    const unit = bytes[i] | (bytes[i + 1] << 8);
    if (unit === 0) break;
    text += String.fromCharCode(unit);
  }
  return text;
}

/** Hardware revision as a letter: 4 = D … 7 = G (Beo5), 11 = K … 14 = N (Beo6). */
export function revisionLetter(number) {
  return number >= 1 && number <= 26 ? String.fromCharCode(64 + number) : '?';
}

/**
 * @typedef {Object} VersionInfo
 * @property {'Beo5'|'Beo6'} model            derived from the reply to extended version info
 * @property {string} firmware                 e.g. "1.45b"
 * @property {number} hardwareRevision         number measured by the remote
 * @property {string} hardwareRevisionLetter   e.g. "F"
 * @property {string} configVersion            configuration version the firmware requires, e.g. "0.46"
 * @property {boolean} hasConfiguration        whether the remote has a valid configuration
 * @property {string} configurationDate        text as stored in the remote
 * @property {string} id                       the remote's id/serial number
 * @property {('application'|'beolo'|null)} mode  Beo6 only
 * @property {Uint8Array} raw                  the raw 88 bytes
 * @property {(Uint8Array|null)} extendedRaw   the raw 116 bytes (Beo6 only)
 * @property {string[]} notes                  deviations from what was expected
 */

/** Parse the 88 bytes from command 9. */
export function parseVersionInfo(raw) {
  const notes = [];
  if (raw.length < 88) notes.push(t('The reply is {n} bytes; 88 were expected.', { n: raw.length }));
  const b = new Uint8Array(88);
  b.set(raw.subarray(0, 88));
  const letter = b[2] >= 0x20 && b[2] < 0x7f ? String.fromCharCode(b[2]) : '';
  return {
    firmware: `${b[0]}.${String(b[1]).padStart(2, '0')}${letter}`,
    hardwareRevision: b[3],
    hardwareRevisionLetter: revisionLetter(b[3]),
    configVersion: `${b[4]}.${b[5]}`,
    hasConfiguration: b[6] !== 0,
    configurationDate: utf16(b, 8, 72),
    id: utf16(b, 72, 88),
    raw,
    notes,
  };
}

export class BeoProtocol {
  #busy = false;

  /**
   * @param {import('./transport.js').Transport} transport an open transport
   * @param {Object} [options]
   * @param {number} [options.timeoutMs=5000] time to wait for a reply
   * @param {ReturnType<typeof createWriteGuard>} [options.guard]
   *   the transport's write guard, so sendConfiguration() can arm the file
   * @param {number} [options.pollMs=100] time between progress requests
   */
  constructor(transport, { timeoutMs = 5000, guard = null, pollMs = 100 } = {}) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
    this.guard = guard;
    this.pollMs = pollMs;
  }

  /**
   * Send one read-only command and read the reply.
   * @param {number} code a code from READ_ONLY_COMMANDS
   * @param {Object} [options]
   * @param {number} [options.timeoutMs] time to wait for the whole reply; defaults to the protocol's
   * @returns {Promise<{status:number, data:Uint8Array}>}
   */
  async request(code, { timeoutMs = this.timeoutMs } = {}) {
    if (!READ_ONLY_COMMANDS.includes(code)) {
      throw new ProtocolError('refused', t('Command 0x{code} is not one of the read-only commands and is not sent.', { code: hex(code) }));
    }
    if (this.#busy) throw new ProtocolError('busy', t('Another request is in progress.'));
    this.#busy = true;
    try {
      const out = new Uint8Array(4);
      new DataView(out.buffer).setUint32(0, code, true);
      await this.transport.write('data', out);
      return await this.#readReply(code, timeoutMs);
    } finally {
      this.#busy = false;
    }
  }

  async #readReply(code, timeoutMs = this.timeoutMs) {
    const packetSize = CHANNELS.data.packetSize;
    const chunks = [];
    let total = 0;
    let expected = null;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const remaining = deadline - Date.now();
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ProtocolError(
          'timeout',
          t(
            'The remote did not answer command 0x{code} within {seconds} seconds. Disconnect, and connect again, before you try once more.',
            { code: hex(code), seconds: timeoutMs / 1000 },
          ),
        )), Math.max(0, remaining));
      });
      let packet;
      try {
        packet = await Promise.race([this.transport.read('data'), timeout]);
      } finally {
        clearTimeout(timer);
      }
      chunks.push(packet);
      total += packet.length;
      if (expected === null && total >= 8) {
        const head = concat(chunks, total);
        expected = 8 + new DataView(head.buffer).getUint32(4, true);
        if (expected > 8 + 0x200000) {
          throw new ProtocolError('malformed', t('The reply states an unreasonable length ({n} bytes).', { n: expected - 8 }));
        }
      }
      // The message ends with a short packet (including an empty one) or when the stated length is reached.
      if (packet.length < packetSize) break;
      if (expected !== null && total >= expected && expected % packetSize !== 0) break;
    }
    const all = concat(chunks, total);
    if (all.length < 8) {
      throw new ProtocolError('malformed', t('The reply to command 0x{code} is only {n} bytes; at least 8 were expected.', { code: hex(code), n: all.length }), { raw: all });
    }
    const view = new DataView(all.buffer);
    const status = view.getUint32(0, true);
    const length = view.getUint32(4, true);
    if (all.length < 8 + length) {
      throw new ProtocolError('malformed', t('The reply states {expected} bytes of data, but only {actual} arrived.', { expected: length, actual: all.length - 8 }), { raw: all });
    }
    return { status, data: all.subarray(8, 8 + length) };
  }

  /**
   * Fetch version information the same way B&O's own tool does on
   * connection: first extended version info (only the Beo6 knows it; the Beo5
   * answers "invalid command"), then version info.
   * @returns {Promise<VersionInfo>}
   */
  async getVersionInfo() {
    const extended = await this.request(COMMAND.EXTENDED_VERSION_INFO);
    const isBeo6 = extended.status === 0;
    const basic = await this.request(COMMAND.VERSION_INFO);
    if (basic.status !== 0) {
      throw new ProtocolError('status', t('The remote rejected the version request with status 0x{status}.', { status: hex(basic.status, 4) }), { status: basic.status });
    }
    const info = parseVersionInfo(basic.data);
    info.model = isBeo6 ? 'Beo6' : 'Beo5';
    info.extendedRaw = isBeo6 ? extended.data : null;
    info.mode = null;
    if (isBeo6) {
      if (extended.data.length > 97) info.mode = extended.data[97] === 0 ? 'beolo' : 'application';
      else info.notes.push(t('Extended version info is {n} bytes; 116 were expected.', { n: extended.data.length }));
    } else if (extended.status !== STATUS_INVALID_COMMAND) {
      info.notes.push(t('Extended version info gave status 0x{status}; a Beo5 was expected to answer 0x{expected}.', { status: hex(extended.status, 4), expected: hex(STATUS_INVALID_COMMAND, 4) }));
    }
    const byRevision = info.hardwareRevision > 10 ? 'Beo6' : 'Beo5';
    if (byRevision !== info.model) {
      info.notes.push(t('Hardware revision {revision} points to {byRevision}, but the reply to extended version info points to {model}.', { revision: info.hardwareRevision, byRevision, model: info.model }));
    }
    return info;
  }

  /**
   * Fetch the service counters (180 bytes). Parsed by parseServiceCounters() in remote-read.js.
   * @returns {Promise<Uint8Array>}
   */
  async getServiceCounters() {
    const reply = await this.request(COMMAND.SERVICE_COUNTERS);
    if (reply.status !== 0) {
      throw new ProtocolError('status', t('The remote rejected the request with status 0x{status}.', { status: hex(reply.status, 4) }), { status: reply.status });
    }
    return reply.data;
  }

  /**
   * Fetch the button state (code 0xA, 120,004 bytes): the firmware's table of
   * channel number and hidden/shown per button. It does not contain the configuration.
   *
   * The command has only been reviewed in the code of Beo5 firmware 1.45b, so it is
   * sent only to that firmware, and only when version info has been read on this connection.
   * The remote waits until the whole reply has been fetched; hence the long
   * timeout, and hence an aborted read must be followed by unplugging the cable.
   *
   * @param {Object} options
   * @param {VersionInfo} options.versionInfo version info read from this device on this connection
   * @param {number} [options.timeoutMs=60000]
   * @returns {Promise<Uint8Array>}
   */
  async getButtonState({ versionInfo, timeoutMs = 60000 } = {}) {
    if (!versionInfo) {
      throw new ProtocolError('refused', t('Read version info from the remote before reading the button state.'));
    }
    if (versionInfo.model !== 'Beo5' || versionInfo.firmware !== BUTTON_STATE_FIRMWARE) {
      throw new ProtocolError('refused', t(
        'The button state is only read from a Beo5 with firmware {expected}, where the command has been reviewed; this device is a {model} with firmware {firmware}.',
        { expected: BUTTON_STATE_FIRMWARE, model: versionInfo.model, firmware: versionInfo.firmware },
      ));
    }
    const reply = await this.request(COMMAND.BUTTON_STATE, { timeoutMs });
    if (reply.status !== 0) {
      throw new ProtocolError('status', t('The remote rejected the request with status 0x{status}.', { status: hex(reply.status, 4) }), { status: reply.status });
    }
    if (reply.data.length !== BUTTON_STATE_LENGTH) {
      throw new ProtocolError('malformed', t('The button state is {n} bytes; {expected} were expected.', { n: reply.data.length, expected: BUTTON_STATE_LENGTH }), { raw: reply.data });
    }
    return reply.data;
  }

  /** The protocol has no command for battery level; B&O's component always answers 100 without asking the device. */
  async getBatteryLevel() {
    throw new NotImplementedError('getBatteryLevel', t('the remote\'s USB protocol has no command for battery level'));
  }

  /**
   * Text commands go on the debug channel and can, among other things, start flashing; not built.
   * The read-only words (version, page, button n) are not built either: their reply only
   * appears after `copy_serial_to_usb`, which changes the remote's state
   * (analysis/05-reading-back.md, section 4).
   */
  async sendTextCommand() {
    throw new NotImplementedError('sendTextCommand', t('text commands are not built, because some of them write to flash'));
  }

  /**
   * Transfer a finished configuration to a Beo5.
   *
   * Sequence (analysis/04-usb-protocol.md, "File transfer on Beo5"): code 1 and
   * the whole file are sent as one transfer. The remote checks length,
   * checksum, signature, version and structure and replies once. If the status is 0,
   * writing is under way and cannot be undone; the current configuration
   * is replaced. Progress is then polled with code 3 until nothing remains.
   *
   * For a Beo6 (versionInfo.model === 'Beo6') sending goes through the loader
   * BeoLo; see #sendBeo6 and the options below. NOT TESTED ON A REAL BEO6.
   *
   * @param {Uint8Array} file the compiled configuration
   * @param {(written: number, total: number) => void} [onProgress]
   * @param {Object} options
   * @param {VersionInfo} options.versionInfo version info read from this device on this connection
   * @param {(stage: Beo6Stage, detail: Object) => void} [options.onStage]  Beo6 only: how far the sequence has got
   * @param {(request: {stage: Beo6Stage, message: string}) => Promise<void>} [options.reselect]
   *   Beo6 only: called when the remote has restarted but the browser cannot
   *   reopen it by itself (WebUSB typically only grants access to a device without a
   *   serial number until it disappears). The UI asks the user to select it
   *   again and calls transport.connect() from the click; the promise must resolve once
   *   the connection is open, or reject if the user gives up. Without reselect
   *   the situation gives a ProtocolError with code 'reselect-required'.
   * @param {Object} [options.timeouts] Beo6 only: { restartMs, reattachMs, replyMs, progressMs }
   * @returns {Promise<{total: number, model?: string, confirmed?: boolean, versionInfo?: VersionInfo, notes?: string[]}>}
   */
  async sendConfiguration(file, onProgress, options = {}) {
    const { versionInfo } = options;
    const check = checkConfigurationFile(file);
    if (!check.ok) throw new ProtocolError('refused', check.reason);
    if (!versionInfo) {
      throw new ProtocolError('refused', t('Read version info from the remote before sending a configuration.'));
    }
    if (versionInfo.model === 'Beo6') return this.#sendBeo6(file, check, onProgress, options);
    if (versionInfo.model !== 'Beo5') {
      throw new ProtocolError('refused', t('Sending is only built for Beo5; this device is a {model}.', { model: versionInfo.model }));
    }
    if (versionInfo.configVersion !== check.version) {
      throw new ProtocolError('refused', t(
        'The file has configuration version {file}, but the remote\'s firmware requires {device}.',
        { file: check.version, device: versionInfo.configVersion },
      ));
    }
    if (this.#busy) throw new ProtocolError('busy', t('Another request is in progress.'));
    this.#busy = true;
    try {
      const message = new Uint8Array(4 + file.length);
      new DataView(message.buffer).setUint32(0, COMMAND.SEND_CONFIGURATION, true);
      message.set(file, 4);
      this.guard?.armConfiguration(file);
      await this.transport.write('data', message);
      // A transfer that fills a whole number of packets is ended with an empty packet.
      if (message.length % CHANNELS.data.packetSize === 0) await this.transport.write('data', new Uint8Array(0));

      const reply = await this.#readReply(COMMAND.SEND_CONFIGURATION, 30000);
      if (reply.status !== 0) {
        const text = String.fromCharCode(...reply.data.subarray(0, 200)).replace(/[^\x20-\x7e]+/g, ' ').trim();
        throw new ProtocolError(
          'status',
          text
            ? t('The remote rejected the configuration (status 0x{status}): {text}. Nothing on it has been changed.', { status: hex(reply.status, 4), text })
            : t('The remote rejected the configuration (status 0x{status}). Nothing on it has been changed.', { status: hex(reply.status, 4) }),
          { status: reply.status },
        );
      }

      // Writing is under way. Poll progress until nothing remains.
      const progressCommand = new Uint8Array(4);
      new DataView(progressCommand.buffer).setUint32(0, COMMAND.FLASH_PROGRESS, true);
      const deadline = Date.now() + 180000;
      let total = file.length;
      onProgress?.(0, total);
      for (;;) {
        if (Date.now() > deadline) {
          throw new ProtocolError('timeout', t('The remote did not finish storing the configuration within three minutes.'));
        }
        await new Promise((resolve) => { setTimeout(resolve, this.pollMs); });
        await this.transport.write('data', progressCommand);
        const progress = await this.#readReply(COMMAND.FLASH_PROGRESS, 10000);
        // Once writing has finished, the remote no longer knows the command.
        if (progress.status === STATUS_INVALID_COMMAND) break;
        if (progress.status !== 0) {
          throw new ProtocolError('status', t('The remote reported an error while storing (status 0x{status}).', { status: hex(progress.status, 4) }), { status: progress.status });
        }
        if (progress.data.length < 8) {
          throw new ProtocolError('malformed', t('The progress reply is {n} bytes; 8 were expected.', { n: progress.data.length }));
        }
        const view = new DataView(progress.data.buffer, progress.data.byteOffset, 8);
        total = view.getUint32(0, true);
        const remaining = view.getUint32(4, true);
        onProgress?.(Math.max(0, total - remaining), total);
        if (remaining === 0) break;
      }
      onProgress?.(total, total);
      return { total };
    } finally {
      this.guard?.disarm();
      this.#busy = false;
    }
  }

  /**
   * Beo6: send a configuration through the loader BeoLo. NOT TESTED ON A REAL BEO6.
   *
   * Sequence (analysis/04-usb-protocol.md, "File transfer on Beo6"; 07-beo6-hardware.md):
   *  1. 'check': extended version info and version info are read again. The device must be a
   *     Beo6. If the application is running, its configuration version must be the file's.
   *     If BeoLo is already running (e.g. after an interrupted send), the file must have the
   *     version Beo6 firmware 3.40a requires (0.23); BeoLo checks this itself too.
   *  2. 'restart-to-loader' (only when the application is running): 0xD + type 2. The application
   *     stores "configuration pending" and restarts in BeoLo. If it answers anything but 0
   *     (e.g. "Battery too LOW"), nothing has changed.
   *  3. 'waiting-for-loader' / 'reselect': the same device disappears and comes back.
   *  4. 'loader-check': 0xF must answer status 0 with byte 97 = 0 (BeoLo running), otherwise
   *     nothing is sent.
   *  5. 'transfer': code 1 + the file. BeoLo checks the whole file (CRC, signature,
   *     version) and replies once. Rejection: nothing is written; BeoLo restarts and
   *     stays in loader mode until a valid configuration has been sent.
   *  6. 'writing': BeoLo sends progress by itself (status 0, total, remaining) until
   *     remaining is 0. A message with status ≠ 0 is an error.
   *  7. 'reset': the text command "reset" on the debug channel (as B&O's tool does).
   *  8. 'waiting-for-application': the device restarts in the application; version info
   *     is read again. If it does not come back, the file is written, but that is not
   *     confirmed (confirmed: false).
   * If the connection is lost during 5-6, the remote stays in loader mode
   * (the status field still says "pending"); send again to fix it.
   */
  async #sendBeo6(file, check, onProgress, { onStage, reselect, timeouts = {} } = {}) {
    const stage = (name, detail = {}) => onStage?.(name, detail);
    const limits = {
      restartMs: 15000, reattachMs: 30000, replyMs: 30000, progressMs: 60000, ...timeouts,
    };
    // -- Checks that do not touch the device --
    if (check.version !== BEO6_CONFIG_VERSION) {
      throw new ProtocolError('refused', t(
        'The file has configuration version {file} and is not a Beo6 configuration (Beo6 requires {device}).',
        { file: check.version, device: BEO6_CONFIG_VERSION },
      ));
    }
    if (typeof this.transport.expectRestart !== 'function') {
      throw new ProtocolError('refused', t('The connection cannot follow the remote through a restart, so nothing is sent to a Beo6.'));
    }
    if (this.#busy) throw new ProtocolError('busy', t('Another request is in progress.'));

    // -- 1. Read the state again (read-only commands only) --
    stage('check');
    const before = await this.getVersionInfo();
    if (before.model !== 'Beo6') {
      throw new ProtocolError('refused', t('The device does not answer like a Beo6; nothing was sent.'));
    }
    const notes = [];
    if (before.mode === 'application') {
      if (before.configVersion !== check.version) {
        throw new ProtocolError('refused', t(
          'The file has configuration version {file}, but the remote\'s firmware requires {device}.',
          { file: check.version, device: before.configVersion },
        ));
      }
    } else if (before.mode === 'beolo') {
      notes.push(t('The remote was already in loader mode; the configuration version of the application could not be read, so the file\'s version ({version}) was checked against Beo6 firmware 3.40a.', { version: check.version }));
    } else {
      throw new ProtocolError('refused', t('Could not tell whether the Beo6 is running its application or its loader; nothing was sent.'));
    }

    this.#busy = true;
    let restart = null;
    // From the moment 0xD is acknowledged, the remote is in loader mode until a configuration is written.
    let inLoader = before.mode === 'beolo';
    try {
      // -- 2-3. Restart in BeoLo --
      if (before.mode === 'application') {
        stage('restart-to-loader');
        restart = this.transport.expectRestart();
        const out = new Uint8Array(8);
        new DataView(out.buffer).setUint32(0, COMMAND.ENTER_LOADER, true);
        new DataView(out.buffer).setUint32(4, LOADER_TYPE_CONFIGURATION, true);
        this.guard?.armReboot();
        await this.transport.write('data', out);
        const reply = await this.#readReply(COMMAND.ENTER_LOADER, 10000);
        if (reply.status === STATUS_BATTERY_LOW) {
          throw new ProtocolError('status', t('The remote\'s battery is too low for an update. Let it charge and try again. Nothing was changed.'), { status: reply.status });
        }
        if (reply.status !== 0) {
          throw new ProtocolError('status', t('The remote would not restart in loader mode (status 0x{status}). Nothing was changed.', { status: hex(reply.status, 4) }), { status: reply.status });
        }
        inLoader = true;
        stage('waiting-for-loader');
        await this.#awaitReturn(restart, 'waiting-for-loader', limits, stage, reselect);
        restart = null;
      }

      // -- 4. Is BeoLo running? --
      stage('loader-check');
      const ext = await this.#requestUnlocked(COMMAND.EXTENDED_VERSION_INFO);
      if (ext.status !== 0 || ext.data.length <= 97 || ext.data[97] !== 0) {
        throw new ProtocolError('refused', t('The remote is not in loader mode as expected; the configuration was not sent.'));
      }

      // -- 5. The file --
      stage('transfer', { total: file.length });
      const message = new Uint8Array(4 + file.length);
      new DataView(message.buffer).setUint32(0, COMMAND.SEND_CONFIGURATION, true);
      message.set(file, 4);
      this.guard?.armConfiguration(file);
      await this.transport.write('data', message);
      if (message.length % CHANNELS.data.packetSize === 0) await this.transport.write('data', new Uint8Array(0));
      const reply = await this.#readReply(COMMAND.SEND_CONFIGURATION, limits.replyMs);
      if (reply.status !== 0) {
        const text = String.fromCharCode(...reply.data.subarray(0, 200)).replace(/[^\x20-\x7e]+/g, ' ').trim();
        throw new ProtocolError(
          'status',
          text
            ? t('The Beo6 loader rejected the configuration (status 0x{status}): {text}. Nothing was written. The remote stays in loader mode; send a valid configuration to continue.', { status: hex(reply.status, 4), text })
            : t('The Beo6 loader rejected the configuration (status 0x{status}). Nothing was written. The remote stays in loader mode; send a valid configuration to continue.', { status: hex(reply.status, 4) }),
          { status: reply.status, loaderMode: true },
        );
      }

      // -- 6. BeoLo writes and reports progress by itself --
      stage('writing', { total: file.length });
      let total = file.length;
      onProgress?.(0, total);
      const deadline = Date.now() + 10 * limits.progressMs;
      for (;;) {
        if (Date.now() > deadline) {
          throw new ProtocolError('timeout', t('The Beo6 loader did not finish writing the configuration.'), { loaderMode: true });
        }
        const progress = await this.#readReply(COMMAND.SEND_CONFIGURATION, limits.progressMs);
        if (progress.status !== 0) {
          throw new ProtocolError('status', t('The Beo6 loader reported an error while writing (status 0x{status}). The remote stays in loader mode; send the configuration again.', { status: hex(progress.status, 4) }), { status: progress.status, loaderMode: true });
        }
        if (progress.data.length < 8) {
          throw new ProtocolError('malformed', t('The progress message is {n} bytes; 8 were expected.', { n: progress.data.length }), { loaderMode: true });
        }
        const view = new DataView(progress.data.buffer, progress.data.byteOffset, 8);
        total = view.getUint32(0, true);
        const remaining = view.getUint32(4, true);
        onProgress?.(Math.max(0, total - remaining), total);
        if (remaining === 0) break;
      }
      onProgress?.(total, total);
      inLoader = false; // written; BeoLo starts the application on the next restart

      // -- 7. "reset" --
      stage('reset');
      this.guard?.armReset();
      restart = this.transport.expectRestart();
      try {
        await this.transport.write('debug', new TextEncoder().encode(RESET_TEXT));
      } catch (error) {
        // If the device restarts before the transfer is acknowledged, that is fine.
        if (!restart.disconnected) throw error;
      }

      // -- 8. Back in the application? --
      stage('waiting-for-application');
      let after = null;
      try {
        await this.#awaitReturn(restart, 'waiting-for-application', limits, stage, reselect);
        restart = null;
        after = await this.#getVersionInfoUnlocked();
      } catch (error) {
        notes.push(t('The configuration was written, but it could not be confirmed that the remote started again: {message}', { message: error.message }));
      }
      const confirmed = Boolean(after && after.model === 'Beo6' && after.mode === 'application');
      if (after && !confirmed) {
        notes.push(t('The remote answers but is not running its application (mode: {mode}).', { mode: after.mode ?? '?' }));
      }
      stage('done', { confirmed });
      return { total, model: 'Beo6', confirmed, versionInfo: after, notes };
    } catch (error) {
      // loaderMode: true = the remote is now in loader mode, waiting for a
      // configuration (send again); false = nothing on it has changed.
      if (error && typeof error === 'object' && error.loaderMode === undefined) error.loaderMode = inLoader;
      throw error;
    } finally {
      restart?.cancel();
      this.guard?.disarm();
      this.#busy = false;
    }
  }

  /** Wait for the device to return after a restart; ask for it to be selected again if required. */
  async #awaitReturn(restart, stageName, limits, stage, reselect) {
    try {
      await restart.wait({ disconnectTimeoutMs: limits.restartMs, timeoutMs: limits.reattachMs });
      return;
    } catch (error) {
      if (error?.code !== 'reselect-required') {
        throw new ProtocolError(error?.code === 'restart-timeout' ? 'timeout' : 'disconnected', error.message, { cause: error });
      }
      if (typeof reselect !== 'function') {
        throw new ProtocolError('reselect-required', error.message, { cause: error, stage: stageName });
      }
    }
    stage('reselect', { after: stageName });
    await reselect({ stage: stageName, message: t('The remote has restarted. Select it again in the browser\'s list to continue.') });
    if (!this.transport.connected) {
      throw new ProtocolError('reselect-required', t('The remote was not selected again; the sequence has stopped.'), { stage: stageName });
    }
  }

  /** Like request(), but for use inside a sequence that already holds #busy. Read-only commands only. */
  async #requestUnlocked(code, timeoutMs = this.timeoutMs) {
    if (!READ_ONLY_COMMANDS.includes(code)) {
      throw new ProtocolError('refused', t('Command 0x{code} is not one of the read-only commands and is not sent.', { code: hex(code) }));
    }
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, code, true);
    await this.transport.write('data', out);
    return this.#readReply(code, timeoutMs);
  }

  async #getVersionInfoUnlocked() {
    const extended = await this.#requestUnlocked(COMMAND.EXTENDED_VERSION_INFO);
    const basic = await this.#requestUnlocked(COMMAND.VERSION_INFO);
    if (basic.status !== 0) {
      throw new ProtocolError('status', t('The remote rejected the version request with status 0x{status}.', { status: hex(basic.status, 4) }), { status: basic.status });
    }
    const info = parseVersionInfo(basic.data);
    info.model = extended.status === 0 ? 'Beo6' : 'Beo5';
    info.extendedRaw = extended.status === 0 ? extended.data : null;
    info.mode = extended.status === 0 && extended.data.length > 97 ? (extended.data[97] === 0 ? 'beolo' : 'application') : null;
    return info;
  }
}

/**
 * @typedef {('check'|'restart-to-loader'|'waiting-for-loader'|'reselect'|'loader-check'|'transfer'|'writing'|'reset'|'waiting-for-application'|'done')} Beo6Stage
 */

function concat(chunks, total) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
