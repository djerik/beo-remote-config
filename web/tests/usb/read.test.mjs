// Tests of reading back from the remote: interpretation of the service counters and
// the button state (command 0xA). Background: analysis/05-reading-back.md.
// Run with: node --test "web/tests/usb/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BeoProtocol, BUTTON_STATE_LENGTH, COMMAND, NotImplementedError, ProtocolError, READ_ONLY_COMMANDS,
  createWriteGuard, readOnlyWriteGuard,
} from '../../js/protocol.js';
import { MockTransport } from '../../js/mock-transport.js';
import {
  BUTTON_STATE_ENTRIES, SERVICE_COUNTERS_LENGTH, formatCounterValue, parseButtonState, parseServiceCounters,
} from '../../js/remote-read.js';

const u32 = (value) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, value, true); return b; };

// A real reply to command 0xB from a Beo5 (firmware 1.45b, hardware revision F).
const REAL_COUNTERS = `
  3e000000 b8010000 19000000 00000000 00000000 0c000000 06000000 00000000 05000000 10070000
  00000000 89000000 66000000 6a000000 59000000 5c000000 5a000000 00010000 4a010000 55000000
  56010000 61000000 55000000 2d000000 30000000 3b000000 4c000000 28020000 00000000 00000000
  00000000 6b050000 49050000 00000000 1e000000 1e000000 9b8089c3 19000000 40d11e02 00000000
  7f5cc952 00000000 d09f6103 00000000 1c000000`;
const realCounters = () => Uint8Array.from(REAL_COUNTERS.replace(/\s+/g, '').match(/../g), (pair) => parseInt(pair, 16));

test('service counters: a real reply is interpreted according to B&O\'s structure', () => {
  const bytes = realCounters();
  assert.equal(bytes.length, SERVICE_COUNTERS_LENGTH);
  const rows = parseServiceCounters(bytes);
  // 37 counters of one word and 4 times of two words = all 45 words, each used exactly once.
  assert.equal(rows.length, 41);
  const words = rows.flatMap((row) => (row.kind === 'time' ? [row.word, row.word + 1] : [row.word]));
  assert.deepEqual(words, Array.from({ length: 45 }, (_, index) => index));
  assert.equal(new Set(rows.map((row) => row.label)).size, 41, 'all names are distinct');

  const value = (field) => rows.find((row) => row.field === field).value;
  assert.equal(value('power_up_count'), 62);
  assert.equal(value('wake_up_from_ball_count'), 440);
  assert.equal(value('wake_up_from_touchpad_count'), 25);
  assert.equal(value('controlled_power_down_count'), 12);
  assert.equal(value('configuration_download_count'), 6);
  assert.equal(value('default_configuration_selected_count'), 5);
  assert.equal(value('touchpad_press_count'), 1808);
  assert.equal(value('keypad_press_count[0]'), 0);
  assert.equal(value('keypad_press_count[8]'), 330); // standby
  assert.equal(value('keypad_press_count[17]'), 552); // OK
  assert.equal(value('keypad_press_count[21]'), 1387); // wheel to the right
  assert.equal(value('keypad_press_count[24]'), 30);
  assert.equal(value('mute_count'), 30);
  assert.equal(value('battery_gone_low_count'), 28);
  // 64-bit times in milliseconds: the high half 0x19 must be included.
  assert.equal(value('on_milliseconds'), 0x19 * 2 ** 32 + 0xc389809b);
  const hours = (field) => rows.find((row) => row.field === field).hours;
  assert.equal(Math.round(hours('on_milliseconds')), 30737);
  assert.equal(hours('active_milliseconds').toFixed(2), '9.88');
  assert.equal(hours('in_charger_milliseconds').toFixed(1), '385.8');
  assert.equal(hours('in_usb_milliseconds').toFixed(2), '15.76');
  // The same rounding down to whole hours as B&O's tool shows.
  assert.equal(Math.floor(hours('in_usb_milliseconds')), 15);
});

test('service counters: display and wrong lengths', () => {
  const rows = parseServiceCounters(realCounters());
  const text = (field) => formatCounterValue(rows.find((row) => row.field === field));
  assert.match(text('power_up_count'), /^62$/);
  assert.match(text('active_milliseconds'), /^9[.,]9 hours$/);
  assert.match(text('on_milliseconds'), /^30[,.\s ]?737[.,]4 hours \(about 1[,.\s ]?281 days\)$/);
  assert.throws(() => parseServiceCounters(new Uint8Array(179)), RangeError);
  assert.throws(() => parseServiceCounters(new Uint8Array(184)), RangeError);
  assert.throws(() => parseServiceCounters([1, 2, 3]), RangeError);
});

test('service counters from the simulated device have the right layout', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const rows = parseServiceCounters(await new BeoProtocol(mock).getServiceCounters());
  const value = (field) => rows.find((row) => row.field === field).value;
  assert.equal(value('power_up_count'), 12);
  assert.equal(value('mute_count'), 15);
  assert.equal(value('on_milliseconds'), 3600000000);
  assert.equal(value('in_usb_milliseconds'), 7200000);
  assert.equal(value('battery_gone_low_count'), 7);
});

test('button state: code 0xA is read-only in both filters, but only as exactly 4 bytes on the data channel', () => {
  assert.equal(COMMAND.BUTTON_STATE, 0x0a);
  assert.deepEqual([...READ_ONLY_COMMANDS].sort((a, b) => a - b), [0x09, 0x0a, 0x0b, 0x0f]);
  for (const guard of [readOnlyWriteGuard, createWriteGuard()]) {
    assert.equal(guard('data', u32(0x0a)), true);
    assert.equal(guard('debug', u32(0x0a)), false, 'the debug channel');
    assert.equal(guard('data', new Uint8Array([0x0a, 0, 0, 0, 0])), false, 'followed by data');
    assert.equal(guard('data', new Uint8Array([0x0a, 0, 0])), false, 'too short');
    // Firmware and loader are still impossible, even right after an allowed request.
    assert.equal(guard('data', u32(0)), false, 'code 0');
    assert.equal(guard('data', u32(2)), false, 'code 2');
    assert.equal(guard('data', new Uint8Array(100)), false, 'code 0 with a file');
    assert.equal(guard('data', Uint8Array.from([2, 0, 0, 0, ...new Uint8Array(96)])), false, 'code 2 with a file');
  }
});

test('the console is not built: no word can pass the filters, and the protocol has no sender', async () => {
  const words = [
    'copy_serial_to_usb', 'no_copy_serial_to_usb', 'version', 'help', 'config', 'page', 'stack', 'controller',
    'button 0', 'button 12', 'adc', 'adc 3', 'bat 0', 'batlog 0', 'xbin', 'xcfg', 'dcfg', 'atim', 'icon', 'kcon',
    'power_off', 'low power', 'production on', 'lifetest on', 'ir off', 'stop_charge', 'charge_level', 'reset', '',
  ];
  const encoder = new TextEncoder();
  for (const guard of [readOnlyWriteGuard, createWriteGuard()]) {
    for (const word of words) {
      const bytes = encoder.encode(word);
      assert.equal(guard('debug', bytes), false, `"${word}" on the debug channel`);
      // A four-character word must not be mistaken for a command on the data channel either.
      assert.equal(guard('data', bytes), false, `"${word}" on the data channel`);
      assert.equal(guard('debug', encoder.encode(`${word}\r\n`)), false, `"${word}" with a line break`);
    }
  }
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock);
  for (const word of ['version', 'copy_serial_to_usb', 'button 1']) {
    await assert.rejects(() => protocol.sendTextCommand(word), NotImplementedError);
  }
  assert.equal(mock.written.length, 0, 'nothing reached the device');
});

test('button state from a simulated Beo5: 120,004 bytes, one request, interpreted', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock);
  const versionInfo = await protocol.getVersionInfo();
  mock.written.length = 0;
  const bytes = await protocol.getButtonState({ versionInfo });
  assert.equal(bytes.length, BUTTON_STATE_LENGTH);
  assert.deepEqual(mock.written.map((w) => [w.channel, Array.from(w.bytes)]), [['data', [0x0a, 0, 0, 0]]]);
  const state = parseButtonState(bytes);
  assert.equal(state.configCrc, 0x51a7e5e7);
  assert.equal(state.used, 311);
  assert.deepEqual(state.entries, [
    { id: 120, channel: 1, hidden: false, marked: false },
    { id: 121, channel: 23, hidden: false, marked: false },
    { id: 310, channel: 0, hidden: true, marked: false },
  ]);
  // The device can be used again afterwards: nothing is left in the queue.
  assert.equal((await protocol.getServiceCounters()).length, 180);
});

test('button state: not sent without version info, to a Beo6 or to another firmware', async () => {
  const mock = new MockTransport({ intervalMs: 0 });
  await mock.connect();
  const protocol = new BeoProtocol(mock);
  const refused = (e) => e instanceof ProtocolError && e.code === 'refused';
  await assert.rejects(() => protocol.getButtonState(), refused);
  await assert.rejects(() => protocol.getButtonState({ versionInfo: { model: 'Beo6', firmware: '3.40a' } }), refused);
  await assert.rejects(() => protocol.getButtonState({ versionInfo: { model: 'Beo5', firmware: '1.03' } }), refused);
  await assert.rejects(() => protocol.getButtonState({ versionInfo: { model: 'Beo6', firmware: '1.45b' } }), refused);
  assert.equal(mock.written.length, 0, 'nothing reached the device');
});

test('button state: a refusal or a wrong length from the device gives an error', async () => {
  const versionInfo = { model: 'Beo5', firmware: '1.45b' };
  const replying = (status, length) => ({
    packets: [],
    async write() {
      const reply = new Uint8Array(8 + length);
      const view = new DataView(reply.buffer);
      view.setUint32(0, status, true);
      view.setUint32(4, length, true);
      for (let offset = 0; offset < reply.length; offset += 64) this.packets.push(reply.slice(offset, offset + 64));
      if (reply.length % 64 === 0) this.packets.push(new Uint8Array(0));
    },
    async read() { return this.packets.shift(); },
  });
  await assert.rejects(() => new BeoProtocol(replying(0x2018, 0)).getButtonState({ versionInfo }),
    (e) => e.code === 'status' && e.status === 0x2018);
  await assert.rejects(() => new BeoProtocol(replying(0, 180)).getButtonState({ versionInfo }),
    (e) => e.code === 'malformed');
  // If the transfer stalls midway, a timeout error comes instead of half a reply.
  const stalling = {
    sent: 0,
    async write() {},
    read() {
      this.sent += 1;
      if (this.sent > 3) return new Promise(() => {});
      const packet = new Uint8Array(64);
      if (this.sent === 1) new DataView(packet.buffer).setUint32(4, BUTTON_STATE_LENGTH, true);
      return Promise.resolve(packet);
    },
  };
  await assert.rejects(() => new BeoProtocol(stalling).getButtonState({ versionInfo, timeoutMs: 50 }),
    (e) => e.code === 'timeout');
});

test('parseButtonState: flags, limits and wrong lengths', () => {
  const bytes = new Uint8Array(BUTTON_STATE_LENGTH);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0xdeadbeef, true);
  view.setUint16(4, 65535, true); // button 0, highest channel number
  bytes[4 + 7 * 4 + 2] = 3; // button 7: hidden and marked
  bytes[4 + 9 * 4 + 2] = 2; // button 9: marked only
  view.setUint16(4 + (BUTTON_STATE_ENTRIES - 1) * 4, 5, true); // last entry
  const state = parseButtonState(bytes);
  assert.equal(state.configCrc, 0xdeadbeef);
  assert.equal(state.used, BUTTON_STATE_ENTRIES);
  assert.deepEqual(state.entries, [
    { id: 0, channel: 65535, hidden: false, marked: false },
    { id: 7, channel: 0, hidden: true, marked: true },
    { id: 9, channel: 0, hidden: false, marked: true },
    { id: BUTTON_STATE_ENTRIES - 1, channel: 5, hidden: false, marked: false },
  ]);
  assert.deepEqual(parseButtonState(new Uint8Array(BUTTON_STATE_LENGTH)), { configCrc: 0, used: 0, entries: [] });
  assert.throws(() => parseButtonState(new Uint8Array(BUTTON_STATE_LENGTH - 4)), RangeError);
  assert.throws(() => parseButtonState(new Uint8Array(0)), RangeError);
});
