# Beo Remote Config (web)

A small static web app for programming Bang & Olufsen Beo5 and Beo6 directly
from the browser over WebUSB.

The page is a single workspace:

- **Top bar**: the *File* menu (new design, open, import from B&O's tool,
  save as file, download the built `.bin`, example design, choice of model Beo5/Beo6),
  *Tools* (printable overview, Home Assistant, pictures in the design,
  the emulator on its own page), undo/redo, a status badge for the automatic
  build ("Ready · 56 KB" or "N problems"), theme, language and *Send to Beo5/Beo6*.
- **Left**: rooms and sources. Sources and rooms are dragged to reorder them; a source
  can be dragged onto another room. "+ Add source" opens the choice between
  B&O product, device from database, activity, room from Home Assistant,
  room picture, gallery and empty source.
- **Centre**: the remote's screen as the editing surface, drawn from the
  model's dimensions (`js/design/models.js`), and the tabs "When the source is selected" and
  "Keys and wheel". Buttons are dragged between cells (they swap places), a picture
  from the computer can be dropped on a cell, and double-click opens a submenu
  (↺ below the screen goes back). *Try* opens the emulator in a layer over the page.
- **Right**: properties of the selected room, the selected source, button or empty slot.

The design is built automatically in the background after every change; there is no
"Build" button. Problems (text too long, picture larger than a cell, button without
a code, the compiler's warnings) are shown at the status badge, with a click to the
place, and as markers on the cells.

**Status.** Trial designs (room picture, gallery) have been built with the tool and shown
on a real Beo5 (see `analysis/`). Beo6 (model, compilation and sending) is
built from the analysis and not tested on a real Beo6.

## Run locally

There is no build step and there are no dependencies. From the repository root:

```
python web/serve.py 8000
```

Any static web server in this folder works too, e.g. `cd web` followed by
`python -m http.server 8000`. Then open <http://localhost:8000/> in Chrome or Edge.

- The page cannot be opened directly as a file (`file://`); the JavaScript modules
  are only loaded over HTTP.
- WebUSB requires HTTPS or `localhost`. If you open the page via the machine's
  IP address over plain HTTP, WebUSB is disabled.
- `http://localhost:8000/?mock` connects immediately to a simulated Beo5 and
  opens the "Send to …" drawer; `?mock=beo6` simulates a Beo6. It is a shortcut
  for testing.
- `http://localhost:8000/?stub` uses stand-in versions of the lookups and the compiler
  (see "The workspace in detail" below), so the editor can be tried without network and without
  a base file.

The folder can be put on GitHub Pages unchanged; all paths are relative.

## Language

The interface is available in English and Danish. The language is chosen in the page header and
remembered in the browser; without a saved choice, the browser's language is followed (Danish for Danish
browsers, otherwise English). `?lang=da` or `?lang=en` in the address forces a
language for that one load. Switching language reloads the page.

English is the source language, and the English text is itself the key: `t('English text')`
in the code and `data-i18n` on fixed texts in HTML (see the top of `js/i18n.js`). The
Danish texts are in `js/i18n/da-*.js`, one file per part of the tool.

A new language is added like this:

1. Create dictionaries `js/i18n/<code>-*.js` with the same keys as the Danish
   ones (`-shell.js`, `-editor.js`, `-guides.js`, `-core.js` and so on).
2. Add the language to `LANGUAGES` in `js/i18n.js`, import the dictionaries, put them in
   `DICTIONARIES`, and give the language a formatting code in `getLocale()`.
3. Extend `tests/i18n/coverage.test.mjs` so it also checks the new
   language's dictionaries, and run `node --test "tests/i18n/*.test.mjs"`. The test
   fails if a text in the code is missing from a dictionary, if a dictionary has keys
   the code does not use, or if the placeholders (`{n}`) do not match.

## The workspace in detail

- A design is a JSON file (the format is described in `js/design/model.js`). "Save as
  file" and "Open…" write and read it. In addition, it is saved continuously in the
  browser's storage (`localStorage`); if storage is blocked, the page still works,
  but then you must save as a file.
- On-screen buttons are placed in a grid per page (the size is in `GRID` in the
  model; if the compiler reports its own `SCREEN_GRID`, that is followed).
  Buttons are placed automatically in order or at a fixed position, and a button
  can have one submenu.
- Codes are added per event (short press, long press, held down, release). Several
  codes on the same event form a macro. A code can come from an IR database,
  be a B&O command, be pasted as Pronto hex, be typed as raw timings or
  be a pause. The source and the "exact"/"not exact" label are stored in the code's
  `origin` and shown in the list.
- Pictures are scaled on a canvas to one of the sizes the compiler
  recommends (`IMAGE_SLOTS`) and stored in the design as PNG together with licence and
  attribution.
- The screen is an approximation: cells, title bar and screen keys are at the
  model's pixel positions, and pictures are shown at their own pixel size, but
  the remote's fonts are not used.
- **Room picture**: one picture is cut into one piece per cell (Beo5: 107 × 50 pixels
  at columns 0, 106 and 213); each piece is a button that only shows the picture.
  **Gallery**: one page per picture, so the arrows in the title bar page through them. The pictures are
  reduced to at most 252 colours with error diffusion (8-bit BMP), and the space used is shown
  against the model's size limit.
- Undo/redo: the buttons or Ctrl+Z / Ctrl+Y. Ctrl+S saves as a file,
  Ctrl+O opens.

Shortcuts for building a design (everything ends up in the ordinary model and can be edited
by hand afterwards):

- **Device from database** (under "Add source"): search brand and model, and get a
  source where the device's functions are distributed over keys, wheel and on-screen buttons
  based on the function names. The proposal is shown for review first, where each row
  can be changed or cleared. Discrete on/off codes are preferred over a
  toggle code. The Beo5 has no digit keys, and the remote's own digit page
  sends only B&O commands; the device's digits are therefore placed as on-screen buttons,
  laid out as a keypad.
- **Activity of several devices**: a source where e.g. the sound comes from the
  amplifier and the navigation from the player, with codes on selecting the source
  (power on, select input, pauses in between) and a combined power-off macro on standby.
- **Sound and keys for the whole room**: keys that apply to all of the zone's sources
  (`zone.hardKeys`), typically the wheel and mute on one device. A source's own
  keys take precedence; the key table shows where each key comes from. Applies
  inside the sources, not on the zone's own screen.
- **Favourite channels** (in the source's properties): name + number become buttons that
  send the digits as a macro. The list can be pasted as text, each channel can get
  a logo, and the list can be regenerated without duplicates.
- **Duplicate / move**: zones, sources and buttons can be duplicated (with new ids), and a
  source can be moved or copied to another zone.
- **Overview** (Tools): a printable page with all buttons and keys
  and what they send.
- Codes can be renamed in the code list, and NEC and RC5 codes can be entered as
  address and command.

The file lists from Flipper-IRDB and tv-logos (one anonymous GitHub API call each,
limit 60 per hour) are stored in the browser's IndexedDB for a day; "Refresh" next to the
search field fetches them again. If storage is blocked, they are simply fetched on every visit.

The editor loads the two modules it builds on in one place: `js/editor/modules.js`.
With `?stub` in the address, `js/editor/dev-stubs/` is used instead of `js/cfg/` and
`js/sources/`. The stand-ins return made-up results; the search words
`neterror`, `429` and `empty` trigger errors and empty replies, `?stub=nobase` makes
the base file missing, and `?stub=grid3` makes the compiler report a different grid.

## Tests

```
node --test "tests/editor/*.test.mjs"
node --test "tests/cfg/*.test.mjs" "tests/emulator/*.test.mjs" "tests/usb/*.test.mjs"
SKIP_LIVE=1 node --test "tests/sources/*.test.mjs"
```

`tests/editor/` tests the pure logic modules (name recognition against real
function lists in `tests/editor/fixtures/devices.json`, activities,
favourite channels, duplication, overview, and in `ui-logic.test.mjs` drag and drop,
automatic build, problems and room picture/gallery). The user interface is tested in
a browser.

## Requirements

| | |
|---|---|
| Browser | Chrome or Edge on a computer, Chrome on Android. Not Firefox, not Safari, not iPhone/iPad. |
| Windows | The remote must be bound once to the WinUSB driver (see below). |
| Linux | A udev rule that grants access to the device (see below). |
| macOS, ChromeOS, Android | No setup. On Android, a USB OTG cable is used. |

### Windows: WinUSB with Zadig

The remote's firmware has no Microsoft OS descriptors, so Windows
does not pick WinUSB by itself, and without WinUSB the browser cannot open the device.

1. Download Zadig from `zadig.akeo.ie` and start it (requires administrator rights).
2. Plug in the remote with the USB cable, and make sure it is switched on.
3. Choose *Options → List All Devices*.
4. Select the remote in the list. Check that *USB ID* shows `0CD4`
   followed by `6124`, `6125`, `7134`, `7135` or `7136`.
5. Choose *WinUSB* as the driver.
6. Click *Install Driver* (or *Replace Driver*).
7. Reload the page and click *Connect remote*.

Make sure it is the remote that is selected. If the driver is replaced
for another device, that device stops working until its driver is restored in
Device Manager.

Zadig replaces the driver that B&O's own Configuration Tool uses, so the
original program may not be able to find the remote afterwards.

### Linux: udev rule

Create `/etc/udev/rules.d/70-beo-remote.rules`:

```
SUBSYSTEM=="usb", ATTR{idVendor}=="0cd4", MODE="0660", TAG+="uaccess"
```

Reload the rules and plug the remote in again:

```
sudo udevadm control --reload-rules
sudo udevadm trigger
```

## What works

- A warning when the browser does not have WebUSB.
- Device selection filtered on VID `0CD4` and the five known product ids.
- Opening the device, selecting the configuration, claiming interface 0 and
  checking that the four expected bulk endpoints exist.
- Display of product and manufacturer strings, VID/PID, model inferred from product id,
  USB version and endpoints.
- Automatic reconnection to a device that was approved earlier, and
  reaction to the cable being plugged in or pulled out.
- "Listen": reads from an IN endpoint and shows what is received as hex and ASCII.
- A simulated device, so all of the above can be tried without hardware.

## What is only a template

- The assignment of endpoints to the channels "data" (`0x81`/`0x02`, 64 bytes) and
  "debug" (`0x83`/`0x04`, 32 bytes) is a guess based on the packet sizes. It
  lives in one place: `CHANNELS` in `js/devices.js`.
- There is no battery measurement: the USB protocol has no command for it.
- The configuration on the remote cannot be read back.

## Safety: what can be written to the remote

- `WebUsbTransport` is created with the write filter from `createWriteGuard()` in
  `js/protocol.js` (in `js/editor/send-drawer.js`). The filter lets only the
  reading commands through, plus exactly the one configuration file that
  `sendConfiguration()` has checked and registered immediately before.
  Firmware and loader cannot be sent.
- Nothing is sent without explicit confirmation in the "Send to …" drawer
  (checkbox and button, and for a real remote also the browser's
  confirmation dialog).
- The code calls neither `controlTransferOut`, `clearHalt` nor `reset`.

## Files

| File | Contents |
|---|---|
| `index.html`, `style.css` | The page and its appearance (light and dark theme); the older dialogs live in `@layer legacy`. |
| `js/design/model.js`, `models.js` | The design's data model and the models' screen dimensions (Beo5/Beo6). |
| `js/editor/main.js` | Entry point of the user interface: top bar, menus, status badge, redraw, shortcuts. |
| `js/editor/tree.js`, `stage.js`, `inspector.js` | Rooms and sources, the screen and the tabs, the properties. |
| `js/editor/build-service.js`, `autobuild.js`, `problems.js` | Automatic build and problems linked to their place in the design. |
| `js/editor/send-drawer.js` | The "Send to …" drawer: connection, checks, sending, diagnostics. |
| `js/editor/try-overlay.js` | "Try": the emulator over the workspace. |
| `js/editor/add-source.js`, `picture-dialog.js`, `picture.js`, `picture-io.js` | "Add source", room picture and gallery. |
| `js/editor/ops.js`, `layout.js` | Drag and drop in the design; placement of buttons in the grid. |
| `js/editor/menus.js`, `icons.js`, `code-list.js` | Popover menus, icons and code lists. |
| `js/editor/store.js` | State, undo/redo and autosave. |
| `js/editor/codes.js`, `code-dialog.js` | Description of codes and the "Add code" dialog. |
| `js/editor/manual-codes.js` | NEC and RC5 codes from address/command; the explanation of "follow active source". |
| `js/editor/keymap.js` | Recognition of function names and proposals for keys, digits and buttons for a device. |
| `js/editor/device-picker.js`, `device-wizard.js` | Search in the IR databases and the "Device from database" guide. |
| `js/editor/activity.js`, `activity-wizard.js` | Activities (a source made of several devices). |
| `js/editor/bo-source.js`, `bo-wizard.js` | B&O products as sources. |
| `js/editor/keys-table.js`, `zone-keys.js` | The room's key table; "Sound and keys for the whole room". |
| `js/editor/favourites.js`, `favourites-dialog.js` | Favourite channels. |
| `js/editor/duplicate.js` | Duplicate, move and copy. |
| `js/editor/overview-data.js`, `overview.js` | The printable overview. |
| `js/editor/ha-*.js` | Home Assistant. |
| `js/editor/import-dialog.js` | Import from B&O's tool. |
| `js/sources/net.js`, `index-cache.js` | Fetching, caching and the persistent store for file lists. |
| `js/editor/images.js` | Picture dialog, scaling and decoding. |
| `js/editor/modules.js` | The one place where `js/cfg/` and `js/sources/` are loaded (or the stand-ins with `?stub`). |
| `js/editor/dev-stubs/` | Stand-in versions of the two modules for testing. |
| `js/editor/dom.js`, `example.js` | DOM helpers and the example design. |
| `js/i18n.js`, `js/i18n/da-*.js` | Translation function and the Danish dictionaries. |
| `js/devices.js` | VID/PID, models, endpoints and channel assignment. |
| `js/transport.js` | The transport layer's interface, events and error codes. |
| `js/webusb-transport.js` | Transport over WebUSB. |
| `js/mock-transport.js` | Simulated device. |
| `js/listener.js` | Read loop for "Listen". |
| `js/protocol.js` | The protocol layer (template). |
| `js/hex.js` | Hex and ASCII display. |
