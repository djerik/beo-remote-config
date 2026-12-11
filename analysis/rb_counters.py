"""Decode the 180 bytes of service counters (USB command 0xB) using B&O's SERVICE_COUNTERS structure.

Usage:
  python -I analysis/rb_counters.py              - the owner's reply from 2026-11-29 (built in)
  python -I analysis/rb_counters.py <hex...>     - another reply as hex (whitespace is ignored)

Layout (45 words of 32 bits, little-endian), from
vendor/decompiled/Beo5ConfigToolBL/Beo5_Config_Tool/SERVICE_COUNTERS.cs:
  words 0-9    ten counters
  words 10-34  keypad_press_count[25]
  word 35      mute_count
  words 36-43  four 64-bit times in milliseconds (on, active, in_charger, in_usb)
  word 44      battery_gone_low_count
"""
import struct
import sys

OWNER = """
3e000000 b8010000 19000000 00000000 00000000 0c000000 06000000 00000000 05000000 10070000
00000000 89000000 66000000 6a000000 59000000 5c000000 5a000000 00010000 4a010000 55000000
56010000 61000000 55000000 2d000000 30000000 3b000000 4c000000 28020000 00000000 00000000
00000000 6b050000 49050000 00000000 1e000000 1e000000 9b8089c3 19000000 40d11e02 00000000
7f5cc952 00000000 d09f6103 00000000 1c000000
"""

COUNTS = [
    "power_up_count", "wake_up_from_ball_count", "wake_up_from_touchpad_count",
    "wake_up_from_keypad_count", "wake_up_from_wheel_count", "controlled_power_down_count",
    "configuration_download_count", "channel_number_change_count",
    "default_configuration_selected_count", "touchpad_press_count",
]
KEYS = [
    "Key None", "Keypad Up", "Keypad Down", "Keypad Right", "Keypad Left", "Keypad Play",
    "Keypad Stop", "Keypad Back", "Keypad St.by", "Joystick Up", "Joystick Down",
    "Joystick Right", "Joystick Left", "Key Green", "Key Yellow", "Key Blue", "Key Red",
    "Key OK", "Key Digits", "Key Return", "Key Scene", "Wheel Right", "Wheel Left",
    "Wheel Right Fast", "Wheel Left Fast",
]
TIMES = ["on_milliseconds", "active_milliseconds", "in_charger_milliseconds", "in_usb_milliseconds"]


def main():
    text = "".join(sys.argv[1:]) or OWNER
    data = bytes.fromhex("".join(text.split()))
    if len(data) != 180:
        sys.exit("expected 180 bytes, got %d" % len(data))
    words = struct.unpack("<45I", data)
    for i, name in enumerate(COUNTS):
        print("%2d  %-40s %d" % (i, name, words[i]))
    for i, name in enumerate(KEYS):
        print("%2d  %-40s %d" % (10 + i, "keypad_press_count[%d] %s" % (i, name), words[10 + i]))
    print("35  %-40s %d" % ("mute_count", words[35]))
    for i, name in enumerate(TIMES):
        ms = words[36 + 2 * i] | words[37 + 2 * i] << 32
        hours = ms / 3600000
        print("%2d  %-40s %d ms = %.2f hours = %.1f days (B&O shows %d)" % (
            36 + 2 * i, name, ms, hours, hours / 24, ms // 3600000))
    print("44  %-40s %d" % ("battery_gone_low_count", words[44]))
    wakes = sum(words[1:5])
    active_ms = words[38] | words[39] << 32
    if wakes:
        print("\nwake-ups in total: %d; active time per wake-up: %.0f s" % (wakes, active_ms / 1000 / wakes))


if __name__ == "__main__":
    main()
