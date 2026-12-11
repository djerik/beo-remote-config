"""Beo6: map which functions touch which i.MX1 peripheral blocks, with strings from
the function itself and from its callers (1-2 levels), from the annotated Ghidra decompilation.

Usage: python -I hw6_funcmap.py <annotated *_a.c> <out.txt>
"""
import collections
import re
import sys

BLK = {0x201: "WDOG", 0x202: "TIM1", 0x203: "TIM2", 0x204: "RTC", 0x205: "LCDC", 0x206: "UART1",
       0x207: "UART2", 0x208: "PWM", 0x209: "DMA", 0x20A: "UART3", 0x211: "SIM", 0x212: "USBD",
       0x213: "CSPI1", 0x214: "MMC", 0x215: "ASP", 0x216: "BTA", 0x217: "I2C", 0x218: "SSI",
       0x219: "CSPI2", 0x21A: "MSHC", 0x21B: "CRM", 0x21C: "GPIO", 0x220: "EIM", 0x221: "SDRAMC",
       0x222: "MMA", 0x223: "AITC", 0x224: "CSI"}

src = open(sys.argv[1], encoding="latin-1").read()
parts = re.split(r"^// ===== FUNC ([0-9a-f]{8}) \S+\s*$", src, flags=re.M)
funcs = {}
for i in range(1, len(parts), 2):
    funcs[parts[i]] = parts[i + 1]
regs, strs, calls = {}, {}, {}
callers = collections.defaultdict(set)
for a, body in funcs.items():
    regs[a] = sorted(set(int(x, 16) for x in re.findall(r"_DAT_(00[0-9a-f]{6})", body)
                         if 0x200000 <= int(x, 16) < 0x226000))
    strs[a] = re.findall(r'"([^"]{3,60})"\*/', body)
    calls[a] = set(re.findall(r"FUN_([0-9a-f]{8})", body)) - {a}
    for c in calls[a]:
        callers[c].add(a)

def ctx(a, depth=2):
    out, seen, front = [], {a}, [a]
    for _ in range(depth):
        nxt = []
        for f in front:
            for c in sorted(callers.get(f, ())):
                if c not in seen:
                    seen.add(c); nxt.append(c)
                    if strs.get(c):
                        out.append("%s: %s" % (c, " | ".join(strs[c][:4])))
        front = nxt
    return out

by_blk = collections.defaultdict(list)
for a in sorted(funcs):
    for b in sorted(set(r >> 12 for r in regs[a])):
        by_blk[b].append(a)
with open(sys.argv[2], "w", encoding="utf-8") as o:
    for b in sorted(by_blk):
        o.write("\n######## %s (0x%06x000)\n" % (BLK.get(b, "?"), b >> 0) if False else
                "\n######## %s (0x00%03x000)\n" % (BLK.get(b, "?"), b))
        for a in by_blk[b]:
            r = [x for x in regs[a] if x >> 12 == b]
            o.write("FUN_%s regs=%s calls=%d callers=%d\n" % (
                a, ",".join("%x" % (x & 0xFFF) for x in r), len(calls[a]), len(callers.get(a, ()))))
            if strs[a]:
                o.write("    self: %s\n" % " | ".join(strs[a][:6]))
            for line in ctx(a)[:6]:
                o.write("    up  : %s\n" % line)
print("functions:", len(funcs), "with peripherals:", sum(1 for a in funcs if regs[a]))
