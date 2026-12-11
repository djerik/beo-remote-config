"""Beo6: count literal-pool constants in the i.MX1 peripheral area (0x00200000-0x00225FFF) and
in the memory areas (SDRAM 0x08.., CS0-CS5 0x10..0x16..) for T9.bin and Beolo_T9.bin.

Usage: python -I hw6_periph.py <file> [detail-block-hex ...]
Block names per MC9328MXL RM table 3-1 (MX1-only blocks marked).
"""
import collections
import struct
import sys

BLOCKS = {
    0x200000: "AIPI1", 0x201000: "WDOG", 0x202000: "TIM1", 0x203000: "TIM2", 0x204000: "RTC",
    0x205000: "LCDC", 0x206000: "UART1", 0x207000: "UART2", 0x208000: "PWM", 0x209000: "DMA",
    0x20A000: "UART3 (MX1 only)", 0x210000: "AIPI2", 0x211000: "SIM", 0x212000: "USBD",
    0x213000: "CSPI1", 0x214000: "MMC/SDHC", 0x215000: "ASP (MX1 only)", 0x216000: "BTA (MX1 only)",
    0x217000: "I2C", 0x218000: "SSI", 0x219000: "CSPI2", 0x21A000: "MSHC", 0x21B000: "CRM/PLL",
    0x21C000: "GPIO", 0x220000: "EIM", 0x221000: "SDRAMC", 0x222000: "MMA", 0x223000: "AITC",
    0x224000: "CSI",
}

path = sys.argv[1]
detail = [int(x, 16) for x in sys.argv[2:]]
d = open(path, "rb").read()
words = struct.unpack_from("<%dI" % (len(d) // 4), d, 0)
cnt = collections.Counter()
regs = collections.defaultdict(collections.Counter)
mem = collections.Counter()
for i, w in enumerate(words):
    if 0x200000 <= w < 0x226000:
        b = w & ~0xFFF
        cnt[b] += 1
        regs[b][w] += 1
    elif 0x10000000 <= w < 0x17000000 and w & 0xFFFF == 0:
        mem[w] += 1
print("file:", path.replace("\\", "/").split("/")[-1])
for b in sorted(cnt):
    print("  %08x %-16s %4d refs, %d distinct: %s" % (
        b, BLOCKS.get(b, "?"), cnt[b], len(regs[b]),
        " ".join("%x" % (r & 0xFFF) for r in sorted(regs[b])[:24])))
print("64K-aligned addresses in 0x10000000-0x16FFFFFF (flash/CSx), >=2 refs:")
for a in sorted(mem):
    if mem[a] >= 2:
        print("  %08x x%d" % (a, mem[a]))
for b in detail:
    print("detail %08x:" % b, dict((hex(k), v) for k, v in sorted(regs[b].items())))
