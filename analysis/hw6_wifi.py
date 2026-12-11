"""Beo6: convert the Redpine firmware parts (text "0xNN," per line) to binary files in a
work folder and show size, first bytes, entropy, ARM/Thumb-likeness and strings.

Usage: python -I hw6_wifi.py <Wififirmware-folder> <out-folder>
The binary files are for analysis only (they are not to be sent to anything).
"""
import math
import os
import re
import struct
import sys

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
for name in sorted(os.listdir(src)):
    txt = open(os.path.join(src, name), "r", encoding="latin-1").read()
    vals = [int(x, 16) for x in re.findall(r"0x([0-9a-fA-F]{1,2})", txt)]
    b = bytes(vals)
    open(os.path.join(out, name + ".bin"), "wb").write(b)
    cnt = [0] * 256
    for c in b:
        cnt[c] += 1
    n = max(1, len(b))
    ent = -sum(c / n * math.log2(c / n) for c in cnt if c)
    w = struct.unpack_from("<%dI" % (len(b) // 4), b) if len(b) >= 4 else ()
    arm = sum(1 for x in w if x >> 28 == 0xE) / max(1, len(w))
    strs = [m.group().decode() for m in re.finditer(rb"[\x20-\x7e]{6,}", b)]
    print("%-8s %7d bytes ent=%.2f armE=%.0f%% start: %s" % (name, len(b), ent, arm * 100, b[:24].hex(" ")))
    for s in strs[:12]:
        print("          str: %s" % s[:90])
