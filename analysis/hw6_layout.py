"""Beo6: map T9.bin in blocks (entropy, share of zero/0xFF, ARM-likeness, RGB666 words) to see
what the file holds before the code.

Usage: python -I hw6_layout.py <file> [block-size-hex]
"""
import math
import struct
import sys

d = open(sys.argv[1], "rb").read()
bs = int(sys.argv[2], 16) if len(sys.argv) > 2 else 0x4000
prev = None
for o in range(0, len(d), bs):
    b = d[o:o + bs]
    n = len(b)
    cnt = [0] * 256
    for c in b:
        cnt[c] += 1
    ent = -sum(c / n * math.log2(c / n) for c in cnt if c)
    w = struct.unpack_from("<%dI" % (n // 4), b)
    arm = sum(1 for x in w if x >> 28 == 0xE) / max(1, len(w))
    rgb666 = sum(1 for x in w if x < 0x40000) / max(1, len(w))
    hw = struct.unpack_from("<%dH" % (n // 2), b)
    cls = ("zero" if cnt[0] == n else "ff" if cnt[255] == n else
           "ARM" if arm > 0.35 else "RGB666?" if rgb666 > 0.9 and cnt[0] < n * 0.9 else
           "low-entropy" if ent < 3 else "high-entropy" if ent > 7.5 else "data")
    line = "%06x-%06x ent=%.2f zero=%3.0f%% armE=%3.0f%% <0x40000=%3.0f%% %s" % (
        o, o + n, ent, 100 * cnt[0] / n, 100 * arm, 100 * rgb666, cls)
    print(line)
