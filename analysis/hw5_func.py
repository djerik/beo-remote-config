"""Print the decompilation of one or more functions from vendor/work/usb/beo5_a.c.

Usage: python -I analysis/hw5_func.py 0801783c [08017948 ...]
      python -I analysis/hw5_func.py --callers 0801783c   (functions that call FUN_0801783c)
      python -I analysis/hw5_func.py --file <decomp_a.c> ...
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[1:]
src_path = os.path.join(ROOT, "vendor", "work", "usb", "beo5_a.c")
if args and args[0] == "--file":
    src_path = args[1]; args = args[2:]
src = open(src_path, encoding="utf-8", errors="replace").read()
funcs = {}
for chunk in re.split(r"^// ===== FUNC ", src, flags=re.M)[1:]:
    funcs[chunk.split()[0]] = chunk
if args and args[0] == "--callers":
    for a in args[1:]:
        print("callers of %s:" % a, " ".join(k for k, v in funcs.items() if ("FUN_" + a) in v and k != a))
    sys.exit()
for a in args:
    a = a.lower()
    print("// ===== FUNC " + funcs.get(a, a + " (not found)\n"))
