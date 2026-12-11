# web/data

This folder holds the base file that the compiler (`web/js/cfg/`) builds a configuration on top of:

| File | Contents |
|---|---|
| `base-beo5.bin` | B&O's default configuration for Beo5 (format version 0.46) with an **empty** user configuration. Contains the fixed keys, digits, and the setup and service menus. |

The file is derived from B&O's installation package and must not be redistributed. The folder is therefore
excluded from git (see `.gitignore` here); only this README is included.

## How to create the file

Requires the installation package to be extracted under `vendor/msi/` (see the project README).

```
python -I analysis/cfg_refrun.py default
copy vendor\work\cfg\ref_beo5_default.bin web\data\base-beo5.bin
```

The first line only runs B&O's serializer library (no USB, no network) and writes
`vendor/work/cfg/ref_beo5_default.bin` (55 448 bytes). Optionally check it with:

```
python -I -X utf8 analysis/cfg_parse.py web/data/base-beo5.bin
```

If the file is missing, `loadBase()` returns `null`, and the app cannot create a configuration.

Beo5 and Beo6 also have a built-in base file in the source code (`js/cfg/base-beo5.js`,
`js/cfg/base-beo6.js`), so the tool works without any files here. Beo6 has not been tested
on a real Beo6.
