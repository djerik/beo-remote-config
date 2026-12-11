"""Looks for USB device descriptors (VID 0CD4) and version strings in firmware files.

Usage: python -I find_usb_ids.py <file> [<file> ...]
"""
import math
import re
import struct
import sys

VID = b"\xd4\x0c"


def entropy(data):
    if not data:
        return 0.0
    counts = [0] * 256
    for b in data:
        counts[b] += 1
    n = len(data)
    return -sum(c / n * math.log2(c / n) for c in counts if c)


for path in sys.argv[1:]:
    data = open(path, "rb").read()
    name = path.replace("\\", "/").split("/")[-1]
    print("=== %s  %d bytes  entropy %.2f  start %s" % (
        name, len(data), entropy(data), data[:16].hex(" ")))
    pos = data.find(VID)
    while pos >= 0:
        pid = struct.unpack_from("<H", data, pos + 2)[0]
        start = pos - 8
        desc = data[start:start + 18] if start >= 0 else b""
        is_desc = len(desc) == 18 and desc[0] == 0x12 and desc[1] == 0x01
        if is_desc:
            bcd_usb, cls, sub, proto, mps = struct.unpack_from("<HBBBB", desc, 2)
            bcd_dev = struct.unpack_from("<H", desc, 12)[0]
            print("  @%06x DEVICE DESCRIPTOR vid=0cd4 pid=%04x usb=%x class=%02x/%02x/%02x "
                  "ep0=%d bcdDevice=%04x nconf=%d" % (
                      pos, pid, bcd_usb, cls, sub, proto, mps, bcd_dev, desc[17]))
            # the configuration descriptor usually follows right after
            tail = data[start + 18:start + 18 + 64]
            print("           following: %s" % tail[:48].hex(" "))
        elif pid in (0x6124, 0x6125, 0x7134, 0x7135, 0x7136):
            print("  @%06x vid+pid %04x (not a standard descriptor): %s" % (
                pos, pid, data[max(0, pos - 12):pos + 12].hex(" ")))
        pos = data.find(VID, pos + 1)
    seen = set()
    for m in re.finditer(rb"[\x20-\x7e]{6,}", data):
        s = m.group().decode("latin-1")
        if re.search(r"winusb|usb|bootload|sam-?ba|at91|version|v\d\.\d\d|beo[56]", s, re.I) and s not in seen:
            seen.add(s)
            if len(seen) <= 25:
                print("  str @%06x %s" % (m.start(), s[:100]))
