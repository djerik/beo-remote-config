"""Shows architecture, .NET status, imported DLL functions and selected strings for PE files.

Usage: python -I pe_info.py <file> [regex for strings]
"""
import re
import struct
import sys


def rva_to_off(sections, rva):
    for va, vsize, ptr, rsize in sections:
        if va <= rva < va + max(vsize, rsize):
            return rva - va + ptr
    return None


def cstr(data, off):
    end = data.index(b"\0", off)
    return data[off:end].decode("latin-1")


def main():
    path = sys.argv[1]
    pattern = sys.argv[2] if len(sys.argv) > 2 else None
    data = open(path, "rb").read()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    machine, nsec = struct.unpack_from("<HH", data, pe + 4)
    optsize = struct.unpack_from("<H", data, pe + 20)[0]
    opt = pe + 24
    magic = struct.unpack_from("<H", data, opt)[0]
    pe32plus = magic == 0x20B
    subsystem = struct.unpack_from("<H", data, opt + 68)[0]
    dd = opt + (112 if pe32plus else 96)
    sections = []
    for i in range(nsec):
        s = opt + optsize + i * 40
        vsize, va, rsize, ptr = struct.unpack_from("<IIII", data, s + 8)
        sections.append((va, vsize, ptr, rsize))
    clr_rva = struct.unpack_from("<I", data, dd + 14 * 8)[0]
    print("machine=%s pe32plus=%s subsystem=%d dotnet=%s" % (
        {0x14C: "x86", 0x8664: "x64", 0x200: "ia64"}.get(machine, hex(machine)),
        pe32plus, subsystem, bool(clr_rva)))
    imp_rva = struct.unpack_from("<I", data, dd + 8)[0]
    off = rva_to_off(sections, imp_rva) if imp_rva else None
    while off is not None:
        ilt, _, _, name_rva, iat = struct.unpack_from("<IIIII", data, off)
        if not name_rva:
            break
        dll = cstr(data, rva_to_off(sections, name_rva))
        names = []
        t = rva_to_off(sections, ilt or iat)
        width = 8 if pe32plus else 4
        while True:
            v = struct.unpack_from("<Q" if pe32plus else "<I", data, t)[0]
            if not v:
                break
            if v >> (width * 8 - 1):
                names.append("#%d" % (v & 0xFFFF))
            else:
                names.append(cstr(data, rva_to_off(sections, v & 0x7FFFFFFF) + 2))
            t += width
        print("  %s: %s" % (dll, ", ".join(names)))
        off += 20
    if pattern:
        rx = re.compile(pattern, re.I)
        seen = set()
        for m in re.finditer(rb"[\x20-\x7e]{5,}", data):
            s = m.group().decode("latin-1")
            if rx.search(s) and s not in seen:
                seen.add(s)
                print("  A:", s[:160])
        for m in re.finditer(rb"(?:[\x20-\x7e]\0){5,}", data):
            s = m.group().decode("utf-16-le")
            if rx.search(s) and s not in seen:
                seen.add(s)
                print("  W:", s[:160])


if __name__ == "__main__":
    main()
