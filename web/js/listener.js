// Listens on one channel's IN endpoint and hands over the packets as they
// arrive. Never sends anything to the device.

export class ChannelListener {
  #transport;
  #channel;
  #onPacket;
  #onError;
  #onStateChange;
  #wanted = false;
  #alive = false;

  /**
   * @param {import('./transport.js').Transport} transport
   * @param {'data'|'debug'} channel
   * @param {Object} handlers
   * @param {(bytes: Uint8Array, late: boolean) => void} handlers.onPacket
   *   `late` is true for a packet that arrived after stop was pressed.
   * @param {(error: Error) => void} handlers.onError
   * @param {() => void} [handlers.onStateChange]
   */
  constructor(transport, channel, { onPacket, onError, onStateChange = () => {} }) {
    this.#transport = transport;
    this.#channel = channel;
    this.#onPacket = onPacket;
    this.#onError = onError;
    this.#onStateChange = onStateChange;
  }

  get listening() {
    return this.#wanted;
  }

  start() {
    if (this.#wanted) return;
    this.#wanted = true;
    this.#onStateChange();
    // A read cannot be aborted. If the loop from last time is still
    // waiting for a packet, we reuse it instead of starting another one.
    if (!this.#alive) this.#loop();
  }

  /**
   * Stop listening. The read that is already pending cannot be undone;
   * if a packet arrives on it, it is handed over with late = true, so nothing is
   * lost silently.
   */
  stop() {
    if (!this.#wanted) return;
    this.#wanted = false;
    this.#onStateChange();
  }

  async #loop() {
    this.#alive = true;
    try {
      while (this.#wanted) {
        const bytes = await this.#transport.read(this.#channel);
        this.#onPacket(bytes, !this.#wanted);
      }
    } catch (error) {
      const wasWanted = this.#wanted;
      this.#wanted = false;
      // The connection disappearing is already reported by the transport.
      if (error?.code !== 'disconnected') this.#onError(error);
      if (wasWanted) this.#onStateChange();
    } finally {
      this.#alive = false;
    }
  }
}
