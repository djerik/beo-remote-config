"""Annotate a Ghidra decompilation of raw firmware: replace DAT_xxxxxxxx (literal pool) with value/string.
Usage: usb_annotate.py <firmware file> <decomp.c> <out.c>"""
import re, struct, sys
BASE = 0x08000000 - 0x20
data = open(sys.argv[1], "rb").read()
def cstr(a, mx=90):
    o = a - BASE
    if not (0x20 <= o < len(data)): return None
    e = data.find(b"\0", o, o + mx)
    if e < 0: e = o + mx
    s = data[o:e]
    if len(s) >= 3 and all(32 <= c < 127 or c in (9, 10, 13) for c in s): return s.decode()
    return None
def rep(m):
    a = int(m.group(1), 16); o = a - BASE
    if not (0 <= o < len(data) - 4): return m.group(0)
    v = struct.unpack_from("<I", data, o)[0]
    s = cstr(v)
    if s is not None: return 'DAT_%s/*->%08x "%s"*/' % (m.group(1), v, s.replace("\n", "\n").replace("\r", "\r").replace("*/", "* /"))
    return "DAT_%s/*=%08x*/" % (m.group(1), v)
src = open(sys.argv[2], encoding="utf-8", errors="replace").read()
open(sys.argv[3], "w", encoding="utf-8").write(re.sub(r"\b_?DAT_([0-9a-f]{8})\b", rep, src))
