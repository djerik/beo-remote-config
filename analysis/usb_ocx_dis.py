"""Disassemble x86 code in the ocx. Usage: usb_ocx_dis.py <ocx> <va-hex> [instruction count]"""
import struct, sys
sys.path.insert(0, r"c:\Users\djeri\source\repos\beo-remote-config\vendor\tools\pylib")
import capstone
d = open(sys.argv[1], "rb").read()
pe = struct.unpack_from("<I", d, 0x3c)[0]
nsec = struct.unpack_from("<H", d, pe + 6)[0]; optsz = struct.unpack_from("<H", d, pe + 20)[0]
base = struct.unpack_from("<I", d, pe + 24 + 28)[0]
def va2off(v):
    for i in range(nsec):
        s = pe + 24 + optsz + i * 40
        vsz, va, rsz, ptr = struct.unpack_from("<IIII", d, s + 8)
        if base + va <= v < base + va + max(vsz, rsz): return v - base - va + ptr
va = int(sys.argv[2], 16); n = int(sys.argv[3]) if len(sys.argv) > 3 else 40
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
o = va2off(va)
for i, ins in enumerate(md.disasm(d[o:o + n * 8], va)):
    if i >= n: break
    print("%08x  %-7s %s" % (ins.address, ins.mnemonic, ins.op_str))
