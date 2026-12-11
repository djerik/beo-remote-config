// Protocol encoders: turn (protocol, device, subdevice, function) from irdb
// and "parsed" signals from Flipper-IRDB into times that the data model can store.
//
// The timing definitions follow the IRP notation in IrpTransmogrifier/IrScrutinizer
// (IrpProtocols.xml), which irdb's protocol names come from. The IRP text is given
// as a comment by each protocol. All times are microseconds, carrier frequency Hz.
//
// Where the signal fits exactly in the model's compact 'nec' type (fixed pulse,
// two space lengths, a lead-in, and repetition as either the whole frame or the
// classic NEC repeat) that is used; RC5 uses 'rc5'; the rest becomes 'raw'.
//
// `verified` on a protocol means the encoder's output has been compared with an
// independent source (see web/tests/sources/). Only those protocols give exact:true.

import { t } from '../i18n.js';

/** Minimum gap after a signal if a frame is longer than its period. */
const MIN_GAP = 5000;

// ---------------------------------------------------------------- bit helpers

/** n bits of v, least significant first (IRP default). */
function L(v, n) {
  let s = '';
  for (let i = 0; i < n; i += 1) s += (v >>> i) & 1;
  return s;
}
/** n bits of v, most significant first. */
function M(v, n) {
  let s = '';
  for (let i = n - 1; i >= 0; i -= 1) s += (v >>> i) & 1;
  return s;
}
const inv = (v) => ~v >>> 0;
const popcount = (v) => {
  let c = 0;
  for (let x = v >>> 0; x; x >>>= 1) c += x & 1;
  return c;
};

// ---------------------------------------------------------------- sequence builder

/** Collects pulses (+) and spaces (-) and merges neighbours with the same sign. */
class Seq {
  constructor(unit = 1) {
    this.unit = unit;
    this.t = [];
  }
  /** Add durations in units; positive = pulse, negative = space. */
  u(...units) {
    for (const x of units) this.us(x * this.unit);
    return this;
  }
  /** Add durations in microseconds. */
  us(...values) {
    for (const v of values) {
      if (!v) continue;
      const n = this.t.length;
      if (n && this.t[n - 1] > 0 === v > 0) this.t[n - 1] += v;
      else this.t.push(v);
    }
    return this;
  }
  /** Bit string where each character is looked up in `table` (lists of units). */
  bits(str, table) {
    for (const ch of str) this.u(...table[ch]);
    return this;
  }
  /** Total duration in microseconds. */
  total() {
    return this.t.reduce((a, b) => a + Math.abs(b), 0);
  }
  /** Pad with a space until the frame lasts `us` from the start. */
  extent(us) {
    const rest = us - this.total();
    this.us(-(rest > MIN_GAP ? rest : MIN_GAP));
    return this;
  }
  /** Append another sequence. */
  append(other) {
    this.us(...other.t);
    return this;
  }
  /**
   * Finish: positive integers, the first is a pulse, the last is a pulse; the trailing
   * space is returned separately as `gap`.
   */
  finish() {
    const t = this.t.slice();
    if (t.length && t[0] < 0) t.shift(); // a leading space has no meaning
    let gap = MIN_GAP;
    if (t.length && t[t.length - 1] < 0) gap = Math.round(-t.pop());
    return { timings: t.map((x) => Math.round(Math.abs(x))), gap };
  }
}

// ---------------------------------------------------------------- pulse distance

/**
 * Build a code for a pulse-distance protocol.
 * @param {Object} d
 * @param {number} d.hz
 * @param {number} d.unit
 * @param {number[]} [d.lead]      [pulse, space] in units; omitted if none
 * @param {number[]} [d.zero]      [pulse, space] for bit 0 (default 1,1)
 * @param {number[]} [d.one]       [pulse, space] for bit 1 (default 1,3)
 * @param {string} d.bits          bits in transmission order
 * @param {number} [d.tail]        trailing pulse in units (default = bit pulse)
 * @param {number} [d.extent]      the frame's period in µs (the space is padded)
 * @param {number} [d.gap]         or a fixed space after the frame in µs
 * @param {'frame'|'nec'|Seq} [d.repeat]  'frame' = the whole frame again,
 *        'nec' = classic NEC repeat (lead pulse, half lead space, pulse),
 *        Seq = special repeat frame
 */
function pulseDistance(d) {
  const zero = d.zero || [1, 1];
  const one = d.one || [1, 3];
  const tail = d.tail ?? zero[0];
  const seq = new Seq(d.unit);
  if (d.lead) seq.u(d.lead[0], -d.lead[1]);
  seq.bits(d.bits, { 0: [zero[0], -zero[1]], 1: [one[0], -one[1]] });
  seq.u(tail);
  const body = seq.total();
  const gap = Math.round(d.extent ? Math.max(d.extent - body, MIN_GAP) : d.gap);
  const repeat = d.repeat || 'frame';

  const fitsNec = d.lead && zero[0] === one[0] && tail === zero[0] && typeof repeat === 'string';
  if (fitsNec) {
    return {
      type: 'nec',
      carrierHz: d.hz,
      mark: Math.round(zero[0] * d.unit),
      space0: Math.round(zero[1] * d.unit),
      space1: Math.round(one[1] * d.unit),
      preMark: Math.round(d.lead[0] * d.unit),
      preSpace: Math.round(d.lead[1] * d.unit),
      bits: d.bits,
      gap,
      repeat: repeat === 'nec' ? 'nec-repeat' : 'none',
    };
  }
  const code = { type: 'raw', carrierHz: d.hz, timings: seq.finish().timings, gap };
  if (repeat instanceof Seq) code.repeatTimings = repeat.finish().timings;
  return code;
}

/** Raw code from an initial sequence and optionally a repeat sequence. */
function raw(hz, seq, repeatSeq) {
  const { timings, gap } = seq.finish();
  const code = { type: 'raw', carrierHz: hz, timings, gap };
  if (repeatSeq) code.repeatTimings = repeatSeq.finish().timings;
  return code;
}

// ---------------------------------------------------------------- NEC family

/** NEC with four freely chosen bytes (also used by Flipper's NECext). */
function nec32(b0, b1, b2, b3, { hz = 38400, unit = 564, lead = [16, 8], repeat = 'nec' } = {}) {
  return pulseDistance({
    hz, unit, lead, extent: 108000, repeat,
    bits: L(b0, 8) + L(b1, 8) + L(b2, 8) + L(b3, 8),
  });
}
/** Default subdevice in the NEC family: the complement of device. */
const necS = (p) => (p.S < 0 ? inv(p.D) & 255 : p.S);

/** NECx1's repeat: (8,-8,~D:1,1,^108m). */
function necx1Repeat(D) {
  return new Seq(564).u(8, -8, 1, (inv(D) & 1) ? -3 : -1, 1).extent(108000);
}

// ---------------------------------------------------------------- Kaseikyo family

/** 48-bit frame with Kaseikyo times {37k,432}<1,-1|1,-3>(8,-4,…,1,-173). */
function kaseikyo(bits, gapUnits = 173) {
  return pulseDistance({ hz: 37000, unit: 432, lead: [8, 4], bits, gap: gapUnits * 432 });
}

// ---------------------------------------------------------------- Sony (pulse width)

/** {40k,600}<1,-1|2,-1>(4,-1,bits,^45m); sent three times, as SIRC requires. */
function sony(bits) {
  const frame = () => new Seq(600).u(4, -1).bits(bits, { 0: [1, -1], 1: [2, -1] }).extent(45000);
  return raw(40000, frame().append(frame()).append(frame()), frame());
}

// ---------------------------------------------------------------- biphase (RC5/RC6)

/** RC6-like frame {36k,444,msb}<-1,1|1,-1>: leader 6,-2, start bit, mode, double-width toggle. */
function rc6Frame({ mode, toggle = 0, body, extent, gap }) {
  const table = { 0: [-1, 1], 1: [1, -1] };
  const seq = new Seq(444).u(6, -2).bits('1' + M(mode, 3), table);
  seq.u(...(toggle ? [2, -2] : [-2, 2]));
  seq.bits(body, table);
  if (extent) seq.extent(extent);
  else seq.us(-gap);
  return seq;
}

/** RC5-like frame {36k,889,msb}<1,-1|-1,1>(1,bits,^114m). */
function rc5Frame(bits) {
  return new Seq(889).u(1).bits(bits, { 0: [1, -1], 1: [-1, 1] }).extent(114000);
}

// ---------------------------------------------------------------- Denon/Sharp

/** {38k,264}<1,-3|1,-7>(D:5,F:8,x:2,1,…) – one of the two frames. */
function denonFrame(D, F, ext) {
  return new Seq(264).bits(L(D, 5) + L(F, 8) + L(ext, 2), { 0: [1, -3], 1: [1, -7] }).u(1);
}
function denonPair(D, F, ext1, ext2) {
  const a = denonFrame(D, F, ext1).extent(67000);
  const b = denonFrame(D, inv(F) & 255, ext2).extent(67000);
  return raw(38000, a.append(b));
}

// ---------------------------------------------------------------- Nokia (4 levels)

/** {36k,1p,msb}<6,-10|6,-16|6,-22|6,-28>(15,-10,bits,6,^100m); 1p = one carrier period. */
function nokia(bits) {
  const p = 1e6 / 36000;
  const seq = new Seq(p).u(15, -10);
  for (let i = 0; i < bits.length; i += 2) {
    const v = parseInt(bits.slice(i, i + 2), 2);
    seq.u(6, -(10 + 6 * v));
  }
  return raw(36000, seq.u(6).extent(100000));
}

// ---------------------------------------------------------------- protocol table
//
// Each entry: { irp, verified, note?, encode({D,S,F}) }. `note` is text
// for the user about caveats, in the chosen language. S is -1 when irdb gives no subdevice.

const TOGGLE_NOTE = t('The protocol has a toggle bit, which is always sent as 0 here; some devices ignore repeated presses of the same button.');

/** @type {Record<string, {irp:string, verified:boolean, note?:string, encode:(p:{D:number,S:number,F:number})=>object}>} */
export const IRDB_PROTOCOLS = {
  NEC1: {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m,(16,-4,1,^108m)*)',
    verified: true,
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F)),
  },
  NEC2: {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)*',
    verified: true,
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F), { repeat: 'frame' }),
  },
  NECx1: {
    irp: '{38.4k,564}<1,-1|1,-3>(8,-8,D:8,S:8,F:8,~F:8,1,^108m,(8,-8,~D:1,1,^108m)*)',
    verified: true,
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F), { lead: [8, 8], repeat: necx1Repeat(p.D) }),
  },
  NECx2: {
    irp: '{38.4k,564}<1,-1|1,-3>(8,-8,D:8,S:8,F:8,~F:8,1,^108m)*',
    verified: true,
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F), { lead: [8, 8], repeat: 'frame' }),
  },
  'NEC1-f16': {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,E:8,1,^108m,(16,-4,1,^108m)*)',
    verified: false,
    note: t('irdb does not give the fourth byte (E) for this variant; the complement of the function is guessed here, which may be wrong.'),
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F)),
  },
  'NEC2-f16': {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,E:8,1,^108m)*',
    verified: false,
    note: t('irdb does not give the fourth byte (E) for this variant; the complement of the function is guessed here, which may be wrong.'),
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F), { repeat: 'frame' }),
  },
  // Yamaha variants: the fourth byte is ~F, with only some bits inverted
  // (Y1: bits 0-6, Y2: bits 1-7, Y3: bits 1-6).
  'NEC1-y1': {
    irp: t('NEC1 with fourth byte = {value}', { value: 'F ^ 0x7F' }),
    verified: true,
    encode: (p) => nec32(p.D, necS(p), p.F, p.F ^ 0x7f),
  },
  'NEC1-y2': {
    irp: t('NEC1 with fourth byte = {value}', { value: 'F ^ 0xFE' }),
    verified: false,
    encode: (p) => nec32(p.D, necS(p), p.F, p.F ^ 0xfe),
  },
  'NEC1-y3': {
    irp: t('NEC1 with fourth byte = {value}', { value: 'F ^ 0x7E' }),
    verified: false,
    encode: (p) => nec32(p.D, necS(p), p.F, p.F ^ 0x7e),
  },
  Pioneer: {
    irp: '{40k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)*',
    verified: true,
    note: t('Some Pioneer functions consist of two codes in a row; irdb stores only one of them.'),
    encode: (p) => nec32(p.D, necS(p), p.F, inv(p.F), { hz: 40000, repeat: 'frame' }),
  },
  Apple: {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,C:1,F:7,PairID:8,1,^108m,(16,-4,1,^108m)*){C=1-(#D+#S+#F+#PairID)%2}',
    verified: false,
    note: t('The remote\'s pairing id is not known and is sent as 0; this only works on devices that are not paired with a particular remote.'),
    encode: (p) => {
      const S = p.S < 0 ? 135 : p.S;
      const F = p.F & 127;
      const C = 1 - ((popcount(p.D) + popcount(S) + popcount(F)) % 2);
      return pulseDistance({
        hz: 38400, unit: 564, lead: [16, 8], extent: 108000, repeat: 'nec',
        bits: L(p.D, 8) + L(S, 8) + L(C, 1) + L(F, 7) + L(0, 8),
      });
    },
  },
  Dgtec: {
    irp: '{38k,560}<1,-1|1,-3>(16,-8,D:8,F:8,~F:8,1,^108m,(16,-4,1,^108m)*)',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 560, lead: [16, 8], extent: 108000, repeat: 'nec',
      bits: L(p.D, 8) + L(p.F, 8) + L(inv(p.F), 8),
    }),
  },
  Tivo: {
    irp: '{38.4k,564}<1,-1|1,-3>(16,-8,133:8,48:8,F:8,U:4,~F:4:4,1,-78,(16,-4,1,-173)*)',
    verified: true,
    encode: (p) => pulseDistance({
      hz: 38400, unit: 564, lead: [16, 8], gap: 78 * 564,
      repeat: new Seq(564).u(16, -4, 1, -173),
      bits: L(133, 8) + L(48, 8) + L(p.F, 8) + L(p.U || 0, 4) + L(inv(p.F) >>> 4, 4),
    }),
  },
  JVC: {
    irp: '{37.9k,527}<1,-1|1,-3>(16,-8,D:8,F:8,1,^59.08m,(D:8,F:8,1,^46.42m)*)',
    verified: true,
    encode: (p) => {
      const bits = L(p.D, 8) + L(p.F, 8);
      const table = { 0: [1, -1], 1: [1, -3] };
      const rep = new Seq(527).bits(bits, table).u(1).extent(46420);
      return pulseDistance({ hz: 37900, unit: 527, lead: [16, 8], bits, extent: 59080, repeat: rep });
    },
  },
  'JVC{2}': {
    irp: '{37.9k,527}<1,-1|1,-3>(D:8,F:8,1,^46.42m)*',
    verified: false,
    note: t('This is the JVC frame without a lead-in (the repeat frame); many devices require the full JVC code first.'),
    encode: (p) => pulseDistance({ hz: 37900, unit: 527, bits: L(p.D, 8) + L(p.F, 8), extent: 46420 }),
  },
  'JVC-48': {
    irp: '{37k,432}<1,-1|1,-3>(8,-4,3:8,1:8,D:8,S:8,F:8,(D^S^F):8,1,-173)*',
    verified: false,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      return kaseikyo(L(3, 8) + L(1, 8) + L(p.D, 8) + L(S, 8) + L(p.F, 8) + L(p.D ^ S ^ p.F, 8));
    },
  },
  Panasonic: {
    irp: '{37k,432}<1,-1|1,-3>(8,-4,2:8,32:8,D:8,S:8,F:8,(D^S^F):8,1,-173)*',
    verified: true,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      return kaseikyo(L(2, 8) + L(32, 8) + L(p.D, 8) + L(S, 8) + L(p.F, 8) + L(p.D ^ S ^ p.F, 8));
    },
  },
  'Denon-K': {
    irp: '{37k,432}<1,-1|1,-3>(8,-4,84:8,50:8,0:4,D:4,S:4,F:12,((D*16)^S^(F*16)^(F:8:4)):8,1,-173)*',
    verified: true,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      const chk = ((p.D * 16) ^ S ^ (p.F * 16) ^ (p.F >>> 4)) & 255;
      return kaseikyo(L(84, 8) + L(50, 8) + L(0, 4) + L(p.D, 4) + L(S, 4) + L(p.F, 12) + L(chk, 8));
    },
  },
  Fujitsu: {
    irp: '{37k,432}<1,-1|1,-3>(8,-4,20:8,99:8,0:4,E:4,D:8,S:8,F:8,1,-110)*',
    verified: true,
    encode: (p) => kaseikyo(
      L(20, 8) + L(99, 8) + L(0, 4) + L(0, 4) + L(p.D, 8) + L(p.S < 0 ? p.D : p.S, 8) + L(p.F, 8), 110),
  },
  'Teac-K': {
    irp: '{37k,432}<1,-1|1,-3>(8,-4,67:8,83:8,X:4,D:4,S:8,F:8,T:8,1,-100,(8,-8,1,-100)*){T=D+S:4:0+S:4:4+F:4:0+F:4:4}',
    verified: false,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      const T = (p.D + (S & 15) + (S >>> 4 & 15) + (p.F & 15) + (p.F >>> 4 & 15)) & 255;
      return pulseDistance({
        hz: 37000, unit: 432, lead: [8, 4], gap: 100 * 432,
        repeat: new Seq(432).u(8, -8, 1, -100),
        bits: L(67, 8) + L(83, 8) + L(1, 4) + L(p.D, 4) + L(S, 8) + L(p.F, 8) + L(T, 8),
      });
    },
  },
  SharpDVD: {
    irp: '{38k,400}<1,-1|1,-3>(8,-4,170:8,90:8,15:4,D:4,S:8,F:8,E:4,C:4,1,-48)*{C=D^S:4:0^S:4:4^F:4:0^F:4:4^E:4}',
    verified: true,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      const E = 1;
      const C = (p.D ^ S ^ (S >>> 4) ^ p.F ^ (p.F >>> 4) ^ E) & 15;
      return pulseDistance({
        hz: 38000, unit: 400, lead: [8, 4], gap: 48 * 400,
        bits: L(170, 8) + L(90, 8) + L(15, 4) + L(p.D, 4) + L(S, 8) + L(p.F, 8) + L(E, 4) + L(C, 4),
      });
    },
  },
  Aiwa: {
    irp: '{38.123k,550}<1,-1|1,-3>(16,-8,D:8,S:5,~D:8,~S:5,F:8,~F:8,1,-42,(16,-8,1,-165)*)',
    verified: true,
    encode: (p) => {
      const S = Math.max(p.S, 0);
      return pulseDistance({
        hz: 38123, unit: 550, lead: [16, 8], gap: 42 * 550,
        repeat: new Seq(550).u(16, -8, 1, -165),
        bits: L(p.D, 8) + L(S, 5) + L(inv(p.D), 8) + L(inv(S), 5) + L(p.F, 8) + L(inv(p.F), 8),
      });
    },
  },
  'G.I.Cable': {
    irp: '{38.7k,490}<1,-4.5|1,-9>(18,-9,F:8,D:4,C:4,1,-84,(18,-4.5,1,-178)*){C=-(D+F:4+F:4:4)}',
    verified: true,
    encode: (p) => {
      const C = (-(p.D + (p.F & 15) + (p.F >>> 4 & 15))) & 15;
      return pulseDistance({
        hz: 38700, unit: 490, lead: [18, 9], zero: [1, 4.5], one: [1, 9], gap: 84 * 490,
        repeat: new Seq(490).u(18, -4.5, 1, -178),
        bits: L(p.F, 8) + L(p.D, 4) + L(C, 4),
      });
    },
  },
  RCA: {
    irp: '{58k,460,msb}<1,-2|1,-4>(8,-8,D:4,F:8,~D:4,~F:8,1,-16)*',
    verified: true,
    encode: (p) => rca(p, 58000),
  },
  'RCA-38': {
    irp: '{38.7k,460,msb}<1,-2|1,-4>(8,-8,D:4,F:8,~D:4,~F:8,1,-16)*',
    verified: true,
    encode: (p) => rca(p, 38700),
  },
  'RCA(Old)': {
    irp: '{58k,460,msb}<1,-2|1,-4>([40][8],-8,D:4,F:8,~D:4,~F:8,2,-16)+',
    verified: false,
    encode: (p) => rcaOld(p, 58000),
  },
  'RCA-38(Old)': {
    irp: '{38.7k,460,msb}<1,-2|1,-4>([40][8],-8,D:4,F:8,~D:4,~F:8,2,-16)+',
    verified: false,
    encode: (p) => rcaOld(p, 38700),
  },
  Panasonic_Old: {
    irp: '{57.6k,833}<1,-1|1,-3>(4,-4,D:5,F:6,~D:5,~F:6,1,-44m)*',
    verified: true,
    encode: (p) => pulseDistance({
      hz: 57600, unit: 833, lead: [4, 4], gap: 44000,
      bits: L(p.D, 5) + L(p.F, 6) + L(inv(p.D), 5) + L(inv(p.F), 6),
    }),
  },
  Emerson: {
    irp: '{36.7k,872}<1,-1|1,-3>(4,-4,D:6,F:6,~D:6,~F:6,1,-39)*',
    verified: true,
    encode: (p) => pulseDistance({
      hz: 36700, unit: 872, lead: [4, 4], gap: 39 * 872,
      bits: L(p.D, 6) + L(p.F, 6) + L(inv(p.D), 6) + L(inv(p.F), 6),
    }),
  },
  'ScAtl-6': {
    irp: '{57.6k,846}<1,-1|1,-3>(4,-4,D:6,F:6,~D:6,~F:6,1,-40)*',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 57600, unit: 846, lead: [4, 4], gap: 40 * 846,
      bits: L(p.D, 6) + L(p.F, 6) + L(inv(p.D), 6) + L(inv(p.F), 6),
    }),
  },
  Samsung20: {
    irp: '{38.4k,564}<1,-1|1,-3>(8,-8,D:6,S:6,F:8,1,^100m)*',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 38400, unit: 564, lead: [8, 8], extent: 100000,
      bits: L(p.D, 6) + L(Math.max(p.S, 0), 6) + L(p.F, 8),
    }),
  },
  Bose: {
    irp: '{38.0k,500,msb}<1,-1|1,-3>(2,-3,F:8,~F:8,1,-50m)*',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 500, lead: [2, 3], gap: 50000, bits: M(p.F, 8) + M(inv(p.F), 8),
    }),
  },
  Logitech: {
    irp: '{38k,127}<3,-4|3,-8>(31,-36,D:4,~D:4,F:8,~F:8,3,-50m)*',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 127, lead: [31, 36], zero: [3, 4], one: [3, 8], gap: 50000,
      bits: L(p.D, 4) + L(inv(p.D), 4) + L(p.F, 8) + L(inv(p.F), 8),
    }),
  },
  Kathrein: {
    irp: '{38k,540}<1,-1|1,-3>(16,-8,D:4,~D:4,F:8,~F:8,1,^105m,(16,-8,F:8,1,^105m)+)',
    verified: true,
    encode: (p) => {
      const table = { 0: [1, -1], 1: [1, -3] };
      const rep = new Seq(540).u(16, -8).bits(L(p.F, 8), table).u(1).extent(105000);
      return pulseDistance({
        hz: 38000, unit: 540, lead: [16, 8], extent: 105000, repeat: rep,
        bits: L(p.D, 4) + L(inv(p.D), 4) + L(p.F, 8) + L(inv(p.F), 8),
      });
    },
  },
  Konka: {
    irp: '{38k,500,msb}<1,-3|1,-5>(6,-6,D:8,F:8,1,-8,1,-46)*',
    verified: false,
    encode: (p) => raw(38000, new Seq(500).u(6, -6)
      .bits(M(p.D, 8) + M(p.F, 8), { 0: [1, -3], 1: [1, -5] }).u(1, -8, 1, -46)),
  },
  Mitsubishi: {
    irp: '{32.6k,300}<1,-3|1,-7>(D:8,F:8,1,-80)*',
    verified: true,
    encode: (p) => pulseDistance({
      hz: 32600, unit: 300, zero: [1, 3], one: [1, 7], gap: 80 * 300, bits: L(p.D, 8) + L(p.F, 8),
    }),
  },
  Akai: {
    irp: '{38k,289}<1,-2.6|1,-6.3>(D:3,F:7,1,^25.3m)*',
    verified: false,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 289, zero: [1, 2.6], one: [1, 6.3], extent: 25300, bits: L(p.D, 3) + L(p.F, 7),
    }),
  },
  Proton: {
    irp: '{38.5k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1,^63m)*',
    verified: true,
    encode: (p) => {
      const table = { 0: [1, -1], 1: [1, -3] };
      return raw(38500, new Seq(500).u(16, -8).bits(L(p.D, 8), table).u(1, -8)
        .bits(L(p.F, 8), table).u(1).extent(63000));
    },
  },
  Denon: {
    irp: '{38k,264}<1,-3|1,-7>(D:5,F:8,0:2,1,^67m,(D:5,~F:8,3:2,1,^67m,D:5,F:8,0:2,1,^67m)*)',
    verified: true,
    encode: (p) => denonPair(p.D, p.F, 0, 3),
  },
  'Denon{1}': {
    irp: '{38k,264}<1,-3|1,-7>(D:5,F:8,0:2,1,-165)*',
    verified: true,
    encode: (p) => raw(38000, denonFrame(p.D, p.F, 0).u(-165)),
  },
  'Denon{2}': {
    irp: '{38k,264}<1,-3|1,-7>(D:5,~F:8,3:2,1,-165)*',
    verified: false,
    encode: (p) => raw(38000, denonFrame(p.D, inv(p.F) & 255, 3).u(-165)),
  },
  Sharp: {
    irp: '{38k,264}<1,-3|1,-7>(D:5,F:8,1:2,1,^67m,(D:5,~F:8,2:2,1,^67m,D:5,F:8,1:2,1,^67m)*)',
    verified: true,
    encode: (p) => denonPair(p.D, p.F, 1, 2),
  },
  'Sharp{1}': {
    irp: '{38k,264}<1,-3|1,-7>(D:5,F:8,1:2,1,-165)*',
    verified: false,
    encode: (p) => raw(38000, denonFrame(p.D, p.F, 1).u(-165)),
  },
  'Sharp{2}': {
    irp: '{38k,264}<1,-3|1,-7>(D:5,~F:8,2:2,1,-165)*',
    verified: false,
    encode: (p) => raw(38000, denonFrame(p.D, inv(p.F) & 255, 2).u(-165)),
  },
  Dish_Network: {
    irp: '{57.6k,406}<1,-7|1,-4>(1,-15,(F:-6,S:5,D:5,1,-15)+)',
    verified: true,
    note: t('Dish receivers normally expect the frame repeated several times; hold the button or put the code in a macro several times.'),
    encode: (p) => {
      const frame = () => new Seq(406)
        .bits(M(p.F, 6) + L(Math.max(p.S, 0), 5) + L(p.D, 5), { 0: [1, -7], 1: [1, -4] }).u(1, -15);
      return raw(57600, new Seq(406).u(1, -15).append(frame()), frame());
    },
  },
  DirecTV: {
    irp: '{38k,600,msb}<1,-1|1,-2|2,-1|2,-2>(10,-2,(D:4,F:8,C:4,1,-30m,5,-2)*){C=7*(F:2:6)+5*(F:2:4)+3*(F:2:2)+(F:2)}',
    verified: false,
    note: t('DirecTV comes in six variants (38/40/57 kHz, short/long pause); irdb does not say which. 38 kHz with short pause is used here.'),
    encode: (p) => {
      const C = (7 * (p.F >>> 6 & 3) + 5 * (p.F >>> 4 & 3) + 3 * (p.F >>> 2 & 3) + (p.F & 3)) & 15;
      const bits = M(p.D, 4) + M(p.F, 8) + M(C, 4);
      const pairs = { '00': [1, -1], '01': [1, -2], '10': [2, -1], '11': [2, -2] };
      const frame = (lead) => {
        const s = new Seq(600).u(lead, -2);
        for (let i = 0; i < bits.length; i += 2) s.u(...pairs[bits.slice(i, i + 2)]);
        return s.u(1).us(-30000);
      };
      return raw(38000, frame(10), frame(5));
    },
  },
  RECS80: {
    irp: '{38k,158,msb}<1,-31|1,-47>(1:1,T:1,D:3,F:6,1,-45m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 158, zero: [1, 31], one: [1, 47], gap: 45000,
      bits: '10' + M(p.D, 3) + M(p.F, 6),
    }),
  },
  Velleman: {
    irp: '{38k,msb}<700,-5060|700,-7590>(1:1,T:1,D:3,F:6,700,-55m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => pulseDistance({
      hz: 38000, unit: 10, zero: [70, 506], one: [70, 759], gap: 55000,
      bits: '10' + M(p.D, 3) + M(p.F, 6),
    }),
  },
  Thomson: {
    irp: '{33k,500}<1,-4|1,-9>(D:4,T:1,D:1:4,F:6,1,^80m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => pulseDistance({
      hz: 33000, unit: 500, zero: [1, 4], one: [1, 9], extent: 80000,
      bits: L(p.D, 4) + '0' + L(p.D >>> 4, 1) + L(p.F, 6),
    }),
  },
  RC5: {
    irp: '{36k,msb,889}<1,-1|-1,1>(1,~F:1:6,T:1,D:5,F:6,^114m)*',
    verified: true,
    note: TOGGLE_NOTE,
    encode: (p) => ({
      type: 'rc5', carrierHz: 36000, address: p.D & 31, command: p.F & 127, gap: 114000 - 14 * 1778,
    }),
  },
  'RC5-7F': {
    irp: '{36k,msb,889}<1,-1|-1,1>(1,~D:1:5,T:1,D:5,F:7,^114m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc5Frame(M(inv(p.D) >>> 5, 1) + '0' + M(p.D, 5) + M(p.F, 7))),
  },
  StreamZap: {
    irp: '{36k,msb,889}<1,-1|-1,1>(1,~F:1:6,T:1,D:6,F:6,^114m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc5Frame(M(inv(p.F) >>> 6, 1) + '0' + M(p.D, 6) + M(p.F, 6))),
  },
  RC6: {
    irp: '{36k,444,msb}<-1,1|1,-1>(6,-2,1:1,0:3,<-2,2|2,-2>(T:1),D:8,F:8,^107m)*',
    verified: true,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc6Frame({ mode: 0, body: M(p.D, 8) + M(p.F, 8), extent: 107000 })),
  },
  MCE: {
    irp: '{36k,444,msb}<-1,1|1,-1>(6,-2,1:1,6:3,-2,2,OEM1:8,S:8,T:1,D:7,F:8,^107m)* {OEM1=128}',
    verified: true,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc6Frame({
      mode: 6, extent: 107000,
      body: M(128, 8) + M(Math.max(p.S, 0), 8) + '0' + M(p.D, 7) + M(p.F, 8),
    })),
  },
  'RC6-6-20': {
    irp: '{36k,444,msb}<-1,1|1,-1>(6,-2,1:1,6:3,<-2,2|2,-2>(T:1),D:8,S:4,F:8,-100m)*',
    verified: true,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc6Frame({
      mode: 6, gap: 100000, body: M(p.D, 8) + M(Math.max(p.S, 0), 4) + M(p.F, 8),
    })),
  },
  Replay: {
    irp: '{36k,444,msb}<-1,1|1,-1>(6,-2,1:1,6:3,<-2,2|2,-2>(T:1),D:8,S:8,F:8,-100m)*',
    verified: false,
    note: TOGGLE_NOTE,
    encode: (p) => raw(36000, rc6Frame({
      mode: 6, gap: 100000, body: M(p.D, 8) + M(Math.max(p.S, 0), 8) + M(p.F, 8),
    })),
  },
  Sony12: {
    irp: '{40k,600}<1,-1|2,-1>(4,-1,F:7,D:5,^45m)*',
    verified: true,
    encode: (p) => sony(L(p.F, 7) + L(p.D, 5)),
  },
  Sony15: {
    irp: '{40k,600}<1,-1|2,-1>(4,-1,F:7,D:8,^45m)*',
    verified: true,
    encode: (p) => sony(L(p.F, 7) + L(p.D, 8)),
  },
  Sony20: {
    irp: '{40k,600}<1,-1|2,-1>(4,-1,F:7,D:5,S:8,^45m)*',
    verified: true,
    encode: (p) => sony(L(p.F, 7) + L(p.D, 5) + L(Math.max(p.S, 0), 8)),
  },
  Nokia: {
    irp: '{36k,1p,msb}<6,-10|6,-16|6,-22|6,-28>(15,-10,D:8,S:8,F:8,6,^100m)*',
    verified: false,
    encode: (p) => nokia(M(p.D, 8) + M(Math.max(p.S, 0), 8) + M(p.F, 8)),
  },
  Nokia12: {
    irp: '{36k,1p,msb}<6,-10|6,-16|6,-22|6,-28>(15,-10,D:4,F:8,6,^100m)*',
    verified: false,
    encode: (p) => nokia(M(p.D, 4) + M(p.F, 8)),
  },
};

function rca(p, hz) {
  return pulseDistance({
    hz, unit: 460, lead: [8, 8], zero: [1, 2], one: [1, 4], gap: 16 * 460,
    bits: M(p.D, 4) + M(p.F, 8) + M(inv(p.D), 4) + M(inv(p.F), 8),
  });
}
function rcaOld(p, hz) {
  const frame = (lead) => new Seq(460).u(lead, -8)
    .bits(M(p.D, 4) + M(p.F, 8) + M(inv(p.D), 4) + M(inv(p.F), 8), { 0: [1, -2], 1: [1, -4] })
    .u(2, -16);
  return raw(hz, frame(40), frame(8));
}

/** irdb names that are spelling variants of a protocol in the table. */
const IRDB_ALIASES = {
  NEC: 'NEC1', // irdb's "NEC" is NEC with no stated repeat form; NEC1 is the common one
  nec: 'NEC1',
  nec1: 'NEC1',
  denon: 'Denon',
};

/**
 * Find the protocol entry for an irdb protocol name.
 * @returns {{name:string, def:object, extra:object}|null}
 */
export function resolveIrdbProtocol(name) {
  const trimmed = String(name).trim();
  const tivo = /^Tivo unit=(\d+)$/i.exec(trimmed);
  if (tivo) return { name: 'Tivo', def: IRDB_PROTOCOLS.Tivo, extra: { U: Number(tivo[1]) } };
  const key = IRDB_ALIASES[trimmed] || trimmed;
  const def = IRDB_PROTOCOLS[key];
  return def ? { name: key, def, extra: {} } : null;
}

/**
 * Convert an irdb row to an IR code.
 * @param {string} protocol   irdb's protocol name
 * @param {number} device
 * @param {number} subdevice  -1 if not given
 * @param {number} fn
 * @returns {{code:object, exact:boolean, note?:string}|null}  null = the protocol is not supported
 */
export function encodeIrdb(protocol, device, subdevice, fn) {
  const hit = resolveIrdbProtocol(protocol);
  if (!hit) return null;
  if (![device, subdevice, fn].every(Number.isInteger) || device < 0 || fn < 0) return null;
  const code = hit.def.encode({ D: device, S: subdevice, F: fn, ...hit.extra });
  const result = { code, exact: hit.def.verified };
  if (hit.def.note) result.note = hit.def.note;
  return result;
}

// ---------------------------------------------------------------- Flipper "parsed"
//
// Bit layout following the Flipper Zero firmware's own encoders
// (lib/infrared/encoder_decoder/*). The times are taken from the IRP definitions
// above, so the same button gives the same signal regardless of database; the difference from
// Flipper's rounded times (e.g. 560 vs 564 µs) is within the receivers' tolerance.

/** @type {Record<string, {verified:boolean, note?:string, encode:(a:number,c:number)=>object}>} */
export const FLIPPER_PROTOCOLS = {
  NEC: { verified: true, encode: (a, c) => nec32(a & 255, inv(a) & 255, c & 255, inv(c) & 255) },
  NECext: { verified: true, encode: (a, c) => nec32(a & 255, a >>> 8 & 255, c & 255, c >>> 8 & 255) },
  NEC42: {
    verified: false,
    encode: (a, c) => pulseDistance({
      hz: 38400, unit: 564, lead: [16, 8], extent: 108000, repeat: 'nec',
      bits: L(a, 13) + L(inv(a), 13) + L(c, 8) + L(inv(c), 8),
    }),
  },
  NEC42ext: {
    verified: false,
    encode: (a, c) => pulseDistance({
      hz: 38400, unit: 564, lead: [16, 8], extent: 108000, repeat: 'nec', bits: L(a, 26) + L(c, 16),
    }),
  },
  Samsung32: {
    verified: true,
    encode: (a, c) => nec32(a & 255, a & 255, c & 255, inv(c) & 255, { lead: [8, 8], repeat: 'frame' }),
  },
  RC5: {
    verified: true,
    note: TOGGLE_NOTE,
    encode: (a, c) => ({ type: 'rc5', carrierHz: 36000, address: a & 31, command: c & 63, gap: 114000 - 14 * 1778 }),
  },
  RC5X: {
    verified: true,
    note: TOGGLE_NOTE,
    encode: (a, c) => ({ type: 'rc5', carrierHz: 36000, address: a & 31, command: 64 + (c & 63), gap: 114000 - 14 * 1778 }),
  },
  RC6: { verified: true, note: TOGGLE_NOTE, encode: (a, c) => IRDB_PROTOCOLS.RC6.encode({ D: a & 255, S: -1, F: c & 255 }) },
  SIRC: { verified: true, encode: (a, c) => sony(L(c, 7) + L(a, 5)) },
  SIRC15: { verified: true, encode: (a, c) => sony(L(c, 7) + L(a, 8)) },
  SIRC20: { verified: true, encode: (a, c) => sony(L(c, 7) + L(a, 13)) },
  Kaseikyo: {
    verified: true,
    encode: (a, c) => {
      const id = a >>> 24 & 3;
      const vendor = a >>> 8 & 0xffff;
      const genre1 = a >>> 4 & 15;
      const genre2 = a & 15;
      const d0 = vendor & 255;
      const d1 = vendor >>> 8;
      let vp = d0 ^ d1;
      vp = (vp & 15) ^ (vp >>> 4);
      const d2 = (vp & 15) | (genre1 << 4);
      const d3 = (genre2 & 15) | ((c & 15) << 4);
      const d4 = ((id << 6) | (c >>> 4)) & 255;
      const d5 = d2 ^ d3 ^ d4;
      return kaseikyo([d0, d1, d2, d3, d4, d5].map((b) => L(b, 8)).join(''));
    },
  },
  RCA: {
    // Flipper sends the fields least significant bit first; irdb's RCA numbers are most significant first.
    verified: true,
    encode: (a, c) => pulseDistance({
      hz: 58000, unit: 460, lead: [8, 8], zero: [1, 2], one: [1, 4], gap: 16 * 460,
      bits: L(a, 4) + L(c, 8) + L(inv(a), 4) + L(inv(c), 8),
    }),
  },
  Pioneer: {
    verified: true,
    encode: (a, c) => nec32(a & 255, inv(a) & 255, c & 255, inv(c) & 255, { hz: 40000, repeat: 'frame' }),
  },
};

/**
 * Convert a "parsed" signal from a Flipper .ir file.
 * @param {string} protocol  e.g. 'NECext', 'Samsung32', 'SIRC'
 * @param {number} address   32-bit value (the file's four bytes, least significant first)
 * @param {number} command
 * @returns {{code:object, exact:boolean, note?:string}|null}
 */
export function encodeFlipperParsed(protocol, address, command) {
  const def = FLIPPER_PROTOCOLS[protocol];
  if (!def) return null;
  const result = { code: def.encode(address >>> 0, command >>> 0), exact: def.verified };
  if (def.note) result.note = def.note;
  return result;
}

// ---------------------------------------------------------------- expanding into times

/**
 * Expand a 'nec', 'rc5' or 'raw' code into a list of pulse/space times
 * (the first is a pulse, the last is a pulse). Used for preview and tests; the
 * binary configuration stores the compact forms directly.
 * @param {object} code
 * @returns {number[]}
 */
export function toTimings(code) {
  if (code.type === 'raw') return code.timings.slice();
  if (code.type === 'nec') {
    const out = [code.preMark, code.preSpace];
    for (const ch of code.bits) out.push(code.mark, ch === '1' ? code.space1 : code.space0);
    out.push(code.mark);
    return out;
  }
  if (code.type === 'rc5') {
    const field = code.command < 64 ? '1' : '0';
    const bits = field + '0' + M(code.address, 5) + M(code.command & 63, 6);
    return rc5Frame(bits).finish().timings;
  }
  throw new Error(t('Cannot expand codes of type "{type}" into times.', { type: code.type }));
}

export const _internals = { Seq, L, M, pulseDistance, nec32, rc6Frame, rc5Frame, sony };
