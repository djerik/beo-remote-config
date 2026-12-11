"""Extracts the files in an InstallShield "ISSetupStream" installer without running it.

Usage: python -I isx_extract.py <setup.exe> <output-folder>

The format (unicode launcher, InstallShield 2012):
  PE overlay: "ISSetupStream\0", uint16 file count, 30 bytes rest of header
  per file:   uint32 name length, uint32 flags, 2 bytes, uint32 data length,
              8 bytes, uint16 unicode flag, name (UTF-16LE), data
  data:       each byte = ~(nibble-swap(c) ^ key[i % len(key)]),
              key = file name (UTF-8) XOR 13 35 86 07; flag 4 = the key
              restarts every 1024 bytes; then possibly zlib.
"""
import os
import struct
import sys
import zlib

MAGIC = b"\x13\x35\x86\x07"
SWAP = bytes(((b << 4) | (b >> 4)) & 0xFF for b in range(256))


def overlay_offset(f):
    hdr = f.read(4096)
    pe = struct.unpack_from("<I", hdr, 0x3C)[0]
    nsec = struct.unpack_from("<H", hdr, pe + 6)[0]
    sec = pe + 24 + struct.unpack_from("<H", hdr, pe + 20)[0]
    end = 0
    for i in range(nsec):
        size, ptr = struct.unpack_from("<II", hdr, sec + i * 40 + 16)
        end = max(end, ptr + size)
    return end


def decode(data, name, block):
    seed = name.encode("utf-8")
    key = bytes(b ^ MAGIC[i % 4] for i, b in enumerate(seed))
    klen = len(key)
    data = data.translate(SWAP)
    out = bytearray(len(data))
    step = block or len(data) or 1
    for start in range(0, len(data), step):
        chunk = data[start:start + step]
        stream = (key * (len(chunk) // klen + 1))[:len(chunk)]
        x = int.from_bytes(chunk, "little") ^ int.from_bytes(stream, "little")
        x ^= (1 << (8 * len(chunk))) - 1
        out[start:start + len(chunk)] = x.to_bytes(len(chunk), "little")
    return bytes(out)


def main():
    src, dst = sys.argv[1], sys.argv[2]
    os.makedirs(dst, exist_ok=True)
    with open(src, "rb") as f:
        off = overlay_offset(f)
        f.seek(off)
        head = f.read(46)
        if not head.startswith(b"ISSetupStream\0"):
            sys.exit("no ISSetupStream in overlay")
        count = struct.unpack_from("<H", head, 14)[0]
        for _ in range(count):
            attr = f.read(24)
            name_len, flags, _x, size = struct.unpack_from("<IIHI", attr, 0)
            name = f.read(name_len).decode("utf-16-le")
            raw = f.read(size)
            data = decode(raw, name, 1024 if flags & 4 else 0)
            note = "raw"
            try:
                data = zlib.decompress(data)
                note = "zlib"
            except zlib.error:
                pass
            safe = os.path.basename(name.replace("\\", "/"))
            with open(os.path.join(dst, safe), "wb") as o:
                o.write(data)
            print("%-28s flag=%d %10d -> %10d %s  %s" % (
                safe, flags, size, len(data), note, data[:8].hex(" ")))


if __name__ == "__main__":
    main()
