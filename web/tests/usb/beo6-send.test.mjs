// Tests of sending to a Beo6 through the BeoLo loader (NOT tried on a real Beo6):
// the write filter's new rules, the whole sequence against the simulated Beo6, errors and
// recovery, and the WebUSB transport's reopening of the restarted device.
// Run with: node --test "web/tests/usb/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BeoProtocol, COMMAND, ProtocolError, createWriteGuard, readOnlyWriteGuard, checkConfigurationFile,
  configurationModel, BEO6_CONFIG_VERSION, BEO6_SEND_TESTED, BEO6_UNTESTED_NOTICE, LOADER_TYPE_CONFIGURATION,
} from '../../js/protocol.js';
import { MockTransport } from '../../js/mock-transport.js';
import { WebUsbTransport } from '../../js/webusb-transport.js';
import { loadBase } from '../../js/cfg/index.js';
import { crc32Beo } from '../../js/cfg/binary.js';
import { buildBeo6 } from '../emulator/beo6-builder.mjs';

const u32 = (...values) => { const b = new Uint8Array(4 * values.length); values.forEach((v, i) => new DataView(b.buffer).setUint32(4 * i, v, true)); return b; };
const message = (code, file) => { const m = new Uint8Array(4 + file.length); m.set(u32(code)); m.set(file, 4); return m; };
const text = (s) => new TextEncoder().encode(s);
const codeOf = (w) => (w.channel === 'data' && w.bytes.length >= 4 ? new DataView(w.bytes.buffer, w.bytes.byteOffset).getUint32(0, true) : null);
const beo5File = await loadBase('beo5');

/** A small, valid Beo6 configuration (version 0.23). */
function beo6File(extra = 0) {
  const strings = ['', 'Zones', 'x'.repeat(extra)];
  return buildBeo6({ start: 1, strings, buttons: [{}, { caption: 1, type: 0x1406, children: [] }] });
}
/** The same file, but so that "code 1 + file" fills a whole number of 64-byte packets. */
function paddedBeo6() {
  const file = beo6File();
  const length = file.length + ((64 - ((file.length + 4) % 64)) % 64 || 64);
  const out = new Uint8Array(length);
  out.set(file);
  new DataView(out.buffer).setUint32(4, length, true);
  new DataView(out.buffer).setUint32(0, crc32Beo(out), true);
  return out;
}

const FAST = { restartDelayMs: 2, reattachDelayMs: 2, progressIntervalMs: 1 };
const LIMITS = { restartMs: 500, reattachMs: 200, replyMs: 1000, progressMs: 1000 };

/** The simulated Beo6, where every write must first pass the write filter (as WebUsbTransport does). */
class GuardedMock extends MockTransport {
  constructor(guard, options) {
    super({ productId: 0x7134, intervalMs: 0, ...options });
    this.guard = guard;
    this.blocked = [];
  }

  async write(channel, bytes) {
    if (this.guard(channel, bytes.slice()) !== true) {
      this.blocked.push({ channel, bytes: bytes.slice() });
      throw Object.assign(new Error('blocked by the write filter'), { code: 'writes-disabled' });
    }
    return super.write(channel, bytes);
  }
}

async function beo6Setup(options = {}) {
  const guard = createWriteGuard();
  const mock = new GuardedMock(guard, { beo6: { ...FAST, ...(options.beo6 || {}) } });
  await mock.connect();
  const protocol = new BeoProtocol(mock, { guard, pollMs: 1 });
  return { guard, mock, protocol };
}

/** No code 0 or 2 and no text other than "reset" has reached the device. */
function assertNothingDangerous(mock) {
  for (const w of mock.written) {
    if (w.channel === 'debug') assert.equal(new TextDecoder().decode(w.bytes), 'reset');
    else if (w.bytes.length > 0) {
      assert.ok(![0, 2].includes(codeOf(w)), `code ${codeOf(w)} reached the device`);
      if (codeOf(w) === COMMAND.ENTER_LOADER) assert.deepEqual(Array.from(w.bytes), Array.from(u32(0x0d, 2)));
    }
  }
}

test('Beo6 sending is marked as untested', () => {
  assert.equal(BEO6_SEND_TESTED, false);
  assert.match(BEO6_UNTESTED_NOTICE, /NOT been tested on a real Beo6/);
  assert.equal(configurationModel(checkConfigurationFile(beo6File()).version), 'Beo6');
  assert.equal(configurationModel(checkConfigurationFile(beo5File).version), 'Beo5');
  assert.equal(checkConfigurationFile(beo6File()).version, BEO6_CONFIG_VERSION);
});

test('the write filter: 0xD only as "type configuration", only when armed, and only once', () => {
  const guard = createWriteGuard();
  assert.equal(guard('data', u32(0x0d, 2)), false, 'not armed');
  assert.equal(guard('data', u32(0x0d)), false, 'only the code (4 bytes)');
  for (const type of [0, 1, 3, 4, 5, 0x102]) {
    guard.armReboot();
    assert.equal(guard('data', u32(0x0d, type)), false, `type ${type}`);
    assert.equal(guard('data', u32(0x0d, 2)), false, `the arming is used up by type ${type}`);
  }
  guard.armReboot();
  assert.equal(guard('data', u32(0x0d, 2, 0)), false, 'too long');
  guard.armReboot();
  assert.equal(guard('data', u32(0x0d, LOADER_TYPE_CONFIGURATION)), true);
  assert.equal(guard('data', u32(0x0d, 2)), false, 'only once');
  guard.armReboot();
  assert.equal(guard('debug', u32(0x0d, 2)), false, 'not on the debug channel');
  guard.armReboot();
  guard.disarm();
  assert.equal(guard('data', u32(0x0d, 2)), false, 'disarmed');
  // The read-only filter does not know 0xD at all.
  assert.equal(readOnlyWriteGuard('data', u32(0x0d, 2)), false);
});

test('the write filter: "reset" only right after a configuration, only exactly that text and only once', () => {
  const guard = createWriteGuard();
  const file = beo6File();
  assert.equal(guard('debug', text('reset')), false, 'not armed');
  assert.throws(() => guard.armReset(), (e) => e instanceof ProtocolError && e.code === 'refused', 'no configuration has been sent');
  guard.armConfiguration(file);
  assert.equal(guard('data', message(1, file)), true);
  guard.armReset();
  assert.throws(() => guard.armReset(), ProtocolError, 'only one "reset" per configuration');
  for (const other of ['reset\r\n', 'reset ', 'RESET', 'rese', 'resetx', 'fe_all', 'appinv', 'xbin', 'power_off', '']) {
    assert.equal(guard('debug', text(other)), false, `"${other}"`);
  }
  assert.equal(guard('debug', text('reset')), false, 'a wrong text uses up the arming');
  guard.armConfiguration(file);
  assert.equal(guard('data', message(1, file)), true);
  guard.armReset();
  assert.equal(guard('data', text('reset')), false, 'not on the data channel');
  assert.equal(guard('debug', text('reset')), true, 'exactly "reset" on the debug channel');
  assert.equal(guard('debug', text('reset')), false, 'only once');
});

test('the write filter: code 0 and 2 and other texts can never be sent, whatever is armed', () => {
  const guard = createWriteGuard();
  const file = beo6File();
  guard.armReboot();
  guard.armConfiguration(file);
  for (const code of [0, 2]) {
    assert.equal(guard('data', message(code, file)), false, `code ${code} with a file`);
    assert.equal(guard('data', u32(code)), false, `code ${code} alone`);
    assert.equal(guard('data', u32(code, 2)), false, `code ${code} with a type`);
  }
  assert.equal(guard('data', message(1, file)), true);
  guard.armReset();
  for (const code of [0, 2, 0x0c, 0x0e]) assert.equal(guard('data', message(code, file)), false, `kode ${code}`);
  assert.equal(guard('debug', text('appinv')), false);
});

test('Beo6: the whole sequence against the simulated device, through the write filter', async () => {
  const { mock, protocol } = await beo6Setup();
  const info = await protocol.getVersionInfo();
  assert.equal(info.mode, 'application');
  const file = beo6File(200);
  const stages = [];
  const progress = [];
  const result = await protocol.sendConfiguration(file, (w, t) => progress.push([w, t]), {
    versionInfo: info, onStage: (s) => stages.push(s), timeouts: LIMITS,
  });
  assert.deepEqual(stages, ['check', 'restart-to-loader', 'waiting-for-loader', 'loader-check', 'transfer', 'writing', 'reset', 'waiting-for-application', 'done']);
  assert.equal(result.model, 'Beo6');
  assert.equal(result.confirmed, true);
  assert.equal(result.total, file.length);
  assert.equal(result.versionInfo.mode, 'application');
  assert.deepEqual(result.notes, []);
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(file));
  assert.equal(mock.beo6Mode, 'application');
  assert.equal(mock.beo6ConfigField, 1);
  assert.deepEqual(progress[0], [0, file.length]);
  assert.deepEqual(progress.at(-1), [file.length, file.length]);
  for (let i = 1; i < progress.length; i += 1) assert.ok(progress[i][0] >= progress[i - 1][0]);
  // The order on the wire: (version info) 0xF, 9, 0xD, [restart] 0xF, 1 + file, "reset", [restart] 0xF, 9.
  const seq = mock.written.map((w) => (w.channel === 'debug' ? new TextDecoder().decode(w.bytes) : codeOf(w)));
  assert.deepEqual(seq, [0x0f, 0x09, 0x0f, 0x09, 0x0d, 0x0f, 0x01, 'reset', 0x0f, 0x09]);
  assert.deepEqual(mock.blocked, [], 'the filter blocked nothing in a correct sequence');
  assertNothingDangerous(mock);
});

test('Beo6: a file of a whole number of packets ends with an empty packet, which the filter allows', async () => {
  const { mock, protocol } = await beo6Setup();
  const file = paddedBeo6();
  const result = await protocol.sendConfiguration(file, null, { versionInfo: await protocol.getVersionInfo(), timeouts: LIMITS });
  assert.equal(result.confirmed, true);
  const i = mock.written.findIndex((w) => codeOf(w) === 1);
  assert.equal(mock.written[i + 1].bytes.length, 0);
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(file));
});

test('Beo6: the browser must have the device selected again after every restart', async () => {
  const { mock, protocol } = await beo6Setup({ beo6: { reattach: 'reselect' } });
  const asked = [];
  const result = await protocol.sendConfiguration(beo6File(), null, {
    versionInfo: await protocol.getVersionInfo(),
    timeouts: { ...LIMITS, reattachMs: 30 },
    reselect: async (request) => {
      asked.push(request.stage);
      assert.match(request.message, /Select it again/);
      await mock.connect(); // the user picks the remote in the browser's list
    },
  });
  assert.deepEqual(asked, ['waiting-for-loader', 'waiting-for-application']);
  assert.equal(result.confirmed, true);
  assert.equal(mock.beo6Mode, 'application');
});

test('Beo6: without a way to reselect, the sequence stops in loader mode, and sending again fixes it', async () => {
  const { mock, protocol } = await beo6Setup({ beo6: { reattach: 'reselect' } });
  await assert.rejects(
    protocol.sendConfiguration(beo6File(), null, { versionInfo: await protocol.getVersionInfo(), timeouts: { ...LIMITS, reattachMs: 30 } }),
    (e) => e instanceof ProtocolError && e.code === 'reselect-required' && e.loaderMode === true,
  );
  assert.equal(mock.connected, false);
  assert.equal(mock.beo6Mode, 'beolo');
  // The user connects again; BeoLo is now running, and 0xD is not sent again.
  await mock.connect();
  const before = mock.written.length;
  const info = await protocol.getVersionInfo();
  assert.equal(info.mode, 'beolo');
  const stages = [];
  const result = await protocol.sendConfiguration(beo6File(), null, {
    versionInfo: info, timeouts: LIMITS, onStage: (s) => stages.push(s), reselect: () => mock.connect(),
  });
  assert.equal(result.confirmed, true);
  assert.ok(!stages.includes('restart-to-loader'));
  assert.ok(result.notes.some((n) => /loader mode/.test(n)), 'the note explains that the version could not be read from the application');
  assert.ok(!mock.written.slice(before).some((w) => codeOf(w) === 0x0d));
  assertNothingDangerous(mock);
});

test('Beo6: BeoLo rejects the file → error, loader mode, and sending again succeeds', async () => {
  const { mock, protocol } = await beo6Setup({ beo6: { rejectFiles: 1 } });
  const file = beo6File();
  let progressed = false;
  await assert.rejects(
    protocol.sendConfiguration(file, () => { progressed = true; }, { versionInfo: await protocol.getVersionInfo(), timeouts: LIMITS }),
    (e) => e instanceof ProtocolError && e.code === 'status' && e.status === 0x2019 && e.loaderMode === true
      && /loader rejected/.test(e.message) && /SIMULATED/.test(e.message),
  );
  assert.equal(progressed, false, 'no progress after a rejection');
  assert.equal(mock.lastConfiguration, null);
  // BeoLo restarts and comes back in loader mode.
  await new Promise((resolve) => { mock.addEventListener('connect', resolve, { once: true }); });
  const info = await protocol.getVersionInfo();
  assert.equal(info.mode, 'beolo');
  const result = await protocol.sendConfiguration(file, null, { versionInfo: info, timeouts: LIMITS });
  assert.equal(result.confirmed, true);
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(file));
  assertNothingDangerous(mock);
});

test('Beo6: the cable is pulled out mid-write → loader mode; sending again fixes it', async () => {
  const { mock, protocol } = await beo6Setup({ beo6: { progressSteps: 10, progressIntervalMs: 3 } });
  const file = beo6File(500);
  let seen = 0;
  await assert.rejects(
    protocol.sendConfiguration(file, (written) => {
      seen += 1;
      if (written > 0) mock.simulateUnplug();
    }, { versionInfo: await protocol.getVersionInfo(), timeouts: LIMITS }),
    (e) => e.loaderMode === true,
  );
  assert.ok(seen >= 2);
  assert.equal(mock.beo6Mode, 'beolo');
  assert.equal(mock.beo6ConfigField, 2, 'the configuration is still pending');
  assert.equal(mock.lastConfiguration, null);
  // Plugged in again: BeoLo is running, and the send can be repeated.
  await mock.connect();
  const info = await protocol.getVersionInfo();
  assert.equal(info.mode, 'beolo');
  const result = await protocol.sendConfiguration(file, null, { versionInfo: info, timeouts: LIMITS });
  assert.equal(result.confirmed, true);
  assert.equal(mock.beo6Mode, 'application');
  assert.deepEqual(Array.from(mock.lastConfiguration), Array.from(file));
});

test('Beo6: refusals before anything is written', async () => {
  const { mock, protocol } = await beo6Setup();
  const info = await protocol.getVersionInfo();
  const writesBefore = mock.written.length;
  const refused = (promise, pattern) => assert.rejects(promise, (e) => e instanceof ProtocolError && e.code === 'refused' && (!pattern || pattern.test(e.message)));
  // A Beo5 file to a Beo6 and a Beo6 file to a Beo5.
  await refused(protocol.sendConfiguration(beo5File, null, { versionInfo: info }), /not a Beo6 configuration/);
  await refused(protocol.sendConfiguration(beo6File(), null, { versionInfo: { model: 'Beo5', configVersion: '0.46' } }));
  // Damaged file.
  const broken = beo6File(); broken[100] ^= 0xff;
  await refused(protocol.sendConfiguration(broken, null, { versionInfo: info }));
  assert.equal(mock.written.length, writesBefore, 'nothing written');
  // A transport that cannot follow the device through a restart.
  const plain = { write: async () => { throw new Error('must not be called'); }, read: async () => new Uint8Array(0) };
  await refused(new BeoProtocol(plain).sendConfiguration(beo6File(), null, { versionInfo: info }), /restart/);
});

test('Beo6: the application requires a different version, or the battery is too low → nothing changed', async () => {
  // A device that only answers version info (with a different configuration version) and 0xD.
  const fake = (configMinor, reply0d) => {
    const packets = [];
    const writes = [];
    const reply = (status, data = new Uint8Array(0)) => {
      const r = new Uint8Array(8 + data.length);
      new DataView(r.buffer).setUint32(0, status, true);
      new DataView(r.buffer).setUint32(4, data.length, true);
      r.set(data, 8);
      packets.push(r);
    };
    const t = new MockTransport({ productId: 0x7134, intervalMs: 0 });
    t.write = async (channel, bytes) => {
      writes.push(bytes.slice());
      const code = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
      const v = new Uint8Array(116);
      v.set([3, 40, 0x61, 14, 0, configMinor, 1]);
      v[97] = 1;
      if (code === 0x0f) reply(0, v);
      else if (code === 0x09) reply(0, v.subarray(0, 88));
      else if (code === 0x0d) reply(reply0d);
      else reply(0x2018);
    };
    t.read = async () => packets.shift();
    return { t, writes };
  };
  const a = fake(22, 0);
  await assert.rejects(new BeoProtocol(a.t).sendConfiguration(beo6File(), null, { versionInfo: { model: 'Beo6', mode: 'application', configVersion: '0.22' } }),
    (e) => e.code === 'refused' && /0\.22/.test(e.message));
  assert.ok(a.writes.every((w) => [0x0f, 0x09].includes(w[0])), 'only read-only commands');
  const b = fake(23, 0x2025);
  await assert.rejects(new BeoProtocol(b.t).sendConfiguration(beo6File(), null, { versionInfo: { model: 'Beo6', mode: 'application', configVersion: '0.23' } }),
    (e) => e.code === 'status' && e.status === 0x2025 && /battery/.test(e.message) && e.loaderMode === false);
  assert.ok(!b.writes.some((w) => w[0] === 0x01), 'the file was not sent');
});

test('Beo6: if the device does not restart as expected, the file is not sent', async () => {
  // The device answers 0 to 0xD but only disappears long after the protocol has given up.
  const { mock, protocol } = await beo6Setup({ beo6: { restartDelayMs: 200 } });
  await assert.rejects(
    protocol.sendConfiguration(beo6File(), null, { versionInfo: await protocol.getVersionInfo(), timeouts: { ...LIMITS, restartMs: 30 } }),
    (e) => e instanceof ProtocolError && e.code === 'timeout',
  );
  assert.ok(!mock.written.some((w) => codeOf(w) === 1), 'the file was not sent');
  await mock.disconnect();
});

// ---------------------------------------------------------------------------
// WebUSB: a fake navigator.usb with a Beo6 that restarts as a new USBDevice.
// ---------------------------------------------------------------------------

function fakeUsb({ permissionSurvivesRestart = true, restartInto = 'beolo' } = {}) {
  const usb = new EventTarget();
  const state = { mode: 'application', field: 1, file: null, out: [], devices: [] };
  const endpoint = (endpointNumber, direction, packetSize) => ({ endpointNumber, direction, type: 'bulk', packetSize });
  const alternate = { interfaceClass: 0xff, interfaceSubclass: 0xff, interfaceProtocol: 0xff,
    endpoints: [endpoint(1, 'in', 64), endpoint(2, 'out', 64), endpoint(3, 'in', 32), endpoint(4, 'out', 32)] };
  const configuration = { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate, alternates: [alternate] }] };
  const makeDevice = () => {
    const inbox = [];
    let waiting = null;
    let gone = false;
    const push = (bytes) => { if (waiting) { const w = waiting; waiting = null; w(bytes); } else inbox.push(bytes); };
    const reply = (status, data = new Uint8Array(0)) => {
      const r = new Uint8Array(8 + data.length);
      new DataView(r.buffer).setUint32(0, status, true);
      new DataView(r.buffer).setUint32(4, data.length, true);
      r.set(data, 8);
      for (let o = 0; o < r.length; o += 64) push(r.slice(o, o + 64));
      if (r.length % 64 === 0) push(new Uint8Array(0));
    };
    const restart = (mode) => setTimeout(() => {
      gone = true;
      state.mode = mode;
      usb.dispatchEvent(Object.assign(new Event('disconnect'), { device }));
      setTimeout(() => {
        const next = makeDevice();
        if (permissionSurvivesRestart) {
          state.devices = [next];
          usb.dispatchEvent(Object.assign(new Event('connect'), { device: next }));
        } else {
          state.devices = [];
          state.pending = next; // only requestDevice() can find it
        }
      }, 5);
    }, 5);
    const device = {
      vendorId: 0x0cd4, productId: 0x7134, productName: 'Beo6', manufacturerName: 'Bang & Olufsen',
      usbVersionMajor: 1, usbVersionMinor: 1, usbVersionSubminor: 0, deviceVersionMajor: 1, deviceVersionMinor: 0, deviceVersionSubminor: 0,
      deviceClass: 0xff, deviceSubclass: 0, deviceProtocol: 0, configurations: [configuration], configuration,
      async open() { if (gone) throw new Error('gone'); }, async close() {}, async selectConfiguration() {}, async claimInterface() {}, async releaseInterface() {},
      async transferOut(number, bytes) {
        if (gone) throw new Error('gone');
        const copy = Uint8Array.from(bytes);
        state.out.push({ number, bytes: copy, mode: state.mode });
        if (number === 4) {
          if (new TextDecoder().decode(copy) === 'reset' && state.mode === 'beolo') restart(state.field === 2 ? 'beolo' : 'application');
          return { status: 'ok', bytesWritten: copy.length };
        }
        if (copy.length === 0) return { status: 'ok', bytesWritten: 0 };
        const code = new DataView(copy.buffer).getUint32(0, true);
        const version = new Uint8Array(116);
        version.set([3, 40, 0x61, 14, 0, 23, 1]);
        version[97] = state.mode === 'beolo' ? 0 : 1;
        if (code === 0x0f) reply(0, version);
        else if (code === 0x09) reply(0, version.subarray(0, 88));
        else if (code === 0x0d && state.mode === 'application' && copy.length === 8) {
          state.field = 2;
          reply(0);
          restart(restartInto);
        } else if (code === 0x01 && state.mode === 'beolo') {
          state.file = copy.slice(4);
          reply(0);
          const total = state.file.length;
          [total / 2, 0].forEach((remaining, i) => setTimeout(() => {
            if (remaining === 0) state.field = 1;
            reply(0, u32(total, Math.floor(remaining)));
          }, 2 * (i + 1)));
        } else reply(0x2018);
        return { status: 'ok', bytesWritten: copy.length };
      },
      async transferIn() {
        if (gone) throw new Error('gone');
        const p = inbox.length ? inbox.shift() : await new Promise((resolve) => { waiting = resolve; });
        return { status: 'ok', data: new DataView(p.buffer, p.byteOffset, p.byteLength) };
      },
    };
    return device;
  };
  state.devices = [makeDevice()];
  usb.getDevices = async () => state.devices.slice();
  usb.requestDevice = async () => {
    if (state.pending) {
      state.devices = [state.pending];
      state.pending = null;
    }
    return state.devices[0];
  };
  return { usb, state };
}

test('WebUSB: the Beo6 sequence through the write filter; the restarted device is reopened by itself', async () => {
  const { usb, state } = fakeUsb();
  const guard = createWriteGuard();
  const transport = new WebUsbTransport({ usb, writeGuard: guard });
  const events = [];
  transport.addEventListener('disconnect', (e) => events.push(['disconnect', e.detail.reason]));
  transport.addEventListener('connect', (e) => events.push(['connect', e.detail.reattached]));
  await transport.connect();
  const protocol = new BeoProtocol(transport, { guard });
  const info = await protocol.getVersionInfo();
  assert.equal(info.model, 'Beo6');
  // Direct writes bypassing the protocol: refused before the device is touched.
  const outBefore = state.out.length;
  await assert.rejects(() => transport.write('data', u32(0x0d, 2)), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('debug', text('reset')), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', message(0, beo6File())), (e) => e.code === 'writes-disabled');
  assert.equal(state.out.length, outBefore);

  const file = beo6File();
  const result = await protocol.sendConfiguration(file, null, { versionInfo: info, timeouts: LIMITS });
  assert.equal(result.confirmed, true);
  assert.deepEqual(Array.from(state.file), Array.from(file));
  assert.deepEqual(events, [['connect', false], ['disconnect', 'restart'], ['connect', true], ['disconnect', 'restart'], ['connect', true]]);
  // What reached the device, and in which mode.
  const seen = state.out.filter((w) => w.bytes.length > 0).map((w) => [w.number === 4 ? new TextDecoder().decode(w.bytes) : w.bytes[0], w.mode]);
  assert.deepEqual(seen.slice(2), [
    [0x0f, 'application'], [0x09, 'application'], [0x0d, 'application'],
    [0x0f, 'beolo'], [0x01, 'beolo'], ['reset', 'beolo'],
    [0x0f, 'application'], [0x09, 'application'],
  ]);
  // Afterwards the filter is disarmed again.
  await assert.rejects(() => transport.write('debug', text('reset')), (e) => e.code === 'writes-disabled');
  await assert.rejects(() => transport.write('data', u32(0x0d, 2)), (e) => e.code === 'writes-disabled');
  transport.dispose();
});

test('WebUSB: if the browser loses access on restart, the protocol asks for the device to be selected again', async () => {
  const { usb, state } = fakeUsb({ permissionSurvivesRestart: false });
  const guard = createWriteGuard();
  const transport = new WebUsbTransport({ usb, writeGuard: guard });
  await transport.connect();
  const protocol = new BeoProtocol(transport, { guard });
  const asked = [];
  const result = await protocol.sendConfiguration(beo6File(), null, {
    versionInfo: await protocol.getVersionInfo(),
    timeouts: { ...LIMITS, reattachMs: 50 },
    reselect: async ({ stage }) => {
      asked.push(stage);
      await transport.connect(); // in the UI: from a click
    },
  });
  assert.deepEqual(asked, ['waiting-for-loader', 'waiting-for-application']);
  assert.equal(result.confirmed, true);
  assert.equal(state.mode, 'application');
  transport.dispose();
});

test('expectRestart: if the device does not disappear, or does not come back, an understandable error is given', async () => {
  const mock = new MockTransport({ productId: 0x7134, intervalMs: 0 });
  await mock.connect();
  const watch = mock.expectRestart();
  await assert.rejects(watch.wait({ disconnectTimeoutMs: 10, timeoutMs: 10 }), (e) => e.code === 'restart-timeout');
  assert.equal(mock.restartExpected, false, 'the handle is closed');
  const second = mock.expectRestart();
  assert.equal(mock.restartExpected, true);
  const events = [];
  mock.addEventListener('disconnect', (e) => events.push(e.detail.reason));
  mock.simulateUnplug();
  await assert.rejects(second.wait({ disconnectTimeoutMs: 10, timeoutMs: 10 }), (e) => e.code === 'reselect-required');
  assert.deepEqual(events, ['restart']);
  const third = mock.expectRestart();
  third.cancel();
  assert.equal(mock.restartExpected, false);
});

test('WebUSB: if the device comes back without being in loader mode, the file is not sent', async () => {
  const { usb, state } = fakeUsb({ restartInto: 'application' });
  const guard = createWriteGuard();
  const transport = new WebUsbTransport({ usb, writeGuard: guard });
  await transport.connect();
  const protocol = new BeoProtocol(transport, { guard });
  await assert.rejects(
    protocol.sendConfiguration(beo6File(), null, { versionInfo: await protocol.getVersionInfo(), timeouts: LIMITS }),
    (e) => e instanceof ProtocolError && e.code === 'refused' && /not in loader mode/.test(e.message),
  );
  assert.ok(!state.out.some((w) => w.bytes.length > 0 && w.number === 2 && w.bytes[0] === 0x01), 'the file was not sent');
  transport.dispose();
});
