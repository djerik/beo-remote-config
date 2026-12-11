"""Beo6: parse Animation.anm (AnimConf) and write the frames as PPM images to a folder.

Format (inferred from T9.bin 080dfd..: reads from flash 0x116C0000):
  0x00 u32 version (BeoLo stores bytes >>16, >>8, &0xFF as the animation version)
  0x04 u32 file length
  0x08 u32 frame count N (the app uses at most 100)
  0x0C 8 bytes "AnimConf"
  0x14 u32 ?   0x18 u32 ?
  0x1C N x {u32 offset, u32 width (<=320), u32 height (<=240)}
  then frame data: width*height u32 per frame, RGB666 in bits 17..0 (R 17-12, G 11-6, B 5-0)
Usage: python -I hw6_anim.py <Animation.anm> [out-folder]
"""
import os
import struct
import sys
import zlib

d = open(sys.argv[1], "rb").read()
out = sys.argv[2] if len(sys.argv) > 2 else None
ver, length, n = struct.unpack_from("<III", d, 0)
print("version 0x%08x (%d.%d.%d), length %d (file %d), frames %d, signature %r" % (
    ver, ver >> 16 & 0xFF, ver >> 8 & 0xFF, ver & 0xFF, length, len(d), n, d[12:20]))
print("0x14=%d 0x18=%d" % struct.unpack_from("<II", d, 0x14))
p = 0x1C + 12 * n
for i in range(n):
    off, w, h = struct.unpack_from("<III", d, 0x1C + 12 * i)
    px = struct.unpack_from("<%dI" % (w * h), d, p)
    hi = max(px)
    print("frame %d: field0=0x%x (data@0x%x, field0-data=%d) %dx%d, max pixel 0x%x" % (i, off, p, off - p, w, h, hi))
    if out:
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "frame%02d.ppm" % i), "wb") as f:
            f.write(b"P6 %d %d 255\n" % (w, h))
            f.write(bytes(c for v in px for c in (
                (v >> 12 & 63) << 2, (v >> 6 & 63) << 2, (v & 63) << 2)))
    p += 4 * w * h
tail = d[p:]
print("remainder after frames: %d bytes: %s" % (len(tail), tail.hex()))
for name, val in (("crc32(0..p)", zlib.crc32(d[:p])), ("crc32(4..p)", zlib.crc32(d[4:p])),
                  ("sum32(0..p)", sum(d[:p]) & 0xFFFFFFFF), ("crc32(8..p)", zlib.crc32(d[8:p]))):
    print("  %-12s %08x" % (name, val))
