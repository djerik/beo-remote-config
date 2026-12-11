# Beo Remote Config

A browser tool for designing and programming Bang & Olufsen Beo5 and Beo6 remote controls without B&O's old Windows program.

**Live:** https://djerik.github.io/beo-remote-config/

Unofficial hobby project, not affiliated with Bang & Olufsen. "Bang & Olufsen", "B&O", "Beo5" and "Beo6" are trademarks of Bang & Olufsen and are used here only to describe which remote controls the tool works with.

## What it is

B&O's Configuration Tool exists only for Windows, and in practice a Beo5 requires 32-bit Windows, because its USB driver never shipped in a 64-bit version. This project has mapped the configuration format and the USB protocol and built a tool that runs in the browser:

- **Design**: rooms, sources, on-screen buttons, physical keys and wheel, macros. Guides for devices from open IR databases, activities across devices, favourite channels, icons and logos.
- **Emulator**: try the finished configuration file on screen and see which codes each button sends.
- **Remote**: connect a Beo5 over WebUSB, read its version and send the configuration.

Languages: the interface is available in English and Danish. Theme: light, dark or following the operating system.

## Status

| Part | Status |
|---|---|
| Reading from a real Beo5 (version info, service counters) | Confirmed 2026-11-29 against firmware 1.45b, hardware revision F, on Windows 11 with WinUSB |
| The configuration file | Byte-identical to B&O's own serialization library on test designs |
| Sending a configuration | Built and tested against a simulated device. **Not tried against a real remote.** |
| Emulator behaviour | An interpretation of the format and of B&O's own emulator; not compared with a real Beo5 |
| Beo6 | The format is mapped, but nothing is built or tested |
| Firmware update | Deliberately left out. The tool cannot send firmware or a boot loader. |

Sending replaces the configuration stored on the remote. It cannot be read out first.

## Getting started

Use the live version above, or run locally:

```
python web/serve.py 8000
```

Open `http://localhost:8000/` in Chrome or Edge. WebUSB is not available in Firefox and Safari.

To talk to a real remote:

- **Windows**: bind the remote to WinUSB once with [Zadig](https://zadig.akeo.ie). The steps are on the Remote tab.
- **Linux**: a udev rule for USB vendor `0cd4`.
- **macOS, ChromeOS, Android**: no setup.

## Folders

| Folder | Contents | In git |
|---|---|---|
| `web/` | The tool: static files with no build step. `web/README.md` describes the structure. | Yes |
| `web/tests/` | Tests. Run with `node --test "web/tests/<name>/*.test.mjs"` for `cfg`, `sources`, `emulator`, `usb`, `editor`, `i18n`. | Yes |
| `analysis/` | Notes on the driver, configuration format and USB protocol, plus the scripts that were used. | Yes |
| `PLAN.md` | Plan and priorities. | Yes |
| `vendor/` | B&O's original files and extracted material. Must not be redistributed. | No |
| `captures/` | USB captures. | No |

## Copyright and sources

- Reverse engineering was done to achieve interoperability. B&O's own files live only in `vendor/` and are not part of the project.
- Two files in `web/` derive from B&O's Configuration Tool 6.84: `web/js/cfg/base-beo5.js` (the remote's fixed menus, unchanged) and `web/js/sources/beo-extra.js` (command names and numbers).
- IR codes are fetched from [irdb](https://github.com/probonopd/irdb) (used with permission; see that project's terms) and [Flipper-IRDB](https://github.com/Lucaslhm/Flipper-IRDB) (CC0). Icons via [Iconify](https://iconify.design). The licence and source are shown in the tool for each item.

## License

The project's own code and documentation are MIT licensed (see `LICENSE`). Content from B&O's Configuration Tool that is embedded in the tool (the base configurations in `web/js/cfg/base-beo5.js` and `base-beo6.js`, B&O's command table, fonts and images) belongs to Bang & Olufsen and is not covered.
