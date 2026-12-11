// Shared helpers for the tests of js/emulator/.
//
// The reference files were made with B&O's own serializer (analysis/cfg_refrun.py) and
// live under vendor/, which is not in git; if they are missing, the tests are skipped.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WORK = path.join(ROOT, 'vendor', 'work', 'cfg');
export const FILES = {
  base: path.join(ROOT, 'web', 'data', 'base-beo5.bin'),
  irtest: path.join(WORK, 'ref_beo5_irtest.bin'),
  modeltest: path.join(WORK, 'ref_beo5_modeltest.bin'),
  pagetest: path.join(WORK, 'ref_beo5_pagetest.bin'),
  modeltestXml: path.join(WORK, 'modeltest.xml'),
  beo6default: path.join(WORK, 'ref_beo6_default.bin'),
  beo6irtest: path.join(WORK, 'ref_beo6_irtest.bin'),
};
const COMMANDS_TXT = path.join(ROOT, 'vendor', 'msi', 'WinRoot', 'Bang & Olufsen', 'Beo5 Configuration Tool', 'Commands', 'Commands.txt');

export const skipUnless = (...names) => {
  const missing = names.filter((n) => !existsSync(FILES[n]));
  return missing.length ? `missing ${missing.map((n) => path.relative(ROOT, FILES[n])).join(', ')}` : false;
};

export const read = (name) => new Uint8Array(readFileSync(FILES[name]));

/** The serializer's fixed address table (analysis/02-config-format.md, section 3). */
export const ADDRESSES = Object.freeze({
  TV: 0, RADIO: 1, AUX_A: 2, AUX_V: 3, V_TUN: 4, VTR: 5, CDV: 6, V_CAM: 7, VTR2: 8, TEXT: 9, SAT: 10, PC: 11,
  ALL: 15, A_TUN: 16, TP: 17, CD: 18, PH: 19, TP2: 20, LIGHT: 27, CONTROL: 28,
});

/** B&O's command numbers from Commands\Commands.txt (tests only; null if the file is missing). */
export function beoTable() {
  if (!existsSync(COMMANDS_TXT)) return null;
  const commands = {};
  for (const line of readFileSync(COMMANDS_TXT, 'latin1').split(/\r?\n/)) {
    const m = /^(\S+)\s+([0-9A-Fa-f]{1,2})\s*H\b/.exec(line.trim());
    if (m && !(m[1] in commands)) commands[m[1]] = parseInt(m[2], 16);
  }
  return { addresses: { ...ADDRESSES }, commands };
}

/** Small table with the names the hand-written expectations use. */
export const SMALL_TABLE = Object.freeze({
  addresses: { TV: 0, RADIO: 1, ALL: 15, LIGHT: 27 },
  commands: { TV: 0x80, CD: 0x92, LIGHT: 0x9b, CIFFER_1: 1, CIFFER_2: 2, STANDBY: 0x0c, STEP_UP: 0x1e, EXIT: 0x7f },
});

/** All elements in one of B&O's XML files as { tag, attrs }. */
export function parseXmlElements(text) {
  const out = [];
  const tagRe = /<([A-Za-z_]\w*)((?:\s+[\w:]+\s*=\s*"[^"]*")*)\s*\/?>/g;
  for (let m = tagRe.exec(text); m; m = tagRe.exec(text)) {
    const attrs = {};
    const attrRe = /([\w:]+)\s*=\s*"([^"]*)"/g;
    for (let a = attrRe.exec(m[2]); a; a = attrRe.exec(m[2])) attrs[a[1]] = a[2].replace(/&amp;/g, '&');
    out.push({ tag: m[1], attrs });
  }
  return out;
}

/**
 * Turns an stIR text ("F0:TV:TV+Delay: 250ms+NEC:...") into the codes it stands for.
 * B&O codes are looked up in `table`.
 */
export function expectedCodes(text, table) {
  if (!text) return [];
  return text.split('+').map((part) => {
    const p = part.trim();
    let m = /^Delay:\s*(\d+)\s*ms$/i.exec(p);
    if (m) return { kind: 'pause', ms: Number(m[1]) };
    if (p.includes('#')) {
      const kv = Object.fromEntries(p.slice(p.indexOf(':') + 1).split('#').filter(Boolean).map((x) => {
        const i = x.indexOf('=');
        return [x.slice(0, i), x.slice(i + 1)];
      }));
      const carrierHz = Number(kv.Carrier) < 100 ? Number(kv.Carrier) * 1000 : Number(kv.Carrier);
      if (/^RC5/.test(p)) return { kind: 'rc5', carrierHz, address: Number(kv.ADDRESS), command: Number(kv.CODE) };
      if (/^RAW/.test(p)) return { kind: 'raw', carrierHz, timings: kv.ListOfFlanks.split(',').map((x) => parseInt(x.replace('$', ''), 16)) };
      if (/^NEC/.test(p)) return { kind: 'nec', carrierHz, bits: kv.BITS };
      throw new Error(`unknown third-party code: ${p.slice(0, 20)}`);
    }
    m = /^(L_)?F0:(\w+):(\w+)$/.exec(p);
    if (m) return { kind: 'beo', format: 'F0', link: !!m[1], address: table.addresses[m[2]], command: table.commands[m[3]] };
    m = /^(L_)?F1:(\w+):U_(\d):(\w+)$/.exec(p);
    if (m) return { kind: 'beo', format: 'F1', link: !!m[1], address: table.addresses[m[2]], unit: Number(m[3]), command: table.commands[m[4]] };
    throw new Error(`cannot read the code "${p}"`);
  });
}

/** Log lines (only those that are sent) in the same form as expectedCodes. */
export function sentCodes(entries) {
  return entries.filter((e) => e.kind === 'ir' || e.kind === 'pause').map((e) => {
    if (e.kind === 'pause') return { kind: 'pause', ms: e.fields.ms };
    const f = e.fields;
    switch (e.protocol) {
      case 0: return { kind: 'beo', format: 'F0', link: f.link, address: f.address, command: f.command };
      case 1: return { kind: 'beo', format: 'F1', link: f.link, address: f.address, unit: f.unit, command: f.command };
      case 5: return { kind: 'nec', carrierHz: f.carrierHz, bits: f.bits };
      case 6: return { kind: 'rc5', carrierHz: f.carrierHz, address: f.address, command: f.command };
      case 8: return { kind: 'raw', carrierHz: f.carrierHz, timings: f.timings };
      default: return { kind: `protocol ${e.protocol}` };
    }
  });
}

export const ALL_KEYS = ['StepUp', 'StepDown', 'Wind', 'Rewind', 'Play', 'Stop', 'Back', 'StandBy', 'Up', 'Down', 'Right', 'Left',
  'Green', 'Yellow', 'Blue', 'Red', 'Ok', 'WheelRight', 'WheelLeft', 'WheelRightFast', 'WheelLeftFast'];

/**
 * Walks every state reachable by presses (breadth first) and checks for each
 * that the screen can be built and refers only to records that exist.
 * A state is the screen stack plus the setup flag.
 * @returns {{states:number, screens:Set<number>, snapshots:string[], errors:string[], capped:boolean}}
 */
export function crawl(emu, { maxStates = 4000 } = {}) {
  const count = emu.tables.buttons.length;
  const seen = new Set();
  const screens = new Set();
  const snapshots = [];
  const errors = [];
  const queue = [];
  const visit = () => {
    const key = `${emu.stack.join('/')}|${emu.setupMode}`;
    if (seen.has(key)) return;
    seen.add(key);
    const snap = emu.snapshot();
    queue.push(snap);
    snapshots.push(snap);
    const s = emu.screen;
    screens.add(s.id);
    for (const id of [...emu.stack, ...s.buttons.map((b) => b.id), ...s.softKeys.map((k) => k.id), s.nav.left, s.nav.right]) {
      if (id !== null && !(Number.isInteger(id) && id >= 0 && id < count)) errors.push(`${key}: refers to record ${id}`);
    }
  };
  emu.clearLog();
  visit();
  let capped = false;
  while (queue.length > 0) {
    if (seen.size >= maxStates) {
      capped = true;
      break;
    }
    const snap = queue.shift();
    emu.restore(snap);
    const s = emu.screen;
    const soft = [...s.buttons.map((b) => b.id), ...s.softKeys.map((k) => k.id), s.nav.left, s.nav.right].filter((id) => id !== null);
    const moves = [];
    for (const id of soft) for (const kind of ['short', 'long', 'hold', 'release']) moves.push(() => emu.pressSoft(id, kind));
    for (const name of ALL_KEYS) for (const kind of ['short', 'long', 'hold', 'release']) moves.push(() => emu.pressHard(name, kind));
    moves.push(() => emu.back());
    for (const move of moves) {
      emu.restore(snap);
      try {
        move();
        visit();
      } catch (e) {
        errors.push(`from ${JSON.parse(snap).stack.map((x) => x.id).join('/')}: ${e.message}`);
      }
    }
    for (const e of emu.log) if (e.kind === 'error') errors.push(e.text);
    emu.clearLog();
  }
  return { states: seen.size, screens, snapshots, errors: [...new Set(errors)], capped };
}

/** Presses buttons by caption, e.g. go(emu, 'Stue', 'TV'). */
export function go(emu, ...captions) {
  let last = null;
  for (const caption of captions) {
    const id = emu.findButton(caption);
    if (id === null) throw new Error(`no button "${caption}" on the screen «${emu.screen.path.join(' › ')}»`);
    last = emu.pressSoft(id, 'short');
  }
  return last;
}
