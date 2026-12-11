"""Small helpers for raw ARM firmware (base 0x08000000 at file offset 0x20).

Usage:
  usb_fwtool.py <file> xref <hex-address|"string">     - find literal-pool words that point at the address
  usb_fwtool.py <file> dis <hex-address> [count] [thumb]  - disassemble
  usb_fwtool.py <file> ptrs <hex-address> [count]      - dump a table of pointers (with strings)
  usb_fwtool.py <file> hex <hex-address> [count]
"""
import struct, sys
sys.path.insert(0, r"c:\Users\djeri\source\repos\beo-remote-config\vendor\tools\pylib")
BASE = 0x08000000 - 0x20
data = open(sys.argv[1], "rb").read()

def cstr(a, mx=120):
    o = a - BASE
    if not (0 <= o < len(data)): return None
    e = data.find(b"\0", o, o + mx)
    if e < 0: e = o + mx
    s = data[o:e]
    if s and all(32 <= c < 127 or c in (9, 10, 13) for c in s): return s.decode()
    return None

def xref(addr):
    pat = struct.pack("<I", addr); r = []; i = data.find(pat)
    while i >= 0:
        if i % 4 == 0: r.append(i + BASE)
        i = data.find(pat, i + 1)
    return r

cmd = sys.argv[2]
if cmd == "xref":
    a = sys.argv[3]
    try: addr = int(a, 16)
    except ValueError:
        addr = data.find(a.encode()) + BASE
        print("string at %08x" % addr)
    for x in xref(addr): print("%08x" % x)
elif cmd == "dis":
    import capstone
    addr = int(sys.argv[3], 16); n = int(sys.argv[4]) if len(sys.argv) > 4 else 60
    thumb = len(sys.argv) > 5
    md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_THUMB if thumb else capstone.CS_MODE_ARM)
    o = addr - BASE; step = 2 if thumb else 4; cnt = 0
    while cnt < n:
        ins = next(md.disasm(data[o:o + 4], o + BASE), None)
        if ins is None:
            print("%08x  .word %08x" % (o + BASE, struct.unpack_from("<I", data, o)[0])); o += step; cnt += 1; continue
        extra = ""
        if "[pc" in ins.op_str and ins.mnemonic.startswith("ldr"):
            try:
                off = int(ins.op_str.split("#")[1].rstrip("]"), 0)
                la = ((ins.address + (4 if thumb else 8)) & ~3) + off
                v = struct.unpack_from("<I", data, la - BASE)[0]
                s = cstr(v)
                extra = "  ; =%08x%s" % (v, (' "%s"' % s[:60]) if s else "")
            except Exception: pass
        print("%08x  %-8s %s%s" % (ins.address, ins.mnemonic, ins.op_str, extra))
        o += ins.size; cnt += 1
elif cmd == "ptrs":
    addr = int(sys.argv[3], 16); n = int(sys.argv[4]) if len(sys.argv) > 4 else 32
    for i in range(n):
        v = struct.unpack_from("<I", data, addr - BASE + 4 * i)[0]
        print("%3d %08x: %08x %s" % (i, addr + 4 * i, v, repr(cstr(v)) if cstr(v) else ""))
elif cmd == "hex":
    addr = int(sys.argv[3], 16); n = int(sys.argv[4]) if len(sys.argv) > 4 else 64
    o = addr - BASE
    for i in range(0, n, 16):
        b = data[o + i:o + i + 16]
        print("%08x  %-48s %s" % (addr + i, b.hex(" "), "".join(chr(c) if 32 <= c < 127 else "." for c in b)))
