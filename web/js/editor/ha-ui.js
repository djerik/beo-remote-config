// Home Assistant in the editor. Everything sits behind one toolbar button:
//
//   HA buttons    buttons and keys that fire an event in Home Assistant
//                 through an IR receiver running ESPHome; the YAML is generated here.
//   Test codes    an optional connection to the user's Home Assistant, so a
//                 code can be sent through an IR blaster before the remote
//                 is programmed.
//
// At the code lists, "Trigger in Home Assistant…" is only shown once the user has
// switched it on (or the design already has HA buttons), and "Test" only while
// connected. So without Home Assistant, only the toolbar button is visible.
//
// SAFETY: Nothing here talks to the remote.

import { isMixedContent } from '../ha/ws-client.js';
import { t, tn } from '../i18n.js';
import { blasterNotes } from '../ha/blaster.js';
import { isSendable } from '../ha/broadlink.js';
import { describeAction, setTriggerAction, triggerAction } from '../ha/actions.js';
import { DEFAULT_ALIAS, DEFAULT_AUTOMATION_ID, buildAutomation, managedAutomationYaml, normaliseAutomationId } from '../ha/automation.js';
import { DEFAULT_EVENT, DEFAULT_RX_PIN, DEFAULT_TX_PIN, ESPHOME_VERSIONS, SEND_RAW_ACTION, normaliseEventName, normalisePin, receiverYaml, transmitterYaml } from '../ha/esphome-yaml.js';
import { HA_CAPACITY, allocateTrigger, cleanName, esphomeNec, fixDuplicates, listTriggers, nextFreeSlot, placeText, renameTrigger, slotText } from '../ha/triggers.js';
import { extendCodeLists } from './codes.js';
import { confirmDialog, download, field, fileSafe, h, openDialog, select } from './dom.js';
import { actionPicker } from './ha-action-ui.js';
import { connect, connectSaved, currentBlaster, disconnect, forget, ha, onHaChange, prefs, publish, sendCode, setBlaster, setPrefs } from './ha-connection.js';
import { openRoomGuide } from './ha-room.js';

const AREAS_LIST_ID = 'ha-area-names';

const versionOf = () => ESPHOME_VERSIONS.find((v) => v.id === prefs.version) ?? ESPHOME_VERSIONS[0];
const yamlOptions = () => ({ version: prefs.version, pin: prefs.rxPin || DEFAULT_RX_PIN, event: prefs.event || DEFAULT_EVENT, dump: prefs.dump, inverted: prefs.inverted });

/** Should "Trigger in Home Assistant…" be shown at the code lists? */
function triggersEnabled(store) {
  return prefs.enabled || listTriggers(store.design).length > 0;
}

// --- Short message at the bottom of the page ----------------------------------

let toastNode = null;
let toastTimer = null;
function toast(text, kind = 'info') {
  if (!toastNode) {
    toastNode = h('div', { class: 'ha-toast', role: 'status', hidden: true });
    document.body.append(toastNode);
  }
  // An open <dialog> sits above the rest of the page; the message must go inside it to be seen.
  const host = document.querySelector('dialog[open]') ?? document.body;
  if (toastNode.parentNode !== host) host.append(toastNode);
  toastNode.className = `ha-toast ${kind === 'error' ? 'banner-error' : 'banner-info'}`;
  toastNode.textContent = text;
  toastNode.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastNode.hidden = true;
  }, kind === 'error' ? 12000 : 5000);
}

async function copyText(text) {
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    // The clipboard needs a secure context, focus and permission; try the older route.
    const host = document.querySelector('dialog[open]') ?? document.body;
    const area = h('textarea', { value: text, readOnly: true, class: 'visually-hidden', 'aria-hidden': 'true', tabIndex: -1 });
    host.append(area);
    area.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
  }
  if (copied) toast(t('Copied to the clipboard.'));
  else toast(t('The browser did not allow copying. Select the text and copy it yourself.'), 'error');
}

// --- New HA button ---------------------------------------------------------------

/**
 * Ask for a name and add a new HA button to a code list.
 * @param {import('./store.js').Store} store
 * @param {(design: object) => object[]} write  the code list, created if missing
 * @param {string} suggestion
 */
/** Find an on-screen button in a design by its id, also in submenus. */
function buttonById(design, id) {
  if (!id) return null;
  for (const zone of design.zones) {
    for (const source of zone.sources) {
      for (const button of source.buttons ?? []) {
        if (button.id === id) return button;
        const child = (button.children ?? []).find((c) => c.id === id);
        if (child) return child;
      }
    }
  }
  return null;
}

/**
 * @param {string|null} [buttonId]  the on-screen button the HA button goes on (so its icon can be set); null for keys and wheel
 */
function openTriggerDialog(store, write, suggestion, buttonId = null) {
  let slot;
  try {
    slot = nextFreeSlot(store.design);
  } catch (error) {
    toast(error.message, 'error');
    return;
  }
  const nec = esphomeNec(slot, versionOf().bitOrder);
  const dlg = openDialog({ title: t('Trigger in Home Assistant') });
  const name = h('input', { type: 'text', maxLength: 60, value: cleanName(suggestion), placeholder: t('e.g. Living room lights'), dataset: { role: 'ha-trigger-name' } });
  const status = h('p', { class: 'status-line', role: 'alert' });
  const picker = actionPicker({ nameInput: name, buttonId });
  let adding = false;
  const add = async () => {
    if (adding) return;
    const clean = cleanName(name.value);
    if (!clean) {
      status.textContent = t('Give the HA button a name.');
      status.className = 'status-line error';
      name.focus();
      return;
    }
    let chosen;
    try {
      chosen = picker.result();
    } catch (error) {
      status.textContent = error.message;
      status.className = 'status-line error';
      return;
    }
    const entity = picker.entity();
    // The icon is fetched and drawn first, so button and icon arrive in one step that can be undone together.
    let asset = null;
    let iconProblem = '';
    if (picker.wantsIcon()) {
      adding = true;
      status.textContent = t('Fetching the icon …');
      status.className = 'status-line';
      try {
        const { iconAssetFromName } = await import('./images.js');
        asset = await iconAssetFromName(entity.icon);
      } catch (error) {
        iconProblem = t('The icon {icon} could not be fetched ({error}); the button was created without an icon.', { icon: entity.icon, error: error.message });
      } finally {
        adding = false;
      }
    }
    try {
      store.update((design) => {
        // The entity and action the button is meant for are stored with the code.
        const code = allocateTrigger(design, clean, { entity: chosen.entity, action: chosen.action });
        write(design).push(code);
        const target = asset ? buttonById(design, buttonId) : null;
        if (target) {
          design.images[asset.id] = asset;
          target.imageId = asset.id;
          target.imagePosition = 'left';
        }
      });
    } catch (error) {
      status.textContent = error.message;
      status.className = 'status-line error';
      return;
    }
    if (!prefs.enabled) setPrefs({ enabled: true });
    dlg.close();
    const done = chosen.action
      ? t('The HA button "{name}" has been added ({action}). Update the automation "Beo5 buttons" under Home Assistant in the toolbar.', { name: clean, action: describeAction(chosen.action) })
      : t('The HA button "{name}" has been added. The YAML for the receiver is under Home Assistant in the toolbar.', { name: clean });
    toast(iconProblem ? `${done} ${iconProblem}` : done, iconProblem ? 'error' : 'info');
  };
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  });
  dlg.body.append(
    h('p', null, t('The remote sends a code that no device uses. An IR receiver running ESPHome recognises it and fires an event in Home Assistant. Choose what Home Assistant should then do; the tool writes the automation.')),
    picker.node,
    field(t('Name in Home Assistant'), name),
    h('p', { class: 'hint' }, t('The code will be NEC at 38 kHz, {code} (in ESPHome: address {address}, command {command}). It is chosen automatically and used in only one place in the design.', { code: slotText(slot), address: nec.addressText, command: nec.commandText })),
    status,
  );
  dlg.footer.append(h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), h('button', { type: 'button', class: 'primary', dataset: { action: 'ha-trigger-add' }, onclick: add }, t('Add HA button')));
  name.focus();
  name.select();
}

// --- Code list extensions ----------------------------------------------------------

function registerCodeListExtensions() {
  extendCodeLists({
    head: ({ store, key, write }) => {
      if (!triggersEnabled(store)) return null;
      return h(
        'button',
        {
          type: 'button',
          class: 'small',
          dataset: { action: 'ha-trigger' },
          title: t('Let this event trigger something in Home Assistant through an IR receiver'),
          onclick: () => openTriggerDialog(
            store,
            write,
            key.startsWith('button-') ? store.button?.label ?? '' : '',
            key.startsWith('button-') ? store.button?.id ?? null : null,
          ),
        },
        t('Trigger in Home Assistant…'),
      );
    },
    item: ({ code, info }) => {
      if (ha.status !== 'on' || !isSendable(code)) return null;
      const button = h(
        'button',
        {
          type: 'button',
          class: 'small',
          dataset: { action: 'ha-test' },
          title: t('Test through Home Assistant'),
          'aria-label': t('Test {name} through Home Assistant', { name: info.title }),
          onclick: async () => {
            button.disabled = true;
            try {
              const blaster = await sendCode(code);
              const notes = blasterNotes(blaster, code);
              toast([t('"{name}" was sent through {blaster}.', { name: info.title, blaster: blaster.label }), ...notes].join(' '));
            } catch (error) {
              toast(t('The code could not be sent: {error}', { error: error.message }), 'error');
            } finally {
              button.disabled = false;
            }
          },
        },
        t('Test'),
      );
      return button;
    },
  });
}

// --- The "Home Assistant" dialog -----------------------------------------------------

function yamlBlock({ title, text, filename, role }) {
  const area = h('textarea', { class: 'mono ha-yaml', readOnly: true, spellcheck: false, rows: Math.min(22, Math.max(6, text.split('\n').length)), value: text, 'aria-label': title, dataset: { role } });
  return h(
    'div',
    { class: 'ha-yaml-block' },
    h(
      'div',
      { class: 'card-heading-row' },
      h('h4', null, title),
      h(
        'div',
        { class: 'button-row compact' },
        h('button', { type: 'button', class: 'small', dataset: { action: `${role}-copy` }, onclick: () => copyText(text) }, t('Copy')),
        filename ? h('button', { type: 'button', class: 'small', dataset: { action: `${role}-download` }, onclick: () => download(new Blob([text], { type: 'text/yaml' }), filename) }, t('Download as file')) : null,
      ),
    ),
    area,
  );
}

function versionField(redrawKey) {
  return field(
    t('ESPHome version'),
    select(ESPHOME_VERSIONS.map((v) => ({ value: v.id, label: v.label })), prefs.version, { dataset: { fk: redrawKey }, onchange: (event) => setPrefs({ version: event.target.value }) }),
  );
}

function triggersPanel(store, state) {
  const design = store.design;
  const triggers = listTriggers(design);
  const duplicates = triggers.filter((entry) => entry.duplicate).length;
  const options = yamlOptions();
  const version = versionOf();
  const selected = store.button;

  const rows = triggers.map((entry, row) => {
    const nec = esphomeNec(entry.slot, version.bitOrder);
    return h(
      'tr',
      { class: entry.duplicate ? 'ha-duplicate' : '' },
      h(
        'td',
        null,
        h('input', {
          type: 'text',
          value: entry.name,
          maxLength: 60,
          'aria-label': t('Name of the HA button {name}', { name: entry.name }),
          dataset: { fk: `ha-name-${row}` },
          onchange: (event) => {
            const clean = cleanName(event.target.value);
            if (!clean) {
              event.target.value = entry.name;
              return;
            }
            store.update((d) => {
              // Same name for every occurrence of the code (duplicates follow along).
              for (const other of listTriggers(d)) if (other.slot === entry.slot) renameTrigger(other.code, clean);
            });
          },
        }),
      ),
      h('td', { class: 'wrap' }, `${entry.place.zone?.name ?? ''}${entry.place.source ? ` / ${entry.place.source.name}` : ''}: ${placeText(entry.place)}`),
      h('td', null, h('code', null, slotText(entry.slot)), h('div', { class: 'hint' }, `${nec.addressText} / ${nec.commandText}`), entry.duplicate ? h('span', { class: 'badge badge-warn' }, t('duplicate')) : null),
      h(
        'td',
        { class: 'wrap', dataset: { role: 'ha-trigger-action' } },
        triggerAction(entry.code) ? h('code', null, describeAction(triggerAction(entry.code))) : h('span', { class: 'hint' }, t('no action')),
        ' ',
        h('button', { type: 'button', class: 'small', dataset: { action: 'ha-edit-action', fk: `ha-action-${row}` }, 'aria-label': t('Choose action for {name}', { name: entry.name }), onclick: () => openActionDialog(store, entry) }, t('Action…')),
      ),
      h(
        'td',
        { class: 'actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'small danger',
            'aria-label': t('Remove the HA button {name}', { name: entry.name }),
            onclick: () =>
              store.update((d) => {
                const live = listTriggers(d)[row];
                if (live && live.slot === entry.slot) live.place.list.splice(live.index, 1);
              }),
          },
          t('Remove'),
        ),
      ),
    );
  });

  const listen = ha.status === 'on'
    ? h(
        'div',
        { class: 'ha-listen' },
        h(
          'div',
          { class: 'card-heading-row' },
          h('h4', null, t('Events received in Home Assistant')),
          h('button', { type: 'button', class: 'small', dataset: { action: 'ha-listen' }, onclick: () => state.toggleListen(normaliseEventName(options.event)) }, state.listening ? t('Stop') : t('Listen for {event}', { event: normaliseEventName(options.event) })),
        ),
        state.listening && state.events.length === 0 ? h('p', { class: 'hint' }, t('Listening. Press an HA button on the remote while it points at the receiver.')) : null,
        state.events.length ? h('ul', { class: 'ha-events' }, state.events.map((event) => h('li', null, h('span', { class: 'muted' }, `${event.time} `), event.text))) : null,
      )
    : null;

  return h(
    'div',
    { dataset: { role: 'ha-triggers' } },
    h('p', null, t('The Beo5 can only send infrared. An HA button is a button or key that sends a code no device uses. An IR receiver on an ESP board running ESPHome recognises the code and raises an event in Home Assistant.')),
    h(
      'div',
      { class: 'banner banner-warn' },
      h('strong', null, `${t('Requirements:')} `),
      t('a 38 kHz IR receiver module (e.g. TSOP38238 or VS1838B) on an ESP32 or ESP8266 board running ESPHome, placed in line of sight of the remote. '),
      h('strong', null, `${t('Not tested:')} `),
      t('The configuration format suggests that the Beo5 can send other manufacturers\' codes at 38 kHz, but this has not been measured on a real remote, and the YAML has not been compiled with ESPHome here. Try one button before you make many.'),
    ),
    h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', checked: triggersEnabled(store), disabled: triggers.length > 0, dataset: { fk: 'ha-enabled', role: 'ha-enabled' }, onchange: (event) => setPrefs({ enabled: event.target.checked }) }),
      ` ${t('Show "Trigger in Home Assistant…" at the code lists for buttons, keys and the wheel')}`,
    ),
    h(
      'p',
      null,
      h(
        'button',
        {
          type: 'button',
          class: 'primary',
          disabled: !selected,
          dataset: { action: 'ha-add-selected', fk: 'ha-add-selected' },
          onclick: () => {
            const ids = { zoneId: store.ui.zoneId, sourceId: store.ui.sourceId, buttonId: selected.id };
            openTriggerDialog(
              store,
              (d) => {
                const source = d.zones.find((z) => z.id === ids.zoneId)?.sources.find((s) => s.id === ids.sourceId);
                const all = (source?.buttons ?? []).flatMap((b) => [b, ...(b.children ?? [])]);
                const target = all.find((b) => b.id === ids.buttonId);
                if (!target) throw new Error(t('The button no longer exists.'));
                return (target.events.short ??= []);
              },
              selected.label,
              ids.buttonId,
            );
          },
        },
        selected ? t('New HA button on the selected button "{name}" (short press)…', { name: selected.label || t('(no text)') }) : t('New HA button on the selected button…'),
      ),
      selected ? null : h('span', { class: 'hint' }, ` ${t('First select a button in the grid, or use "Trigger in Home Assistant…" at a code list.')}`),
    ),
    h('h3', null, t('HA buttons in the design ({n} of {max})', { n: new Set(triggers.map((x) => x.slot)).size, max: HA_CAPACITY })),
    triggers.length === 0
      ? h('p', { class: 'hint' }, t('None yet.'))
      : h('div', { class: 'ha-table-wrap' }, h('table', { class: 'ha-table' }, h('thead', null, h('tr', null, h('th', null, t('Name')), h('th', null, t('Located on')), h('th', null, t('Code')), h('th', null, t('In Home Assistant')), h('th', null, ''))), h('tbody', null, rows))),
    duplicates
      ? h(
          'div',
          { class: 'banner banner-error banner-row', role: 'alert' },
          h('span', null, tn(duplicates, '{n} code appears in more than one place (e.g. after "Duplicate"). Home Assistant cannot tell them apart, and the YAML only uses the first place.', '{n} codes appear in more than one place (e.g. after "Duplicate"). Home Assistant cannot tell them apart, and the YAML only uses the first place.')),
          h('button', { type: 'button', class: 'small', dataset: { action: 'ha-fix-duplicates' }, onclick: () => store.update((d) => void fixDuplicates(d)) }, t('Give the duplicates new codes')),
        )
      : null,
    h('h3', null, t('ESPHome')),
    h(
      'div',
      { class: 'form-grid' },
      versionField('ha-version'),
      field(t('Receiver pin'), h('input', { type: 'text', value: prefs.rxPin, placeholder: DEFAULT_RX_PIN, maxLength: 10, dataset: { fk: 'ha-rx-pin' }, onchange: (event) => setPrefs({ rxPin: event.target.value.trim() }) })),
      field(t('Event name'), h('input', { type: 'text', value: prefs.event, placeholder: DEFAULT_EVENT, maxLength: 60, dataset: { fk: 'ha-event' }, onchange: (event) => setPrefs({ event: event.target.value.trim() }) })),
    ),
    h(
      'p',
      null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs.inverted, dataset: { fk: 'ha-inverted' }, onchange: (event) => setPrefs({ inverted: event.target.checked }) }), ` ${t('The receiver is active low (the norm for IR receiver modules)')}`),
      ' ',
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs.dump, dataset: { fk: 'ha-dump' }, onchange: (event) => setPrefs({ dump: event.target.checked }) }), ` ${t('Write received codes to the ESPHome log')}`),
    ),
    h(
      'p',
      { class: 'hint' },
      version.bitOrder === 'msb'
        ? t('ESPHome older than 2021.12 writes the NEC numbers with the bits in reverse order; the numbers below are reversed accordingly.')
        : t('From ESPHome 2021.12, NEC is written as two 16-bit numbers with the least significant bit first; older versions write the bits in reverse order. Choose the version above if yours is older.'),
      ' ',
      t('The event name must start with "esphome."; the tool takes care of that.'),
    ),
    yamlBlock({ title: t('For the ESP device\'s configuration'), text: receiverYaml(design, options), filename: `${fileSafe(design.name)}-beo5-esphome.yaml`, role: 'ha-rx-yaml' }),
    automationSection(store, state),
    listen,
  );
}

/** What the connection needs, given the address the tool was loaded from. */
function requirementsBox() {
  const https = location.protocol === 'https:';
  return h('div', { class: 'requirements', dataset: { role: 'ha-requirements' } },
    h('strong', null, t('What it takes')),
    h('ul', null,
      h('li', null, https
        ? t('An https address for Home Assistant, for example your Nabu Casa address (https://…ui.nabu.casa) or your own with a valid certificate. The tool was loaded over HTTPS, so the browser does not allow a connection to an http:// address such as http://homeassistant.local:8123.')
        : t('The tool is running from {origin}, so both http:// and https:// addresses for Home Assistant work.', { origin: location.origin })),
      h('li', null, t('A long-lived access token from a user who is an administrator, if the tool is to write the automation itself.')),
      h('li', null, t('To write the automation directly: this page’s address ({origin}) under "CORS allowed origins" in Home Assistant (Settings → System → Network → HTTP server; older versions: http: cors_allowed_origins: in configuration.yaml).', { origin: location.origin }))),
    h('p', { class: 'hint' }, t('If you cannot meet these, everything the tool makes for Home Assistant can also be copied as YAML and pasted into Home Assistant. That always works.')));
}

function connectionPanel(store, state) {
  const on = ha.status === 'on';
  const busy = ha.status === 'connecting';
  const url = h('input', { type: 'url', value: state.url ?? ha.url, placeholder: 'http://homeassistant.local:8123', autocomplete: 'off', spellcheck: false, disabled: on || busy, dataset: { fk: 'ha-url', role: 'ha-url' }, oninput: (event) => void (state.url = event.target.value) });
  const token = h('input', { type: 'password', value: state.token ?? ha.token, autocomplete: 'off', spellcheck: false, disabled: on || busy, dataset: { fk: 'ha-token', role: 'ha-token' }, oninput: (event) => void (state.token = event.target.value) });
  const remember = h('input', { type: 'checkbox', checked: state.remember, disabled: on || busy, dataset: { fk: 'ha-remember' }, onchange: (event) => void (state.remember = event.target.checked) });
  const go = () => connect({ url: url.value, token: token.value, remember: remember.checked });
  // Warn while typing if the address cannot be used from an HTTPS page.
  const mixedNote = h('p', { class: 'field-note warn', hidden: true, role: 'status' });
  const checkMixed = () => {
    let mixed = false;
    try { mixed = Boolean(url.value.trim()) && isMixedContent(url.value.trim(), location.protocol); } catch { mixed = false; }
    mixedNote.hidden = !mixed;
    mixedNote.textContent = mixed ? t('An http:// address does not work from this page because it was loaded over HTTPS. Use Home Assistant’s https address, for example your Nabu Casa address.') : '';
  };
  url.addEventListener('input', checkMixed);
  checkMixed();
  for (const input of [url, token]) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        go();
      }
    });
  }

  const blaster = currentBlaster();
  const zoneNames = new Set(store.design.zones.map((z) => (z.name || '').trim().toLowerCase()));

  return h(
    'div',
    { dataset: { role: 'ha-connection' } },
    h('p', null, t('With a connection to your own Home Assistant, a code can be sent through an IR blaster so you can see whether the device reacts before the remote is programmed. It is optional; the rest of the tool works without it.')),
    requirementsBox(),
    h(
      'div',
      { class: 'form-grid' },
      field(t('Home Assistant address'), url),
      field(t('Long-lived access token'), token),
    ),
    mixedNote,
    h('p', { class: 'hint' }, t('Create the token in Home Assistant under your profile → Security → Long-lived access tokens. It gives full access to your Home Assistant. It is only sent to the address above and only stored in this browser if you ask for it; it is not included in the design file.')),
    h('p', null, h('label', { class: 'check' }, remember, ` ${t('Remember address and token in this browser')}`)),
    h(
      'div',
      { class: 'button-row' },
      on
        ? h('button', { type: 'button', dataset: { action: 'ha-disconnect', fk: 'ha-disconnect' }, onclick: () => disconnect() }, t('Disconnect'))
        : h('button', { type: 'button', class: 'primary', disabled: busy, dataset: { action: 'ha-connect', fk: 'ha-connect' }, onclick: go }, busy ? t('Connecting…') : t('Connect')),
      ha.saved || ha.url || ha.token
        ? h(
            'button',
            {
              type: 'button',
              dataset: { action: 'ha-forget', fk: 'ha-forget' },
              onclick: () => {
                state.url = '';
                state.token = '';
                forget();
              },
            },
            t('Forget the connection'),
          )
        : null,
    ),
    on ? h('p', { class: 'banner banner-info', role: 'status', dataset: { role: 'ha-status' } }, ha.version ? t('Connected to Home Assistant {version}.', { version: ha.version }) : t('Connected to Home Assistant.'), ha.error ? ` ${ha.error}` : '') : null,
    ha.status === 'error' ? h('p', { class: 'banner banner-error', role: 'alert', dataset: { role: 'ha-status' } }, ha.error) : null,
    ha.saved && !on ? h('p', { class: 'hint' }, t('Address and token are stored in this browser.')) : null,

    on
      ? [
          h('h3', null, t('IR blaster')),
          ha.blasters.length
            ? field(
                t('Send codes through'),
                select([{ value: '', label: t('(choose)') }, ...ha.blasters.map((b) => ({ value: b.id, label: b.available ? b.label : t('{name} (unavailable)', { name: b.label }) }))], ha.blasterId, { dataset: { fk: 'ha-blaster', role: 'ha-blaster' }, onchange: (event) => setBlaster(event.target.value) }),
              )
            : h('p', { class: 'banner banner-warn', dataset: { role: 'ha-no-blaster' } }, t('No IR blaster was found: neither a remote entity from Broadlink nor an ESPHome device with the action {action}. YAML for an ESPHome transmitter is below.', { action: SEND_RAW_ACTION })),
          blaster
            ? h(
                'p',
                { class: 'hint' },
                blaster.kind === 'esphome'
                  ? t('The code is sent as timings in microseconds with its own carrier frequency.')
                  : t('The code is converted to a Broadlink packet ("b64:…") and sent with remote.send_command. Broadlink always transmits at its own carrier frequency (around 38 kHz).'),
                ' ',
                t('Each IR code in the editor now has a "Test" button. B&O\'s own commands (455 kHz) cannot be sent this way.'),
              )
            : null,
          ha.areaList.length
            ? h(
                'div',
                { dataset: { role: 'ha-areas' } },
                h('h3', null, t('Areas in Home Assistant')),
                h('p', { class: 'hint' }, t('Create a zone from an area: choose lights, switches, covers, scenes, scripts and media players, and get an on-screen button for each. Area names are also suggested when you type in a zone\'s name field.')),
                h(
                  'div',
                  { class: 'button-row compact' },
                  ha.areaList.map((area) =>
                    h(
                      'button',
                      { type: 'button', class: 'small', dataset: { action: 'ha-area', areaId: area.id }, onclick: () => openRoom(store, { areaId: area.id }) },
                      zoneNames.has(area.name.toLowerCase()) ? area.name : `+ ${area.name}`,
                    ),
                  ),
                ),
              )
            : null,
        ]
      : null,

    h(
      'details',
      { class: 'ha-details', open: state.txOpen, ontoggle: (event) => void (state.txOpen = event.target.open) },
      h('summary', null, t('ESPHome device as IR blaster (YAML)')),
      h('p', { class: 'hint' }, t('An ESP device with an IR LED can send the codes. This configuration gives Home Assistant the action esphome.<device name>_{action}, which the tool finds by itself the next time you connect. The YAML has not been compiled with ESPHome here.', { action: SEND_RAW_ACTION })),
      h('div', { class: 'form-grid' }, versionField('ha-tx-version'), field(t('Transmitter pin'), h('input', { type: 'text', value: prefs.txPin, placeholder: DEFAULT_TX_PIN, maxLength: 10, dataset: { fk: 'ha-tx-pin' }, onchange: (event) => setPrefs({ txPin: event.target.value.trim() }) }))),
      yamlBlock({ title: t('For the ESP device\'s configuration'), text: transmitterYaml({ version: prefs.version, pin: normalisePin(prefs.txPin, DEFAULT_TX_PIN) }), filename: 'beo5-ir-sender-esphome.yaml', role: 'ha-tx-yaml' }),
    ),
  );
}

// --- Action for an existing HA button ----------------------------------------------

function openActionDialog(store, entry) {
  const dlg = openDialog({ title: t('What should "{name}" do in Home Assistant?', { name: entry.name }) });
  const buttonId = entry.place.kind === 'button' ? entry.place.button?.id ?? null : null;
  const picker = actionPicker({ buttonId, initial: entry.code.origin?.ha ?? {} });
  const status = h('p', { class: 'status-line', role: 'alert' });
  let saving = false;
  const save = async () => {
    if (saving) return;
    let chosen;
    try {
      chosen = picker.result();
    } catch (error) {
      status.textContent = error.message;
      status.className = 'status-line error';
      return;
    }
    let asset = null;
    let iconProblem = '';
    if (picker.wantsIcon()) {
      saving = true;
      status.textContent = t('Fetching the icon …');
      status.className = 'status-line';
      try {
        const { iconAssetFromName } = await import('./images.js');
        asset = await iconAssetFromName(picker.entity().icon);
      } catch (error) {
        iconProblem = t('The icon {icon} could not be fetched ({error}); the button was created without an icon.', { icon: picker.entity().icon, error: error.message });
      } finally {
        saving = false;
      }
    }
    store.update((design) => {
      // Every occurrence of the code (duplicates) gets the same action.
      for (const other of listTriggers(design)) if (other.slot === entry.slot) setTriggerAction(other.code, { action: chosen.action, entity: chosen.entity });
      const target = asset ? buttonById(design, buttonId) : null;
      if (target) {
        design.images[asset.id] = asset;
        target.imageId = asset.id;
        target.imagePosition = 'left';
      }
    });
    dlg.close();
    if (iconProblem) toast(iconProblem, 'error');
  };
  dlg.body.append(
    h('p', { class: 'hint' }, t('Code {code}, {place}.', { code: slotText(entry.slot), place: placeText(entry.place) })),
    picker.node,
    status,
  );
  dlg.footer.append(h('button', { type: 'button', onclick: () => dlg.close() }, t('Cancel')), h('button', { type: 'button', class: 'primary', dataset: { action: 'ha-action-save' }, onclick: save }, t('Save action')));
}

// --- The "Beo5 buttons" automation -------------------------------------------------

const automationOptions = () => ({
  id: prefs.automationId || DEFAULT_AUTOMATION_ID,
  alias: prefs.automationAlias || DEFAULT_ALIAS,
  event: prefs.event || DEFAULT_EVENT,
  deviceId: prefs.receiverDeviceId || '',
});

const STEP_TEXT = {
  admin: () => t('Checking the user\'s permissions …'),
  read: () => t('Reading the existing automation …'),
  write: () => t('Saving …'),
  reload: () => t('Waiting for Home Assistant to reload the automation …'),
  verify: () => t('Reading back …'),
};

function confirmForeign(existing) {
  return confirmDialog({
    title: t('Replace the automation?'),
    message: t('Home Assistant already has an automation with ID "{id}" ("{alias}") that was not written by this tool. Replace it with "Beo5 buttons"? Other automations are not touched.', { id: existing.id ?? automationOptions().id, alias: existing.alias ?? '' }),
    okLabel: t('Replace'),
  });
}

/**
 * Send the automation and report the state back through onState.
 * @param {(state: {busy:boolean, text:string, kind:'info'|'ok'|'error'}) => void} onState
 */
async function sendAutomation(store, onState) {
  const { config, entries } = buildAutomation(store.design, automationOptions());
  if (entries.length === 0) {
    onState({ busy: false, kind: 'error', text: t('No HA buttons have an action yet; there is nothing to send.') });
    return false;
  }
  onState({ busy: true, kind: 'info', text: STEP_TEXT.admin() });
  try {
    const result = await publish(config, confirmForeign, (step) => onState({ busy: true, kind: 'info', text: STEP_TEXT[step]?.() ?? step }));
    const text = t('The automation "{alias}" has been saved in Home Assistant as {entity} and read back with {n} buttons.', { alias: config.alias, entity: result.entityId, n: entries.length })
      + (result.replaced === 'foreign' ? ` ${t('The previous automation with the same ID has been replaced.')}` : '')
      + (result.identical ? '' : ` ${t('Warning: what Home Assistant loaded is not exactly what was sent. Open the automation in Home Assistant and check it.')}`);
    onState({ busy: false, kind: result.identical ? 'ok' : 'error', text });
    return true;
  } catch (error) {
    // The CORS, administrator and route errors mention copying the YAML themselves.
    const fallback = ['cancelled', 'cors', 'not-admin', 'no-route'].includes(error?.kind) ? '' : ` ${t('You can still copy the YAML and paste it into Home Assistant yourself.')}`;
    onState({ busy: false, kind: error?.kind === 'cancelled' ? 'info' : 'error', text: `${error.message}${fallback}` });
    return false;
  }
}

function automationSection(store, state) {
  const options = automationOptions();
  const { entries, skipped } = buildAutomation(store.design, options);
  const on = ha.status === 'on';
  const publishState = state.publish;
  const receiver = on && ha.receivers.length
    ? field(
        t('Only events from'),
        select([{ value: '', label: t('(all ESPHome devices)') }, ...ha.receivers.map((r) => ({ value: r.id, label: r.name }))], prefs.receiverDeviceId, { dataset: { fk: 'ha-receiver', role: 'ha-receiver' }, onchange: (event) => setPrefs({ receiverDeviceId: event.target.value }) }),
      )
    : null;
  return h(
    'div',
    { class: 'ha-automation', dataset: { role: 'ha-automation' } },
    h('h3', null, t('Automation in Home Assistant')),
    h('p', null, t('The tool writes one automation that reacts to all HA buttons that have an action: one branch per button, selected by the button\'s code. Other automations are not touched.')),
    h(
      'div',
      { class: 'form-grid' },
      field(t('Name (alias)'), h('input', { type: 'text', value: prefs.automationAlias, placeholder: DEFAULT_ALIAS, maxLength: 80, dataset: { fk: 'ha-alias' }, onchange: (event) => setPrefs({ automationAlias: event.target.value.trim() }) })),
      field(t('ID'), h('input', { type: 'text', value: prefs.automationId, placeholder: DEFAULT_AUTOMATION_ID, maxLength: 64, spellcheck: false, dataset: { fk: 'ha-automation-id' }, onchange: (event) => setPrefs({ automationId: event.target.value.trim() ? normaliseAutomationId(event.target.value) : '' }) })),
      receiver,
    ),
    !on && prefs.receiverDeviceId ? h('p', { class: 'hint' }, t('Only events from the ESPHome device {id} (chosen while connected).', { id: prefs.receiverDeviceId })) : null,
    h('p', { dataset: { role: 'ha-automation-summary' } }, t('{n} of {total} HA buttons have an action and are included.', { n: entries.length, total: entries.length + skipped.length })),
    skipped.length ? h('p', { class: 'hint' }, `${t('Without action:')} ${skipped.map((e) => e.name).join(', ')}. ${t('Choose "Action…" in the table above.')}`) : null,
    on
      ? h(
          'div',
          { class: 'button-row' },
          h(
            'button',
            {
              type: 'button',
              class: 'primary',
              disabled: publishState?.busy || entries.length === 0,
              dataset: { action: 'ha-publish', fk: 'ha-publish' },
              onclick: () => sendAutomation(store, (next) => {
                state.publish = next;
                state.redraw?.();
              }),
            },
            publishState?.busy ? t('Sending …') : t('Send to Home Assistant'),
          ),
          ha.isAdmin === false ? h('span', { class: 'hint' }, t('The user is not an administrator; sending will be refused.')) : null,
        )
      : h('p', { class: 'hint' }, t('With a connection (the "Test codes" tab) the tool can send the automation directly. Otherwise copy the YAML below.')),
    publishState?.text
      ? h('p', { class: `banner ${publishState.kind === 'error' ? 'banner-error' : 'banner-info'}`, role: publishState.kind === 'error' ? 'alert' : 'status', dataset: { role: 'ha-publish-status' } }, publishState.text)
      : null,
    yamlBlock({ title: t('The automation as YAML'), text: managedAutomationYaml(store.design, { ...options, form: 'editor' }), filename: `${fileSafe(options.alias)}-automation.yaml`, role: 'ha-automation-yaml' }),
  );
}

// --- "Create room from Home Assistant" ------------------------------------------------

function afterRoom(store, summary) {
  const dlg = openDialog({ title: t('The room has been created') });
  const status = h('p', { class: 'status-line', role: 'status', dataset: { role: 'ha-room-publish-status' } });
  dlg.body.append(
    ...[h('p', null, tn(summary.count, 'The zone "{zone}" now has the source "{source}" with {n} HA button.', 'The zone "{zone}" now has the source "{source}" with {n} HA buttons.', { zone: summary.zone, source: summary.source }), summary.pages > 1 ? ` ${t('The buttons fill {pages} pages.', { pages: summary.pages })}` : ''),
    summary.warnings.length ? h('ul', { class: 'ha-room-warnings' }, summary.warnings.map((w) => h('li', null, w))) : null,
    h('p', null, ha.status === 'on'
      ? t('Update the automation "{alias}" in Home Assistant now, so the buttons work?', { alias: automationOptions().alias })
      : t('The automation "{alias}" must be updated before the buttons work. Without a connection the YAML can be copied under Home Assistant → HA buttons.', { alias: automationOptions().alias })),
    status,
  ].filter(Boolean));
  const later = h('button', { type: 'button', onclick: () => dlg.close() }, t('Later'));
  const show = h('button', { type: 'button', dataset: { action: 'ha-room-show' }, onclick: () => { dlg.close(); openHaDialog(store, 'triggers'); } }, t('Show the automation'));
  const send = ha.status === 'on'
    ? h('button', {
        type: 'button',
        class: 'primary',
        dataset: { action: 'ha-room-publish' },
        onclick: async () => {
          send.disabled = true;
          const ok = await sendAutomation(store, (next) => {
            status.textContent = next.text;
            status.className = `status-line${next.kind === 'error' ? ' error' : ''}`;
          });
          send.disabled = ok;
          if (ok) later.textContent = t('Close');
        },
      }, t('Send to Home Assistant'))
    : null;
  dlg.footer.append(later, show, send);
  (send ?? show).focus();
}

function openRoom(store, { areaId = '', zoneId = null } = {}) {
  openRoomGuide({
    store,
    areaId,
    zoneId,
    onCreated: (summary) => {
      if (!prefs.enabled) setPrefs({ enabled: true });
      afterRoom(store, summary);
    },
    onConnect: () => openHaDialog(store, 'connection'),
  });
}

let dialogOpen = false;

function openHaDialog(store, firstTab) {
  if (dialogOpen) return;
  dialogOpen = true;
  const state = {
    tab: firstTab ?? (ha.status === 'error' ? 'connection' : 'triggers'),
    url: null,
    token: null,
    remember: true,
    txOpen: false,
    listening: false,
    events: [],
    unsubscribe: null,
    publish: null,
    redraw: () => draw(),
    toggleListen(eventType) {
      if (state.listening) {
        state.unsubscribe?.();
        state.unsubscribe = null;
        state.listening = false;
        draw();
        return;
      }
      state.listening = true;
      state.events = [];
      draw();
      ha.connection
        ?.subscribeEvents(eventType, (event) => {
          const data = event?.data ?? {};
          const where = [data.zone, data.source, data.button].filter(Boolean).join(' / ');
          state.events.unshift({ time: new Date().toLocaleTimeString(), text: `${data.name ?? '?'}${where ? ` (${where}${data.press ? `, ${data.press}` : ''})` : ''}` });
          state.events.length = Math.min(state.events.length, 10);
          draw();
        })
        .then(
          (unsubscribe) => {
            if (state.listening) state.unsubscribe = unsubscribe;
            else unsubscribe();
          },
          (error) => {
            state.listening = false;
            toast(error.message, 'error');
            draw();
          },
        );
    },
  };

  const cleanup = [];
  const dlg = openDialog({
    title: 'Home Assistant',
    wide: true,
    onClose: () => {
      dialogOpen = false;
      state.unsubscribe?.();
      for (const off of cleanup) off();
    },
  });
  dlg.dialog.classList.add('ha-dialog');
  const tabList = h('div', { class: 'tabs', role: 'tablist' });
  const panel = h('div', { class: 'tab-panel', role: 'tabpanel' });
  dlg.body.append(tabList, panel);
  const TABS = [
    { id: 'triggers', label: t('HA buttons'), render: triggersPanel },
    { id: 'connection', label: t('Test codes'), render: connectionPanel },
  ];

  function draw() {
    if (!dlg.dialog.isConnected) return;
    const active = document.activeElement;
    const key = dlg.dialog.contains(active) ? active?.dataset?.fk : null;
    const scroll = dlg.body.scrollTop;
    if (ha.status !== 'on') {
      state.listening = false;
      state.unsubscribe = null;
    }
    tabList.replaceChildren(
      ...TABS.map((tab) =>
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            class: 'tab',
            dataset: { tab: tab.id, fk: `ha-tab-${tab.id}` },
            'aria-selected': String(tab.id === state.tab),
            onclick: () => {
              state.tab = tab.id;
              draw();
            },
          },
          tab.id === 'connection' && ha.status === 'on' ? `${tab.label} ●` : tab.label,
        ),
      ),
    );
    panel.replaceChildren(TABS.find((tab) => tab.id === state.tab).render(store, state));
    dlg.body.scrollTop = scroll;
    if (key) dlg.dialog.querySelector(`[data-fk="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  cleanup.push(store.subscribe(draw), onHaChange(draw));
  draw();
}

// --- Entry points from the UI ------------------------------------------------------

/** The list of Home Assistant areas the room's name field can suggest from. */
export const HA_AREAS_LIST_ID = AREAS_LIST_ID;

/** Is Home Assistant in use (connected, switched on, or HA buttons in the design)? */
export function haInUse(store) {
  return ha.status === 'on' || prefs.enabled || listTriggers(store.design).length > 0;
}

/** Short status for the "Tools" menu. */
export function haStatusText(store) {
  const duplicates = listTriggers(store.design).some((entry) => entry.duplicate);
  const parts = [ha.status === 'on' ? t('Connected') : t('Not connected')];
  const count = listTriggers(store.design).length;
  if (count) parts.push(tn(count, '{n} HA button', '{n} HA buttons'));
  if (duplicates) parts.push(t('duplicates'));
  return parts.join(' · ');
}

/** The "Home Assistant" dialog (HA buttons, ESPHome and testing codes). */
export function openHomeAssistant(store, tab) {
  openHaDialog(store, tab);
}

/** The "Room from Home Assistant" wizard. */
export function openHaRoom(store, { zoneId = null } = {}) {
  openRoom(store, { zoneId });
}

/**
 * Set up the Home Assistant features. Only opens a connection if the user
 * previously asked for it to be remembered.
 * @param {{store: import('./store.js').Store}} options
 */
export function initHomeAssistant({ store }) {
  registerCodeListExtensions();
  const datalist = h('datalist', { id: AREAS_LIST_ID });
  document.body.append(datalist);
  onHaChange(() => {
    datalist.replaceChildren(...ha.areas.map((name) => h('option', { value: name })));
    store.emit(); // the "Test" buttons and the toolbar follow the connection
  });
  connectSaved();
}
