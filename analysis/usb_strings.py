"""Dump ASCII and UTF-16LE strings with file offsets. Usage: usb_strings.py <file> [minlen]"""
import re, sys
data = open(sys.argv[1], "rb").read()
n = int(sys.argv[2]) if len(sys.argv) > 2 else 5
out = []
for m in re.finditer(rb"[\x20-\x7e\t]{%d,}" % n, data):
    out.append((m.start(), "A", m.group().decode("ascii")))
for m in re.finditer(rb"(?:[\x20-\x7e]\x00){%d,}" % n, data):
    out.append((m.start(), "W", m.group().decode("utf-16le")))
out.sort()
for off, k, s in out:
    sys.stdout.write("%08x %s %s\n" % (off, k, s))
