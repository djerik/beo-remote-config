# Beo5 and Beo6 emulator

Shows a compiled configuration (the bytes the remote would receive) as a
clickable Beo5: screen, pages, zones, sources, submenus, the physical keys and
the wheel, and a log of the IR codes that would be sent. The purpose is to catch
errors in a configuration before anything is sent to a real remote.

**Caveat.** The appearance is approximate (the remote's fonts are not
used). The behaviour is an interpretation of the file format and of B&O's own emulator in the
Configuration Tool; the firmware has not been examined, and nothing has been compared with a
real Beo5.

## Files

| File | Contents |
|---|---|
| `machine.js` | The state machine (`createEmulator`). No DOM; runs in Node. All rules are collected in the "RULES" (R1-R9) and "BEO6" (B1-B7) sections. |
| `beo6-format.js` | Reads Beo6 files (104-byte records, actions, font) and turns Beo6's rotated images upright (`detectModel`, `parseBeo6Config`, `uprightImage`). |
| `ircode.js` | Decodes a code record into readable text and named fields (the reverse of `js/cfg/ir.js`). |
| `bmp.js` | Decodes the file's BMP images (8-bit RLE8, 8-bit, 24- and 32-bit) to RGBA. |
| `view.js` | Draws the remote (`mountEmulator`). Its own SVG/CSS, none of B&O's images. |
| `emulator.css` | Typography and colours, scoped to the `.beo-emu` class. |
| `index.js` | Single entry point. |

Tests: `node --test "web/tests/emulator/*.test.mjs"`. Standalone page: `web/emulator.html`.

## Embedding

```js
import { mountEmulator } from './js/emulator/index.js';

const view = mountEmulator(container, bytes, { beoTable });   // bytes: Uint8Array or null
view.update(newBytes);     // after a new compile; returns to the same screen if the names exist
view.destroy();
```

- `beoTable` (`{ addresses, commands }`, name → number) is optional; without it B&O codes are shown as numbers.
- Other options: `hardKeyScope: 'stack'`, `softKeyFallback`, `sourceResetsStack`, `showHidden`, `injectCss: false` (the host loads
  `emulator.css` itself), `note: false`, `onLog(lines)`, `onScreen(screen)`.
- `view.emulator` is the state machine; call `view.refresh()` after using it directly.
- The panel's colours follow `--surface`, `--text`, `--muted`, `--border`, `--accent`, `--error`,
  `--log-bg` and `--mono` from `web/style.css` if they exist, otherwise its own values for light and dark theme.

The state machine alone:

```js
import { createEmulator } from './js/emulator/machine.js';

const emu = createEmulator(bytes, { beoTable });
emu.screen                 // { id, title, page, nav, buttons[], softKeys[], setupMode, path, size }
emu.pressSoft(id, kind)    // kind: 'short' | 'long' | 'hold' | 'release'
emu.pressHard('Play', kind)
emu.back(); emu.reset();
emu.log                    // [{ kind: 'ir'|'pause'|'info'|'error', text, detail, event, words, fields, trigger, ... }]
emu.describe(id | 'Play')  // what a press would do right now
emu.findButton('TV'); emu.enterSetup(); emu.enterService(); emu.exitSetup();
emu.snapshot(); emu.restore(s); emu.clearLog(); emu.activeSource; emu.stack;
```

Usage: click = short press; hold the mouse down (0.6 s) = long press, or "held" if the key only
has repeat codes; Shift+click = long, Alt+click = held; or choose the press type in the panel.
The wheel: click one half or use the mouse wheel (Shift or fast scrolling = fast turn).
Keyboard: Tab/Enter on everything, arrow keys, PageUp/PageDown, + and −, Backspace.

## What is modelled

- The screen: title line, pages with page-turn buttons, buttons at the file's own coordinates, text colour,
  images and the three soft keys (Digits, Back, Scene).
- Navigation for all leave types (none, ABSOLUTE, RELATIVE, BACK, LAST, ABSD, ABSS), also on a long press.
- Which record handles a physical key or soft key on the current screen.
- Codes for short press, long press, held and release; macros and pauses in order.
- B&O codes that follow the active source (flags 1-6).
- Navigation of the setup and service menus.

## Screen proportions

The configuration counts in 640×120 units. The emulator draws them in 4:3 as 640×480 display units
(one per horizontal unit, four per vertical).

**Confirmed on a real Beo5 (2026-12-06):** the panel is 320×240 pixels. Tiles of 213×25 pixels
were drawn at full pixel size (overlapping horizontally, gaps vertically), and tiles of 106×48 filled
almost the screen, but with about 2 pixels between the rows. A button cell (213×25 units) is therefore 107×50
pixels: 0.5 pixel per horizontal unit and 2 per vertical (title line 40 + 4 rows of 50 = 240). The emulator therefore draws
an image pixel as 2×2 display units, and an image is not clipped to the button but drawn across
the neighbouring fields as on the remote. That an image wider than the screen wraps around and
continues on the left side is not imitated (the compiler rejects images larger than a cell).

## Assumptions

The rules in `machine.js` are tagged `[FORMAT]` (the format notes), `[B&O-EMU]` (B&O's emulator code) or
`[ASSUMED]`. The most important assumptions:

0. **The Back soft key does not fall back to record 2.** A screen without its own UPBack child has no
   Back, and `back()` then does nothing (seen on a real Beo5: Back worked nowhere in a
   file without its own Back keys). Digits and Scene still use the fixed records 1 and 3 if the screen
   has none of its own (assumed; B&O's own sources have no Digits key of their own). `softKeyFallback: true`
   gives the old behaviour for all three. "LAST source" (the zone's Back at B&O) goes to the most recently
   selected source, even when it is not in the stack.
   **Selecting a source resets the stack for BACK:** on a real Beo5 `Back 2` on a
   source screen did nothing, while it worked in submenus. The emulator therefore lets BACK stop at
   the most recently selected source (the screens below it are kept only for the title and for LAST/ABSD). The source's
   Back is an absolute jump to the zone (`ABSD <zone> <zone>`), which also hits a multi-page
   zone's first page. `sourceResetsStack: false` gives the old behaviour.
1. **Keys are not inherited.** A physical key is looked up among the children of the record shown and then in
   the default keys (records 7-27), as B&O's emulator does. The compiler therefore repeats the source's
   keys on every submenu and each of its pages (as B&O's rule engine does), so they also apply
   there. In files where the keys are not repeated, a submenu uses the default keys.
   `hardKeyScope: 'stack'` gives the other reading.
2. The soft keys' slot is decided by type, row/column and text; the digits page's two unnamed
   back keys are distributed in list order.
3. Records without a usable position (the digits page, the setup menu's number page) are placed by the emulator.
4. Without `nActionOnKeyRelease` the short-press codes are sent on key down, also before a long press or a
   repeat (from B&O's emulator). "Held" is logged once, marked as repeating.
5. Turning a page replaces the top screen in the stack; a multi-page menu occupies one level.
6. RELATIVE and LAST go back to the target in the stack; ABSD keeps the record the stack is emptied down to
   (B&O's emulator removes it too).
7. The source's address is the last B&O F0/F1 code in its short-press list. Sources selected with
   F17/F20/FDA or third-party codes give no address, and keys with flags 1-2 then send nothing.
8. After the Standby key there is no active source (from B&O's emulator).
9. The setup and service menus are opened with buttons in the panel, not with a key combination. Their
   functions are performed by the firmware and do nothing here; the records' codes are logged, though.
10. A reference to a record or code that does not exist gives an error line in the log.

## Not modelled

- Time: long-press timeout, repeat rate, delayed codes (event 4 is logged at once, marked
  "delayed") and the IR signal itself.
- Events 5-7 ("second mode", `stIR2`), `disablePattern`, `hide_group`, the channel fields,
  `nIRPowerMode`, animations and the screen turning off after `SENDS_PANEL_OFF`.
- That the remote remembers where you were in each zone (B&O's emulator has a stack per zone), and
  record 5 (fast zone switch).
- F17/F20/FDA are shown as raw words.
- Characters that are in the file's own font are drawn with the browser's font.

## Beo6 (NOT tested on a real Beo6)

`createEmulator`/`mountEmulator` determine the model from the file: a 320×240 screen in the header
and format version 0.23 is a Beo6 (`emu.model`, `screen.model`). Rules R1-R9 apply
unchanged; what exists only on Beo6 is described as B1-B7 in `machine.js`:

- **B1 Screen.** The units are the file's 320×240. The title in record 4 (40,1 240×28), the cells
  98×44 at x 6/111/216 and y 30/79/128/177 [FORMAT, B&O's own positions in
  `ref_beo6_default.bin`]. The screen's shape is drawn from `js/design/models.js`
  (`screenPx`); B&O's Beo6 emulator (EmulatorFormT9) draws it in landscape, 280×210.
- **B2 Text boxes, text fields and lists** (container class 3/1/2) are in
  `screen.widgets`. The text box shows its text; text fields and lists are filled by
  the firmware and shown as placeholders [ASSUMED].
- **B3 The soft keys** Digits/Back/Scene are fields at the bottom of the screen (row 5,
  y 226, 98×14, often with an icon) [FORMAT, B&O-EMU]; `softKeys[].rect` and `.image`.
  Which record applies is decided as on Beo5 (R3).
- **B4 Physical keys**: same control characters as Beo5 [FORMAT], the key set from
  the firmware's key table [FW] and the placement on a round key ring from B&O's
  Beo6 emulator [B&O-EMU]; `view.js` draws its own ring (no B&O images).
- **B5 Actions** (event, action) are logged as `kind: 'action'`; only NAV_TO_PAGE
  with a valid record id is performed. Wi-Fi, BeoNet and keyboard actions and
  the app events (10 and up) are not modelled [ASSUMED]. `describe()` gives `actions`.
- **B6 Images and font.** The images are stored transposed (B&O's RotateImage) and
  turned for display [FORMAT]. Characters that are neither ASCII nor in the file's font cannot
  be drawn by the remote and are reported in `buttons[].missingGlyphs` [ASSUMED: the firmware
  itself has U+0020-U+007E]. `emu.glyph(codePoint)` gives a glyph from the file.
- **B7 Wi-Fi codes** (protocol 30) are logged, but are not IR.

Only a real Beo6 can settle: the screen's orientation and pixel dimensions, whether buttons outside
320×240 are placed by row/column, what text fields and lists look like, what
NAV_TO_PAGE 65535/65534 does, and which characters the firmware itself has.
