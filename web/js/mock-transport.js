// A simulated remote, so the UI can be tried without hardware.
//
// The data channel answers according to the mapped protocol (analysis/04-usb-protocol.md):
// command 9 gives 88 bytes of version info, 0xF gives extended version info on a
// Beo6 and "invalid command" on a Beo5, 0xB gives 180 bytes of counters, 0xA gives
// 120,004 bytes of button state, and everything else gives "invalid command". The content
// is made up and marked SIMULATED.
// The debug channel sends made-up text lines and echoes whatever is written.
// Writing is allowed here because nothing leaves the browser; what is written is kept
// in `written`.
//
// Beo6 (product id 0x7134 etc.) simulates the sequence from analysis/04-usb-protocol.md
// and 07-beo6-hardware.md: the application does not accept files; 0xD + type sets
// "upgrade pending" and restarts in BeoLo; the device disappears and comes back
// (by itself, or only when connect() is called again, see `beo6.reattach`); BeoLo accepts
// code 1 + file, sends progress messages unsolicited and restarts on the
// text command "reset". Failures: BeoLo rejects the file (restarts in loader mode),
// and a cable pulled out in the middle of writing leaves the device in loader mode
// until a new configuration is written. The timing is made up.

import { crc32Beo } from './cfg/binary.js';
import { CHANNELS, VENDOR_ID, checkEndpoints, describeProduct } from './devices.js';
import { t } from './i18n.js';
import { Transport, TransportError } from './transport.js';

const MAX_QUEUED_PACKETS = 16;

/** Made-up service counters (180 bytes) in the real layout: 45 words of 32 bits. */
function simulatedCounters() {
  const data = new Uint8Array(180);
  const view = new DataView(data.buffer);
  const words = [
    12, 340, 21, 5, 3, 4, 2, 1, 1, 1500, // start-ups … screen touches
    0, 110, 95, 80, 70, 60, 55, 200, 250, 40, 45, 50, 35, 20, 22, 24, 26, 400, 0, 0, 0, 900, 850, 10, 12, // keys
    15, // mute
  ];
  words.forEach((value, index) => view.setUint32(index * 4, value, true));
  // Times in milliseconds, 64 bit: 1000 h on, 12.5 h active, 300 h in charger, 2 h on USB.
  [3600000000, 45000000, 1080000000, 7200000].forEach((ms, index) => {
    view.setUint32(144 + index * 8, ms % 0x100000000, true);
    view.setUint32(148 + index * 8, Math.floor(ms / 0x100000000), true);
  });
  view.setUint32(176, 7, true); // battery low
  return data;
}

/** Made-up button state (120,004 bytes): checksum and three buttons with content. */
function simulatedButtonState() {
  const data = new Uint8Array(120004);
  const view = new DataView(data.buffer);
  view.setUint32(0, 0x51a7e5e7, true);
  const entry = (id, channel, flags) => {
    view.setUint16(4 + id * 4, channel, true);
    data[4 + id * 4 + 2] = flags;
  };
  entry(120, 1, 0); // channel 1
  entry(121, 23, 0); // channel 23
  entry(310, 0, 1); // hidden
  return data;
}

export class MockTransport extends Transport {
  #productId;
  #intervalMs;
  #connected = false;
  #info = null;
  #timer = null;
  #counter = 0;
  #queues = {};
  #waiters = {};

  #everConnected = false;
  #beo6;
  /** The Beo6 device's state; survives the connection being closed and reopened. */
  #dev = { mode: 'application', configField: 1, flashing: null, timers: new Set() };

  /** Everything written to the simulated device: [{channel, bytes}]. */
  written = [];

  /**
   * @param {Object} [options]
   * @param {number} [options.productId=0x6124] which model is simulated
   * @param {number} [options.intervalMs=1500]  time between simulated packets; 0 = none
   * @param {Object} [options.beo6]  Beo6 only: the simulated sequence
   * @param {('application'|'beolo')} [options.beo6.mode='application'] mode at start
   * @param {('auto'|'reselect')} [options.beo6.reattach='auto']
   *   'auto': the device comes back by itself after a restart (the browser still has access);
   *   'reselect': it only comes back when connect() is called again (the user selects it)
   * @param {number} [options.beo6.restartDelayMs=300]  from the reply until the device disappears
   * @param {number} [options.beo6.reattachDelayMs=800] from disappearing until it is back
   * @param {number} [options.beo6.progressIntervalMs=250] between BeoLo's progress messages
   * @param {number} [options.beo6.progressSteps=5]   number of messages for a whole file
   * @param {boolean|number} [options.beo6.rejectFiles=false] BeoLo rejects the file (a number: that many times)
   */
  constructor({ productId = 0x6124, intervalMs = 1500, beo6 = {} } = {}) {
    super();
    this.#productId = productId;
    this.#intervalMs = intervalMs;
    this.#beo6 = {
      reattach: 'auto', restartDelayMs: 300, reattachDelayMs: 800, progressIntervalMs: 250, progressSteps: 5, rejectFiles: false, ...beo6,
    };
    this.#dev.mode = this.#beo6.mode === 'beolo' ? 'beolo' : 'application';
    if (this.#dev.mode === 'beolo') this.#dev.configField = 2;
  }

  /** Beo6: 'application' or 'beolo' (simulated device only). */
  get beo6Mode() {
    return this.#dev.mode;
  }

  /** Beo6: the status block's configuration field (1 valid, 2 upgrade pending). */
  get beo6ConfigField() {
    return this.#dev.configField;
  }

  get kind() {
    return 'mock';
  }

  get connected() {
    return this.#connected;
  }

  getDeviceInfo() {
    return this.#info;
  }

  async connect() {
    if (this.#connected) return this.#info;
    const product = describeProduct(this.#productId);
    const found = [];
    for (const channel of Object.values(CHANNELS)) {
      found.push({ number: channel.in & 0x0f, direction: 'in', type: 'bulk', packetSize: channel.packetSize });
      found.push({ number: channel.out & 0x0f, direction: 'out', type: 'bulk', packetSize: channel.packetSize });
    }
    const check = checkEndpoints(found);
    this.#info = {
      transport: 'mock',
      simulated: true,
      productName: product?.model ?? 'Beo?',
      manufacturerName: 'Bang & Olufsen',
      serialNumber: '',
      vendorId: VENDOR_ID,
      productId: this.#productId,
      model: product?.model ?? null,
      modelNote: product?.note ?? '',
      usbVersion: '1.1.0',
      deviceVersion: '1.0.0',
      deviceClass: { class: 0xff, subclass: 0xff, protocol: 0xff },
      interfaceClass: { class: 0xff, subclass: 0xff, protocol: 0xff },
      configurationValue: 1,
      interfaceNumber: 0,
      endpoints: check.endpoints,
      problems: check.problems,
      warnings: check.warnings,
    };
    for (const name of Object.keys(CHANNELS)) {
      this.#queues[name] = [];
      this.#waiters[name] = [];
    }
    this.#connected = true;
    this.#counter = 0;
    // What was written is kept when the device comes back after a restart.
    if (!this.#everConnected) this.written = [];
    this.#everConnected = true;
    if (this.#intervalMs > 0) {
      this.#timer = setInterval(() => this.#tick(), this.#intervalMs);
    }
    this.emit('connect', { info: this.#info, reattached: this.restartExpected });
    return this.#info;
  }

  async disconnect() {
    this.#close('user');
  }

  /**
   * Simulate the cable being pulled out. On a Beo6 in the middle of writing,
   * writing stops and the device stays in loader mode (the configuration field
   * still says "upgrade pending").
   */
  simulateUnplug() {
    this.#stopFlashing();
    this.#close(this.restartExpected ? 'restart' : 'unplugged');
  }

  async read(channel) {
    this.#require(channel);
    const queue = this.#queues[channel];
    if (queue.length > 0) return queue.shift();
    return new Promise((resolve, reject) => {
      this.#waiters[channel].push({ resolve, reject });
    });
  }

  async write(channel, bytes) {
    this.#require(channel);
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError(t('write() expects a Uint8Array.'));
    }
    const copy = bytes.slice();
    this.written.push({ channel, bytes: copy });
    if (channel === 'data') this.#answer(copy);
    else {
      this.inject(channel, copy);
      if (this.#isBeo6) this.#beo6Text(new TextDecoder().decode(copy));
    }
  }

  get #isBeo6() {
    return this.#productId !== 0x6124 && this.#productId !== 0x7136;
  }

  /** The most recently received and accepted configuration (simulated device only). */
  lastConfiguration = null;

  /** Simulated storing in progress: { total, remaining } or null. */
  #flashing = null;

  /** Answer a request on the data channel the way the remote would. */
  #answer(request) {
    // An empty packet merely ends the preceding transfer.
    if (request.length === 0) return;
    const isBeo6 = this.#isBeo6;
    const code = request.length >= 4 ? new DataView(request.buffer).getUint32(0, true) : -1;
    if (isBeo6 && this.#beo6Answer(request, code)) return;
    let status = 0x2018; // invalid command
    let data = new Uint8Array(0);
    const ascii = (text) => new TextEncoder().encode(text);
    if (this.#flashing) {
      // While storing, only the progress request is answered.
      if (request.length === 4 && code === 0x03) {
        const step = Math.ceil(this.#flashing.total / 4);
        this.#flashing.remaining = Math.max(0, this.#flashing.remaining - step);
        status = 0;
        data = new Uint8Array(8);
        const view = new DataView(data.buffer);
        view.setUint32(0, this.#flashing.total, true);
        view.setUint32(4, this.#flashing.remaining, true);
        if (this.#flashing.remaining === 0) this.#flashing = null;
      } else {
        status = 0x2022; // "Command is not supported after flashing has started"
      }
      this.#reply(status, data);
      return;
    }
    if (code === 0x01 && request.length > 4 && !isBeo6) {
      // The same checks as the firmware: length, length field, signature and checksum.
      const file = request.subarray(4);
      const size = file.length >= 8 ? new DataView(file.buffer, file.byteOffset).getUint32(4, true) : -1;
      const crc = file.length >= 4 ? new DataView(file.buffer, file.byteOffset).getUint32(0, true) : -1;
      const magic = String.fromCharCode(...file.subarray(8, 15));
      const version = file.length >= 0x14 ? new DataView(file.buffer, file.byteOffset).getUint32(0x10, true) : -1;
      let problem = '';
      if (file.length <= 0x80) problem = 'Configuration file too short';
      else if (size !== file.length) problem = 'Configuration file size mismatch';
      else if (crc32Beo(file) !== crc) problem = 'Bad configuration CRC';
      else if (magic !== 'Beo5Cfg') problem = 'Bad signature (expected "Beo5Cfg")';
      else if (version !== 0x002e0000) problem = 'Configuration version mismatch';
      if (problem) {
        this.#reply(0x2019, ascii(problem));
      } else {
        this.lastConfiguration = file.slice();
        this.#flashing = { total: file.length, remaining: file.length };
        this.#reply(0, data);
      }
      return;
    }
    const putText = (target, offset, text) => {
      for (let i = 0; i < text.length; i += 1) {
        target[offset + 2 * i] = text.charCodeAt(i) & 0xff;
        target[offset + 2 * i + 1] = text.charCodeAt(i) >> 8;
      }
    };
    const version = (size) => {
      const v = new Uint8Array(size);
      v.set(isBeo6 ? [3, 40, 0x61, 14, 0, 23, 1] : [1, 45, 0x62, 6, 0, 46, 1]);
      putText(v, 8, t('SIMULATED 2026-11-28'));
      putText(v, 72, 'SIM00001');
      return v;
    };
    if (request.length === 4 && code === 0x09) {
      status = 0;
      data = version(88);
    } else if (request.length === 4 && code === 0x0f && isBeo6) {
      status = 0;
      data = version(116);
      data[97] = this.#dev.mode === 'beolo' ? 0 : 1; // 0 = BeoLo, 1 = the application is running
    } else if (request.length === 4 && code === 0x0b) {
      status = 0;
      data = simulatedCounters();
    } else if (request.length === 4 && code === 0x0a) {
      status = 0;
      data = simulatedButtonState();
    }
    this.#reply(status, data);
  }

  /**
   * The Beo6 part of the replies. Returns true if the request was answered here;
   * otherwise the shared code answers (version info etc.).
   */
  #beo6Answer(request, code) {
    const dev = this.#dev;
    const ascii = (text) => new TextEncoder().encode(text);
    if (dev.mode === 'application') {
      // The application does not accept files (codes 0, 1, 2 give "invalid command"),
      // but knows 0xD: store "upgrade pending", answer 0, and restart in BeoLo.
      if (code === 0x0d && request.length === 8) {
        const type = new DataView(request.buffer).getUint32(4, true);
        if (type > 4) {
          this.#reply(0x2018, new Uint8Array(0));
          return true;
        }
        if (type === 2) dev.configField = 2;
        dev.pendingType = type;
        this.#reply(0, new Uint8Array(0));
        this.#restart('beolo');
        return true;
      }
      return false;
    }
    // BeoLo
    if (dev.flashing) {
      // While writing, BeoLo answers nothing; it sends progress by itself.
      return true;
    }
    if (request.length === 4 && (code === 0x09 || code === 0x0f)) return false; // version info as in the application
    if (code === 0x0d && request.length === 8) {
      this.#reply(0x10, new Uint8Array(0)); // "Ready for upgrade"
      return true;
    }
    if (code === 0x01 && request.length > 4) {
      const file = request.subarray(4);
      const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
      const size = file.length >= 8 ? view.getUint32(4, true) : -1;
      const crc = file.length >= 4 ? view.getUint32(0, true) : -1;
      const magic = String.fromCharCode(...file.subarray(8, 15));
      const version = file.length >= 0x14 ? view.getUint32(0x10, true) : -1;
      let problem = '';
      if (file.length <= 0x80) problem = 'Configuration file too short';
      else if (size !== file.length) problem = 'Configuration file size mismatch';
      else if (crc32Beo(file) !== crc) problem = 'Bad configuration CRC';
      else if (magic !== 'Beo5Cfg') problem = 'Bad signature (expected "Beo5Cfg")';
      else if (version !== 0x00170000) problem = 'Configuration version mismatch';
      else if (this.#beo6.rejectFiles) {
        problem = 'Bad configuration file (SIMULATED rejection)';
        if (typeof this.#beo6.rejectFiles === 'number') this.#beo6.rejectFiles -= 1;
      }
      if (problem) {
        // Rejected before anything is written; BeoLo restarts via the watchdog and stays in
        // loader mode, because the upgrade is still pending.
        this.#reply(0x2019, ascii(problem));
        this.#restart('beolo');
        return true;
      }
      this.#reply(0, new Uint8Array(0));
      this.#startFlashing(file.slice());
      return true;
    }
    // Everything else (including codes 0 and 2, which a real BeoLo accepts) is rejected here.
    this.#reply(0x2018, new Uint8Array(0));
    return true;
  }

  /** Text commands on the debug channel to a Beo6. Only "reset" in BeoLo does anything. */
  #beo6Text(text) {
    if (text !== 'reset' || this.#dev.mode !== 'beolo' || this.#dev.flashing) return;
    // BeoLo starts the application if nothing is pending; otherwise it stays.
    this.#restart(this.#dev.configField === 2 ? 'beolo' : 'application');
  }

  #later(ms, fn) {
    const timer = setTimeout(() => {
      this.#dev.timers.delete(timer);
      fn();
    }, ms);
    this.#dev.timers.add(timer);
  }

  #startFlashing(file) {
    const dev = this.#dev;
    const steps = Math.max(1, this.#beo6.progressSteps);
    dev.flashing = { file, total: file.length, remaining: file.length };
    const push = () => {
      if (!dev.flashing || !this.#connected) return;
      const f = dev.flashing;
      f.remaining = Math.max(0, f.remaining - Math.ceil(f.total / steps));
      const data = new Uint8Array(8);
      const view = new DataView(data.buffer);
      view.setUint32(0, f.total, true);
      view.setUint32(4, f.remaining, true);
      if (f.remaining === 0) {
        dev.flashing = null;
        dev.configField = 1;
        this.lastConfiguration = f.file;
      }
      this.#reply(0, data);
      if (dev.flashing) this.#later(this.#beo6.progressIntervalMs, push);
    };
    this.#later(this.#beo6.progressIntervalMs, push);
  }

  #stopFlashing() {
    this.#dev.flashing = null;
    for (const timer of this.#dev.timers) clearTimeout(timer);
    this.#dev.timers.clear();
  }

  /** Restart: disappear from USB, change mode, and come back (by itself or on connect()). */
  #restart(mode) {
    this.#later(this.#beo6.restartDelayMs, () => {
      this.#dev.mode = mode;
      this.#close(this.restartExpected ? 'restart' : 'unplugged');
      if (this.#beo6.reattach === 'auto') {
        this.#later(this.#beo6.reattachDelayMs, () => {
          if (!this.#connected) this.connect();
        });
      }
    });
  }

  #reply(status, data) {
    const reply = new Uint8Array(8 + data.length);
    const view = new DataView(reply.buffer);
    view.setUint32(0, status, true);
    view.setUint32(4, data.length, true);
    reply.set(data, 8);
    this.inject('data', reply);
    // As on a real device: an empty packet ends a reply that fills a whole number of packets.
    if (reply.length % CHANNELS.data.packetSize === 0) this.#deliver('data', new Uint8Array(0));
  }

  /** Put bytes on a channel's IN side, split into packets. Also used in tests. */
  inject(channel, bytes) {
    this.#require(channel);
    const size = CHANNELS[channel].packetSize;
    for (let offset = 0; offset < bytes.length; offset += size) {
      this.#deliver(channel, bytes.slice(offset, offset + size));
    }
  }

  // --- internal -------------------------------------------------------------

  #require(channel) {
    if (!CHANNELS[channel]) throw new TypeError(t('Unknown channel: {channel}', { channel }));
    if (!this.#connected) {
      throw new TransportError('not-connected', t('There is no connection to the simulated device.'));
    }
  }

  #deliver(channel, packet) {
    const waiter = this.#waiters[channel].shift();
    if (waiter) {
      waiter.resolve(packet);
      return;
    }
    const queue = this.#queues[channel];
    queue.push(packet);
    // Only unsolicited debug text may drop out of the queue; a reply on the data channel
    // must be readable in full, even when it fills many packets.
    if (channel === 'debug' && queue.length > MAX_QUEUED_PACKETS) queue.shift();
  }

  #tick() {
    this.#counter += 1;
    const encoder = new TextEncoder();
    // Only the debug channel sends unsolicited; the data channel only answers requests.
    this.inject('debug', encoder.encode(`${t('SIMULATED debug line {n}', { n: this.#counter })}\r\n`));
  }

  #close(reason) {
    if (!this.#connected) return;
    this.#connected = false;
    this.#info = null;
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    for (const name of Object.keys(this.#waiters)) {
      for (const waiter of this.#waiters[name]) {
        waiter.reject(new TransportError('disconnected', t('The connection was closed.')));
      }
      this.#waiters[name] = [];
      this.#queues[name] = [];
    }
    this.emit('disconnect', { reason });
  }
}
