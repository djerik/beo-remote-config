"""List the words the Beo5 firmware's text console compares a line against.

Reads the annotated decompilation vendor/work/usb/beo5_a.c (made by usb_ghidra.py +
usb_annotate.py) and prints, in code order, every string in the console routine
FUN_0800a700 (state 0) and in the USB debug channel's routine FUN_080106cc that is used in a
comparison (strcmp = FUN_08025f08, strncmp = FUN_08025f58), plus the strings that are
first stored in a variable ("dcfg", "exit"). Words not listed here do not exist in the
firmware and give "Error: Unknown message.".

What each word does is described in analysis/05-reading-back.md; it cannot be derived
mechanically, because the decompilation's indentation does not follow the if/else chain.
No B&O program is run.

Usage: python -I analysis/rb_console_words.py [path to beo5_a.c]
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "vendor", "work", "usb", "beo5_a.c")

# Strings in the routine that are output or a file signature, not console words.
NOT_WORDS = {"Beo5App"}


def function_body(source, address):
    start = source.index("// ===== FUNC %s " % address)
    end = source.find("// ===== FUNC ", start + 10)
    return source[start:end if end > 0 else len(source)]


def main():
    source = open(PATH, encoding="utf-8", errors="replace").read()
    literal = r'/\*->[0-9a-f]{8} "((?:[^"\\]|\\.)*?)"\*/'
    for address, title in (("080106cc", "USB debug channel (before the console)"), ("0800a700", "serial console")):
        body = function_body(source, address)
        found = []
        compared = re.finditer(r"FUN_08025f(?:08|58)\([^;]*?" + literal, body, re.S)
        assigned = re.finditer(r"\buVar10 = DAT_[0-9a-f]{8}" + literal, body, re.S)
        for match in sorted(list(compared) + list(assigned), key=lambda m: m.start()):
            word = match.group(1)
            if "\n" in word or word in NOT_WORDS or word in found:
                continue
            found.append(word)
        print("== %s, FUN_%s: %d words" % (title, address, len(found)))
        for word in found:
            print("  %r" % word)
        print()


if __name__ == "__main__":
    main()
