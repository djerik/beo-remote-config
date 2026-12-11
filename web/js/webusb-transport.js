// Transport over WebUSB (Chrome/Edge on desktop, Chrome on Android).

import {
  CHANNELS,
  INTERFACE_NUMBER,
  USB_FILTERS,
  checkEndpoints,
  describeProduct,
  matchesKnownDevice,
} from './devices.js';
import { t } from './i18n.js';
import { Transport, TransportError } from './transport.js';

function version(major, minor, subminor) {
  return `${major}.${minor}.${subminor}`;
}

function deviceName(device) {
  return device.productName || describeProduct(device.productId)?.model || t('unknown device');
}

export class WebUsbTransport extends Transport {
  #usb;
  #allowWrites;
  #writeGuard;
  #device = null;
  #info = null;
  #opening = false;
  #pollTimer = null;

  /**
   * @param {Object} [options]
   * @param {boolean} [options.allowWrites=false]
   *   SAFETY: Must be false until the protocol has been mapped and tested.
   *   The remote's firmware receives both configuration and new firmware
   *   over the same OUT endpoints, and we do not yet know the telegram format.
   *   A wrong byte sequence could at worst start a flash operation
   *   and leave the remote unusable. As long as the flag is false,
   *   this class never makes an OUT transfer: write() refuses before the device
   *   is touched. The flag may only be set in code, never from the UI.
   * @param {(channel: string, bytes: Uint8Array) => boolean} [options.writeGuard]
   *   Narrower alternative to allowWrites: a function that decides, per
   *   write, whether it may be sent. Used with `readOnlyWriteGuard` from
   *   protocol.js, which only lets the read-only commands through. The write
   *   is only sent if the function returns exactly true.
   * @param {USB} [options.usb] navigator.usb; can be replaced in tests.
   */
  constructor({ allowWrites = false, writeGuard = null, usb = globalThis.navigator?.usb } = {}) {
    super();
    this.#usb = usb ?? null;
    this.#allowWrites = allowWrites === true;
    this.#writeGuard = typeof writeGuard === 'function' ? writeGuard : null;
    if (this.#usb) {
      this.#usb.addEventListener('connect', this.#onUsbConnect);
      this.#usb.addEventListener('disconnect', this.#onUsbDisconnect);
    }
  }

  /** Is WebUSB available in this browser (and was the page loaded over HTTPS/localhost)? */
  static isSupported() {
    return Boolean(globalThis.navigator?.usb);
  }

  get kind() {
    return 'webusb';
  }

  get connected() {
    return this.#device !== null;
  }

  get allowWrites() {
    return this.#allowWrites;
  }

  getDeviceInfo() {
    return this.#info;
  }

  /** Devices the user has already given the page access to, and that are plugged in. */
  async getKnownDevices() {
    if (!this.#usb) return [];
    const devices = await this.#usb.getDevices();
    return devices.filter((d) => matchesKnownDevice(d.vendorId, d.productId));
  }

  /** Show the browser's device chooser. Must be called from a click. */
  async connect() {
    this.#requireUsb();
    if (this.#device) return this.#info;
    let device;
    try {
      device = await this.#usb.requestDevice({ filters: USB_FILTERS });
    } catch (error) {
      if (error?.name === 'NotFoundError') {
        throw new TransportError('cancelled', t('No device selected.'), { cause: error });
      }
      throw error;
    }
    return this.#open(device);
  }

  async connectKnown() {
    if (!this.#usb || this.#device || this.#opening) return this.#info;
    const [device] = await this.getKnownDevices();
    if (!device) return null;
    return this.#open(device);
  }

  async disconnect() {
    const device = this.#device;
    if (!device) return;
    this.#device = null;
    this.#info = null;
    // Neither releaseInterface() nor close() sends data to the device.
    try {
      await device.releaseInterface(INTERFACE_NUMBER);
    } catch {
      // Does not matter; we are closing anyway.
    }
    try {
      await device.close();
    } catch {
      // The device may already be gone.
    }
    this.emit('disconnect', { reason: 'user' });
  }

  async read(channel) {
    const device = this.#requireDevice();
    const endpoint = this.#endpoint(channel, 'in');
    let result;
    try {
      result = await device.transferIn(endpoint.number, endpoint.packetSize);
    } catch (error) {
      if (this.#device !== device) {
        throw new TransportError('disconnected', t('The connection was closed.'), { cause: error });
      }
      throw new TransportError('transfer', t('Reading from the {channel} channel failed: {message}', { channel, message: error.message }), {
        cause: error,
      });
    }
    if (result.status !== 'ok') {
      // We deliberately do not clear a "stall" with clearHalt(): that would send a
      // control request to the device, and this version sends nothing.
      throw new TransportError(
        'transfer',
        t('Reading from the {channel} channel ended with status "{status}".', { channel, status: result.status }),
      );
    }
    const view = result.data;
    if (!view) return new Uint8Array(0);
    // A copy, so the caller does not share a buffer with the browser.
    return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  async write(channel, bytes) {
    // This check must come first and must not be moved or bypassed. See
    // the comment on `allowWrites` in the constructor.
    if (!(bytes instanceof Uint8Array)) {
      throw new TypeError(t('write() expects a Uint8Array.'));
    }
    if (!this.#allowWrites) {
      let permitted = false;
      if (this.#writeGuard) {
        // The guard gets a copy, so it cannot change what is sent.
        permitted = this.#writeGuard(channel, bytes.slice()) === true;
      }
      if (!permitted) {
        throw new TransportError(
          'writes-disabled',
          this.#writeGuard
            ? t('This write is not among the permitted read-only commands and was not sent.')
            : t('Writing to the remote is turned off in this version (allowWrites is false).'),
        );
      }
    }
    const device = this.#requireDevice();
    const endpoint = this.#endpoint(channel, 'out');
    let result;
    try {
      result = await device.transferOut(endpoint.number, bytes);
    } catch (error) {
      if (this.#device !== device) {
        throw new TransportError('disconnected', t('The connection was closed.'), { cause: error });
      }
      throw new TransportError('transfer', t('Writing to the {channel} channel failed: {message}', { channel, message: error.message }), {
        cause: error,
      });
    }
    if (result.status !== 'ok' || result.bytesWritten !== bytes.length) {
      throw new TransportError(
        'transfer',
        t('Writing to the {channel} channel ended with status "{status}" after {written} of {total} bytes.', { channel, status: result.status, written: result.bytesWritten, total: bytes.length }),
      );
    }
  }

  /** Remove the listeners on navigator.usb. Only needed in tests. */
  dispose() {
    if (this.#pollTimer !== null) clearInterval(this.#pollTimer);
    this.#pollTimer = null;
    if (!this.#usb) return;
    this.#usb.removeEventListener('connect', this.#onUsbConnect);
    this.#usb.removeEventListener('disconnect', this.#onUsbDisconnect);
  }

  // --- internal -------------------------------------------------------------

  async #open(device) {
    this.#opening = true;
    try {
      try {
        await device.open();
      } catch (error) {
        throw new TransportError(
          'access-denied',
          t('The device could not be opened: {message}', { message: error.message }),
          { cause: error },
        );
      }
      try {
        // The device has one configuration. We only select it if the system has
        // not already done so.
        const configuration = device.configurations?.[0];
        if (!configuration) {
          throw new TransportError('claim-failed', t('The device reports no USB configuration.'));
        }
        if (device.configuration?.configurationValue !== configuration.configurationValue) {
          await device.selectConfiguration(configuration.configurationValue);
        }
        try {
          await device.claimInterface(INTERFACE_NUMBER);
        } catch (error) {
          throw new TransportError(
            'claim-failed',
            t('Interface {number} could not be claimed: {message}', { number: INTERFACE_NUMBER, message: error.message }),
            { cause: error },
          );
        }
      } catch (error) {
        try {
          await device.close();
        } catch {
          // Ignore; the original error is the interesting one.
        }
        throw error;
      }
      this.#device = device;
      this.#info = this.#describe(device);
      this.emit('connect', { info: this.#info, reattached: this.restartExpected });
      this._restartWatchChanged();
      return this.#info;
    } finally {
      this.#opening = false;
    }
  }

  #describe(device) {
    const product = describeProduct(device.productId);
    const iface = device.configuration?.interfaces?.find(
      (i) => i.interfaceNumber === INTERFACE_NUMBER,
    );
    const alternate = iface?.alternate ?? iface?.alternates?.[0] ?? null;
    const found = (alternate?.endpoints ?? []).map((e) => ({
      number: e.endpointNumber,
      direction: e.direction,
      type: e.type,
      packetSize: e.packetSize,
    }));
    const check = checkEndpoints(found);
    return {
      transport: 'webusb',
      simulated: false,
      productName: device.productName ?? '',
      manufacturerName: device.manufacturerName ?? '',
      serialNumber: device.serialNumber ?? '',
      vendorId: device.vendorId,
      productId: device.productId,
      model: product?.model ?? null,
      modelNote: product?.note ?? '',
      usbVersion: version(device.usbVersionMajor, device.usbVersionMinor, device.usbVersionSubminor),
      deviceVersion: version(
        device.deviceVersionMajor,
        device.deviceVersionMinor,
        device.deviceVersionSubminor,
      ),
      deviceClass: {
        class: device.deviceClass,
        subclass: device.deviceSubclass,
        protocol: device.deviceProtocol,
      },
      interfaceClass: alternate
        ? {
            class: alternate.interfaceClass,
            subclass: alternate.interfaceSubclass,
            protocol: alternate.interfaceProtocol,
          }
        : null,
      configurationValue: device.configuration?.configurationValue ?? null,
      interfaceNumber: INTERFACE_NUMBER,
      endpoints: check.endpoints,
      problems: check.problems,
      warnings: check.warnings,
    };
  }

  #requireUsb() {
    if (!this.#usb) {
      throw new TransportError('unsupported', t('This browser does not support WebUSB.'));
    }
  }

  #requireDevice() {
    if (!this.#device) {
      throw new TransportError('not-connected', t('There is no connection to a remote.'));
    }
    return this.#device;
  }

  #endpoint(channel, direction) {
    const spec = CHANNELS[channel];
    if (!spec) throw new TypeError(t('Unknown channel: {channel}', { channel }));
    const address = spec[direction];
    const endpoint = this.#info.endpoints.find((e) => e.address === address);
    if (!endpoint || !endpoint.ok) {
      throw new TransportError(
        'endpoint-missing',
        t('The device has no usable {direction} endpoint for the {channel} channel.', { direction: direction.toUpperCase(), channel }),
      );
    }
    return endpoint;
  }

  #onUsbConnect = (event) => {
    const device = event.device;
    if (!device || !matchesKnownDevice(device.vendorId, device.productId)) return;
    if (this.#device) return;
    if (this.restartExpected) {
      // The restarted remote is back, and the browser still has access
      // to it: reopen it without asking (Beo6: app → BeoLo → app).
      this.#reopen(device);
      return;
    }
    this.emit('deviceavailable', { name: deviceName(device) });
  };

  #onUsbDisconnect = (event) => {
    if (!this.#device || event.device !== this.#device) return;
    this.#device = null;
    this.#info = null;
    this.emit('disconnect', { reason: this.restartExpected ? 'restart' : 'unplugged' });
    this._restartWatchChanged();
  };

  #reopen(device) {
    if (this.#opening || this.#device) return;
    this.#open(device).catch(() => {
      // Could not be opened yet (e.g. still starting up); the next event or
      // the next round in #poll tries again.
    });
  }

  /**
   * While a restart is expected and there is no connection, look every second
   * for the device among those the browser has already granted access to, in case
   * the "connect" event was lost. getDevices() sends nothing to the device.
   * @protected
   */
  _restartWatchChanged() {
    const want = this.restartExpected && !this.#device && Boolean(this.#usb);
    if (want && this.#pollTimer === null) {
      this.#pollTimer = setInterval(async () => {
        if (!this.restartExpected || this.#device) return;
        try {
          const [device] = await this.getKnownDevices();
          if (device) this.#reopen(device);
        } catch {
          // ignore; try again in a second
        }
      }, 1000);
    } else if (!want && this.#pollTimer !== null) {
      clearInterval(this.#pollTimer);
      this.#pollTimer = null;
    }
  }
}
