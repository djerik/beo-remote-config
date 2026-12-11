# Plan: from skeleton to a tool that can replace B&O's

Written 2026-11-28. Builds on the analyses in `analysis/01`–`04`. The list of the B&O tool's features is inferred from the structure of the decompiled code and from the program's data folders, not from using the program. Features may therefore be missing, and some may be weighted wrongly.

## Requirements

- **It must be possible to create the configuration without the remote being connected.** Editor, preview, validation and save/open must not depend on a connection. The remote is only needed for the last step, sending. Model (Beo5 or Beo6) and hardware revision are therefore chosen in the editor and checked against the real device when it is connected.

## Where we stand (updated 2026-11-29)

| Part | Status |
|---|---|
| Connection via WebUSB | Confirmed against a real Beo5 (firmware 1.45b, hardware revision F) on Windows 11 with WinUSB via Zadig. |
| USB protocol | Version info and service counters read from the real device; the replies match the analysis. Sending a configuration is built and tested against a simulated device, not a real one. |
| Configuration format | Compilation in the browser (`web/js/cfg/`), byte-identical to B&O's library on reference designs. The base file is in the code. |
| Editor | Built: zones, sources, buttons, keys, macros, pictures and icons, device guides, activities, favourite channels, whole-room audio, printable overview. The rule engine is skipped (decision A). |
| Online lookups | irdb, Flipper-IRDB, Iconify, tv-logos, Wikimedia Commons. Full B&O command table. |
| Emulator | Built; its behaviour has not been compared with a real Beo5. |
| Language and theme | Danish and English; light, dark or following the operating system. |
| Added 2026-11-29 – 12-03 | Named service counters (the configuration cannot be read out over USB); B&O source guide with 43 product families; import of XML, `.ctx` and `.bin` from B&O's tool; Home Assistant (HA buttons with ESPHome, code testing, device icons); hardware analysis of Beo5 and Beo6 ([06-beo5-hardware.md](analysis/06-beo5-hardware.md), [07-beo6-hardware.md](analysis/07-beo6-hardware.md)). |

The phases below have thus been reached up to and including phase 5 in code. What crucially remains is the first send to a real remote and a comparison of the emulator against it.

Next steps on a real Beo5, in order:

1. Send a small design, and see whether the remote accepts it and behaves like the emulator.
2. Test a third-party code (38 kHz) against a device or an IR receiver: carrier frequency, time unit, repeat on held button.
3. Test the assumptions the compilation track listed: zones without fixed keys, keys in submenus, short and long press on the same button.

## What is missing compared with B&O's tool

Priority: **1** = needed to program a Beo5, **2** = needed for the tool to stand alone, **3** = later, **–** = deliberately left out.

| # | Feature in B&O's tool | Ours | Priority | Note |
|---|---|---|---|---|
| 1 | Find the remote and show version, hardware revision and configuration date | Connection exists, reading is missing | 1 | Command 9. First test against a real device. |
| 2 | Send configuration with progress | Missing | 1 | Command 1 plus file, then command 3 for progress. |
| 3 | Serialize configuration to a binary file | Reading only | 1 | Must produce the same bytes as B&O's library on the reference files. |
| 4 | Fonts and languages (31 fonts, 52 language files) | Missing | 1 | Glyphs live in the configuration file. Without them, no text on the screen. |
| 5 | Pictures and icons (251 files) | Missing | 1 | Also live in the configuration file. |
| 6 | Product database (158 product files, command lists, key specification, setup menu) | Missing | 2 | Copyright: must not be put on a public site. Must be taken from the user's own installer. |
| 7 | Wizard: create zones, choose products, connect sources | Missing | 2 | Tied to the rule engine, item 8. |
| 8 | Rule engine that turns product choices into placed buttons (approx. 9,000 lines) | Missing | 2 | The largest single piece. See decision A. |
| 9 | Button editor with screen preview | Missing | 2 | |
| 10 | Third-party IR (NEC, bitstream, RC5, raw) | Format known | 2 | Replaced by import from IR databases. |
| 11 | Macros (several codes on one button) and events (short, long, continuous, release) | Format known | 2 | |
| 12 | Channels and favourites with logos (136 channel files) | Missing | 3 | |
| 13 | Templates, local profiles, import and export (`.ctx`) | Missing | 3 | Importing B&O's own files is worth more than exporting to them. |
| 14 | Printing the configuration as PDF or HTML | Missing | 3 | Easy in a browser. |
| 15 | Service counters and text console | Missing | 3 | Command `0xB` and the debug channel. |
| 16 | Beo6: own format, actions, detour via the loader | Format known | 3 | Requires a Beo6 to test on. |
| 17 | Firmware update (program, loader, wifi, animation) | Missing | – | Too risky; can brick the device. Use B&O's tool for that. |
| 18 | Login, synchronization with B&O's server, the dealer's customer records | Missing | – | Not needed; "Work offline" shows that the tool manages without. |

## New features that B&O's tool does not have

Sorted by how much they give relative to the work. Each is marked with what it requires.

### Come almost free with the platform
- **No installation, no virtual machine, no login.** Works on Windows, Mac, Linux, ChromeOS and Android.
- **Open, readable file format** (JSON) for the configuration, so it can be saved, compared, shared and version-controlled.
- **Undo and history.** Every sent configuration is stored locally, so you can go back.
- **Works offline** after the first visit.

### Safety that B&O's tool lacks
- **The same validation as the remote, before sending.** Size, checksum, version and button count are checked in the browser, so errors are caught without touching the device.
- **Dry run against a simulated device.**
- **Blocking of dangerous commands.** The tool cannot send firmware or a loader.

### IR codes
- **Import from open databases** (irdb, Flipper-IRDB) with search by brand and model. Requires conversion from protocol/device/function to timing values for the common protocols.
- **Paste a code directly** as Pronto hex or raw timing values.
- **Import of codes you have learned yourself** with e.g. Broadlink or ESPHome in Home Assistant. The Beo5 cannot learn codes itself.

### Home Assistant
- **"HA buttons".** The tool assigns a button a unique code in a common protocol and generates the matching ESPHome configuration, so a press on the Beo5 becomes an event in Home Assistant via a cheap IR receiver. Requires that the Beo5 can send at 38 kHz; the format has a free carrier frequency field, but it has not been tested.
- **Export of "what each button sends"** as a table, for documentation and for setting up receivers.

### Appearance
- **Text rendered in any font** from the browser. Glyphs are 8-bit greyscale images, so they can be drawn locally. This also solves the copyright on B&O's fonts and gives access to more languages and custom icons.
- **Drag and drop of pictures and logos** with automatic conversion to the format the remote expects.
- **Accurate preview** of the screen, drawn from the same binary file that is sent.

### Sharing
- **Templates that can be shared** as a file or link, without B&O's material embedded.
- **Import of configurations made in B&O's tool**, so existing setups can be moved over.

### Ideas that need more clarification
- **Setup from a plain-text description** ("BeoVision 7 in the living room, Apple TV, Philips Hue"). Depends on decision A.
- **Beo6 as a remote for Home Assistant over wifi** by emulating a BeoSound 5. A separate project; requires a Beo6.

## Phases

Each phase ends with something that can be tested.

| Phase | Contents | Ends with |
|---|---|---|
| 0 | Connect a Beo5, bind to WinUSB, read version info | The analysis is confirmed or refuted on a real device |
| 1 | The protocol in the web tool: version info, counters, send configuration | A reference file made by B&O's own library has been sent from the browser and works |
| 2 | Own serialization | Our bytes are identical to B&O's on all reference files |
| 3 | Data package from the user's own installer; import of B&O configuration | A configuration made in B&O's tool can be opened, shown and sent |
| 4 | Editor: button tree, preview, fonts, pictures | A configuration can be made from scratch without B&O's tool |
| 5 | IR databases and HA buttons | A third-party device and an HA event are controlled from the Beo5 |
| 6 | Beo6 | Only if a Beo6 is acquired |

Phase 1 deliberately sends a file made by B&O's own library. That way the USB part is tested on its own before our own serialization comes into play.

## Decisions to be made

**A. The rule engine.** Two paths:
- *Recreate it*: gives the same experience as B&O's tool ("choose products, get buttons"), but is approx. 9,000 lines with many special cases.
- *Skip it*: the user edits the button tree directly, helped by per-product templates. Far less work and more flexible, but asks more of the user.

Recommendation: skip it at first, and let import of B&O configurations (phase 3) cover those who want B&O's automation.

**B. B&O's material.** Product files, pictures and fonts must not be on a public site. Two paths: a small local script that builds a data package from the user's installer (quick to make, we already have the extraction), or extraction directly in the browser (better experience, more work). Recommendation: script first.

**C. Publication.** If the tool is to go out to others: licence, hosting and a name without B&O's trademarks.

## Risks

- **Nothing has been tested on a device.** Phase 0 may overturn assumptions in both the protocol and the driver binding.
- **IR details are inferred.** Time unit, polarity and repeats may turn out to be different.
- **Older Beo5 firmware has not been analysed** and may behave differently from the one in the 6.84 package.
- **Analysis work on the firmware can be stopped** by the model's safety filters, as happened for one track.
