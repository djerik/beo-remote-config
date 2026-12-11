"""Disassemble the whole configuration validation routine of the Beo6 firmware (T9.bin).

Usage: python -I analysis/cfg6_fw_validate.py [T9.bin] [start] [end]

analysis/cfg_fw_validate.py finds the routine from its error strings but only prints the code
around each string reference. This prints the routine from its first instruction to its literal
pool (default 0x080D1B58..0x080D1F4C in T9.bin 3.40), with literal-pool loads resolved to their
value and, for pointers into the string area, the string. The application is copied from flash
0x10000000 (file offset 0x20, after the 32-byte header) to 0x08000000, so address = file offset
+ 0x07FFFFE0 (see analysis/07-beo6-hardware.md); this matches vendor/work/cfg/fw_t9_validate.txt.
"""
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "vendor", "tools", "pylib"))
import capstone  # noqa: E402

BASE = 0x07FFFFE0
DEFAULT_FW = os.path.join(ROOT, "vendor", "msi", "WinRoot", "Bang & Olufsen", "Beo5 Configuration Tool", "Firmware", "T9.bin")


def cstring(d, off):
    end = d.find(b"\0", off, off + 80)
    if end <= off:
        return None
    s = d[off:end]
    if all(32 <= c < 127 for c in s):
        return s.decode()
    return None


def main():
    fn = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_FW
    start = int(sys.argv[2], 0) if len(sys.argv) > 2 else 0x080D1B58
    end = int(sys.argv[3], 0) if len(sys.argv) > 3 else 0x080D1F4C
    d = open(fn, "rb").read()
    md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_ARM)
    code = d[start - BASE:end - BASE]
    for ins in md.disasm(code, start):
        note = ""
        m = re.match(r"(\w+), \[pc, #(-?0x[0-9a-f]+|-?\d+)\]", ins.op_str)
        if ins.mnemonic == "ldr" and m:
            lit = ins.address + 8 + int(m.group(2), 0)
            if BASE <= lit < BASE + len(d) - 4:
                val = struct.unpack_from("<I", d, lit - BASE)[0]
                note = "  ; =0x%08x" % val
                if BASE <= val < BASE + len(d):
                    s = cstring(d, val - BASE)
                    if s:
                        note += " %r" % s
        print("  %08x  %-7s %s%s" % (ins.address, ins.mnemonic, ins.op_str, note))


if __name__ == "__main__":
    main()
