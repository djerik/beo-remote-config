"""Locate and disassemble the firmware routine that validates a "Beo5Cfg" image.

Usage: python -I analysis/cfg_fw_validate.py <firmware.bin> [context_instructions]

Finds the load base from literal-pool references to the validation error strings, then prints the
ARM code around each reference, so header checks (size limits, CRC, signature, version) can be read.
"""
import collections
import re
import struct
import sys

sys.path.insert(0, r"c:\Users\djeri\source\repos\beo-remote-config\vendor\tools\pylib")
import capstone

MSGS = [b"Configuration file too short", b"Configuration file too long", b"Bad configuration CRC", b"CRC is wrong",
        b"Bad signature (expected", b"Configuration version mismatch", b"Too many buttons", b"Beo5Cfg\0",
        b"No valid configuration!"]


def main():
    fn = sys.argv[1]
    ctx = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    d = open(fn, "rb").read()
    words = struct.unpack_from("<%dI" % (len(d) // 4), d, 0)
    pos = collections.defaultdict(list)
    for i, w in enumerate(words):
        pos[w].append(i * 4)
    offs = {}
    for m in MSGS:
        for mm in re.finditer(re.escape(m), d):
            offs.setdefault(m, []).append(mm.start())
    votes = collections.Counter()
    for m, lst in offs.items():
        for o in lst:
            for w in pos:
                b = w - o
                if 0 <= b < 0x20000000 and (b & 0xFFF) in (0, 0xFE0):
                    votes[b] += 1
    print("string offsets:", {m.decode(errors="replace"): [hex(o) for o in v] for m, v in offs.items()})
    print("base candidates (address = file offset + base):", [(hex(b), n) for b, n in votes.most_common(4)])
    base = votes.most_common(1)[0][0]
    md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_ARM)
    for m, lst in offs.items():
        for o in lst:
            for ref in pos.get(o + base, []):
                print("\n=== %r at file 0x%x, literal at file 0x%x" % (m, o, ref))
                # find the instruction loading this literal: scan back for ldr rX,[pc,#imm]
                for a in range(max(0, ref - 0x1000) & ~3, ref, 4):
                    ins = struct.unpack_from("<I", d, a)[0]
                    if (ins & 0x0F7F0000) == 0x051F0000 and (ins >> 28) == 0xE:
                        imm = ins & 0xFFF
                        tgt = a + 8 + (imm if ins & 0x00800000 else -imm)
                        if tgt == ref:
                            s = max(0, a - 4 * ctx)
                            for i in md.disasm(d[s:a + 4 * 12], s + base):
                                mark = "  <==" if i.address == a + base else ""
                                lit = ""
                                if i.mnemonic == "ldr" and "[pc" in i.op_str:
                                    mmm = re.search(r"#(-?0x[0-9a-f]+|-?\d+)", i.op_str)
                                    if mmm:
                                        t = i.address - base + 8 + int(mmm.group(1), 0)
                                        if 0 <= t < len(d) - 4:
                                            v = struct.unpack_from("<I", d, t)[0]
                                            lit = "  ; =0x%08x" % v
                                            so = v - base
                                            if 0 <= so < len(d) and 32 <= d[so] < 127:
                                                e = d.find(b"\0", so)
                                                lit += " %r" % d[so:min(e, so + 50)].decode(errors="replace")
                                print("  %08x  %-7s %s%s%s" % (i.address, i.mnemonic, i.op_str, lit, mark))


if __name__ == "__main__":
    main()
