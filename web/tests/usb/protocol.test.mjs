// Tests of the read-only USB commands against the simulated device and against an
// imitated navigator.usb. Run with: node --test "web/tests/usb/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BeoProtocol, COMMAND, NotImplementedError, ProtocolError, parseVersionInfo, readOnlyWriteGuard,
} from '../../js/protocol.js';
import { MockTransport } from '../../js/mock-transport.js';
import { WebUsbTransport } from '../../js/webusb-transport.js';

const u32 = (value) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, value, true); return b; };

test('the write filter allows only the four read-only commands', () => {
  for (const code of [0x09, 0x0a, 0x0b, 0x0f]) assert.equal(readOnlyWriteGuard('data', u32(code)), true, `code ${code}`);
  // Configuration, firmware, loader, progress, telegrams, BeoLo switch, wifi, animation etc.
  for (const code of [0, 1, 2, 3, 4, 7, 8, 0x0c, 0x0d, 0x0e, 0x10, 0xff, 0x109, 0x10a, 0x0a000000]) {
    assert.equal(readOnlyWriteGuard('data', u32(code)), false, `code ${code}`);
  }
  assert.equal(readOnlyWriteGuard('debug', u32(0x09)), false, 'the debug channel');
  assert.equal(readOnlyWriteGuard('data', new Uint8Array(0)), false, 'empty packet');
  assert.equal(readOnlyWriteGuard('data', new Uint8Array([9, 0, 0])), false, 'too short');
  assert.equal(readOnlyWriteGuard('data', new Uint8Array([9, 0, 0, 0, 1])), false, 'command followed by data');
  assert.equal(readOnlyWriteGuard('data', [9, 0, 0, 0]), false, 'not a Uint8Array');
});

test('version info from a simulated Beo5', async () => {
  const mock = new MockTransport({ productId: 0x6124, intervalMs: 0 });
  await mock.connect();
  const info = await new BeoProtocol(mock).getVersionInfo();
  assert.equal(info.model, 'Beo5');
  assert.equal(info.firmware, '1.45b');
  assert.equal(info.hardwareRevision, 6);
  assert.equal(info.hardwareRevisionLetter, 'F');
  assert.equal(info.configVersion, '0.46');
  assert.equal(info.hasConfiguration, true);
  assert.equal(info.configurationDate, 'SIMULATED 2026-11-28');
  assert.equal(info.id, 'SIM00001');
  assert.equal(info.raw.length, 88);
  assert.equal(info.mode, null);
  assert.deepEqual(info.notes, []);
  // Exactly two requests, in B&O's order: 0xF and then 9.
  assert.deepEqual(mock.written.map((w) => [w.channel, Array.from(w.bytes)]),
    [['data', [0x0f, 0, 0, 0]], ['data', [0x09, 0, 0, 0]]]);
});

test('version info from a simulated Beo6', async () => {
  const mock = new MockTransport({ productId: 0x7134, intervalMs: 0 });
  await mock.connect();
  const info = await new BeoProtocol(mock).getVersionInfo();
  assert.equal(info.model, 'Beo6');
  assert.equal(info.firmware, '3.40a');
  assert.equal(info.hardwareRevisionLetter, 'N');
  assert.equal(info.configVersion, '0.23');
  assert.equal(info.mode, 'application');
  assert.equal(info.extendedRaw.length, 116);
});

test('service counters and refused methods', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock);
  assert.equal((await protocol.getServiceCounters()).length, 180);
  await assert.rejects(() => protocol.request(1), (e) => e instanceof ProtocolError && e.code === 'refused');
  await assert.rejects(() => protocol.request(2), /is not sent/);
  // An invalid file is rejected before anything is sent (sending itself is tested in send.test.mjs).
  await assert.rejects(() => protocol.sendConfiguration(new Uint8Array(100)), (e) => e instanceof ProtocolError && e.code === 'refused');
  await assert.rejects(() => protocol.sendTextCommand('version'), NotImplementedError);
  await assert.rejects(() => protocol.getBatteryLevel(), NotImplementedError);
  // Nothing but the single counter request reached the device.
  assert.deepEqual(mock.written.map((w) => Array.from(w.bytes)), [[0x0b, 0, 0, 0]]);
});

test('replies split over several packets, and replies of a whole number of packets', async () => {
  // 180 bytes of data + 8 bytes of header = 188 bytes = two full packets and a short one.
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const reply = await new BeoProtocol(mock).request(COMMAND.SERVICE_COUNTERS);
  assert.equal(reply.status, 0);
  assert.equal(reply.data.length, 180);

  // A reply of exactly 64 bytes is followed by an empty packet.
  const fake = {
    packets: [],
    async write() {
      const full = new Uint8Array(64);
      new DataView(full.buffer).setUint32(4, 56, true);
      full[8] = 0xab;
      this.packets.push(full, new Uint8Array(0));
    },
    async read() { return this.packets.shift(); },
  };
  const exact = await new BeoProtocol(fake).request(COMMAND.VERSION_INFO);
  assert.equal(exact.data.length, 56);
  assert.equal(exact.data[0], 0xab);
  assert.equal(fake.packets.length, 0, 'the empty packet must have been read');
});

test('no reply gives an understandable timeout error, and a too-short reply is rejected', async () => {
  const silent = { async write() {}, read: () => new Promise(() => {}) };
  await assert.rejects(() => new BeoProtocol(silent, { timeoutMs: 50 }).getVersionInfo(),
    (e) => e instanceof ProtocolError && e.code === 'timeout' && /connect again/.test(e.message));
  const short = { async write() {}, async read() { return new Uint8Array([0, 0, 0]); } };
  await assert.rejects(() => new BeoProtocol(short).request(COMMAND.VERSION_INFO),
    (e) => e.code === 'malformed');
  const lying = { async write() {}, async read() { const b = new Uint8Array(12); new DataView(b.buffer).setUint32(4, 88, true); return b; } };
  await assert.rejects(() => new BeoProtocol(lying).request(COMMAND.VERSION_INFO), (e) => e.code === 'malformed');
});

test('parseVersionInfo tolerates a short reply', () => {
  const info = parseVersionInfo(new Uint8Array(8));
  assert.equal(info.firmware, '0.00');
  assert.equal(info.notes.length, 1);
});

// --- The WebUSB transport with a write filter, against an imitated navigator.usb ---

function fakeUsb() {
  const out = [];
  const endpoint = (endpointNumber, direction, packetSize) => ({ endpointNumber, direction, type: 'bulk', packetSize });
  const alternate = {
    interfaceClass: 0xff, interfaceSubclass: 0xff, interfaceProtocol: 0xff,
    endpoints: [endpoint(1, 'in', 64), endpoint(2, 'out', 64), endpoint(3, 'in', 32), endpoint(4, 'out', 32)],
  };
  const configuration = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate, alternates: [alternate] }] };
  const replies = [];
  const device = {
    vendorId: 0x0cd4, productId: 0x6124, productName: 'Beo5', manufacturerName: 'Bang & Olufsen',
    usbVersionMajor: 1, usbVersionMinor: 1, usbVersionSubminor: 0,
    deviceVersionMajor: 1, deviceVersionMinor: 1, deviceVersionSubminor: 0,
    deviceClass: 0xff, deviceSubclass: 0, deviceProtocol: 0,
    configurations: [configuration], configuration,
    async open() {}, async close() {}, async selectConfiguration() {}, async claimInterface() {}, async releaseInterface() {},
    async transferOut(number, bytes) {
      out.push({ number, bytes: Array.from(bytes) });
      const code = new DataView(Uint8Array.from(bytes).buffer).getUint32(0, true);
      const reply = new Uint8Array(code === 9 ? 96 : 8);
      const view = new DataView(reply.buffer);
      if (code === 9) { view.setUint32(4, 88, true); reply.set([1, 45, 0x62, 6, 0, 46, 1], 8); } else view.setUint32(0, 0x2018, true);
      for (let o = 0; o < reply.length; o += 64) replies.push(reply.slice(o, o + 64));
      return { status: 'ok', bytesWritten: bytes.length };
    },
    async transferIn() {
      const packet = replies.shift() ?? new Uint8Array(0);
      return { status: 'ok', data: new DataView(packet.buffer) };
    },
  };
  const usb = {
    addEventListener() {}, removeEventListener() {},
    async getDevices() { return [device]; }, async requestDevice() { return device; },
  };
  return { usb, out };
}

test('WebUSB with a write filter: version info gets through, everything else is stopped before the device', async () => {
  const { usb, out } = fakeUsb();
  const transport = new WebUsbTransport({ usb, writeGuard: readOnlyWriteGuard });
  await transport.connect();
  const info = await new BeoProtocol(transport).getVersionInfo();
  assert.equal(info.model, 'Beo5');
  assert.equal(info.firmware, '1.45b');
  assert.deepEqual(out, [{ number: 2, bytes: [0x0f, 0, 0, 0] }, { number: 2, bytes: [0x09, 0, 0, 0] }]);

  const before = out.length;
  const config = new Uint8Array(104);
  config[0] = 1; // "send configuration"
  await assert.rejects(() => transport.write('data', config), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', u32(2)), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', u32(0)), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('debug', new TextEncoder().encode('xbin')), (e) => e.code === 'writes-disabled');
  assert.equal(out.length, before, 'no refused write may reach transferOut');
});

test('WebUSB without a filter still writes nothing', async () => {
  const { usb, out } = fakeUsb();
  const transport = new WebUsbTransport({ usb });
  await transport.connect();
  await assert.rejects(() => new BeoProtocol(transport).getVersionInfo(), (e) => e.code === 'writes-disabled');
  assert.equal(out.length, 0);
});
