// Generates web/js/cfg/base-beo6.js from B&O's Beo6 base file (B&O's default configuration
// with an empty user configuration), laid out the same way as base-beo5.js.
//
//   python -I analysis/cfg_refrun.py default      # makes vendor/work/cfg/ref_beo6_default.bin
//   node analysis/cfg6_base.mjs
//
// The file is embedded unchanged (the owner's decision for Beo5: the static content must
// be identical to B&O's until decided otherwise).

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseConfig } from '../web/js/cfg/format.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'vendor', 'work', 'cfg', 'ref_beo6_default.bin');
const TARGET = path.join(ROOT, 'web', 'js', 'cfg', 'base-beo6.js');
const LINE = 100;

const bytes = new Uint8Array(readFileSync(SOURCE));
const tables = parseConfig(bytes, { allowBeo6: true });
if (tables.model !== 'beo6') throw new Error(`${SOURCE} is not a Beo6 configuration`);
const sha = createHash('sha256').update(bytes).digest('hex');
const b64 = Buffer.from(bytes).toString('base64');
const lines = [];
for (let i = 0; i < b64.length; i += LINE) lines.push(`  '${b64.slice(i, i + LINE)}'`);

const h = tables.header;
const text = `// B&O's original static configuration for Beo6 (configuration version 0.${h.minor}):
// the fixed records 0-233 (keys, digits, setup and service menus, Wi-Fi, keyboard
// and status screens), the default tree, ${tables.strings.length} strings, ${tables.codes.length} B&O commands, ${tables.images.length} images,
// ${tables.actions.length} actions, ${h.buttonsCount ?? tables.buttons.length} containers (${tables.buttons.length - h.staticButtonsCount} of them dynamic) and ${tables.font.glyphs.length} glyphs
// (U+${tables.font.glyphs[0].unicode.toString(16).toUpperCase().padStart(4, '0')}-U+${tables.font.glyphs[tables.font.glyphs.length - 1].unicode.toString(16).toUpperCase().padStart(4, '0')}), with an empty user configuration.
//
// The content is UNCHANGED from B&O's Configuration Tool 6.84 (made with their own
// serialization library via analysis/cfg_refrun.py) and is deliberately kept identical
// until decided otherwise. If the tool is to be published, this is the file that
// must be assessed and possibly replaced: first and foremost the images and glyphs.
//
// Generated file (analysis/cfg6_base.mjs). Do not edit it by hand.
// ${bytes.length} bytes, SHA-256 ${sha}

const BASE64 =
${lines.join(' +\n')};

/** @returns {Uint8Array} a new copy of the base file */
export function baseBeo6() {
  const text = typeof atob === 'function' ? atob(BASE64) : Buffer.from(BASE64, 'base64').toString('latin1');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}
`;
writeFileSync(TARGET, text);
console.log(`${TARGET}: ${text.length} characters, base file ${bytes.length} bytes, SHA-256 ${sha}`);
