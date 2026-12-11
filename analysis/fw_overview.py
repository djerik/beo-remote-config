"""Overview of a Beo5/Beo6 firmware file: header, CPU guess, MS OS descriptor, strings.

Usage: python -I fw_overview.py <file> [regex for strings] [max count]
"""
import re
import struct
import sys
import zlib

path = sys.argv[1]
rx = re.compile(sys.argv[2], re.I) if len(sys.argv) > 2 else None
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 60
d = open(path, "rb").read()
print("file: %s, %d bytes (0x%x)" % (path.replace("\\", "/").split("/")[-1], len(d), len(d)))
print("header:", d[:64].hex(" "))
print("        ", "".join(chr(b) if 32 <= b < 127 else "." for b in d[:64]))
w = struct.unpack_from("<4I", d, 0)
print("words 0..3 LE: %08x %08x %08x %08x" % w)
print("  length field == file size: %s, == file size-8: %s" % (w[1] == len(d), w[1] == len(d) - 8))
for name, val in (("crc32(all from 4)", zlib.crc32(d[4:])), ("crc32(from 8)", zlib.crc32(d[8:])),
                  ("sum32(from 4)", sum(d[4:]) & 0xFFFFFFFF), ("sum32(from 8)", sum(d[8:]) & 0xFFFFFFFF)):
    print("  %-24s %08x %s" % (name, val, "<-- MATCH word0" if val == w[0] else ""))

# MS OS descriptor: the string "MSFT100" in UTF-16 and compatible ID "WINUSB"
for label, pat in (("MSFT100 (UTF-16)", "MSFT100".encode("utf-16-le")), ("MSFT100 (ASCII)", b"MSFT100"),
                   ("WINUSB", b"WINUSB"), ("WINUSB (UTF-16)", "WINUSB".encode("utf-16-le"))):
    print("%-18s %s" % (label, [hex(m.start()) for m in re.finditer(re.escape(pat), d)] or "not found"))

# CPU guess: ARM instructions most often have condition code E in the top nibble
words = struct.unpack_from("<%dI" % (min(len(d), 0x40000) // 4), d, 0)
arm = sum(1 for x in words if x >> 28 == 0xE) / len(words)
bl = sum(1 for x in words if x >> 24 == 0xEB) / len(words)
thumb_bl = len(re.findall(rb"[\x00-\xff][\xf0-\xf7][\x00-\xff][\xf8-\xff]", d[:0x40000])) / (0x40000 / 4)
print("ARM-like words (cond=E): %.0f%%, ARM BL: %.1f%%, Thumb BL patterns: %.1f%%" % (arm * 100, bl * 100, thumb_bl * 100))

# USB string descriptors (length, 0x03, UTF-16)
for m in re.finditer(rb"([\x04-\x40])\x03((?:[\x20-\x7e]\x00){2,})", d):
    if m.group(1)[0] == len(m.group(2)) + 2:
        print("USB string @%06x: %r" % (m.start(), m.group(2).decode("utf-16-le")))

if rx:
    n = 0
    for m in re.finditer(rb"[\x20-\x7e]{5,}", d):
        s = m.group().decode("latin-1")
        if rx.search(s):
            print("  @%06x %s" % (m.start(), s[:140]))
            n += 1
            if n >= limit:
                break
