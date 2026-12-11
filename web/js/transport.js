// Common interface for the transport layer.
//
// A transport moves raw bytes to and from the remote on two channels
// ("data" and "debug", see devices.js). It knows nothing about telegrams or
// protocol; that lives in protocol.js.
//
// Implementations:
//   - WebUsbTransport (webusb-transport.js): real device via WebUSB.
//   - MockTransport   (mock-transport.js):   simulated device without hardware.

import { t } from './i18n.js';

/**
 * @typedef {Object} DeviceInfo
 * @property {'webusb'|'mock'} transport
 * @property {boolean} simulated          true for the simulated device
 * @property {string} productName         product string from the device ("" if none)
 * @property {string} manufacturerName    manufacturer string from the device
 * @property {string} serialNumber
 * @property {number} vendorId
 * @property {number} productId
 * @property {string|null} model          "Beo5"/"Beo6" derived from the product id, otherwise null
 * @property {string} modelNote           optional note about the model
 * @property {string} usbVersion          e.g. "1.1.0"
 * @property {string} deviceVersion       the device's own bcdDevice, e.g. "1.0.0"
 * @property {{class:number, subclass:number, protocol:number}} deviceClass
 * @property {{class:number, subclass:number, protocol:number}|null} interfaceClass
 * @property {number|null} configurationValue
 * @property {number} interfaceNumber
 * @property {Array} endpoints            see checkEndpoints() in devices.js
 * @property {string[]} problems          errors that make a channel unusable
 * @property {string[]} warnings          deviations of no practical consequence
 */

/**
 * An error from the transport layer. `code` is stable and can be used in code:
 *
 *   unsupported      the browser has no WebUSB
 *   cancelled        the user closed the device chooser without choosing
 *   access-denied    the device could not be opened (driver/permissions)
 *   claim-failed     the interface could not be claimed
 *   not-connected    there is no open connection
 *   disconnected     the connection vanished during a transfer
 *   endpoint-missing the channel's endpoint does not exist on the device
 *   writes-disabled  writing is turned off (see WebUsbTransport)
 *   transfer         the transfer failed (stall, babble or other)
 *   restart-timeout  the device did not restart (did not disappear from USB) as expected
 *   reselect-required the device has restarted but did not come back by itself;
 *                    the user must select it again (connect() from a click)
 */
export class TransportError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'TransportError';
    this.code = code;
  }
}

/**
 * Base class. Events (CustomEvent, data in `event.detail`):
 *
 *   "connect"          { info: DeviceInfo, reattached: boolean }
 *                                                 connection opened; reattached is
 *                                                 true when it is the same device
 *                                                 coming back after an expected
 *                                                 restart (see expectRestart)
 *   "disconnect"       { reason: 'user'|'unplugged'|'restart' }
 *                                                 'restart': the device vanished while
 *                                                 a restart was expected
 *   "deviceavailable"  { name: string }           an already approved device
 *                                                 was plugged in while we were not
 *                                                 connected
 */
export class Transport extends EventTarget {
  /** Number of open expectRestart() handles. */
  _restartWatches = 0;

  /** Is anyone waiting for the device to restart (Beo6: restart into BeoLo and back)? */
  get restartExpected() {
    return this._restartWatches > 0;
  }

  /**
   * Start watching for a restart. Call this BEFORE the command that makes the device
   * restart, so its disappearance cannot go unnoticed.
   *
   * While the handle is open, the transport reports the disappearance as reason 'restart',
   * and an implementation that is able to reopens the same device by itself when it shows
   * up (WebUSB: if the browser still has access to it; otherwise the user must select
   * it again with connect() from a click).
   *
   * @returns {{
   *   wait: (options?: {disconnectTimeoutMs?: number, timeoutMs?: number}) => Promise<DeviceInfo>,
   *   cancel: () => void,
   *   readonly disconnected: boolean,
   * }}
   *   wait() first waits for the device to disappear (otherwise TransportError
   *   'restart-timeout'), then for it to be open again (otherwise TransportError
   *   'reselect-required'). The handle is closed by wait() and cancel().
   */
  expectRestart() {
    let disconnected = false;
    let info = null;
    const checks = new Set();
    const wake = () => { for (const check of [...checks]) check(); };
    const onDisconnect = () => {
      disconnected = true;
      wake();
    };
    const onConnect = (event) => {
      if (!disconnected) return;
      info = event.detail?.info ?? this.getDeviceInfo();
      wake();
    };
    this.addEventListener('disconnect', onDisconnect);
    this.addEventListener('connect', onConnect);
    this._restartWatches += 1;
    let open = true;
    const close = () => {
      if (!open) return;
      open = false;
      this.removeEventListener('disconnect', onDisconnect);
      this.removeEventListener('connect', onConnect);
      this._restartWatches -= 1;
      for (const check of [...checks]) check(true);
      this._restartWatchChanged();
    };
    const until = (done, ms, code, message) => new Promise((resolve, reject) => {
      if (done()) {
        resolve();
        return;
      }
      let timer = null;
      const check = (aborted = false) => {
        if (!aborted && !done()) return;
        clearTimeout(timer);
        checks.delete(check);
        if (aborted && !done()) reject(new TransportError(code, t('The wait was cancelled.')));
        else resolve();
      };
      timer = setTimeout(() => {
        checks.delete(check);
        reject(new TransportError(code, message));
      }, ms);
      checks.add(check);
    });
    this._restartWatchChanged();
    return {
      wait: async ({ disconnectTimeoutMs = 15000, timeoutMs = 30000 } = {}) => {
        try {
          await until(() => disconnected, disconnectTimeoutMs, 'restart-timeout',
            t('The remote did not restart: it did not disappear from USB within {seconds} seconds.', { seconds: Math.round(disconnectTimeoutMs / 1000) }));
          await until(() => info !== null, timeoutMs, 'reselect-required',
            t('The remote has restarted but did not come back by itself within {seconds} seconds. Select it again in the browser\'s list.', { seconds: Math.round(timeoutMs / 1000) }));
          return info;
        } finally {
          close();
        }
      },
      cancel: close,
      get disconnected() {
        return disconnected;
      },
    };
  }

  /** @protected Called when an expectRestart() handle is opened or closed. */
  _restartWatchChanged() {}

  /** @returns {'webusb'|'mock'} */
  get kind() {
    throw new Error(t('{name} must be implemented', { name: 'kind' }));
  }

  /** @returns {boolean} */
  get connected() {
    return false;
  }

  /** Let the user choose a device, and open it. @returns {Promise<DeviceInfo>} */
  async connect() {
    throw new Error(t('{name} must be implemented', { name: 'connect()' }));
  }

  /**
   * Open a device the user has approved before, without asking.
   * @returns {Promise<DeviceInfo|null>} null if there is none.
   */
  async connectKnown() {
    return null;
  }

  /** Close the connection. Does nothing if there is none. */
  async disconnect() {}

  /** @returns {DeviceInfo|null} */
  getDeviceInfo() {
    return null;
  }

  /**
   * Read one packet from the channel's IN endpoint. Waits until the device sends something;
   * there is no timeout, and a pending read can only be aborted by
   * closing the connection.
   * @param {'data'|'debug'} channel
   * @returns {Promise<Uint8Array>}
   */
  async read(channel) {
    throw new Error(t('{name} must be implemented', { name: 'read()' }));
  }

  /**
   * Write bytes to the channel's OUT endpoint.
   * @param {'data'|'debug'} channel
   * @param {Uint8Array} bytes
   * @returns {Promise<void>}
   */
  async write(channel, bytes) {
    throw new Error(t('{name} must be implemented', { name: 'write()' }));
  }

  /** @protected */
  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
