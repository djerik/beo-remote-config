// Unit tests for the code forms in B&O's XML: B&O's own codes (F0/F1, link, follow
// source), macros and pauses, the third-party codes NEC, RC5 and RAW, and the
// conversion of BITSTREAM to raw timings.
//
// The examples are the ones from analysis/02-config-format.md (taken verbatim from
// B&O's own "Home Automation" files) and from web/tests/cfg/make-ref.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeIrCode, PROTOCOL } from '../../js/cfg/index.js';
import { makeNameLookup } from '../../js/emulator/ircode.js';
import {
  codeFromText, codeFromRecord, recordFromThirdPartyText, bitstreamToTimings, splitIrAttribute, thirdPartyProtocol,
} from '../../js/import/index.js';
import { FULL_TABLE } from './helpers.mjs';

const ctx = { beoTable: FULL_TABLE };
const kinds = (result) => result.notes.map((n) => n.kind);

test('B&O F0, link and F1', () => {
  assert.deepEqual(codeFromText('F0:TV:TV', 0, ctx), { code: { type: 'beo', format: 'F0', link: false, address: 'TV', command: 'TV' }, notes: [] });
  assert.deepEqual(codeFromText('L_F0:RADIO:CD', 0, ctx).code, { type: 'beo', format: 'F0', link: true, address: 'RADIO', command: 'CD' });
  assert.deepEqual(codeFromText('F1:LIGHT:U_3:LIGHT', 0, ctx).code, { type: 'beo', format: 'F1', link: false, address: 'LIGHT', unit: 3, command: 'LIGHT' });
  // The unit number may also appear without "U_" (Beo5Config.TranslateIrString).
  assert.deepEqual(codeFromText('F1:VTR:1:VTR', 0, ctx).code, { type: 'beo', format: 'F1', link: false, address: 'VTR', unit: 1, command: 'VTR' });
  // The imported codes give the words stated in the analysis.
  const word = (text) => encodeIrCode(codeFromText(text, 0, ctx).code, ctx).words[0];
  assert.equal(word('F0:TV:TV'), 0x00400000);
  assert.equal(word('L_F0:RADIO:CD'), 0x80c90000);
  assert.equal(word('F1:LIGHT:U_3:LIGHT'), 0x1db9b000);
});

test('"follow the active source": digit in stIR, the command in stShortPressCommand', () => {
  assert.deepEqual(splitIrAttribute('1', 'STEP_UP'), [{ text: 'STEP_UP', follow: 1 }]);
  const [one] = splitIrAttribute('2', 'CIFFER_1');
  const result = codeFromText(one.text, one.follow, ctx);
  assert.deepEqual(result.code, { type: 'beo', format: 'F0', link: false, address: 'TV', command: 'CIFFER_1', follow: 2 });
  assert.equal(encodeIrCode(result.code, ctx).flags, 2);
});

test('macros and pauses: "+" separates the codes', () => {
  const parts = splitIrAttribute('F0:TV:TV+Delay: 250ms+F0:TV:CIFFER_2+L_F0:RADIO:CD', undefined);
  assert.equal(parts.length, 4);
  assert.deepEqual(parts.map((p) => codeFromText(p.text, p.follow, ctx).code.type), ['beo', 'pause', 'beo', 'beo']);
  assert.deepEqual(codeFromText('Delay: 1500ms').code, { type: 'pause', ms: 1500 });
  // An stIR ending in ":" takes the command from the other attribute; several commands give several codes.
  assert.deepEqual(splitIrAttribute('F0:TV:', 'MENU').map((p) => p.text), ['F0:TV:MENU']);
  assert.deepEqual(splitIrAttribute('2', 'PANEL_OFF + WIND'), [{ text: 'PANEL_OFF', follow: 2 }, { text: 'WIND', follow: 2 }]);
  assert.deepEqual(splitIrAttribute(undefined, undefined), []);
});

test('forms the model lacks and unknown names are reported as dropped', () => {
  for (const text of ['F17:IRA1:1:0:TV', 'F20:IRA1:1:0:U_1:TV', 'FDA:IRA1:xx']) {
    const r = codeFromText(text, 0, ctx);
    assert.equal(r.code, null, text);
    assert.ok(r.dropped, text);
  }
  assert.equal(codeFromText('F0:TV:DOES_NOT_EXIST', 0, ctx).code, null);
  assert.equal(codeFromText('F0:NO_SUCH_ADDRESS:TV', 0, ctx).code, null);
  assert.equal(codeFromText('F1:LIGHT:U_9:LIGHT', 0, ctx).code, null);
  // Without a table the names cannot be checked; the code is kept as written.
  assert.equal(codeFromText('F0:TV:DOES_NOT_EXIST').code.command, 'DOES_NOT_EXIST');
});

const NEC_TEXT = 'NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=1110001101111000111001000010011111011000001#ALTBIT=#MARKFLANK=538#SPACEFLANK=571#SPACE2FLANK=1708#PRESIGNALHI=8980#PRESIGNALLO=4531#Pause1=68980#Pause2=38980#Carrier=38#REPEATSIGNAL=0#Comment=NEC 42bits=E378E427D800';

test('NEC: the fields are read, Carrier below 100 is kHz, and a differing Pause2 is reported', () => {
  assert.equal(thirdPartyProtocol(NEC_TEXT), 'NEC');
  const record = recordFromThirdPartyText(NEC_TEXT);
  assert.equal(record.protocol, PROTOCOL.NEC);
  assert.deepEqual(record.words, [0, 0, 0, 38000, 538, 571, 1708, 538, 571, 1708, 8980, 4531, 8980, 4531, 68980, 38980, 43, 0, 1, 0]);
  const r = codeFromText(NEC_TEXT);
  assert.deepEqual(r.code, {
    type: 'nec', carrierHz: 38000, mark: 538, space0: 571, space1: 1708, preMark: 8980, preSpace: 4531,
    bits: '1110001101111000111001000010011111011000001', gap: 68980, label: 'NEC 42bits=E378E427D800',
  });
  // The model cannot express the second pause: exactly one note, and it mentions Pause2.
  assert.deepEqual(kinds(r), ['code-approx']);
  assert.match(r.notes[0].text, /Pause2/);
});

test('NEC without deviations and with a repeat frame passes without notes', () => {
  const plain = 'NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=10100101010110101111000000001111#ALTBIT=#MARKFLANK=560#SPACEFLANK=565#SPACE2FLANK=1690#PRESIGNALHI=9000#PRESIGNALLO=4500#Pause1=40000#Pause2=40000#Carrier=38000#REPEATSIGNAL=0#';
  const a = codeFromText(plain);
  assert.deepEqual(a.notes, []);
  assert.equal(a.code.repeat, undefined);
  assert.deepEqual(encodeIrCode(a.code), recordFromThirdPartyText(plain));

  const repeat = 'NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=1010010101011010000011110000#ALTBIT=#MARKFLANK=560#SPACEFLANK=565#SPACE2FLANK=1690#PRESIGNALHI=9000#PRESIGNALLO=4500#ALTPRESIGNALLO=2250#Pause1=40000#Pause2=40000#Carrier=38000#REPEATSIGNAL=#AltSigWhenRepeat=1#';
  const b = codeFromText(repeat);
  assert.deepEqual(b.notes, []);
  assert.equal(b.code.repeat, 'nec-repeat');
  assert.deepEqual(encodeIrCode(b.code), recordFromThirdPartyText(repeat));
});

test('NEC with an alternating signal (toggle) or repetitions: reported field by field', () => {
  const toggle = 'NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=1010#ALTBIT=0101#MARKFLANK=500#SPACEFLANK=500#SPACE2FLANK=1500#PRESIGNALHI=9000#PRESIGNALLO=4500#Pause1=40000#Pause2=40000#Carrier=38000#REPEATSIGNAL=0#AltSigWhenRepressed=1#NumSignalReps=3#';
  const r = codeFromText(toggle);
  assert.equal(r.code.type, 'nec');
  const text = r.notes.map((n) => n.text).join('\n');
  assert.match(text, /NumSignalReps/);
  assert.match(text, /AltSigWhenRepressed/);
  assert.match(text, /ALTBIT/);
});

test('RC5: standard and extended (CODE above 63)', () => {
  const a = codeFromText('RC5:GlobalManual=1#CODE=51#ADDRESS=30#Carrier=36#Pause1=89825#Pause2=89825#Comment=Philips RC5: Go To');
  assert.deepEqual(a.code, { type: 'rc5', carrierHz: 36000, address: 30, command: 51, gap: 89825, label: 'Philips RC5: Go To' });
  assert.deepEqual(a.notes, []);
  // The analysis' example: address 30, code 51 -> 0x37B3.
  assert.equal(encodeIrCode(a.code).words[1], 0x37b3);
  const b = codeFromText('RC5:GlobalManual=1#CODE=94#ADDRESS=27#Carrier=38#Pause1=89825#Pause2=89825#Comment=x');
  assert.equal(b.code.command, 94);
  assert.equal(b.code.address, 27);
  assert.deepEqual(b.notes, []);
});

test('RAW: flanks in hex, repeat with the same or its own list', () => {
  const same = 'RAW:GlobalManual=1#ListOfFlanks=$0374,$03B8,$0700,$03B8,$0378,$0740,$071C,$0740,$071C#IRSEQUENCE=RAW#Carrier=39#Pause1=38420#Pause2=38420#Comment=RAW FlankList:9 flanks#REPEATSIGNAL=1#ALTListOfFlanks=$0374,$03B8,$0700,$03B8,$0378,$0740,$071C,$0740,$071C#';
  const a = codeFromText(same);
  assert.deepEqual(a.code.timings, [0x374, 0x3b8, 0x700, 0x3b8, 0x378, 0x740, 0x71c, 0x740, 0x71c]);
  assert.deepEqual(a.code.repeatTimings, a.code.timings);
  assert.equal(a.code.carrierHz, 39000);
  assert.equal(a.code.gap, 38420);
  assert.deepEqual(a.notes, []);
  assert.deepEqual(encodeIrCode(a.code), recordFromThirdPartyText(same));

  const other = 'RAW:GlobalManual=1#ListOfFlanks=$01F4,$01F4,$03E8,$01F4#IRSEQUENCE=RAW#Carrier=38000#Pause1=30000#Pause2=30000#REPEATSIGNAL=0#AltSigWhenRepeat=1#ALTListOfFlanks=$2328,$08CA,$0230#';
  const b = codeFromText(other);
  assert.deepEqual(b.code.repeatTimings, [9000, 2250, 560]);
  assert.deepEqual(b.notes, []);

  const none = 'RAW:GlobalManual=1#ListOfFlanks=$0960,$0258,$04B0#IRSEQUENCE=RAW#Carrier=40000#Pause1=25000#Pause2=25000#REPEATSIGNAL=0#';
  const c = codeFromText(none);
  assert.equal(c.code.repeatTimings, undefined);
  assert.deepEqual(c.notes, []);
  assert.deepEqual(encodeIrCode(c.code), recordFromThirdPartyText(none));
});

test('the protocol is chosen by text search, as in B&O\'s serializer', () => {
  // IRSEQUENCE decides, even when the name before the colon is something else.
  assert.equal(thirdPartyProtocol('UNKNOWN:GlobalManual=1#IRSEQUENCE=BITSTREAM#BITS=10#'), 'BITSTREAM');
  // A comment containing "RC5" in an NEC code does not change the choice (IRSEQUENCE=NEC is tried first).
  assert.equal(thirdPartyProtocol('NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=10#Comment=not RC5#'), 'NEC');
  assert.equal(thirdPartyProtocol('F0:TV:TV'), null);
  assert.equal(thirdPartyProtocol('Delay: 250ms'), null);
});

test('an unreadable third-party code is reported with a reason', () => {
  const r = codeFromText('NEC:GlobalManual=1#IRSEQUENCE=NEC#BITS=10x1#ALTBIT=#MARKFLANK=560#');
  assert.equal(r.code, null);
  assert.match(r.dropped, /BITS/);
});

// --- BITSTREAM -----------------------------------------------------------------

const BITSTREAM_TEXT = 'UNKNOWN:GlobalManual=1#IRSEQUENCE=BITSTREAM#BITS=10001000001000010100#ALTBIT=10001000001000010100#MARKFLANK=2260#SPACEFLANK=2286#SPACE2FLANK=0#PRESIGNALHI=20580#PRESIGNALLO=6884#Pause1=9144#Pause2=9144#Carrier=40#REPEATSIGNAL=#AltSigWhenRepeat=1#Comment=UNKNOWN 20bits=88214/D:88214';

test('BITSTREAM -> raw timings follows the analysis\' timing semantics', () => {
  // The analysis (section 3, BITSTREAM): leading pulse and pause, then each bit is
  // a period with carrier (1, MARKFLANK µs) or without (0, SPACEFLANK µs).
  const { timings, leadingSpace, trailingSpace } = bitstreamToTimings({ preMark: 20580, preSpace: 6884, mark: 2260, space: 2286, bits: '10001000001000010100' });
  assert.deepEqual(timings, [
    20580, 6884, // preamble
    2260, 3 * 2286, // 1 000
    2260, 5 * 2286, // 1 00000
    2260, 4 * 2286, // 1 0000
    2260, 2286, // 1 0
    2260, // 1 (the last two zeros are the pause after the signal)
  ]);
  assert.equal(leadingSpace, 0);
  assert.equal(trailingSpace, 2 * 2286);
  // Total duration is preserved: preamble + one period per bit.
  const total = timings.reduce((a, b) => a + b, 0) + trailingSpace;
  assert.equal(total, 20580 + 6884 + 5 * 2260 + 15 * 2286);
  // Alternating pulse and pause, the first is a pulse: an odd count when the signal ends with a pulse.
  assert.equal(timings.length % 2, 1);
});

test('BITSTREAM: equal bits are merged, and a signal without a preamble may start with a pause', () => {
  assert.deepEqual(bitstreamToTimings({ preMark: 0, preSpace: 0, mark: 100, space: 300, bits: '110011' }), { timings: [200, 600, 200], leadingSpace: 0, trailingSpace: 0 });
  assert.deepEqual(bitstreamToTimings({ preMark: 0, preSpace: 0, mark: 100, space: 300, bits: '0110' }), { timings: [200], leadingSpace: 300, trailingSpace: 300 });
  // Leading pulse followed by a 1 bit: one long pulse.
  assert.deepEqual(bitstreamToTimings({ preMark: 500, preSpace: 0, mark: 100, space: 300, bits: '10' }).timings, [600]);
  assert.deepEqual(bitstreamToTimings({ preMark: 0, preSpace: 0, mark: 100, space: 300, bits: '000' }).timings, []);
});

test('BITSTREAM in XML becomes a raw code with a note that it is an untested conversion', () => {
  const record = recordFromThirdPartyText(BITSTREAM_TEXT);
  assert.equal(record.protocol, PROTOCOL.BITSTREAM);
  assert.deepEqual(record.words, [0, 0, 2, 40000, 2260, 2286, 2260, 2286, 20580, 6884, 20580, 6884, 9144, 9144, 20, 0, 20, 0]);
  const r = codeFromText(BITSTREAM_TEXT);
  assert.equal(r.code.type, 'raw');
  assert.equal(r.code.carrierHz, 40000);
  assert.equal(r.code.timings.length, 11);
  // The pause after the signal: Pause1 plus the two trailing 0 bits.
  assert.equal(r.code.gap, 9144 + 2 * 2286);
  // The alternative signal on repeat (here the same) becomes the repeat timings.
  assert.deepEqual(r.code.repeatTimings, r.code.timings);
  assert.equal(r.code.label, 'UNKNOWN 20bits=88214/D:88214');
  assert.ok(kinds(r).includes('bitstream'));
  // The note says it is a conversion and that it has not been tested on a remote.
  assert.match(r.notes.find((n) => n.kind === 'bitstream').text, /BITSTREAM/);
  // The converted code can be compiled.
  assert.equal(encodeIrCode(r.code).protocol, PROTOCOL.RAW);
});

test('BITSTREAM without repeat or with toggle', () => {
  const plain = codeFromText('X:GlobalManual=1#IRSEQUENCE=BITSTREAM#BITS=1011#ALTBIT=#MARKFLANK=400#SPACEFLANK=800#PRESIGNALHI=0#PRESIGNALLO=0#Pause1=20000#Pause2=20000#Carrier=36#REPEATSIGNAL=0#');
  assert.deepEqual(plain.code, { type: 'raw', carrierHz: 36000, timings: [400, 800, 800], gap: 20000 });
  assert.deepEqual(kinds(plain), ['bitstream']);
  const toggle = codeFromText('X:GlobalManual=1#IRSEQUENCE=BITSTREAM#BITS=1011#ALTBIT=1101#MARKFLANK=400#SPACEFLANK=800#PRESIGNALHI=0#PRESIGNALLO=0#Pause1=20000#Pause2=30000#Carrier=36#REPEATSIGNAL=0#AltSigWhenRepressed=1#');
  assert.equal(toggle.code.repeatTimings, undefined);
  assert.deepEqual(kinds(toggle), ['bitstream', 'code-approx', 'code-approx']);
});

// --- Code records from a compiled file ----------------------------------------

test('code records: B&O words get names from the table; unknown numbers and formats are reported', () => {
  const names = makeNameLookup(FULL_TABLE);
  const tv = codeFromRecord({ protocol: PROTOCOL.BEO_F0, flags: 1, words: [0x00400000], lists: [] }, { names });
  assert.equal(tv.code.address, 'TV');
  assert.equal(tv.code.follow, 1);
  assert.equal(encodeIrCode(tv.code, { beoTable: FULL_TABLE }).words[0], 0x00400000);
  const light = codeFromRecord({ protocol: PROTOCOL.BEO_F1, flags: 0, words: [0x1db9b000], lists: [] }, { names });
  assert.deepEqual([light.code.format, light.code.unit, light.code.address], ['F1', 3, 'LIGHT']);
  assert.equal(codeFromRecord({ protocol: PROTOCOL.BEO_F0, flags: 0, words: [0x00400000], lists: [] }).code, null);
  assert.equal(codeFromRecord({ protocol: PROTOCOL.BEO_F20, flags: 0, words: [0], lists: [] }, { names }).code, null);
  assert.equal(codeFromRecord({ protocol: 30, flags: 0, words: [0], lists: [] }, { names }).code, null);
  assert.deepEqual(codeFromRecord({ protocol: PROTOCOL.DELAY, flags: 0, words: [1500], lists: [] }).code, { type: 'pause', ms: 1500 });
});

test('all of the model\'s third-party codes survive code record -> model -> code record', () => {
  const codes = [
    { type: 'nec', carrierHz: 38000, mark: 560, space0: 565, space1: 1690, preMark: 9000, preSpace: 4500, bits: '11110000', gap: 40000 },
    { type: 'nec', carrierHz: 38000, mark: 560, space0: 565, space1: 1690, preMark: 9000, preSpace: 4500, bits: '1010', gap: 40000, repeat: 'nec-repeat' },
    { type: 'rc5', carrierHz: 36000, address: 5, command: 53, gap: 89000 },
    { type: 'rc5', carrierHz: 36000, address: 20, command: 100, gap: 89000 },
    { type: 'raw', carrierHz: 40000, timings: [2400, 600, 1200], gap: 25000 },
    { type: 'raw', carrierHz: 38000, timings: [900, 450, 900], repeatTimings: [900, 450, 900], gap: 30000 },
    { type: 'raw', carrierHz: 38000, timings: [500, 500, 1000, 500], repeatTimings: [9000, 2250, 560], gap: 30000 },
    { type: 'pause', ms: 250 },
  ];
  for (const code of codes) {
    const back = codeFromRecord(encodeIrCode(code));
    assert.deepEqual(back.code, code);
    assert.deepEqual(back.notes, []);
  }
});
