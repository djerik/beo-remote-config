"""Beo5: recompute the IR timer values the way the firmware (Beo5.bin 1.45b) computes them.

The formulas are read from the code (see 06-beo5-hardware.md, section 5):
  carrier (Timer2, toggle output on PD31/TMR2OUT):
      TCMP2 = (PERCLK1 // carrier_Hz) // 2 - 1                      (RAW/NEC/BITSTREAM/RC5, 0801ccec et al.)
      TCMP2 = ((PERCLK1 * 0x49befa25) >> 50) - 1   (~PERCLK1/909232)  (B&O 455 kHz, 0801d0d4)
  durations (Timer1, FIQ):
      counts     = ((PERCLK1 >> 6) * t_us) // 15625                 (= PERCLK1 * t_us / 1e6)

Usage: python -I analysis/hw5_irtiming.py [PERCLK1_Hz]   (default 8000000, see the UART table)
Writes to stdout only.
"""
import sys

perclk1 = int(sys.argv[1]) if len(sys.argv) > 1 else 8_000_000

def carrier(tcmp, period_is_tcmp_plus_1=True):
    n = tcmp + 1 if period_is_tcmp_plus_1 else tcmp
    return perclk1 / (2 * n)

print("PERCLK1 = %d Hz, timer resolution %.1f ns" % (perclk1, 1e9 / perclk1))
print()
print("Carrier (Timer2 toggles on every compare; 50 % duty):")
print("  %-16s %6s %14s %14s" % ("wanted", "TCMP2", "f (TCMP+1)", "f (TCMP)"))
bo = ((perclk1 * 0x49befa25) >> 50) - 1
print("  %-16s %6d %11.0f Hz %11.0f Hz" % ("B&O 455 kHz", bo, carrier(bo), carrier(bo, False)))
for hz in (30000, 33000, 36000, 38000, 40000, 56000):
    t = (perclk1 // hz) // 2 - 1
    print("  %-16s %6d %11.0f Hz %11.0f Hz" % ("%d Hz" % hz, t, carrier(t), carrier(t, False)))
print()
print("B&O datalink (constants in 0801d0d4, microseconds):")
for name, us in (("burst (mark)", 220), ("space '0'", 2905), ("space '1'", 6030),
                 ("space 'repeat'", 9155), ("space 'start'", 12280), ("space 'stop?'", 15405)):
    c = ((perclk1 >> 6) * us) // 15625
    print("  %-16s %6d us -> %7d counts (+220 = %5d us bit period)" % (name, us, c, us + 220 if us != 220 else 220))
print()
print("RC5 half-bit 889 us ->", ((perclk1 >> 6) * 889) // 15625, "counts")
