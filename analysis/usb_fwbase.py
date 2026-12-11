"""Guess the load address of a raw ARM image: find the delta (address - file offset) that makes the most
32-bit words in the file point exactly at the start of an ASCII string.
Usage: usb_fwbase.py <file>"""
import re, struct, sys, collections
data = open(sys.argv[1], "rb").read()
starts = set()
for m in re.finditer(rb"(?<=\x00)[\x20-\x7e]{6,}\x00", data):
    starts.add(m.start())
words = struct.unpack_from("<%dI" % (len(data) // 4), data)
cnt = collections.Counter()
sl = sorted(starts)[::7]
ws = set(words)
for s in sl:
    for w in ws:
        d = w - s
        if d >= 0 and (d & 0xfff) in (0, 0xfe0, 0x20) :
            cnt[d] += 1
for d, c in cnt.most_common(5):
    hits = sum(1 for w in words if (w - d) in starts)
    print("delta=0x%08x sample=%d hits=%d" % (d, c, hits))
