// The "Send to Beo5/Beo6" drawer: connection, version info, pre-send
// checks, confirmation, sending with progress and a folded "Diagnostics"
// section (endpoints, listening, service counters, button state, log, setup).
//
// SAFETY:
//  - WebUsbTransport is created without allowWrites and with the write filter from
//    protocol.js (createWriteGuard). The filter lets through only read commands and
//    exactly the one configuration file that sendConfiguration() has
//    checked and registered just before. Firmware and loader cannot be sent.
//  - Nothing is sent without explicit confirmation (checkbox + button, and for
//    a real remote also the browser's confirmation dialog).
//  - The texts are truthful: the configuration on the remote cannot be
//    read back, and there is no battery measurement in the protocol.

import { CHANNELS, CHANNEL_NAMES, hex } from '../devices.js';
import { hexDump } from '../hex.js';
import { formatNumber, getLocale, t, tn } from '../i18n.js';
import { ChannelListener } from '../listener.js';
import { MockTransport } from '../mock-transport.js';
import * as P from '../protocol.js';
import { SERVICE_COUNTERS_LENGTH, formatCounterValue, parseButtonState, parseServiceCounters } from '../remote-read.js';
import { WebUsbTransport } from '../webusb-transport.js';
import { modelOf } from '../design/models.js';
import { listTriggers } from '../ha/triggers.js';
import { download, fileSafe, formatBytes, h } from './dom.js';
import { icon } from './icons.js';

const MAX_LOG = 600;
const BEO6_PRODUCT_ID = 0x7134;

function detectOs() {
  const text = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent ?? ''}`;
  if (/Android/i.test(text)) return 'android';
  if (/iPhone|iPad|iPod/i.test(text)) return 'ios';
  if (/CrOS|Chrome OS|Chromium OS/i.test(text)) return 'chromeos';
  if (/Windows/i.test(text)) return 'windows';
  if (/Mac/i.test(text)) return 'mac';
  if (/Linux|X11/i.test(text)) return 'linux';
  return null;
}

/** Sets fixed HTML text (our own translated texts with <code>/<em>); never outside data. */
/** Remembers that a real remote has been connected, so the first-time help can be hidden. */
const CONNECTED_KEY = 'beo-remote-config.usb-connected-once';
const readConnectedOnce = () => {
  try { return localStorage.getItem(CONNECTED_KEY) === '1'; } catch { return false; }
};

const htmlText = (tag, key, props = {}) => {
  const node = h(tag, props);
  node.innerHTML = key;
  return node;
};

/**
 * @param {Object} ctx  { store, build, say, openProblems }
 */
export function createSendDrawer(ctx) {
  const { store } = ctx;
  const os = detectOs();
  const webusbSupported = WebUsbTransport.isSupported();
  const writeGuard = P.createWriteGuard();
  const webusb = webusbSupported ? new WebUsbTransport({ writeGuard }) : null;
  const mockParam = new URLSearchParams(location.search).get('mock');
  const mock = new MockTransport(mockParam === 'beo6' ? { productId: BEO6_PRODUCT_ID } : {});
  const listeners = new Set();

  const s = {
    connectedOnce: readConnectedOnce(),
    active: null,
    protocol: null,
    channelListeners: {},
    packets: { data: 0, debug: 0 },
    busy: false,
    sending: false,
    versionInfo: null,
    counters: null,
    countersRaw: null,
    stateUrl: null,
    stateText: '',
    picked: null, // { name, bytes } a .bin file from the computer
    confirmed: false,
    progress: null, // { value, text, kind }
    stage: null,
    reselect: null, // { message, resolve, reject }
    log: [],
    message: null, // { kind, text } below the connection
  };

  // --- Log -------------------------------------------------------------------------

  function log(level, text) {
    s.log.push({ level, text: `${new Date().toLocaleTimeString(getLocale(), { hour12: false })}  ${text}` });
    if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
    if (dialog.open) drawLogOnly();
  }

  function logPacket(channel, bytes, late) {
    s.packets[channel] += 1;
    const address = `0x${hex(CHANNELS[channel].in)}`;
    const n = bytes.length;
    if (n === 0) log('info', late ? t('← {channel} ({address}): empty packet (received after stop)', { channel, address }) : t('← {channel} ({address}): empty packet', { channel, address }));
    else {
      log('info', late ? t('← {channel} ({address}): {n} bytes (received after stop)', { channel, address, n }) : t('← {channel} ({address}): {n} bytes', { channel, address, n }));
      for (const row of hexDump(bytes)) s.log.push({ level: 'dump', text: `          ${row}` });
    }
  }

  // --- Connection -------------------------------------------------------------------

  const info = () => s.active?.getDeviceInfo() ?? null;
  const simulated = () => Boolean(info()?.simulated);

  function changed() {
    for (const listener of listeners) listener();
    if (dialog.open) draw();
  }

  function onConnect(transport, deviceInfo) {
    if (s.sending && transport === s.active) {
      // Beo6 restarts midway; the protocol resumes by itself on the same transport.
      log('info', t('The remote is connected again.'));
      changed();
      return;
    }
    s.active = transport;
    if (transport === webusb) {
      s.connectedOnce = true;
      try { localStorage.setItem(CONNECTED_KEY, '1'); } catch { /* only a convenience */ }
    }
    s.protocol = new P.BeoProtocol(transport, { guard: transport === webusb ? writeGuard : null });
    s.versionInfo = null;
    s.confirmed = false;
    s.progress = null;
    s.counters = null;
    s.message = null;
    clearButtonState();
    s.channelListeners = {};
    s.packets = { data: 0, debug: 0 };
    for (const channel of CHANNEL_NAMES) {
      s.channelListeners[channel] = new ChannelListener(transport, channel, {
        onPacket: (bytes, late) => logPacket(channel, bytes, late),
        onError: (error) => log('error', t('Listening on the {channel} channel stopped: {message}', { channel, message: error.message })),
        onStateChange: changed,
      });
    }
    const id = `${hex(deviceInfo.vendorId, 4)}:${hex(deviceInfo.productId, 4)}`;
    log('ok', deviceInfo.simulated
      ? t('Connected to simulated {model} ({id}).', { model: deviceInfo.model || deviceInfo.productName, id })
      : t('Connected to {model} ({id}) via WebUSB.', { model: deviceInfo.model || deviceInfo.productName, id }));
    for (const problem of deviceInfo.problems) log('error', problem);
    for (const warning of deviceInfo.warnings) log('warn', warning);
    changed();
    // Version info is read right away, as B&O's own tool does on every connect. It changes nothing.
    readVersion();
  }

  function onDisconnect(transport, reason) {
    if (transport !== s.active) return;
    if (s.sending) {
      log('info', t('The remote is restarting …'));
      changed();
      return;
    }
    for (const listener of Object.values(s.channelListeners)) listener.stop();
    s.active = null;
    s.protocol = null;
    s.versionInfo = null;
    s.channelListeners = {};
    log(reason === 'unplugged' ? 'warn' : 'info', reason === 'unplugged' ? t('The remote was unplugged.') : t('Disconnected.'));
    changed();
  }

  function reportConnectError(error) {
    switch (error?.code) {
      case 'cancelled':
        log('info', t('No device selected.'));
        // Without a driver (Windows) or udev rule (Linux) the remote does not appear
        // in the browser's list at all; that is the most common reason for closing it empty.
        if (os === 'windows' || os === 'linux') {
          s.message = {
            kind: 'info',
            text: os === 'windows'
              ? t('Was the remote not in the list? On Windows it first needs the WinUSB driver, once. Follow the guide under Setup → Windows below.')
              : t('Was the remote not in the list? On Linux a udev rule is needed first. See Setup → Linux below.'),
          };
          setupOpen = true;
        }
        return;
      case 'access-denied':
        log('error', error.message);
        s.message = {
          kind: 'error',
          text: os === 'windows' ? t('On Windows, the remote first needs the WinUSB driver. See Setup → Windows.')
            : os === 'linux' ? t('On Linux, a udev rule is probably missing. See Setup → Linux.')
              : t('Check that no other program is using the remote. See also Setup.'),
        };
        setupOpen = true;
        return;
      case 'claim-failed':
        log('error', error.message);
        s.message = { kind: 'error', text: t('Another program or another tab may be using the remote. Close it, and try again.') };
        return;
      default:
        s.message = { kind: 'error', text: t('The connection failed: {message}', { message: error?.message ?? error }) };
        log('error', s.message.text);
    }
  }

  async function withBusy(action) {
    if (s.busy) return;
    s.busy = true;
    changed();
    try {
      await action();
    } catch (error) {
      reportConnectError(error);
    } finally {
      s.busy = false;
      changed();
    }
    if (s.wantVersion && s.protocol && !s.versionInfo) readVersion();
  }

  for (const transport of [webusb, mock]) {
    if (!transport) continue;
    transport.addEventListener('connect', (event) => onConnect(transport, event.detail.info));
    transport.addEventListener('disconnect', (event) => onDisconnect(transport, event.detail.reason));
  }
  webusb?.addEventListener('deviceavailable', (event) => {
    log('info', t('{name} was plugged in.', { name: event.detail.name }));
    if (s.active) return;
    withBusy(() => webusb.connectKnown());
  });

  // --- Read commands ----------------------------------------------------------

  function stopDataListening() {
    if (s.channelListeners.data?.listening) {
      s.channelListeners.data.stop();
      log('info', t('Listening on the data channel stopped so the reply can be read.'));
    }
  }

  async function readVersion() {
    if (s.busy) s.wantVersion = true;
    if (!s.protocol || s.busy) return;
    s.wantVersion = false;
    stopDataListening();
    s.busy = true;
    changed();
    try {
      s.versionInfo = await s.protocol.getVersionInfo();
      log('ok', simulated() ? t('Version info read from the simulated device.') : t('Version info read.'));
      for (const note of s.versionInfo.notes ?? []) log('warn', note);
    } catch (error) {
      log('error', t('Version info failed: {message}', { message: error.message }));
      s.message = { kind: 'error', text: t('The remote did not answer the version info request: {message} Disconnect and connect again.', { message: error.message }) };
    } finally {
      s.busy = false;
      changed();
    }
  }

  async function readCounters() {
    if (!s.protocol || s.busy) return;
    stopDataListening();
    s.busy = true;
    changed();
    try {
      const bytes = await s.protocol.getServiceCounters();
      s.countersRaw = bytes;
      s.counters = bytes.length === SERVICE_COUNTERS_LENGTH ? parseServiceCounters(bytes) : [];
      log('ok', simulated() ? t('Service counters read from the simulated device.') : t('Service counters read.'));
    } catch (error) {
      log('error', t('Service counters failed: {message}', { message: error.message }));
    } finally {
      s.busy = false;
      changed();
    }
  }

  function clearButtonState() {
    if (s.stateUrl) URL.revokeObjectURL(s.stateUrl);
    s.stateUrl = null;
    s.stateText = '';
  }

  async function readButtonState() {
    if (!s.protocol || s.busy) return;
    if (!s.versionInfo) {
      s.stateText = t('Version info has not been read yet. Press "Get version info".');
      changed();
      return;
    }
    const question = t('Read the button state (command 0xA) from the remote now? The command only reads, but has not been tried against a real remote. Leave the cable in until the read has finished.');
    if (!simulated() && !window.confirm(question)) return;
    stopDataListening();
    s.busy = true;
    clearButtonState();
    s.stateText = t('Reading the button state …');
    changed();
    try {
      const bytes = await s.protocol.getButtonState({ versionInfo: s.versionInfo });
      const state = parseButtonState(bytes);
      s.stateUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      s.stateName = `beo5-button-state-${(s.versionInfo.id || 'beo5').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.bin`;
      s.stateText = [
        t('{n} bytes read.', { n: formatNumber(bytes.length) }),
        t('Checksum of the configuration the state belongs to: 0x{crc}', { crc: hex(state.configCrc, 8) }),
        t('Entries in use: {used} of 30,000; {n} have a channel number or are hidden.', { used: formatNumber(state.used), n: formatNumber(state.entries.length) }),
      ].join('\n');
      log('ok', simulated() ? t('Button state read from the simulated device.') : t('Button state read.'));
    } catch (error) {
      s.stateText = t('The button state was not read: {message}', { message: error.message });
      log('error', s.stateText);
    } finally {
      s.busy = false;
      changed();
    }
  }

  // --- Pre-send checks -------------------------------------------------------

  function candidate() {
    if (s.picked) return { ...s.picked, origin: 'file' };
    const build = ctx.build.state;
    const result = ctx.build.latest();
    if (!result || build.phase !== 'done' || build.stale) return null;
    return { name: result.name, bytes: result.bytes, origin: 'design', result };
  }

  function checks() {
    const design = store.design;
    const model = modelOf(design);
    const vi = s.versionInfo;
    const build = ctx.build.state;
    const c = candidate();
    const file = c ? P.checkConfigurationFile(c.bytes) : null;
    const items = [];
    const add = (status, text, note = null, action = null) => items.push({ status, text, note, action });

    if (!s.active) add('bad', t('The remote is not connected'), t('Connect with the USB cable above, or try the simulated device.'));
    else if (!vi) add(s.busy ? 'wait' : 'bad', s.busy ? t('Reading version info …') : t('The remote has not answered the version info request'), null, s.busy ? null : { text: t('Try again'), run: readVersion });
    else add('ok', t('The remote answers: {model}, firmware {firmware}', { model: vi.model, firmware: vi.firmware }));

    if (s.picked) {
      add(file.ok ? 'ok' : 'bad', file.ok ? t('The file “{name}” is a valid configuration (version {version}), {size}', { name: s.picked.name, version: file.version, size: formatBytes(s.picked.bytes.length) }) : file.reason, null, { text: t('Use the design instead'), run: () => { s.picked = null; changed(); } });
    } else if (build.phase === 'waiting' || build.phase === 'building' || (build.stale && build.phase !== 'failed')) {
      add('wait', t('The setup is being built …'));
    } else if (build.phase === 'failed' || !c) {
      add('bad', t('The setup cannot be built'), build.error?.message ?? null, { text: t('Show problems'), run: () => { close(); ctx.openProblems(); } });
    } else {
      const valid = c.result.validation?.ok !== false;
      add(valid ? 'ok' : 'bad', valid ? t('The setup is built and takes up {size} of {limit}', { size: formatBytes(c.bytes.length), limit: formatBytes(model.maxConfigBytes) }) : t('The built file did not pass the check and should not be sent'));
    }

    if (vi && file?.ok) {
      const fileModel = P.configurationModel?.(file.version) ?? null;
      if (fileModel && fileModel !== vi.model && s.picked) {
        add('bad', t('The file is for {file}, but the connected remote is a {device}', { file: fileModel, device: vi.model }), !s.picked ? t('Change the model under File → Remote.') : null);
      } else if (fileModel && fileModel !== vi.model) {
        // The design's model does not match; that is stated in the item below.
      } else if (file.version !== vi.configVersion) {
        add('bad', t('The file has configuration version {file}, but the remote\'s firmware requires {device}.', { file: file.version, device: vi.configVersion }));
      } else {
        add('ok', t('The remote’s firmware matches configuration version {version}', { version: file.version }));
      }
    }
    if (vi && !s.picked && vi.model !== model.name) {
      add('bad', t('The design is for {design}, but the connected remote is a {device}', { design: model.name, device: vi.model }), t('Change the model under File → Remote.'));
    }
    if (vi?.model === 'Beo6' && !P.BEO6_UNTESTED_NOTICE) add('bad', t('Sending to Beo6 is not available yet'));
    if (vi?.model === 'Beo6' && P.BEO6_UNTESTED_NOTICE) add('warn', t('Sending to Beo6 has not been tried'), P.BEO6_UNTESTED_NOTICE);

    add('warn', t('The current setup cannot be read back'), t('The remote has no function to read it. Save your design as a file so you can always send it again.'));
    const problems = ctx.build.problems().filter((p) => p.level === 'warn');
    if (problems.length && !s.picked) add('warn', tn(problems.length, '{n} problem in the design', '{n} problems in the design'), t('Not blocking, but look through them first.'), { text: t('Show'), run: () => { close(); ctx.openProblems(); } });
    if (listTriggers(design).length && !s.picked) {
      add('warn', t('The Home Assistant buttons need an IR receiver running ESPHome'), t('The buttons are sent to the remote but do nothing in Home Assistant until the receiver and the automation are set up (Tools → Home Assistant).'));
    }
    if (simulated()) add('warn', t('This is a simulated device'), t('Nothing is sent to a real remote.'));
    const ready = Boolean(s.protocol && vi && c && file?.ok) && !items.some((i) => i.status === 'bad' || i.status === 'wait');
    return { items, ready, candidate: c, file, model, vi };
  }

  // --- Sending ----------------------------------------------------------------------

  const STAGES = {
    check: t('Checking the remote …'),
    'restart-to-loader': t('The remote is restarting into its loader …'),
    'waiting-for-loader': t('Waiting for the loader to appear …'),
    reselect: t('Choose the remote again in the browser’s list.'),
    'loader-check': t('The loader is checking the file …'),
    transfer: t('Transferring the file …'),
    writing: t('The remote is saving …'),
    reset: t('The remote is restarting with the new setup …'),
    'waiting-for-application': t('Waiting for the remote to start …'),
    done: t('Done.'),
  };

  async function send() {
    const { ready, candidate: c, vi } = checks();
    if (!ready || !s.confirmed || s.sending) return;
    const beo6 = vi.model === 'Beo6';
    const question = [
      t('Send "{name}" to the remote now? The current configuration is replaced and cannot be recovered. Leave the remote in the charger with the cable connected until the transfer has finished.', { name: c.name }),
      beo6 ? P.BEO6_UNTESTED_NOTICE : '',
    ].filter(Boolean).join('\n\n');
    if (!simulated() && !window.confirm(question)) return;
    stopDataListening();
    s.sending = true;
    s.busy = true;
    s.progress = { value: 0, text: t('Sending the configuration …'), kind: '' };
    log('info', t('Sending the configuration "{name}" ({n} bytes) …', { name: c.name, n: formatNumber(c.bytes.length) }));
    changed();
    let accepted = false;
    let result = null;
    try {
      result = await s.protocol.sendConfiguration(c.bytes, (written, total) => {
        accepted = true;
        s.progress = { value: total ? written / total : 0, text: t('The remote is storing: {written} of {total} bytes.', { written: formatNumber(written), total: formatNumber(total) }), kind: '' };
        changed();
      }, {
        versionInfo: vi,
        onStage: (stage) => {
          s.stage = stage;
          if (['transfer', 'writing'].includes(stage)) accepted = true;
          s.progress = { ...(s.progress ?? { value: 0 }), text: STAGES[stage] ?? stage };
          log('info', STAGES[stage] ?? stage);
          changed();
        },
        reselect: (request) => new Promise((resolve, reject) => {
          s.reselect = { message: request?.message ?? STAGES.reselect, resolve, reject };
          changed();
        }),
      });
      s.progress = { value: 1, text: t('The configuration has been stored on the remote.'), kind: 'ok' };
      log('ok', simulated() ? t('The configuration has been stored on the simulated device.') : t('The configuration has been stored on the remote.'));
      for (const note of result?.notes ?? []) log('warn', note);
    } catch (error) {
      const message = accepted
        ? t('The transfer was interrupted after the remote had started storing: {message} Disconnect, connect again, and get version info to see whether it has a valid configuration.', { message: error.message })
        : t('The configuration was not sent: {message}', { message: error.message });
      s.progress = { value: s.progress?.value ?? 0, text: message, kind: 'bad' };
      log('error', message);
    } finally {
      s.sending = false;
      s.busy = false;
      s.confirmed = false;
      s.reselect = null;
      s.stage = null;
      changed();
    }
    if (result?.versionInfo) {
      s.versionInfo = result.versionInfo;
      changed();
    } else if (accepted && s.protocol) {
      await new Promise((resolve) => { setTimeout(resolve, 1500); });
      if (s.protocol) await readVersion();
    }
  }

  // --- View ---------------------------------------------------------------------------

  const dialog = h('dialog', { class: 'drawer', 'aria-labelledby': 'drawer-title' });
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('cancel', (event) => {
    if (s.sending) event.preventDefault(); // Esc does not close in the middle of sending
  });
  document.body.append(dialog);
  let setupOpen = false;
  let diagOpen = false;
  let logNode = null;

  const fileInput = h('input', {
    type: 'file', accept: '.bin,application/octet-stream', class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true',
    onchange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      s.picked = file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
      s.confirmed = false;
      changed();
    },
  });

  function checkIcon(status) {
    return icon({ ok: 'check', warn: 'alert', bad: 'x', wait: 'dot3' }[status]);
  }

  function connCard() {
    const i = info();
    if (!i) {
      return h('div', { class: 'conn' },
        h('div', { class: 'conn-ic' }, icon('usb')),
        h('div', null, h('strong', null, t('Not connected')), h('span', null, webusbSupported ? t('Connect the remote with the USB cable.') : t('This browser cannot talk to USB devices. Use Chrome or Edge on a computer, or Chrome on Android.')),
          webusbSupported && (os === 'windows' || os === 'linux') && !s.connectedOnce
            ? h('span', { class: 'conn-first' }, os === 'windows' ? t('The first time on Windows, the remote needs a driver.') : t('The first time on Linux, a udev rule is needed.'), ' ',
                h('button', { type: 'button', class: 'text-btn', dataset: { action: 'open-setup' }, onclick: () => { setupOpen = true; changed(); } }, t('How to do it')))
            : null),
        h('div', { class: 'conn-actions' },
          h('button', { type: 'button', class: 'btn sm', dataset: { action: 'connect' }, disabled: s.busy || !webusbSupported, onclick: () => withBusy(() => webusb.connect()) }, t('Connect remote')),
          h('button', { type: 'button', class: 'text-btn', dataset: { action: 'connect-mock' }, disabled: s.busy, onclick: () => withBusy(() => mock.connect()) }, t('Use simulated device'))));
    }
    const vi = s.versionInfo;
    const detail = [vi?.model ?? i.model ?? i.productName, vi?.id ? t('id {id}', { id: vi.id }) : null, vi ? t('hardware {letter}', { letter: vi.hardwareRevisionLetter }) : null].filter(Boolean).join(' · ');
    return h('div', { class: 'conn' },
      h('div', { class: 'conn-ic' }, icon('usb')),
      h('div', null,
        h('strong', null, h('span', { class: `live-dot${i.simulated ? ' sim' : ''}`, 'aria-hidden': 'true' }), i.simulated ? t('Connected to simulated device') : t('Connected over USB')),
        h('span', null, detail)),
      h('button', { type: 'button', class: 'text-btn', dataset: { action: 'disconnect' }, disabled: s.sending, onclick: () => s.active?.disconnect() }, t('Disconnect')));
  }

  function setupHelp() {
    const section = (id, title, ...content) => h('details', { class: 'setup', open: (setupOpen && os === id) || null }, h('summary', null, title), content);
    return h('details', { class: 'diag', open: setupOpen || null, ontoggle: (event) => { setupOpen = event.target.open; } },
      h('summary', null, t('Setup'), ' ', h('small', null, t('if the remote cannot be found'))),
      htmlText('p', t('The page must be loaded over HTTPS or from <code>localhost</code>, and the browser must be Chrome or Edge (on Android: Chrome). Beyond that, it depends on the operating system:')),
      section('windows', 'Windows',
        h('p', null, t('Windows only lets the browser use devices that have the WinUSB driver. The remote does not ask for it itself, so it has to be given it once with the free program Zadig. It takes a few minutes and needs administrator rights.')),
        h('ol', null,
          htmlText('li', t('Download Zadig from <a href="https://zadig.akeo.ie" target="_blank" rel="noopener">zadig.akeo.ie</a>.')),
          h('li', null, t('Download the preset for your remote:'), ' ',
            h('a', { href: 'drivers/beo5-winusb.cfg', download: 'beo5-winusb.cfg', dataset: { action: 'preset-beo5' } }, 'Beo5'), ' · ',
            h('a', { href: 'drivers/beo6-winusb.cfg', download: 'beo6-winusb.cfg', dataset: { action: 'preset-beo6' } }, 'Beo6')),
          htmlText('li', t('Start Zadig and choose <em>Device → Load Preset Device</em>. Pick the downloaded file.')),
          htmlText('li', t('Check that <em>WinUSB</em> is shown to the right of the green arrow, and click <em>Install Driver</em>. Wait until Zadig reports that it is done.')),
          htmlText('li', t('Unplug the USB cable and plug it in again, reload this page, and click <em>Connect remote</em>.'))),
        h('p', { class: 'field-note' }, t('The preset only applies to the remote (USB id 0CD4:6124 for Beo5, 0CD4:7134 for Beo6), so you cannot change the driver of another device by mistake. It also works while the remote is not plugged in. A Beo6 keeps the same USB id when it restarts during a send, so there is nothing extra to do.')),
        h('details', { class: 'setup-alt' },
          h('summary', null, t('Without a preset')),
          h('ol', null,
            h('li', null, t('Plug in the remote with the USB cable, and make sure it is switched on.')),
            htmlText('li', t('Start Zadig and choose <em>Options → List All Devices</em>.')),
            htmlText('li', t('Select the remote in the list. Check that the <em>USB ID</em> field shows <code>0CD4</code> followed by <code>6124</code>, <code>6125</code>, <code>7134</code>, <code>7135</code> or <code>7136</code>.')),
            htmlText('li', t('Choose <em>WinUSB</em> as the driver in the field to the right of the green arrow.')),
            htmlText('li', t('Click <em>Install Driver</em> (or <em>Replace Driver</em>), and wait until Zadig reports that it is done.'))),
          h('p', { class: 'field-note warn' }, t('Make sure it is the remote that is selected in Zadig. If you replace the driver for another device (such as a keyboard or mouse), it stops working until the driver has been restored in Device Manager.'))),
        h('p', { class: 'field-note' }, t('Zadig replaces the driver that B&O\'s own Configuration Tool uses. The original program may not be able to find the remote afterwards. To go back, uninstall the device in Device Manager with the "remove the driver" box ticked, and install B&O\'s driver again.'))),
      section('linux', 'Linux',
        htmlText('p', t('By default, ordinary users do not have access to the device. Create the file <code>/etc/udev/rules.d/70-beo-remote.rules</code> with this line:')),
        h('pre', null, h('code', null, 'SUBSYSTEM=="usb", ATTR{idVendor}=="0cd4", MODE="0660", TAG+="uaccess"')),
        h('p', null, t('Reload the rules, then plug the remote in again:')),
        h('pre', null, h('code', null, 'sudo udevadm control --reload-rules\nsudo udevadm trigger'))),
      section('mac', 'macOS', h('p', null, t('No setup. Use Chrome or Edge; Safari does not have WebUSB.'))),
      section('chromeos', 'ChromeOS', h('p', null, t('No setup.'))),
      section('android', 'Android', h('p', null, t('No setup. Use Chrome, and connect the remote with a USB OTG cable or an adapter.'))),
      section('ios', t('iPhone and iPad'), h('p', null, t('Does not work. No browser on iOS/iPadOS has WebUSB.'))));
  }

  function diagnose() {
    const i = info();
    const rows = [];
    const row = (term, value) => rows.push(h('dt', null, term), h('dd', null, value));
    if (i) {
      row(t('Connection'), `${i.simulated ? t('Simulated device') : 'WebUSB'} · VID ${hex(i.vendorId, 4)} · PID ${hex(i.productId, 4)}`);
      row(t('Product'), [i.productName, i.manufacturerName, i.serialNumber].filter(Boolean).join(' · ') || t('(no text from the device)'));
      row(t('Model'), i.model ? (i.modelNote ? t('{model} ({note}), derived from the product ID', { model: i.model, note: i.modelNote }) : t('{model}, derived from the product ID', { model: i.model })) : t('Unknown product ID'));
      row(t('Endpoints'), i.endpoints.map((e) => `${e.direction.toUpperCase()} 0x${hex(e.address)} (${e.type || '–'}, ${e.missing ? '–' : `${e.packetSize} B`}${e.channel ? `, ${e.channel}` : ''})${e.ok ? '' : ` ${e.missing ? t('missing') : t('unexpected')}`}`).join(' · '));
      if (s.versionInfo) {
        const vi = s.versionInfo;
        row(t('Version info'), [
          t('Firmware: {firmware}', { firmware: vi.firmware }),
          t('Hardware revision: {letter} ({number})', { letter: vi.hardwareRevisionLetter, number: vi.hardwareRevision }),
          t('Requires configuration version: {version}', { version: vi.configVersion }),
          vi.hasConfiguration ? t('Has a valid configuration: yes') : t('Has a valid configuration: no'),
          t('Configuration date: {date}', { date: vi.configurationDate || t('(empty)') }),
        ].join(' · '));
      }
      row(t('Listening'), h('span', { class: 'diag-inline' }, CHANNEL_NAMES.map((channel) => {
        const listener = s.channelListeners[channel];
        const endpoint = i.endpoints.find((e) => e.address === CHANNELS[channel].in);
        return h('button', {
          type: 'button', class: 'btn sm', 'aria-pressed': String(Boolean(listener?.listening)), disabled: !endpoint?.ok || s.sending,
          onclick: () => {
            if (!listener) return;
            if (listener.listening) { listener.stop(); log('info', t('Listening on the {channel} channel stopped.', { channel })); } else { listener.start(); log('info', t('Listening on the {channel} channel …', { channel })); }
          },
        }, listener?.listening ? t('Stop {channel} ({n} packets)', { channel, n: s.packets[channel] }) : t('Listen on {channel}', { channel }));
      })));
      row(t('Service counters'), s.counters
        ? (s.counters.length ? h('span', null, s.counters.slice(0, 10).map((c) => `${c.label} ${formatCounterValue(c)}`).join(' · '), ' ', h('button', { type: 'button', class: 'text-btn', onclick: () => showCounters() }, t('Show all'))) : t('{n} bytes; the contents are not interpreted yet.', { n: s.countersRaw.length }))
        : h('button', { type: 'button', class: 'btn sm', disabled: s.busy, dataset: { action: 'counters' }, onclick: readCounters }, t('Get service counters')));
      row(t('Button state (command 0xA)'), h('span', null,
        h('small', { class: 'diag-note' }, t('Fetches the remote\'s table of channel number and hidden/shown per button (120,004 bytes) and offers it as a file. It is not the configuration: the table has no texts, menus or IR codes, and the configuration cannot be rebuilt from it.')),
        h('small', { class: 'diag-note' }, t("The command only reads, but B&O's own tool does not use it, and it has not been tried against a real remote. It is only sent to a Beo5 with firmware 1.45b, and only once version info has been read. Leave the cable in until the read has finished; if it stalls, unplug the cable and plug it in again.")),
        h('button', { type: 'button', class: 'btn sm', disabled: s.busy, onclick: readButtonState }, t('Read button state (untested)')),
        s.stateUrl ? [' ', h('a', { href: s.stateUrl, download: s.stateName, class: 'text-btn' }, t('Save the button state as a file'))] : null,
        s.stateText ? h('pre', { class: 'diag-pre' }, s.stateText) : null));
      row(t('Battery'), t('Cannot be read: the remote’s USB protocol has no command for battery level.'));
    } else {
      row(t('WebUSB'), webusbSupported ? t('WebUSB is available.') : (window.isSecureContext ? t('WebUSB is not available. Only the simulated device can be used.') : t('The page was not loaded over HTTPS or from localhost, so the browser turns WebUSB off.')));
    }
    logNode = h('div', { class: 'log-box', role: 'log', tabindex: '0', 'aria-label': t('Log') });
    fillLog();
    return h('details', { class: 'diag', open: diagOpen || null, ontoggle: (event) => { diagOpen = event.target.open; } },
      h('summary', null, t('Diagnostics'), ' ', h('small', null, t('for troubleshooting'))),
      h('dl', { class: 'diag-grid' }, rows),
      h('div', { class: 'diag-actions' },
        h('button', { type: 'button', class: 'btn sm', onclick: copyLog }, t('Copy log')),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { s.log = []; fillLog(); } }, t('Clear log'))),
      logNode);
  }

  function fillLog() {
    if (!logNode) return;
    logNode.replaceChildren(...s.log.slice(-300).map((entry) => h('div', { class: `log-entry ${entry.level}` }, entry.text)));
    logNode.scrollTop = logNode.scrollHeight;
  }
  function drawLogOnly() {
    fillLog();
  }

  async function copyLog() {
    try {
      await navigator.clipboard.writeText(s.log.map((e) => e.text).join('\n'));
      log('info', t('The log has been copied to the clipboard.'));
    } catch {
      log('warn', t('The log could not be copied. Select the text and copy it yourself.'));
    }
  }

  function showCounters() {
    const table = h('table', { class: 'counters' },
      h('thead', null, h('tr', null, h('th', null, t('Word')), h('th', null, t('Counter')), h('th', null, t('Value')))),
      h('tbody', null, s.counters.map((c) => h('tr', { title: c.field }, h('td', null, c.kind === 'time' ? `${c.word}–${c.word + 1}` : String(c.word)), h('td', null, c.label), h('td', null, formatCounterValue(c))))));
    const box = h('div', { class: 'counters-box' }, table);
    dialog.querySelector('.counters-box')?.remove();
    dialog.querySelector('.drawer-body').append(box);
    box.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    const scroll = dialog.querySelector('.drawer-body')?.scrollTop ?? 0;
    const { items, ready, candidate: c, model, vi } = checks();
    const design = store.design;
    const deviceName = vi?.model ?? model.name;
    const sizeText = c ? formatBytes(c.bytes.length) : '–';
    const counts = `${tn(design.zones.length, '{n} room', '{n} rooms')}, ${tn(design.zones.reduce((n, z) => n + z.sources.length, 0), '{n} source', '{n} sources')}`;
    const vi2 = s.versionInfo;
    const versions = h('dl', { class: 'versions' },
      vi2 ? h('div', null, h('dt', null, t('Firmware on {model}', { model: vi2.model })), h('dd', null, `${vi2.firmware}${vi2.mode === 'beolo' ? ` · ${t('loader running')}` : ''}`)) : null,
      vi2 ? h('div', null, h('dt', null, t('On the remote now')), h('dd', null, vi2.hasConfiguration ? t('A configuration from {date}', { date: vi2.configurationDate || t('unknown date') }) : t('No valid configuration'))) : null,
      h('div', null, h('dt', null, t('To be sent')), h('dd', null, s.picked ? `«${s.picked.name}» · ${formatBytes(s.picked.bytes.length)}` : `«${design.name}» · ${sizeText} · ${counts}`)));

    const confirm = h('label', { class: 'confirm' },
      h('input', { type: 'checkbox', id: 'confirm-send', checked: s.confirmed, disabled: !ready || s.sending, onchange: (event) => { s.confirmed = event.target.checked; draw(); } }),
      h('span', null, t('I understand that the current configuration on the remote is replaced and cannot be recovered.')));
    const sendButton = h('button', {
      type: 'button', class: 'btn-primary wide', id: 'do-send', dataset: { action: 'send' },
      disabled: !ready || !s.confirmed || s.sending || s.busy,
      onclick: send,
    }, icon('send'), c ? t('Send {size} to {model}', { size: sizeText, model: deviceName }) : t('Send to {model}', { model: deviceName }));

    const progress = s.progress
      ? h('div', { class: `progress ${s.progress.kind || ''}` },
          h('div', { class: 'bar' }, h('span', { style: { width: `${Math.round((s.progress.value ?? 0) * 100)}%` } })),
          h('p', { role: 'status' }, s.progress.text))
      : null;
    const reselect = s.reselect
      ? h('div', { class: 'reselect' },
          h('p', null, s.reselect.message),
          h('button', {
            type: 'button', class: 'btn-primary',
            onclick: async () => {
              const r = s.reselect;
              try {
                await s.active.connect();
                s.reselect = null;
                r.resolve();
              } catch (error) {
                log('error', error.message);
              }
              changed();
            },
          }, t('Choose the remote again')),
          h('button', { type: 'button', class: 'text-btn', onclick: () => { const r = s.reselect; s.reselect = null; r.reject(new Error(t('The user gave up choosing the remote again.'))); changed(); } }, t('Give up')))
      : null;

    dialog.replaceChildren(
      h('header', { class: 'dlg-head' },
        h('div', null, h('p', { class: 'micro' }, `${design.name} · ${sizeText}`), h('h2', { id: 'drawer-title' }, t('Send to {model}', { model: deviceName }))),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Close'), disabled: s.sending, onclick: close }, icon('x'))),
      h('div', { class: 'drawer-body' },
        !webusbSupported && !s.active ? h('p', { class: 'field-note warn' }, icon('alert'), h('span', null, t('This browser cannot talk to USB devices.'), ' ', t('WebUSB is available in Chrome and Edge on computers (Windows, macOS, Linux, ChromeOS) and in Chrome on Android. It is not available in Firefox, Safari or any browser on iPhone/iPad. You can still try the page with the simulated device.'))) : null,
        connCard(),
        s.message ? h('p', { class: `field-note ${s.message.kind === 'error' ? 'warn' : ''}`, role: 'alert' }, s.message.text) : null,
        versions,
        h('h3', { class: 'micro' }, t('Before sending')),
        h('ul', { class: 'checklist' }, items.map((item) => h('li', { class: item.status },
          checkIcon(item.status),
          h('span', null, item.text, item.action ? [' ', h('button', { type: 'button', class: 'text-btn', onclick: item.action.run }, item.action.text)] : null, item.note ? h('small', null, item.note) : null)))),
        confirm,
        sendButton,
        reselect,
        progress,
        h('p', { class: 'field-note' },
          s.picked ? null : h('button', { type: 'button', class: 'text-btn', disabled: s.sending, onclick: () => fileInput.click() }, t('Send a .bin file from the computer instead…')),
          ' ',
          t('The remote checks the file itself before saving anything and rejects a file it cannot use. Firmware cannot be sent from here.')),
        diagnose(),
        setupHelp(),
        fileInput),
    );
    const body = dialog.querySelector('.drawer-body');
    if (body) body.scrollTop = scroll;
  }

  function open() {
    draw();
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-action="connect"], #confirm-send:not(:disabled), [data-action="disconnect"]')?.focus();
  }

  function close() {
    if (s.sending) return;
    if (dialog.open) dialog.close();
  }

  // The build status and the design change the checklist.
  store.subscribe(() => { if (dialog.open) draw(); });

  // Development shortcut: ?mock connects to the simulated device right away (?mock=beo6: a simulated Beo6).
  if (mockParam !== null) {
    withBusy(() => mock.connect());
  } else if (webusb) {
    // A remote that was approved earlier and is plugged in is opened without asking again. Nothing is sent to it.
    withBusy(() => webusb.connectKnown());
  }

  return {
    open,
    close,
    refresh: () => { if (dialog.open) draw(); },
    onChange: (listener) => listeners.add(listener),
    get status() {
      const i = info();
      return { connected: Boolean(i), simulated: Boolean(i?.simulated), model: s.versionInfo?.model ?? i?.model ?? null, firmware: s.versionInfo?.firmware ?? null, busy: s.busy || s.sending };
    },
    /** Download the built configuration file (under File). */
    downloadBuild(result) {
      download(new Blob([result.bytes], { type: 'application/octet-stream' }), `${fileSafe(result.name, t('configuration'))}.bin`);
    },
  };
}
