"""Beo6: linear ARM sweep with simple constant tracking. Finds accesses to i.MX1 peripherals
(0x00200000-0x00225FFF) that Ghidra does not show as _DAT_ (e.g. mov+orr or ldr= base + offset).

Usage: python -I hw6_armscan.py <file> <start-addr-hex> <end-addr-hex> [block-filter-hex]
Base: 0x08000000 at file offset 0x20.
"""
import collections
import struct
import sys

sys.path.insert(0, r"c:\Users\djeri\source\repos\beo-remote-config\vendor\tools\pylib")
import capstone  # noqa: E402
from capstone import arm  # noqa: E402

BASE = 0x08000000 - 0x20
d = open(sys.argv[1], "rb").read()
start, end = int(sys.argv[2], 16), int(sys.argv[3], 16)
filt = int(sys.argv[4], 16) if len(sys.argv) > 4 else None
md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_ARM)
md.detail = True
regval = {}
hits = collections.defaultdict(list)
a = start
while a < end:
    o = a - BASE
    ins = next(md.disasm(d[o:o + 4], a), None)
    a += 4
    if ins is None:
        regval.clear(); continue
    m = ins.mnemonic
    ops = ins.operands
    try:
        if m in ("mov", "mvn") and len(ops) == 2 and ops[1].type == arm.ARM_OP_IMM:
            v = ops[1].imm & 0xFFFFFFFF
            regval[ops[0].reg] = v if m == "mov" else (~v & 0xFFFFFFFF)
            continue
        if m.startswith("ldr") and len(ops) == 2 and ops[1].type == arm.ARM_OP_MEM and ops[1].mem.base == arm.ARM_REG_PC and m == "ldr":
            la = ins.address + 8 + ops[1].mem.disp
            if 0 <= la - BASE < len(d) - 4:
                regval[ops[0].reg] = struct.unpack_from("<I", d, la - BASE)[0]
            continue
        if m in ("orr", "add", "sub") and len(ops) == 3 and ops[2].type == arm.ARM_OP_IMM and ops[1].reg in regval:
            v = regval[ops[1].reg]
            imm = ops[2].imm & 0xFFFFFFFF
            regval[ops[0].reg] = (v | imm) if m == "orr" else ((v + imm) if m == "add" else (v - imm)) & 0xFFFFFFFF
            continue
        if (m.startswith("ldr") or m.startswith("str")) and len(ops) >= 2 and ops[-1].type == arm.ARM_OP_MEM:
            mem = ops[-1].mem
            if mem.base in regval and mem.index == 0:
                ea = (regval[mem.base] + mem.disp) & 0xFFFFFFFF
                if 0x200000 <= ea < 0x226000 and (filt is None or ea >> 12 == filt >> 12):
                    hits[ea].append((ins.address, m))
        # the instruction writes a register: forget its value
        if ops and ops[0].type == arm.ARM_OP_REG and not m.startswith("str") and m not in ("cmp", "cmn", "tst", "teq"):
            regval.pop(ops[0].reg, None)
        if m in ("bl", "blx", "bx", "pop", "ldm", "b") or m.startswith("ldm") or m.startswith("pop"):
            regval.clear()
    except Exception:
        regval.clear()
for ea in sorted(hits):
    lst = hits[ea]
    print("%08x n=%-3d %s" % (ea, len(lst), " ".join("%08x:%s" % x for x in lst[:6])))
