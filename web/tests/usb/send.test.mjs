// Tests of sending a configuration to the simulated device and of the
// write filter that protects a real remote.
// Run with: node --test "web/tests/usb/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BeoProtocol, COMMAND, ProtocolError, checkConfigurationFile, createWriteGuard,
} from '../../js/protocol.js';
import { MockTransport } from '../../js/mock-transport.js';
import { WebUsbTransport } from '../../js/webusb-transport.js';
import { loadBase, compileDesign } from '../../js/cfg/index.js';
import { crc32Beo } from '../../js/cfg/binary.js';
import { createDesign, createZone, createSource, createButton } from '../../js/design/model.js';

const u32 = (value) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, value, true); return b; };
const message = (code, file) => { const m = new Uint8Array(4 + file.length); m.set(u32(code)); m.set(file, 4); return m; };
const base = await loadBase('beo5');

async function sampleConfig() {
  const design = createDesign('Test');
  const zone = createZone('Stue');
  const source = createSource('TV', 'video');
  const button = createButton('Power');
  button.events.short = [{ type: 'rc5', carrierHz: 36000, address: 0, command: 12, gap: 90000 }];
  source.buttons.push(button);
  zone.sources.push(source);
  design.zones.push(zone);
  return (await compileDesign(design, base, {})).bytes;
}

/** A valid file whose whole message (4 + file) fills a whole number of 64-byte packets. */
function paddedConfig(file) {
  const length = file.length + ((64 - ((file.length + 4) % 64)) % 64 || 64);
  const out = new Uint8Array(length);
  out.set(file);
  new DataView(out.buffer).setUint32(4, length, true);
  new DataView(out.buffer).setUint32(0, crc32Beo(out), true);
  return out;
}

const beo5 = { model: 'Beo5', configVersion: '0.46' };

test('checkConfigurationFile: the base file is valid, damaged files are rejected', () => {
  assert.deepEqual(checkConfigurationFile(base), { ok: true, reason: '', version: '0.46' });
  const broken = base.slice(); broken[2000] ^= 0xff;
  assert.equal(checkConfigurationFile(broken).ok, false);
  const wrongMagic = base.slice(); wrongMagic[8] = 0x58;
  assert.equal(checkConfigurationFile(wrongMagic).ok, false);
  assert.equal(checkConfigurationFile(base.subarray(0, 100)).ok, false);
  assert.equal(checkConfigurationFile(base.subarray(0, base.length - 1)).ok, false);
  assert.equal(checkConfigurationFile([1, 2, 3]).ok, false);
  // A firmware file has a different signature and can never pass for a configuration.
  const firmware = base.slice(); firmware.set(new TextEncoder().encode('Beo5App'), 8);
  assert.equal(checkConfigurationFile(firmware).ok, false);
});

test('the write filter: only the armed, valid configuration gets through, and only once', () => {
  const guard = createWriteGuard();
  const file = base;
  // Read-only commands and progress are always allowed.
  for (const code of [0x09, 0x0b, 0x0f, 0x03]) assert.equal(guard('data', u32(code)), true, `code ${code}`);
  // Without arming: refused.
  assert.equal(guard('data', message(1, file)), false, 'not armed');
  guard.armConfiguration(file);
  // Firmware (0) and loader (2) with exactly the same content: refused, and the arming still stands.
  assert.equal(guard('data', message(0, file)), false, 'firmware');
  assert.equal(guard('data', message(2, file)), false, 'loader');
  // A different file from the armed one: refused, and the arming is used up.
  const other = file.slice(); other[3000] ^= 1; new DataView(other.buffer).setUint32(0, crc32Beo(other), true);
  assert.equal(checkConfigurationFile(other).ok, true);
  assert.equal(guard('data', message(1, other)), false, 'a different file');
  assert.equal(guard('data', message(1, file)), false, 'the arming is valid for one attempt only');
  guard.armConfiguration(file);
  assert.equal(guard('data', message(1, file)), true, 'the armed file');
  assert.equal(guard('data', message(1, file)), false, 'only once');
  // Short commands with code 0, 1 and 2, the debug channel and other codes: refused.
  // (0x0A, the button state, is a read-only command and is tested in read.test.mjs.)
  for (const code of [0, 1, 2, 4, 7, 8, 0x0c, 0x0d, 0x0e]) assert.equal(guard('data', u32(code)), false, `code ${code}`);
  guard.armConfiguration(file);
  assert.equal(guard('debug', message(1, file)), false, 'the debug channel');
  assert.equal(guard('debug', new TextEncoder().encode('xcfg')), false, 'text command');
  // An invalid file cannot be armed.
  const broken = file.slice(); broken[500] ^= 0xff;
  assert.throws(() => guard.armConfiguration(broken), ProtocolError);
  guard.disarm();
  assert.equal(guard('data', message(1, file)), false, 'disarmed');
});

test('the write filter: an empty packet only right after a configuration of a whole number of packets', () => {
  const guard = createWriteGuard();
  assert.equal(guard('data', new Uint8Array(0)), false, 'empty packet without cause');
  const exact = paddedConfig(base);
  assert.equal((exact.length + 4) % 64, 0);
  guard.armConfiguration(exact);
  assert.equal(guard('data', message(1, exact)), true);
  assert.equal(guard('data', new Uint8Array(0)), true, 'closing empty packet');
  assert.equal(guard('data', new Uint8Array(0)), false, 'only one empty packet');
  // After a file that does not divide evenly into the packet size, an empty packet is not allowed.
  assert.notEqual((base.length + 4) % 64, 0);
  guard.armConfiguration(base);
  assert.equal(guard('data', message(1, base)), true);
  assert.equal(guard('data', new Uint8Array(0)), false);
});

test('sending to a simulated Beo5: file received unchanged, progress to the end', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock, { pollMs: 1 });
  const info = await protocol.getVersionInfo();
  const file = await sampleConfig();
  const seen = [];
  const result = await protocol.sendConfiguration(file, (written, total) => seen.push([written, total]), { versionInfo: info });
  assert.equal(result.total, file.length);
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(file));
  assert.deepEqual(seen[0], [0, file.length]);
  assert.deepEqual(seen.at(-1), [file.length, file.length]);
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i][0] >= seen[i - 1][0], 'progress only moves forward');
  // The first write after version info is code 1 + the file; the rest are progress requests.
  const writes = mock.written.slice(2);
  assert.equal(new DataView(writes[0].bytes.buffer).getUint32(0, true), COMMAND.SEND_CONFIGURATION);
  assert.equal(writes[0].bytes.length, file.length + 4);
  assert.ok(writes.slice(1).every((w) => w.bytes.length === 4 && w.bytes[0] === COMMAND.FLASH_PROGRESS));
  // Afterwards the device answers version info again.
  assert.equal((await protocol.getVersionInfo()).model, 'Beo5');
});

test('sending a file of a whole number of packets sends a closing empty packet', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock, { pollMs: 1 });
  const exact = paddedConfig(base);
  await protocol.sendConfiguration(exact, null, { versionInfo: beo5 });
  assert.equal(mock.written[0].bytes.length, exact.length + 4);
  assert.equal(mock.written[1].bytes.length, 0, 'empty packet right after the file');
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(exact));
});

test('sending is refused before the device is touched when the preconditions are missing', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock, { pollMs: 1 });
  const file = await sampleConfig();
  const refused = (promise) => assert.rejects(promise, (e) => e instanceof ProtocolError && e.code === 'refused');
  await refused(protocol.sendConfiguration(file, null, {}));                                         // no version info
  await refused(protocol.sendConfiguration(file, null, { versionInfo: { model: 'Beo6', configVersion: '0.46' } }));
  await refused(protocol.sendConfiguration(file, null, { versionInfo: { model: 'Beo5', configVersion: '0.45' } }));
  const broken = file.slice(); broken[1234] ^= 0x55;
  await refused(protocol.sendConfiguration(broken, null, { versionInfo: beo5 }));
  await refused(protocol.sendConfiguration(new Uint8Array(40), null, { versionInfo: beo5 }));
  assert.equal(mock.written.length, 0, 'nothing may have been written');
  assert.equal(mock.lastConfiguration, null);
});

test('the device refuses: the error text is shown, and progress is not requested', async () => {
  // A device that answers "wrong version" with an explanatory text, as the firmware does.
  const writes = [];
  const packets = [];
  const device = {
    async write(channel, bytes) {
      writes.push(bytes);
      const text = new TextEncoder().encode('Configuration version mismatch');
      const reply = new Uint8Array(8 + text.length);
      new DataView(reply.buffer).setUint32(0, 0x2019, true);
      new DataView(reply.buffer).setUint32(4, text.length, true);
      reply.set(text, 8);
      packets.push(reply);
    },
    async read() { return packets.shift(); },
  };
  await assert.rejects(
    () => new BeoProtocol(device, { pollMs: 1 }).sendConfiguration(base, null, { versionInfo: beo5 }),
    (e) => e.code === 'status' && e.status === 0x2019 && /Configuration version mismatch/.test(e.message) && /Nothing on it has been changed/.test(e.message),
  );
  assert.equal(writes.length, 1, 'only the file itself was sent');
});

test('errors while saving and missing replies give understandable errors', async () => {
  const reply = (status, data = new Uint8Array(0)) => {
    const r = new Uint8Array(8 + data.length);
    new DataView(r.buffer).setUint32(0, status, true);
    new DataView(r.buffer).setUint32(4, data.length, true);
    r.set(data, 8);
    return r;
  };
  // Accepts the file but reports an error on the first progress request.
  const queue = [];
  let n = 0;
  const failing = { async write() { n += 1; queue.push(n === 1 ? reply(0) : reply(0x2007)); }, async read() { return queue.shift(); } };
  await assert.rejects(() => new BeoProtocol(failing, { pollMs: 1 }).sendConfiguration(base, null, { versionInfo: beo5 }),
    (e) => e.code === 'status' && e.status === 0x2007);
  // After saving has finished, the device no longer knows the progress command: that counts as done.
  const q2 = [];
  let m = 0;
  const finished = { async write() { m += 1; q2.push(m === 1 ? reply(0) : reply(0x2018)); }, async read() { return q2.shift(); } };
  assert.equal((await new BeoProtocol(finished, { pollMs: 1 }).sendConfiguration(base, null, { versionInfo: beo5 })).total, base.length);
});

test('WebUSB with a write filter: the configuration reaches the device, firmware and loader do not', async () => {
  const out = [];
  const replies = [];
  const endpoint = (endpointNumber, direction, packetSize) => ({ endpointNumber, direction, type: 'bulk', packetSize });
  const alternate = { interfaceClass: 0xff, interfaceSubclass: 0xff, interfaceProtocol: 0xff,
    endpoints: [endpoint(1, 'in', 64), endpoint(2, 'out', 64), endpoint(3, 'in', 32), endpoint(4, 'out', 32)] };
  const configuration = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate, alternates: [alternate] }] };
  let flashing = 0;
  const device = {
    vendorId: 0x0cd4, productId: 0x6124, productName: 'Beo5', manufacturerName: 'Bang & Olufsen',
    usbVersionMajor: 1, usbVersionMinor: 1, usbVersionSubminor: 0, deviceVersionMajor: 1, deviceVersionMinor: 1, deviceVersionSubminor: 0,
    deviceClass: 0xff, deviceSubclass: 0, deviceProtocol: 0, configurations: [configuration], configuration,
    async open() {}, async close() {}, async selectConfiguration() {}, async claimInterface() {}, async releaseInterface() {},
    async transferOut(number, bytes) {
      const copy = Uint8Array.from(bytes);
      out.push({ number, length: copy.length, code: copy.length >= 4 ? new DataView(copy.buffer).getUint32(0, true) : null });
      if (copy.length === 0) return { status: 'ok', bytesWritten: 0 };
      const code = new DataView(copy.buffer).getUint32(0, true);
      const r = new Uint8Array(code === 3 ? 16 : 8);
      if (code === 1) flashing = 2;
      if (code === 3) { flashing -= 1; new DataView(r.buffer).setUint32(4, 8, true); new DataView(r.buffer).setUint32(8, 100, true); new DataView(r.buffer).setUint32(12, flashing * 50, true); }
      replies.push(r);
      return { status: 'ok', bytesWritten: copy.length };
    },
    async transferIn() { const p = replies.shift() ?? new Uint8Array(0); return { status: 'ok', data: new DataView(p.buffer) }; },
  };
  const usb = { addEventListener() {}, removeEventListener() {}, async getDevices() { return [device]; }, async requestDevice() { return device; } };
  const guard = createWriteGuard();
  const transport = new WebUsbTransport({ usb, writeGuard: guard });
  await transport.connect();
  const protocol = new BeoProtocol(transport, { guard, pollMs: 1 });

  // Direct writes bypassing the protocol: refused, nothing reaches transferOut.
  await assert.rejects(() => transport.write('data', message(1, base)), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', message(0, base)), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', message(2, base)), (e) => e.code === 'writes-disabled');
  assert.equal(out.length, 0);

  await protocol.sendConfiguration(base, null, { versionInfo: beo5 });
  assert.equal(out[0].code, 1);
  assert.equal(out[0].length, base.length + 4);
  assert.equal(out[0].number, 2, 'data out is endpoint 2');
  assert.ok(out.slice(1).every((w) => w.code === 3 && w.length === 4));

  // After sending, the filter is disarmed again.
  const before = out.length;
  await assert.rejects(() => transport.write('data', message(1, base)), (e) => e.code === 'writes-disabled');
  assert.equal(out.length, before);
});
