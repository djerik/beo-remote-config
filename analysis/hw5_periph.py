"""Beo5: find peripheral register addresses in the annotated decompilation and map them to i.MX1 modules.

Usage: python -I analysis/hw5_periph.py [decomp_a.c] > vendor/work/hw5/periph.txt
Reads only vendor/work/usb/beo5_a.c (written by usb_annotate.py). Nothing runs on the device.
The module map is from the MC9328MX1/MXL Reference Manual, ch. 2 "Memory Map" (see 06-beo5-hardware.md).
"""
import os, re, sys, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "vendor", "work", "usb", "beo5_a.c")

# i.MX1 (MC9328MX1/MXL) AIPI1/AIPI2 peripherals, 4 KB per module
MODS = {
    0x00200: "AIPI1", 0x00201: "WDOG", 0x00202: "TIMER1", 0x00203: "TIMER2", 0x00204: "RTC",
    0x00205: "LCDC", 0x00206: "UART1", 0x00207: "UART2", 0x00208: "PWM", 0x00209: "DMA",
    0x0020A: "AIPI1-res", 0x00210: "AIPI2", 0x00211: "SIM", 0x00212: "USBD", 0x00213: "CSPI1",
    0x00214: "MMC/SDHC", 0x00215: "ASP", 0x00216: "BTA", 0x00217: "I2C", 0x00218: "SSI",
    0x00219: "CSPI2", 0x0021A: "MSHC", 0x0021B: "PLL/CRM(+SCM)", 0x0021C: "GPIO",
    0x00220: "EIM", 0x00221: "SDRAMC", 0x00222: "MMA", 0x00223: "AITC", 0x00224: "CSI",
}

def mod(v):
    return MODS.get(v >> 12)

src = open(SRC, encoding="utf-8", errors="replace").read()
funcs = re.split(r"^// ===== FUNC ", src, flags=re.M)[1:]
by_mod = collections.defaultdict(lambda: collections.defaultdict(set))
for f in funcs:
    name = f.split("\n", 1)[0].split()[0]
    vals = set(int(x, 16) for x in re.findall(r"=(00[2][0-2][0-9a-f]{4})\*/", f))
    # direct constants in the code (Ghidra writes them as 0x2xxxxx)
    vals |= set(int(x, 16) for x in re.findall(r"\b0x(2[0-2][0-9a-f]{4})\b", f))
    # direct access, which Ghidra names DAT_/uRam/bRam/sRam + address
    vals |= set(int(x, 16) for x in re.findall(r"(?:DAT_|Ram)(002[0-2][0-9a-f]{4})\b", f))
    for v in vals:
        m = mod(v)
        if m: by_mod[m][v].add(name)

for m in sorted(by_mod, key=lambda k: min(by_mod[k])):
    regs = by_mod[m]
    print("== %s" % m)
    for v in sorted(regs):
        fs = sorted(regs[v])
        print("  %08x  %3d fn: %s" % (v, len(fs), " ".join(fs[:12]) + (" ..." if len(fs) > 12 else "")))
