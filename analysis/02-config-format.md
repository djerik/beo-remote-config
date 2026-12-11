# Step 3: the configuration file's format ("Beo5Cfg")

Examined 2026-11-28. Sources: decompiled `Beo5ConfigToolBL` / `Beo5CT` / `Common` (the namespace `Beo5_Config_Tool.Serializer`), the firmware `Beo5.bin` and `T9.bin`, and four reference files produced with B&O's own serializer (see "Reference run"). No device has been connected, and no server has been contacted.

Tags in the text: **[V-ref]** = confirmed against a reference binary, **[V-fw]** = confirmed in the firmware's code, **[code]** = read in the decompiled C# code but not seen in a binary, **[hyp]** = hypothesis, **[device]** = seen on a real Beo5 (see "Confirmed on a real Beo5").

Helper scripts:

| Script | Purpose |
|---|---|
| `analysis/cfg_refrun.py` | Produces reference binaries with B&O's serializer (only the managed DLL, via 32-bit PowerShell). |
| `analysis/cfg_parse.py` | Standalone parser/dumper of the format; checks CRC, size, pointers and ids. |
| `analysis/cfg_fw_validate.py` | Finds and disassembles the firmware's validation routine from the error strings. |

## 1. The call chain from button to USB

1. `TabPageFinalize` opens `ProgressBarForm2(bVerifyFirmware: true, bUploadOnRemoteParam: true)`. (`TabPageEdit` uses the same dialog with `false, false`: serialization only, no transfer.)
2. The dialog contains `SerializeFrm`. `SerializeFrm.onLoad()`:
   - calls `XmlParser.RemoveUnnecessaryStuff()` on the user's configuration (removes unused images and helper attributes),
   - loads `ConfigurationDefault.xml` (Beo5) or `ConfigurationDefaultT9.xml` (Beo6; here button captions are first translated into the user's language),
   - creates `ConfigSerializer(bT9)` and calls `SetWorkParams(defaultXml, userXml, <program folder>\Serialize.bin)` and `Start()` (own thread).
3. `ConfigSerializer.SerializeXML`: `Beo5Config.ParseXml(defaultXml, isBeo4Xml: true)` → `ParseXml(userXml, false)` → `ParseExtra` (Beo6 only: dynamic containers and actions) → `SetAnimationTypes` → `CheckParsedData` → `PopulatingFonts` → `DeleteUnusedImages` → `SerializeStructure` → `SerializedImage.CreateConfigBin(Serialize.bin)` and `CreateConfigHex(Serialize.hex)`.
4. `ProgressBarForm2.UploadConfigurationToRemote()` → possibly a firmware update (`VerifyIfLatestFirmware`) → `SendConfiguration()` → `USBSendNew(2, "Serialize.bin", …)` → `AxAtiDriverUSB1.SendConfiguration("<program folder>\Serialize.bin")`.

Consequences:

- The file the ocx receives is **`Serialize.bin` in the program folder**, unchanged as the serializer wrote it. No zip, no encryption, no extra wrapping in the .NET layer. **[code]** (What the ocx puts around the file on USB belongs to the USB track.)
- `Serialize.hex` is the same bytes as Motorola S-records (S2 lines of 16 bytes from address `0x040000`, header line `S00B000042656F355F6366671A` = "Beo5_cfg"). It is not sent; presumably for production/debug. **[V-ref]** for the contents, **[hyp]** for the purpose.
- `ICSharpCode.SharpZipLib` is used only in `Common/Compression/CompressionHelperBase` (import/export of `.ctx` packages and web service files), not in the serialization. **[code]**
- Images, glyphs and texts live **inside** `Serialize.bin`. There are no separate files for logos or fonts. The only separate transfer is the Beo6 animation `Firmware\Animation\Animation.anm` (`SendAnimationConfiguration`), which belongs to the firmware update and does not depend on the configuration. **[code]**

So two XML documents are merged into one file: the default configuration (the code calls it the "Beo4" xml; it contains fixed keys, digits, setup and service menus and a complete fallback configuration with the zone "Standard") and the user's configuration (the "Beo5" xml).

## 2. Binary layout

### General

- Little-endian throughout. **[V-ref]**
- All numbers are unsigned. A field of N bytes is aligned to an address divisible by N (zero padding before it). The structures below are given with the actual offsets including padding. **[V-ref]**
- **Pointers are absolute addresses**: `pointer = start_address + file offset`, with `start_address = 0x08010000` from the tool. **[V-ref]**
- The firmware does not trust the address: validation recomputes all pointers using the header's `start_address`, and a separate routine (`Beo5.bin` @ `0x08009E14`) relocates an image to a new base address by adding the difference to every pointer, writing the new `start_address` and recomputing the CRC. **[V-fw]** An independent serializer should still use `0x08010000`.
- The file consists of a "structure" part followed by a "heap". The heap contains all variable data pointed to from records (id lists, texts, IR code blocks). Image and font data, however, live in the structure part.
- Empty lists have count 0 and a meaningless pointer (`start_address + heap start − 1`). Never read the pointer when the count is 0. **[V-ref]**

Order in the file **[V-ref]**:

```
header
button/container table (fixed-size records)
string index (u32 pointer per text)             ← pointed to from the header
image table (16 bytes per image) + image data (BMP files, 4-aligned)
IR code table (12 bytes per code)
[Beo6 only: action table (12 bytes per action) + action parameters]
font: unicode table, glyph data, width table, offset table
heap: id lists, IR code blocks and bit lists, UTF-16 texts
```

### Header

| Offset | Size | Field | Beo5 | Beo6 |
|---|---|---|---|---|
| 0x00 | u32 | `crc` | | |
| 0x04 | u32 | `size` = length of the whole file | | |
| 0x08 | 7+1 | `"Beo5Cfg"` + null byte (the null byte is alignment padding) | | |
| 0x10 | u16 | `major_version` | 0 | 0 |
| 0x12 | u16 | `minor_version` | 46 | 23 |
| 0x14 | u32 | `start_address` | 0x08010000 | 0x08010000 |
| 0x18 | u16 | `screen_height` | 120 | 240 |
| 0x1A | u16 | `screen_width` | 640 | 320 |
| 0x1C | u16 | `screen_lines` | 5 | 5 |
| 0x1E | u16 | `screen_columns` | 3 | 3 |
| 0x20 | u16 | `touch_mode` (the root's `nTouchMode="1"` → 1) | | |
| 0x22 | u16 | `languages` | 1 | 1 |
| 0x24 | u16 | `start_button_id` | | |
| 0x26 | u16 | `beo4_start_button_id` (root of the default configuration) | | |
| 0x28 | u16 | `beo5_start_button_id` (root of the user's configuration) | | |
| 0x2C | u32 | `buttons_count` | | |

After this the two models differ:

| Field | Beo5 offset | Beo6 offset |
|---|---|---|
| `static_buttons_count` u16 | – | 0x30 |
| `dynamic_buttons_offset` u16 | – | 0x32 |
| `buttons` pointer | 0x30 | 0x34 |
| `strings_count` u32 | 0x34 | 0x38 |
| `strings` pointer (to the string index) | 0x38 | 0x3C |
| `images_count` u32 | 0x3C | 0x40 |
| `images` pointer | 0x40 | 0x44 |
| `codes_count` u32 | 0x44 | 0x48 |
| `codes` pointer | 0x48 | 0x4C |
| `action_codes_count` u32 | – | 0x50 |
| `action_codes` pointer | – | 0x54 |
| `font_nNoCh` u16 (number of glyphs) | 0x4C | 0x58 |
| `font_height` u8 | 0x4E (25) | 0x5A (24) |
| first unicode u16 | 0x50 | 0x5C |
| last unicode u16 | 0x52 | 0x5E |
| pointer to unicode table | 0x54 | 0x60 |
| pointer to glyph data | 0x58 | 0x64 |
| pointer to width table | 0x5C | 0x68 |
| pointer to offset table | 0x60 | 0x6C |
| header length = first button record | 0x64 | 0x70 |

All **[V-ref]**. Beo5 offsets 0x04, 0x08, 0x10, 0x14, 0x24, 0x2C–0x48 and 0x54–0x60 are also **[V-fw]**.

If a count is 0, the corresponding table pointer is set to `start_address` (images, codes, actions).

### CRC **[V-ref] [V-fw]**

CRC-32 with polynomial `0x04C11DB7`, MSB first (no bit reflection), initial value `0xFFFFFFFF`, final XOR `0xFFFFFFFF` (= "CRC-32/BZIP2"), computed over `file[4:]`, i.e. including the `size` field but excluding the CRC field itself. Implemented in `cfg_parse.crc32_beo`.

A bonus for the firmware track: **the same algorithm over `file[4:]` yields exactly the first 4 bytes of `Beo5.bin` (`2D44478B`) and `T9.bin` (`E75E9CA5`)**. The firmware files' "unknown checksum" from step 2 is therefore this CRC. **[V: computed]**

### The firmware's validation (Beo5.bin, routine @ `0x0800A040`) **[V-fw]**

- `size` must be > 0x80 and ≤ 0x200000 (2 MB) – otherwise "Configuration file too short/long".
- The CRC over `[+4, size−4]` must match – "Bad configuration CRC".
- The 7 characters `Beo5Cfg` – "Bad signature".
- The 32-bit word at 0x10 must be **exactly** `0x002E0000` (major 0, minor 46) – "Configuration version mismatch". `T9.bin` likewise requires exactly `0x00170000` (0.23). There is no backward compatibility: firmware and serializer must match.
- `start_button_id ≤ buttons_count`; `buttons_count ≤ 30000` ("Too many buttons"); the table pointers must lie within the file.
- Per button (stride 0x54): `id < buttons_count`, `left`/`top` in the range −1000…1000, `caption < strings_count`, image ids ≤ `images_count`, `children_count ≤ buttons_count`, leave targets within the table (`LEAVE_BACK`: value ≤ 0xFE).
- Per image (stride 0x10): the data must start with `BM`.

These field positions agree with the layout below.

### Button record, Beo5 (84 bytes) **[V-ref]**

| Offset | Size | Field |
|---|---|---|
| 0x00 | u16 | `id` (= index in the table) |
| 0x02 | u16 | `left` (`nX`) |
| 0x04 | u16 | `top` (`nY`) |
| 0x06 | u16 | `width` (`nWidth`) |
| 0x08 | u16 | `height` (`nHeight`) |
| 0x0A | u8 | `row` (`nRowFinal`) |
| 0x0B | u8 | `column` (`nColumnFinal`) |
| 0x0C | u16 | `caption` (string index) |
| 0x10 | u32 | `caption_color` = `B<<16 \| G<<8 \| R` (`stTextColor="R:G:B"`, default white) |
| 0x14 | u16 | `leave` |
| 0x16 | u16 | `leave2` |
| 0x18 | u16 | `leaveLong` |
| 0x1A | u16 | `disablePattern` |
| 0x1C | u16 | `pages_number` |
| 0x1E | u16 | `current_page` |
| 0x20 | u16 | `menu_caption` (string index) |
| 0x24 | u32 | number of images |
| 0x28 | ptr | u16 list of image ids |
| 0x2C | u16 | `hide_group` |
| 0x2E | u16 | `channel` |
| 0x30 | u16 | `channel_group` |
| 0x32 | u8 | `nIRPowerMode` (default 255) |
| 0x33 | u8 | `nAllignType` |
| 0x34 | u32 | `ir_codes_count` |
| 0x38 | ptr | u16 list of IR code ids |
| 0x3C | ptr | u16 list of event types (parallel to the previous one) |
| 0x40 | u32 | `type` (bit mask, see below) |
| 0x44 | u16 | `animation_type` |
| 0x46 | u16 | `nActionOnKeyRelease<<15 \| nLongPressTimeout` |
| 0x48 | u32 | number of children |
| 0x4C | ptr | u16 list of the children's button ids |
| 0x50 | u16 | `channel_delay` |
| 0x52 | u16 | `zeroes_before_channel` |

### Container record, Beo6 (104 bytes) **[V-ref]**

All Beo6 records are 104 bytes and start the same way:

| Offset | Size | Field |
|---|---|---|
| 0x00 | u16 | `id` |
| 0x02 | u16 | `is_dynamic<<15 \| container_subclass<<7 \| container_class` |
| 0x04–0x0A | 4×u16 | `left`, `top`, `width`, `height` |
| 0x0C, 0x0D | u8, u8 | `row`, `column` |
| 0x0E | u16 | `caption` |
| 0x10 | u32 | `caption_color` |
| 0x14 | u32 | `action_codes_count` |
| 0x18 | ptr | u16 list of action ids |
| 0x1C | ptr | u16 list of event types |

`container_class`: 0 = button, 1 = text field (TEXTEDIT), 2 = list (LISTVIEW), 3 = text box (TEXTBOX).

- Class 0: from 0x20 follow exactly the Beo5 record's fields from `leave` to `zeroes_before_channel` (Beo5 offset + 0x0C), and finally at 0x60: `leftOpened`, `topOpened`, `widthOpened`, `heightOpened` (4×u16; in the reference 0,0,320,240).
- Classes 1 and 2: 0x20–0x67 are zero.
- Class 3: 0x20 = `nAlignType` (u8), the rest zero.

The table has `buttons_count` records. The first `static_buttons_count` are ordinary; from `dynamic_buttons_offset` (= `static_buttons_count`) come the containers that must not be merged (`nCanBeCompressed != 1`). Oddity: in the reference, record 141 has `id` = the id of a dynamic record (duplicate record); so `id` is not always equal to the index on Beo6. **[V-ref]**, meaning unknown.

### The `type` bit mask **[code]**, names recovered as strings in the firmware **[V-fw]**

| Bit(s) | Name |
|---|---|
| 0x00000001 | HARD_KEY (physical key) |
| 0x00000002 | HOOVER (can be highlighted) |
| 0x00000004 | DISPLAYABLE |
| 0x00000008 | IS_DIGITS_PAGE |
| 0x00000010 | BACK_BTN |
| 0x00000020 | OVERWRITE_STACK_TOP |
| 0x00000040 | HIDDEN |
| 0x00000080 | UNHIDEABLE |
| 0x00000100 | IS_CHANNEL |
| 0x00000200 | SOFT_KEY |
| 0x00001C00 | destination type: 0x400 SOURCE, 0x800 ZONE, 0xC00 SCENE, 0x1000 DEST2, 0x1400 ZONES |
| 0x0000E000 | leave type: 0x2000 BACK, 0x4000 RELATIVE, 0x6000 ABSOLUTE, 0x8000 LAST, 0xA000 ABSD, 0xC000 ABSS |
| 0x00030000 | image placement: 0 image only, 0x10000 left of text, 0x20000 right of text |
| 0x00040000 / 0x00080000 | NAV_LEFT / NAV_RIGHT (page change) |
| 0x00100000 | SETUP_ONLY_BACK |
| 0x00200000 | SENDS_PANEL_OFF (set automatically when a code contains `PANEL_OFF`, `EXIT` or `STANDBY`). It has nothing to do with the screen or returning to the zone: "panel on" is a state for entry across several keys (event 4 sets it and starts a timer; events 5–7 apply while it is set). A button with this bit stops the timer and clears the state before it sends (`Beo5.bin`, routine at `0x0800FC08`). What sends the remote back to the zone on standby is the leave type `LAST zone`, which B&O uses on virtually all StandBy keys. Found 2026-11-29, see the compiler's `compile.js`. |
| 0x01C00000 | leave type on long press (same values as leave type, shifted 9 bits) |
| 0x0E000000 | 0x02000000 ENTER_VIDEO, 0x04000000 ENTER_AUDIO, 0x06000000 SIMULCAST, 0x08000000 PANDP |
| 0x10000000 | SEND_PLAY_AFTER_CHANNEL |
| 0xE0000000 | layout: 0 = 6x3, 1 = 5x3, 2 = 4x3, 3 = 6x2, 4 = 4x2, 5 = 6x1, 6 = 3x1 |

`leave`/`leaveLong` are interpreted according to the leave type: button id (ABSOLUTE/RELATIVE/ABSS; ABSD also uses `leave2`), number of steps back minus 1 (BACK), or a destination type `0x400`/`0x800`/`0xC00` (LAST source/zone/scene). The XML attributes are `stLeave` and `stLeaveLong` with the forms `ABS <name>`, `ABSS <name>`, `ABSD <name1> <name2>`, `REL <n>`, `BACK <n>`, `LAST zone|source|scene`. `REL 1` yields type ABSOLUTE with `leave = 0` **[V-ref]**.

`animation_type`: 0 none, 1 copy, 2/3 slide, 4/5 square in/out, 6/7 "toblerone", 8 wait, 9/10 swipe up/down.

### Structure of the button table **[code]**, the id allocation **[V-ref]**

- Ids 0–114 (Beo5) are fixed ("hardcoded") records: 0 empty, 1 Digits, 2 UPBack, 3 Scene, 4 the title text, 5 quick zone change, 6–27 the physical keys and the wheel, 28–39 digits, 40–78 the setup menu, 79–114 the service menu. Beo6 has more fixed ids (including Wi-Fi and keyboard screens, up to approx. 233). The list is in the enums `BUTTON_T.IDS` and `IDST9`.
- Then the default configuration's tree (root = `beo4_start_button_id`), then the user's tree (root = `beo5_start_button_id` = `start_button_id`). In the reference: Beo5 474/513 of 515 buttons.
- The tree follows the XML: `root` → `zones` → `zone` → (`scene`) → `source` → `source_item` → `source_subItem`, plus `hardKey` at every level. `product` elements are skipped (their `source` children are attached directly to the zone). Elements with `nNoDisplay` are skipped.
- A button that is identical to an existing one (all fields, lists and children) is reused instead of being added. IR codes and Beo6 actions are deduplicated the same way.
- Multi-page menus are realized as extra page records with NAV_LEFT/NAV_RIGHT buttons (`pages_number`, `current_page`).

### The screen keys (Digits, Back, Scene)

Below the screen sit three fixed glass keys, printed "+", "↺" and "⌓" (left, middle, right) **[device]**. In the file they are children with `SOFT_KEY` on the screen they apply to, in row 5 and column 0/1/2 (`nRowFinal="5"`, `nColumnFinal` 0 = Digits, 1 = Back, 2 = Scene). In the XML they are `<hardKey stButtonType="softKey">` with the names `…\Digits`, `…\UPBack` and `…\Scene`; the serializer sets `HOOVER` and `SOFT_KEY` on them (BUTTON_T.PerformAdditionalAdjustments) and, for Scene, the destination type SCENE **[code]**.

**The firmware does not use the fixed records 1-3 as a substitute for Back.** A file in which zones, sources and submenus did not have their own UPBack gave a Beo5 where the Back key did not work anywhere **[device]** (see "Confirmed on a real Beo5"). B&O's own emulator falls back on `<resource>`'s UPBack (EmulatorBL.PopulateHardKeys); the firmware does not, at least not for Back. Whether it does so for Digits and Scene has not been tested; B&O's own sources (e.g. `zones\Standard\BeoVision7-40\TV`) have no Digits key of their own, so it must come from record 1 **[hyp]**.

B&O's pattern, counted in `ConfigurationDefault.xml` (180 screen keys), in `XMLFileDefault.xml`, in the templates in `GlobalKeySpecification.xml` and `Commands\NavigationHardkeys.xml`, and in the references (**[V-ref]** for the serializer's part):

| Screen | Digits "+" (column 0) | Back "↺" (column 1) | Scene "⌓" (column 2) | Source |
|---|---|---|---|---|
| The zone list (`<zones>`) | `zones\Digits` with its own keypad | `zones\UPBack`, `stLeave="Back 2"`; the serializer sets `SETUP_ONLY_BACK` | `zones\Scene`, `stLeave="Back 3"` | XMLFileDefault.xml; ConfigurationDefault.xml records 132/133 |
| The zone (source list) | the rule engine adds a digits page (NavigationHardkeys "DefaultKeysForSourceSelectionScreen", codes for the zone's IR receiver) | `…\UPBack`, `stLeave="LAST source"` (GlobalKeySpecification "UPBackForZone", added by ZoneBL.AddZone via XmlParser.NewZone); the serializer sets `SETUP_ONLY_BACK` on the zone's first UPBack child | the zone's own `<scene>` | `zones\Standard\UPBack` (record 398: `LEAVE_LAST`, target 0x400) |
| Source (e.g. TV) | only if the product file has one (e.g. CD\Track) | **none** | the zone's scene (the serializer adds it) | record 354: children …, 211 (the scene) |
| AV/PandP source inside a source | - | `…\UPBack`, `stLeave="ABSD <zone> <zone>"` (ApplyRules approx. lines 1190/1330/1583: NewNodeUPBackAv/PandP) | the zone's scene | 18 of them, e.g. `…\TV\Av\RADIO\UPBack` |
| Submenu (source_item with children) | `…\Digits` on some (Track, Select, BalanceLR) | `…\UPBack`, `stLeave="BACK 2"` on those for which the product file provides one (Text, Track, Select, Bass, Treble …); `…\Text\UPBack` also sends EXIT | the zone's scene, or its own `…\Scene` with `LAST SCENE`/`BACK 3`/`BACK 4` | 38 UPBacks, 19 with "Exit Text" |
| The digits page (`…\Digits` with children) | `…\Digits\Digits`, `stLeave="Back 2"` | `…\Digits\UPBack`, `stLeave="Back 2"` | `…\Digits\Scene` (`Back 2`), otherwise fixed record 3 | 23 of them |
| The scene | - | - | `…\Scene\Scene`, `stLeave="Back 2"` (closes the scene) | GlobalKeySpecification "SceneDefault" |

The zone's scene. A new zone in B&O's tool gets `<scene>` from "SceneDefault" (ZoneBL.AddZone): the button "Zone..." (`stLeave="Abs zones"`, to the zone list), quick zone change (fixed record 5) and the scene key with `stLeave="Back 2"`. The serializer reads `<scene>` before the zone's other children and gives all records under the zone the scene's id (`SceneButtonId`); every screen with children gets the scene as its last child, a multi-page screen after the page's buttons and before the global keys, and a multi-page zone also on its wrapper (SetSceneId). The digits page gets it too and immediately swaps it for record 3. **[V-ref]** (modeltest, pagetest).

Sharing of records. The scene id is part of the comparison of identical records (BUTTON_T.HaveSameFieldsWithThisContainer), so records under a zone are never shared with the base file's. All zones' scenes are identical and shared (the scene's own records have scene id 0), except that the scene gets the zone's page in the zone list as its `current_page`. A zone's UPBack is never shared with an earlier zone's, because `SETUP_ONLY_BACK` is set after the comparison. **[V-ref]**

The physical BACK key (fixed record 12) does not navigate at B&O: the default and almost all products' `Back` have `stLeave="Rel 1"` and send EXIT or BACK to the active source (over 4 000 occurrences in the program's files). The exception is the teletext submenu (`…\Text\Back`, 19 of them), where it also has `BACK 2`. Going back is the screen key's job. **[code]**

The compiler (`web/js/cfg/compile.js`) now adds: on the zone, UPBack with `LAST source` first and the zone's scene last; on every submenu (and each of its pages), UPBack with `Back 2` and the scene; on every source (and each of its pages), UPBack with `ABSD <zone> <zone>` and the scene; the digits page as before. The source's UPBack is like B&O's on the AV/PandP sources (records 251/342): the type `HOOVER | SOFT_KEY | LEAVE_ABSD`, `leave` = `leave2` = the zone's record (for a multi-page zone, the wrapper), one record per zone, shared by the zone's sources and their pages, created where the first source uses it **[V-ref]**. Deviation from B&O: ordinary sources get an UPBack, which B&O's own do not have, because the firmware does not provide one by itself. `Back 2` does not work there (see "Confirmed on a real Beo5", second trial). Not done: the zone's digits page from the rule engine (requires the zone's IR receiver) and the rule engine's icons for the screen keys (`stImage` = `Images\UpBackT9.bmp` etc., Beo6 images). The zone list's own UPBack comes unchanged from the base file (record 477, without row 5/column 1, because XMLFileDefault.xml only has `nPrefered…`); it is of no consequence, since there is nothing to go back to.

### Texts **[V-ref]**

- `strings` points to an index of `strings_count` u32 pointers; each points to a null-terminated **UTF-16LE** string in the heap. Index 0 is the empty string.
- Identical texts are shared. `…` (U+2026) is replaced with `...`.
- Texts in Arabic character ranges (U+0600–06FF, U+0750–077F, U+FB50–FEFF) are stored with the characters in reverse order **[code]**.
- The physical keys' "text" is a single control character (e.g. U+0001…U+0016), which the firmware presumably uses as a key id **[V-ref]** for the values, **[hyp]** for the use.

### Images **[V-ref]**

Image record (16 bytes): `id` u16, `type` u16 (always 0 in practice), `width` u16, `height` u16, `size` u32, pointer u32. The data is a **complete BMP file** (`BM…`), 4-aligned:

- If the image has at most 255 colours, the tool produces an 8-bit palette BMP with RLE8 compression (standard `BI_RLE8`: pairs of count+index, `00 n` + n raw indices with even padding, `00 00` at end of line, `00 01` at the end). The header fields `bfSize`, `bfOffBits`, `biBitCount=8`, `biCompression=1`, `biSizeImage` and `biClrUsed` are adjusted.
- Otherwise the original 24-bit BMP is stored unchanged.
- Beo5: `width`/`height` are taken only from the lowest byte of the BMP header (bug in the tool: `byte >> 8`), so they are wrong for images over 255 pixels; **[hyp]** the firmware probably reads the dimensions from the BMP.
- Beo6: the image is rotated first (`BitmapUtilities.RotateImage`), and the rotated dimensions are written into the record.
- Images that no button uses are removed, and the ids are renumbered. Formats other than BMP are converted to 24-bit BMP first.

### Font **[V-ref]** (Beo6 fully, Beo5 with one character)

The firmware has the common characters itself. The configuration carries only extra glyphs:

- Beo5: the characters > U+0100 that are actually used in the texts (none, if everything is Latin-1).
- Beo6: always U+007F–U+03FF (897 glyphs in the reference, approx. 157 KB) plus used characters above that.

Four tables: `unicode[n]` (u16, ascending), glyph data, `width[n]` (u8), `offset[n]` (u32, offset into the glyph data). A glyph is `width × font_height` bytes, one byte per pixel (greyscale 0–255), row by row. The glyphs come from `Fonts\font_*.xml` (pre-rasterized; there is no TrueType rendering during serialization). Fields for kerning/bearing exist in the class but are not serialized.

### Beo6 actions **[V-ref]** for layout, **[code]** for meaning

Action record (12 bytes): `id` u16, `type` u16 (`ACTION_ID`, e.g. 0x0201 NAV_TO_PAGE, 0x0301 WIFI_SCAN, 0x0403 EXEC_QUERY_STRING), number of parameters u32, pointer to u16 parameters. Attached to containers via the action id list and the event types (same `EVENT_ID` as IR, see below; 10–38 are app events such as `ON_DRAW_PAGE`, `QUERY_RESULT`, `LISTVIEW_SELECTED`). These drive the Beo6's Wi-Fi/BeoNet screens and are not needed for pure IR use.

## 3. IR commands

### Code record (12 bytes) **[V-ref]**

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | `id` (= index) |
| 2 | u8 | `protocol` |
| 3 | u8 | `flags` |
| 4 | u32 | `size` = length of the data block in bytes |
| 8 | ptr | data block in the heap (u32 words) |

`protocol`: 0 = B&O F0, 1 = B&O F1, 2 = B&O F17, 3 = B&O F20, 4 = B&O FDA, 5 = NEC, 6 = RC5, 7 = BITSTREAM, 8 = RAW, 9 = pause, 30 = Wi-Fi (Beo6 only), 255 = unknown.

`flags` (B&O codes only): 0 = send as given, 1 = use the active source's address, 2 = as 1 but replace VTR, 3 = TV if no source, 4 = RADIO if no source, 5/6 = link versions of 3/4. In the XML it is written as `stIR="1"` … `"6"` together with the command name in `stShortPressCommand` etc. The physical keys in the default configuration use this, so the same key follows the selected source.

A button has a list of (event, code id). Events: 0 short press (`stIR`), 1 long press (`stIRLong`), 2 held down (`stIRContinuous`), 3 release, 4 delayed/on panel off (`stIRDelay`, `stIRDelayTimer`), 5/6/7 = 0/2/1 in the second state (`stIR2`, `stIRContinuous2`, `stIRLong2`), 24 app-triggered (`stAppEventSendIr`). Several codes separated by `+` in the attribute become several list elements with the same event = a macro, sent in order. **[V-ref]**

### B&O's own codes (protocols 0–4): one (FDA: possibly two) 32-bit word **[V-ref]** for F0/F1, **[code]** for the rest

The text form is `F0:<address>:<command>` / `L_F0:…` / `F1:<address>:U_<unit>:<command>`. Command names are looked up in `Commands\Commands.txt` (name → hex value), addresses in a fixed table (TV=0, RADIO=1, AUX_A=2, AUX_V=3, V_TUN=4, VTR=5, CDV=6, V_CAM=7, VTR2=8, TEXT=9, SAT=10, PC=11, …, ALL=15, A_TUN=16, TP=17, CD=18, PH=19, TP2=20, …, LIGHT=27, CONTROL=28, …).

- F0: `link<<31 | address<<23 | command<<15`. Examples: `F0:TV:TV` = `0x00400000`; `L_F0:RADIO:CD` = `0x80C90000`.
- F1: `link<<31 | 1<<28 | address<<23 | unit<<20 | command<<12`. Example: `F1:LIGHT:U_3:LIGHT` = `0x1DB9B000`.
- F17 (17 bits, left-aligned): `IIFF IIEE A CCCCCCCC` – IR address (IRA1–IRA10 → fixed 4-bit codes, split in two), format (1), expansion bit, AV bit, command.
- F20 (20 bits): `IIFF IIEE A UUU CCCCCCCC` – as F17 plus a 3-bit unit (format 2).
- FDA (format 3): header as F20, then length and data type (`PNO_GROUP_SRC_SEL`=1, `FUNCTION_EXEC_ACTION`=21, `FUNCTION_SET_TO_VAL`=22, `DUAL_FUNCTION`=40, `IR_ADDR_ROLE_SET`=41) and up to 32 data bits; takes one or two words.

The word is B&O's own data link frame; the firmware handles carrier frequency (455 kHz) and timing. That side has not been examined here.

- Pause (protocol 9): one word = milliseconds (`stIRDelayTimer="1500"` → 1500). **[V-ref]**

### Third-party codes (protocols 5–8) **[V-ref]** (one example of each, taken verbatim from `ThirdParties\Home Automation`)

In the XML a third-party code is one text in `stIR` (or `stShortPressCommand`) with `#`-separated `name=value` pairs, e.g.:

```
NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=1110…#ALTBIT=#MARKFLANK=538#SPACEFLANK=571#SPACE2FLANK=1708#PRESIGNALHI=8980#PRESIGNALLO=4531#Pause1=68980#Pause2=38980#Carrier=38#REPEATSIGNAL=0#Comment=…
```

The data block is a series of u32 words. A `Carrier` under 100 is multiplied by 1000, so the field is in **Hz**. The timings are written unchanged; their magnitude (NEC header 8980/4531, bits 538/571/1708) shows that the unit is **microseconds** **[hyp, but well-founded]**.

**NEC (5), 20 words = 80 bytes** – pulse-distance coding with a fixed "mark" and two "space" lengths:

| Word | Field | XML key |
|---|---|---|
| 0 | number of repeats | `NumSignalReps` (default 0) |
| 1 | timeout | `IRTimeout` (default 0) |
| 2 | alternative type (see below) | |
| 3 | carrier frequency in Hz | `Carrier` |
| 4, 5, 6 | mark, space for 0, space for 1 | `MARKFLANK`, `SPACEFLANK`, `SPACE2FLANK` |
| 7, 8, 9 | the same for the alternative signal | `ALTMARKFLANK` … (default = the main signal's) |
| 10, 11 | preamble: pulse, pause | `PRESIGNALHI`, `PRESIGNALLO` |
| 12, 13 | the same for the alternative signal | `ALTPRESIGNALHI`, `ALTPRESIGNALLO` |
| 14, 15 | pause after signal / between repeats | `Pause1`, `Pause2` |
| 16 | number of bits | length of `BITS` |
| 17 | pointer to bits (MSB first, padded to whole bytes) | `BITS` |
| 18 | number of bits in the alternative signal | length of `ALTBIT` |
| 19 | pointer to alternative bits | `ALTBIT` |

Which space length means 0 and which means 1, and the precise role of `Pause1` versus `Pause2`, are not confirmed **[hyp]**.

**BITSTREAM (7), 18 words = 72 bytes** – like NEC without words 6 and 9 (no `SPACE2`): reps, timeout, alt type, carrier, mark, space, alt mark, alt space, pre-hi, pre-lo, alt pre-hi, alt pre-lo, pause1, pause2, number of bits, bit pointer, number of alt bits, alt pointer. Here each bit is a time span with (1) or without (0) carrier, of length mark or space respectively **[hyp]**. Used for e.g. Manchester-like protocols.

**RC5 (6), 3 words = 12 bytes**: carrier frequency in Hz, RC5 word, `Pause1`. The RC5 word = `(ADDRESS & 0x1F) << 6 | (CODE & 0x3F) | 0x3000` for `CODE ≤ 63`, otherwise `| 0x2000` (extended RC5: field bit inverted). The toggle bit (0x800) is 0; the firmware must toggle it itself **[hyp]**. Example: address 30, code 51 → `0x37B3`.

**RAW (8), 10 words = 40 bytes**: reps, timeout, alt type, carrier frequency, number of flanks, pointer to a u32 list, number of alternative flanks, pointer (0, 0 if none), pause1, pause2. `ListOfFlanks=$0374,$03B8,…` are hex durations, alternating pulse and pause, the first being a pulse **[hyp for the order]**.

**Alternative type** (word 2): 0 none, 1 `AltSigWhenRepressed` (switch on every new press, i.e. toggle), 2 `AltSigWhenRepeat` (alternative signal as repeat, e.g. NEC repeat), 3 `AltSigWhenKeyDownUp`, 4 `AltSigWhenReleased`, 5 `REPEATSIGNAL=1` without the others.

Oddities a new serializer must imitate or deliberately avoid **[V-ref]**:

- If `ALTBIT=` is empty, the text after `REPEATSIGNAL=` is used as the bit string (typically "0" or "1" → one alternative bit).
- The protocol is chosen by a text search in the whole string (`RC5`, `BITSTREAM`, `NEC`, `RAW`), so e.g. a comment containing "NEC" in a RAW code can select the wrong parser.
- The bit and flank lists are placed in the heap *before* the code block itself.

The firmware's relocation routine fixes exactly the pointers at offsets 0x44/0x4C (NEC), 0x3C/0x44 (BITSTREAM) and 0x14/0x1C (RAW) in the data block, which confirms the word positions above. **[V-fw]**

### What does this mean for import from public IR databases?

- The format is open enough: **RAW** takes an arbitrary list of pulse/pause times plus carrier frequency, so anything that can be expressed as timings (Pronto hex, LIRC raw, IRDB via protocol decoding to timings, Flipper `.ir` raw) can be converted mechanically. The NEC family and RC5 have compact forms.
- Limits to resolve on a device: the maximum number of flanks, whether repeat on a held key requires `stIRContinuous` + alt type, and the unit of the timings.
- Of the 889 files in `ThirdParties\`, only the 48 in `Home Automation` contain real third-party IR sequences (324 NEC, 386 BITSTREAM, 346 RAW, 169 RC5). `CCDB (US ONLY)` and `PUC Sources` (841 files) contain only B&O commands: they assume that a B&O TV translates to the device's own codes via its PUC. So they are not a source of third-party codes.

## 4. Beo5 versus Beo6, and versions

| | Beo5 | Beo6 ("T9") |
|---|---|---|
| Format version (header) | 0.46 | 0.23 |
| Firmware in the 6.84 package requires | exactly 0.46 **[V-fw]** | exactly 0.23 **[V-fw]** |
| Screen in header | 640×120 | 320×240 |
| Header | 0x64 bytes | 0x70 bytes (static/dynamic count + action table) |
| Button record | 84 bytes | 104 bytes (class, actions, "opened" rectangle) |
| Container classes | button only | button, text field, list, text box |
| Font in the file | only used characters > U+0100 | always U+007F–U+03FF + used ones |
| Images | BMP as is | rotated first |
| Extra code protocol | – | 30 = Wi-Fi command (one word) |
| Default file | `ConfigurationDefault.xml` | `ConfigurationDefaultT9.xml` + `SetupMenu\Setup-en\WifiSetup.xml` |
| Smallest file (empty user configuration) | 55 448 bytes | 292 692 bytes |

Magic (`Beo5Cfg`), CRC, pointer convention, texts, image records, code records and IR data blocks are the same.

The version number is a constant in the serializer (`Beo5Config.minorVersion = 46`, `Beo5Config_T9.minorVersion = 23`). Older format versions cannot be inferred from the 6.84 package. The user's XML has its own version (`stVersion`, e.g. "2.7"), which does not end up in the binary file. Since the firmware requires an exact match, a serializer belongs with one specific firmware version; the tool ensures this by updating the firmware before the configuration is sent.

## 5. Dependence on B&O's servers

- The program starts in `LogInForm`. With the **"Work offline"** checkbox, `LogInBL.Connect` simply sets `bAuthSuccedded = true` without any network call. Otherwise the SOAP service `https://producttools.bang-olufsen.dk/DownloaderForCT3.50/Beo5ConfigTool.asmx` is called (`AuthUserLDAP` etc.). **[code]**
- The path XML → `Serialize.bin` → `SendConfiguration` contains **no** server calls (no references to the web service proxy in the `Serializer` namespace, `SerializeFrm` or `ProgressBarForm2`). **[code]** The reference run produced valid files entirely without network. **[V-ref]**
- The server is used for login, updating product/language files and firmware, and for storing customers' configurations. None of this goes into the binary file: there is no signature, licence or dealer id in the format, only the CRC.
- The forum statement that v6 requires a B&O account is thus true of the normal login path, but not of the format or the transfer.
- Remarks: the tool can store user name/password in the registry ("Remember"), and it contains a `TrustAllCertificatePolicy`. Not examined further.

## Confirmed on a real Beo5 (2026-12-06)

The owner's own Beo5 (firmware 1.45b) received the trial design `designs/trial-room-picture.bin` (first version, built by [`analysis/trial_room_picture.mjs`](trial_room_picture.mjs)). The file was accepted. Photos: `designs/fotos/small/IMG_5413.jpg` … `IMG_5419.jpg`.

1. **Pixel geometry.** "Room picture B" (pieces of 106×48 pixels) filled the screen exactly as one continuous picture, 4 rows × 3 columns below the title bar, without gaps or overlap (IMG_5414). "Room picture A" (213×25 pixels) was drawn at its own pixel size: the pieces overlapped horizontally and left gaps vertically (IMG_5418). A button cell (213×25 units) is thus approx. 106×48 pixels, the screen approx. 320×240 pixels; 0.5 pixels per horizontal unit and approx. 1.9 per vertical unit (25 units = 48 pixels). The columns start at 0, 213 and 426 units = 0, 106.5 and 213 pixels, so the left column is 106 pixels and the other two 107; whether the middle piece should be 107 wide cannot be decided from the photo (a one-pixel gap is not visible). The compiler uses 106×48 (`IMAGE_SLOTS.cell`), which fits in all columns.
2. **Images are not clipped.** An image larger than the cell is drawn at full size across the neighbouring cells and wraps horizontally, so its right end appears on the left side (the test images 320×120 and 640×120, IMG_5416 and IMG_5419). The compiler therefore now rejects images wider or taller than 106×48 (error, not warning). B&O's logos (92×21) and icons (15×15) fit.
3. **The touch areas.** All 12 cells correspond to their position: a press on piece N opened the submenu "Cell N" (IMG_5415 shows cell 1). The pictures sit in the cells with the left column left-aligned, the middle centred and the right right-aligned, like the texts (IMG_5417).
4. **The title bar** shows "Charging" while the remote is in the charger; the firmware then replaces the screen's title (IMG_5413-5415). Nothing to fix.
5. **The screen keys** are three glass keys below the screen, printed "+", "↺" and "⌓" (left, middle, right). **Back did not work anywhere** in the file where zones, sources and submenus did not have their own UPBack; so the firmware does not fall back on record 2 (see "The screen keys"). The owner thinks the physical BACK key did not go back either; that is B&O's intended behaviour (`stLeave="Rel 1"`, sends EXIT/BACK to the source).
6. **The zone screen** (IMG_5413) showed five sources of type "other" (stored as `andet` at the time): four down the middle column and the fifth in the right column, row 1 - the positions B&O's rule engine also gives (ApplyRules.GetNextPreferedPositionSourceSelection). The text "Billede 640x120" ("Picture 640x120") is right-aligned and wider than the cell's approx. 107 pixels and therefore ran into the middle column's "Room picture A". The positions were correct; the text was too long for the cell. A text of more than approx. 12-13 characters thus cannot fit in one cell (measured: approx. 7.5-8.5 pixels per character).

**Second trial** (same day, `designs/trial-room-picture.bin` of 73 308 bytes, with its own screen keys on all screens; the owner's description, no photos):

7. **Back in a submenu works.** Cell N › ↺ (`Back 2`) went back to the source.
8. **Back on a source screen does not work.** Room picture B › ↺ (`Back 2`) did nothing visible; the remote stayed on the source. Probably selecting a source (destination type SOURCE, ENTER_VIDEO/AUDIO) resets the screen stack, so there is nothing to go back to **[hyp]**. That also explains why B&O never puts `Back 2` on an ordinary source, and why sources inside a source (AV, PandP) get `ABSD <zone> <zone>`, an absolute jump. The compiler now gives the sources that (third version, 73 392 bytes); confirmed in the fourth trial, item 14.
9. **The page buttons are touch areas.** In the source "Pages" (15 buttons, two pages), a press in the left and right corners of the title bar changed page (the records "<-" and "->": left 0 and 426, top 0, 212×21, NAV_LEFT/NAV_RIGHT). A press in the middle of the title bar does nothing.
10. **The zone screen** showed the three sources (all "other") down the middle column without overlap.
11. The zone's own Back (`LAST source`) has not been tested yet.

**Fourth trial** (same day, `designs/trial-room-picture.bin` of 175 864 bytes; the owner's description and a close-up of the third trial):

12. **The cell is 107×50 pixels, not 106×48.** A close-up of the 106×48 pieces (third trial) showed approx. 2 pixels between the rows and approx. 1 pixel between the columns. The screen is 320×240 pixels: the title bar 20 units = 40 pixels, a row 25 units = 50 pixels (40 + 4 × 50 = 240), i.e. 2 pixels per vertical unit and 0.5 per horizontal unit. With pieces of 107×50, taken from a 320×200 picture at x = 0, 106 and 213, the pictures are completely continuous ("pictures are shown correctly"). The compiler now uses 107×50 (`IMAGE_SLOTS.cell`) and rejects larger images. Item 1's estimate of 1.9 pixels per vertical unit is thereby superseded.
13. **24-bit images are shown.** "Large picture" (a landscape with smooth colour gradients; the pieces have more than 255 colours and are therefore stored as 24-bit BMP) was shown correctly.
14. **Back on a source screen now works** with `ABSD <zone> <zone>` (item 8): source › ↺ leads to the zone.

## Reference run

`python -I analysis/cfg_refrun.py default` and `… irtest`:

- Copies the necessary program files to `vendor/work/cfg/tool` (the original folder is not touched), loads `Common.dll` and `Beo5ConfigToolBL.dll` in 32-bit Windows PowerShell 5.1 and calls `ConfigSerializer.SerializeXML` via reflection. `Beo5CT.exe`, the ocx and `DriverInstaller.exe` are not started.
- Required adjustments: `ConfigToolCommonParameters.stStartupPath` and `System.Windows.Forms.Application.startupPath` are pointed at the copy (fonts and `WifiSetup.xml` are found via `Application.StartupPath`), `ScreenPositions` is initialized, and error logging is turned off (`Log` otherwise writes to `\debug.htm` in the root of the drive).
- Deviations from the real path: `RemoveUnnecessaryStuff` and the Beo6 translation of button captions are skipped, and the user configuration is `XMLFileDefault.xml` (empty) or the same with a hand-written zone respectively – not a configuration that has been through the tool's rule engine (`ApplyRules`).

| File (in `vendor/work/cfg`) | Contents | Size | Result in `cfg_parse.py` |
|---|---|---|---|
| `ref_beo5_default.bin` | Beo5, empty user configuration | 55 448 | no deviations; 515 buttons, 192 texts, 4 images, 167 codes |
| `ref_beo6_default.bin` | Beo6, empty | 292 692 | only the id oddity in record 141; 826 containers, 21 images, 55 actions, 897 glyphs |
| `ref_beo5_irtest.bin` | Beo5 + zone with one button per IR protocol | 57 536 | no deviations; all IR fields as described |
| `ref_beo6_irtest.bin` | Beo6 + the same zone | 294 624 | as `ref_beo6_default` |

The other references (`modeltest`, `pagetest`, `imagetest`, `keytest`, `digitstest`, `botest`) are produced by `node web/tests/cfg/make-ref.mjs`, which translates a design into B&O's XML and runs the same serializer; `compileDesign` must reproduce them byte for byte (`web/tests/cfg/refcompare.test.mjs`). Since 2026-12-06 the translation also writes the screen keys and the zone's scene (see "The screen keys"); the sizes are now 62 624, 63 604, 60 012, 63 092, 69 196 and 76 860 bytes, and all six are still byte-identical with the compiler's.

Two runs with the same input give bit-identical files (no timestamps). "Matches" here means: an independently written parser, built on the layout description, reads the whole file, CRC and size agree, all pointers land within the file, and all cross-references (text, image, code, button ids) are valid. An independent serializer has **not** been written and compared byte for byte.

## Beo6 ("T9"): compilation and proof (2026-12-06)

The compiler (`web/js/cfg/`) now also produces Beo6 files from the same design. **No Beo6 has been tested**; everything below has been read in B&O's T9 code and confirmed byte for byte against B&O's own T9 serializer **[V-ref]**.

### Screen and geometry **[code] [V-ref]**

- The screen is **landscape 320×240 pixels**, and the configuration's units are pixels (Beo5Config_T9: `screen_width = 320`, `screen_height = 240`; ScreenPositions `BEO5_SCREEN_WIDTH_T9`). The panel's GRAM is 240×320 ([07-beo6-hardware.md](07-beo6-hardware.md)), i.e. the panel is mounted rotated; that is why the tool rotates the images (below).
- Screen type "6x3" (the one sources and buttons get): **4 rows × 3 columns, cells of 98×44** with left edge x = 6, 111, 216 and top y = 30, 79, 128, 177 (`AddBeo5CoordonatesToScreenPosition6X3_T9`). The title bar is above y = 30: the menu text (fixed record 4) 240×28 at (40, 1); the page areas 90×35 at (0, 0) and (243, 0) (`BUTTON_T_T9.SetNavLeft/SetNavRight`).
- **The screen keys are areas on the screen**, row 5: 98×14 at y = 226, x as the columns (`AddLastRow_T9`). The rule engine gives them the icons `ImageDigits` ("+"), `ImageUpBack` (back arrow) and `ImageScene` (half circle) = `Images\DigitsT9.bmp` etc., 24×14 (`ApplyRules.AddImagesForSoftKeys`, run for both models); in the base file they are images 14, 13 and 15. The scene (`<scene>`) also gets `ImageScene`.
- Images: `BitmapUtilities.RotateImage` = 270° followed by `Rotate180FlipX` = **mirroring along the diagonal**: the design's pixel (x, y) becomes pixel (y, x) in the stored BMP, width and height swap, and the image record gets the rotated dimensions. A 98×44 cell is thus stored as 44×98. The largest image is one cell, 98×44 in the screen's orientation (as on Beo5, an error if it is larger; whether the Beo6 clips is unknown).
- Text length: the Beo6 font's letters in Latin-1 are on average 8.5 pixels wide (lower case 7.5), approx. 11 characters per cell (ASCII lives in the firmware and has not been measured).
- The values are in `web/js/design/models.js` (`MODELS.beo6`, `supported: true`, `confirmed: false`) and in `SCREEN_GRID_BEO6`/`IMAGE_SLOTS_BEO6`/`formatFor('beo6')` in `web/js/cfg/index.js`.

### The firmware's validation (T9.bin 3.40, the routine at 0x080D1B58) **[V-fw]**

Fully disassembled with `analysis/cfg6_fw_validate.py` (address = file offset + 0x07FFFFE0). In order: version exactly `0x00170000`; `size` > 0x8C and ≤ **0x01000000 (16 MB)**, which is exactly the configuration area in flash (0x106C0000 up to the animation at 0x116C0000); CRC; signature; `start_button_id ≤ buttons_count`; the pointers to the container, string, image and code tables may lie at most `size` after `start_address`; `buttons_count ≤ 30000` ("Too many containers"). Per container: `id < buttons_count`, `left`/`top` in −1000…1000, `caption < strings_count`; for buttons (class 0) also: the image list's and child list's pointers within the file, number of children ≤ `buttons_count`, and with leave type REL/ABS or a NAV bit: `leave < buttons_count`, `leave ≠` own id, and the target's `leave` must not point back to the record; with BACK: `leave ≤ 0xFE`. Finally: every text pointer within the file, and every image within the file and starting with `BM`. Image, code and action ids are not checked. `validate.js` does the same plus extra cross-checks.

### What the T9 serializer does differently from the Beo5's **[code] [V-ref]**

- Header, container record and actions as in section 2. The heap's order per container: action ids, action events, then (for buttons) images, codes, events, children. Action parameters live in the structure part after the action table, each aligned to 4.
- **Dynamic containers** (the Wi-Fi screens' lists, text fields etc., `nCanBeCompressed`) come last; the user's records are inserted before them, and all references to them are shifted (id fields, children, `leave`/`leaveLong` when the leave type does not have bit 0x8000 or 0x1000000 respectively, and action parameters; e.g. NAV_TO_PAGE). Record 141's id field is a dynamic record's id and is shifted along.
- **Fixed screen keys**: after the build, every record with children gets the fixed records 1 (Digits), 2 (Back), 3 (Scene) for each slot in row 5 (column 0/1/2) where it has no child; a `<scene>` with pages does not count as a scene key (`Beo5Config.CheckChildrenPlacement` + `Beo5Config_T9.AddDefault*`; empty on Beo5).
- Screen keys are DISPLAYABLE (`SetDisplayableMaskForSoftKey`), "Back" also BACK_BTN; the scene gets the T9 rectangle.
- **Alignment** (`nAllignType`, `SetAlignType`) for all non-physical buttons: column 0 → 1 (left), column 2 → 2 (right), otherwise 0; buttons with an image without a placement bit 0; records without their own XML element (page buttons, page records) 0.
- Glyphs: always U+007F–U+03FF (in the base file) plus used characters above that from `Fonts\font_t9_*.xml` (height 24).
- The Back pattern in the T9 default configuration is the same as on Beo5 (the rule engine is shared; ConfigurationDefaultT9.xml has `LAST source` on the zone, `BACK 2` on submenus, `ABSD <zone> <zone>` on sources within sources). The compiler therefore uses the same pattern as on Beo5 (including the source's `ABSD`), with T9's rectangles and icons. That "Back 2" does not work on a source screen has only been seen on Beo5.

### References and byte identity

`node web/tests/cfg/make-ref.mjs <name>6` translates the design to XML with T9's coordinates and the rule engine's icons and runs `cfg_refrun.py run … --t9`. Byte-identical with `compileDesign` (`refcompare.test.mjs`): `modeltest6` (all IR types, macro, pause, long press, colour, submenu, pages), `pagetest6` (14 zones, multi-page sources and submenu), `imagetest6` (images with and without text, in a submenu and on pages), `keytest6` (zone and source keys, sharing), `digitstest6` (own digits pages), `botest6` (B&O sources from the guide) and `glyphtest6` (Cyrillic from `font_t9_beofont_cyr.xml`, ★ without a glyph); also an empty design = `ref_beo6_default.bin` = the embedded `base-beo6.js` (292 692 bytes; the JS file is 418 796 characters, produced by `analysis/cfg6_base.mjs`).

**B&O's T9 serializer is not deterministic** for images whose rotated width is not divisible by 4: it saves the rotated image with GDI+, whose padding bytes at the end of each row are not zeroed, and reads the file again with the padding bytes as a pixel (the same bug as on Beo5, `IMAGE_T.CompressBitmapFile`). The base file's image 0 (ArrowUp, 15 wide) came out in three of approx. ten runs with an extra palette colour (e.g. `9e0000`) and a different padding pixel. `make-ref.mjs` therefore tries up to four times, and `refcompare.test.mjs` accepts only that difference after a strict check (same dimensions, the base file's palette is the beginning of B&O's, the differences lie only in the lines' last pixel) and compares the rest byte for byte. For the same reason the test images have a height divisible by 4. The compiler itself writes zeros in the padding.

Known differences from B&O's real tool (not from the serializer): the reference run does not have the tool's global XmlParser loaded, so page records get alignment 0; in the tool they may get alignment according to column (they are not shown as buttons). The text translation (`LanguageIntermediary`) and `RemoveUnnecessaryStuff` are skipped as for Beo5.

### Only on a real Beo6

Whether the screen shows the cells, the title bar and the screen key areas as above; whether images are clipped; whether the firmware falls back on the fixed screen keys (on Beo6 the serializer adds them explicitly, so the question matters less than on Beo5); whether "Back 2" works on source screens; the text length with the firmware's ASCII glyphs; and whether 16 MB can be transferred and stored in practice.

## Open questions

1. **Not tested on a device.** Everything about the firmware's interpretation beyond validation and relocation is inferred, in particular the time unit (µs), the meaning of mark/space in NEC versus BITSTREAM, the polarity of the first flank in RAW, `Pause1`/`Pause2`, `NumSignalReps` and `IRTimeout`.
2. The firmware's IR transmission (the routine that reads the code blocks) has not been disassembled; doing so would settle item 1 without a device, and show the limits on the number of flanks/bits.
3. The Beo6 firmware's validation has now been read completely (see the Beo6 section above): the limit is 16 MB. The Beo5's limit is 2 MB.
4. Where in flash the configuration is placed, and whether `start_address = 0x08010000` is the actual address (the firmware image itself is linked to `0x08000000` according to the literal references, which would overlap). The relocation routine makes the question harmless for the file format, but it belongs to the firmware/USB track.
5. A real user configuration (with products, channels, logos, hidden buttons) has not been serialized. The fields `hide_group`, `channel`, `channel_group`, `channel_delay`, `zeroes_before_channel`, `disablePattern`, `nIRPowerMode` and `nAllignType` are only located, not explained. They are set in `BUTTON_T.ParseButtonRecursively`/`ReadButtonFromXmlNode` (approx. 1 500 lines, only skimmed).
6. The rule engine (`ApplyRules`, `ZoneBL`: approx. 9 000 lines), which turns product choices into buttons with positions (`nX`, `nRowFinal` …) and chooses between the `stIRVideoOp1…6` variants according to the Option setting, has not been analysed. A new client can either recreate it or generate the button tree directly.
7. Beo6: the meaning of the duplicate record (record 141 with a foreign `id`), the "opened" rectangle and the action parameters has not been examined; `UI_ACTION_T.Parse` has only been read for the serialization part.
8. The F17/F20/FDA encoding has only been read in the code; no reference binary contains them.
9. What the ocx does with `Serialize.bin` before it is sent (splitting, telegram headers) is the USB track's domain.
