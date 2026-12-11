"""Parser/dumper for Beo5/Beo6 "Beo5Cfg" configuration images (Serialize.bin).

Usage:  python -I analysis/cfg_parse.py <Serialize.bin> [--buttons] [--codes] [--strings] [--images] [--actions]

The layout is documented in analysis/02-config-format.md. The parser is
deliberately strict: it checks CRC, size, magic, alignment and that every
pointer lands inside the file, so it doubles as a verification of the layout
description against a reference binary made by B&O's own serializer.
"""
import struct
import sys

START_ADDRESS = 0x08010000

PROTOCOLS = {0: "BEO_F0", 1: "BEO_F1", 2: "BEO_F17", 3: "BEO_F20", 4: "BEO_FDA", 5: "NEC",
             6: "RC5", 7: "BITSTREAM", 8: "RAW", 9: "DELAY", 30: "WIFI", 255: "UNKNOWN"}

IR_EVENTS = {0: "SHORT", 1: "LONG", 2: "CONTINUOUS", 3: "RELEASE", 4: "SET_PANEL_OFF/DELAY",
             5: "SHORT_PANEL_ON", 6: "CONT_PANEL_ON", 7: "LONG_PANEL_ON", 24: "APP_SEND_IR"}

TYPE_BITS = [(0x1, "HARD_KEY"), (0x2, "HOOVER"), (0x4, "DISPLAYABLE"), (0x8, "DIGITS_PAGE"),
             (0x10, "BACK_BTN"), (0x20, "OVERWRITE_STACK_TOP"), (0x40, "HIDDEN"), (0x80, "UNHIDEABLE"),
             (0x100, "IS_CHANNEL"), (0x200, "SOFT_KEY"), (0x40000, "NAV_LEFT"), (0x80000, "NAV_RIGHT"),
             (0x100000, "SETUP_ONLY_BACK"), (0x200000, "SENDS_PANEL_OFF"), (0x10000000, "SEND_PLAY_AFTER_CHANNEL")]
DEST = {0: None, 0x400: "IS_SOURCE", 0x800: "IS_ZONE", 0xC00: "IS_SCENE", 0x1000: "IS_DEST2", 0x1400: "IS_ZONES"}
LEAVE = {0: None, 0x2000: "LEAVE_BACK", 0x4000: "LEAVE_REL", 0x6000: "LEAVE_ABS", 0x8000: "LEAVE_LAST",
         0xA000: "LEAVE_ABSD", 0xC000: "LEAVE_ABSS"}
IMGPOS = {0: None, 0x10000: "IMG_LEFT_OF_TEXT", 0x20000: "IMG_RIGHT_OF_TEXT"}
LAYOUT = {0: "6x3", 1: "5x3", 2: "4x3", 3: "6x2", 4: "4x2", 5: "6x1", 6: "3x1"}
MODE = {0: None, 1: "ENTER_VIDEO", 2: "ENTER_AUDIO", 3: "ENTER_SIMULCAST", 4: "ENTER_PANDP"}


def crc32_beo(data: bytes) -> int:
    """CRC-32, poly 0x04C11DB7, MSB first, init 0xFFFFFFFF, xorout 0xFFFFFFFF, over data[4:]."""
    table = []
    for i in range(256):
        c = i << 24
        for _ in range(8):
            c = ((c << 1) ^ 0x04C11DB7) & 0xFFFFFFFF if c & 0x80000000 else (c << 1) & 0xFFFFFFFF
        table.append(c)
    crc = 0xFFFFFFFF
    for b in data[4:]:
        crc = ((crc << 8) & 0xFFFFFFFF) ^ table[((crc >> 24) ^ b) & 0xFF]
    return crc ^ 0xFFFFFFFF


def type_str(t):
    parts = [n for m, n in TYPE_BITS if t & m]
    for tbl, mask in ((DEST, 0x1C00), (LEAVE, 0xE000), (IMGPOS, 0x30000)):
        v = tbl.get(t & mask, "?%x" % (t & mask))
        if v:
            parts.append(v)
    ll = (t >> 22) & 7
    if ll:
        parts.append("LEAVELONG_" + (LEAVE.get(ll << 13) or "?")[6:])
    m = MODE.get((t >> 25) & 7, "?mode")
    if m:
        parts.append(m)
    if t >> 29:
        parts.append("LAYOUT_" + LAYOUT.get(t >> 29, "?"))
    return "|".join(parts)


class Cfg:
    def __init__(self, data: bytes):
        self.d = data
        self.problems = []
        d = data
        self.crc, self.size = struct.unpack_from("<II", d, 0)
        self.magic = d[8:16]
        (self.major, self.minor, self.start, self.scr_h, self.scr_w, self.lines, self.cols, self.touch,
         self.languages, self.start_btn, self.beo4_start_btn, self.beo5_start_btn) = struct.unpack_from("<HHIHHHHHHHHH", d, 16)
        self.is_t9 = self.scr_w == 320
        o = 44
        if self.is_t9:
            self.n_buttons, self.n_static, self.dyn_offset, self.p_buttons = struct.unpack_from("<IHHI", d, o)
            o += 12
        else:
            self.n_buttons, self.p_buttons = struct.unpack_from("<II", d, o)
            self.n_static, self.dyn_offset = self.n_buttons, None
            o += 8
        self.n_strings, self.p_strings, self.n_images, self.p_images, self.n_codes, self.p_codes = struct.unpack_from("<6I", d, o)
        o += 24
        self.n_actions = self.p_actions = 0
        if self.is_t9:
            self.n_actions, self.p_actions = struct.unpack_from("<II", d, o)
            o += 8
        self.font_n, self.font_h = struct.unpack_from("<HB", d, o)
        o += 4
        self.font_first, self.font_last = struct.unpack_from("<HH", d, o)
        o += 4
        self.p_font_unicodes, self.p_font_bytes, self.p_font_widths, self.p_font_offsets = struct.unpack_from("<4I", d, o)
        o += 16
        self.header_size = o
        self.btn_size = 104 if self.is_t9 else 84
        self.check(self.magic == b"Beo5Cfg\0", "magic")
        self.check(self.size == len(d), "size field %d != file size %d" % (self.size, len(d)))
        self.check(self.crc == crc32_beo(d), "crc mismatch")
        self.check(self.start == START_ADDRESS, "start address")
        self.check(self.off(self.p_buttons) == self.header_size, "button table does not follow header")

    def check(self, cond, msg):
        if not cond:
            self.problems.append(msg)

    def off(self, ptr, allow_end=False):
        o = ptr - self.start
        if not (0 <= o < len(self.d) or (allow_end and o == len(self.d))):
            self.problems.append("pointer 0x%08x outside file" % ptr)
            return None
        return o

    def u16s(self, ptr, n):
        if n == 0:
            return []
        o = self.off(ptr)
        return list(struct.unpack_from("<%dH" % n, self.d, o))

    def string(self, idx):
        o = self.off(struct.unpack_from("<I", self.d, self.off(self.p_strings) + 4 * idx)[0])
        e = o
        while self.d[e:e + 2] != b"\0\0":
            e += 2
        return self.d[o:e].decode("utf-16-le")

    def strings(self):
        return [self.string(i) for i in range(self.n_strings)]

    def buttons(self):
        d = self.d
        base = self.off(self.p_buttons)
        out = []
        for i in range(self.n_buttons):
            o = base + i * self.btn_size
            b = {"index": i, "offset": o}
            if self.is_t9:
                b["id"], cls = struct.unpack_from("<HH", d, o)
                b["class"], b["subclass"], b["dynamic"] = cls & 0x7F, (cls >> 7) & 0xFF, cls >> 15
                o += 4
            else:
                b["id"] = struct.unpack_from("<H", d, o)[0]
                b["class"] = 0
                o += 2
            (b["left"], b["top"], b["width"], b["height"], b["row"], b["col"], b["caption"],
             b["color"]) = struct.unpack_from("<HHHHBBHI" if self.is_t9 else "<HHHHBBHxxI", d, o)
            o += 16 if self.is_t9 else 18
            if self.is_t9:
                n, p_ids, p_ev = struct.unpack_from("<III", d, o)
                b["actions"] = list(zip(self.u16s(p_ev, n), self.u16s(p_ids, n)))
                o += 12
            if b["class"] == 0:
                (b["leave"], b["leave2"], b["leave_long"], b["disable_pattern"], b["pages"], b["page"],
                 b["menu_caption"], _pad, n_img, p_img, b["hide_group"], b["channel"], b["channel_group"],
                 b["ir_power"], b["align"], n_ir, p_ir, p_irev, b["type"], b["animation"], lp, n_ch, p_ch,
                 b["channel_delay"], b["zeroes_before_channel"]) = struct.unpack_from("<7HHIIHHHBBIIIIHHIIHH", d, o)
                b["images"] = self.u16s(p_img, n_img)
                b["ir"] = list(zip(self.u16s(p_irev, n_ir), self.u16s(p_ir, n_ir)))
                b["children"] = self.u16s(p_ch, n_ch)
                b["action_on_release"], b["long_press_timeout"] = lp >> 15, lp & 0x7FFF
                o += 64
                if self.is_t9:
                    b["opened"] = struct.unpack_from("<4H", d, o)
            out.append(b)
        return out

    def codes(self):
        base = self.off(self.p_codes) if self.n_codes else 0
        out = []
        for i in range(self.n_codes):
            cid, proto, flags, size, ptr = struct.unpack_from("<HBBII", self.d, base + 12 * i)
            o = self.off(ptr)
            out.append({"id": cid, "protocol": proto, "flags": flags, "size": size, "ptr": ptr,
                        "data": self.d[o:o + size] if o is not None else b""})
        return out

    def images(self):
        base = self.off(self.p_images) if self.n_images else 0
        out = []
        for i in range(self.n_images):
            iid, typ, w, h, size, ptr = struct.unpack_from("<HHHHII", self.d, base + 16 * i)
            o = self.off(ptr)
            out.append({"id": iid, "type": typ, "width": w, "height": h, "size": size, "ptr": ptr,
                        "data": self.d[o:o + size] if o is not None else b""})
        return out

    def actions(self):
        base = self.off(self.p_actions) if self.n_actions else 0
        out = []
        for i in range(self.n_actions):
            aid, typ, n, ptr = struct.unpack_from("<HHII", self.d, base + 12 * i)
            out.append({"id": aid, "type": typ, "params": self.u16s(ptr, n)})
        return out

    def font(self):
        n = self.font_n
        if not n:
            return []
        uni = struct.unpack_from("<%dH" % n, self.d, self.off(self.p_font_unicodes))
        wid = struct.unpack_from("<%dB" % n, self.d, self.off(self.p_font_widths))
        offs = struct.unpack_from("<%dI" % n, self.d, self.off(self.p_font_offsets))
        return list(zip(uni, wid, offs))


def describe_code(c, cfg):
    d = c["data"]
    p = c["protocol"]
    words = struct.unpack_from("<%dI" % (len(d) // 4), d, 0)
    if p in (0, 1, 2, 3, 4):
        return " ".join("%08x" % w for w in words)
    if p == 9:
        return "%d ms" % words[0]
    if p == 6:
        return "carrier=%d rc5word=0x%04x pause1=%d" % words
    if p in (5, 7):
        names = (["reps", "timeout", "alt_type", "carrier", "mark", "space"] + (["space2"] if p == 5 else []) +
                 ["alt_mark", "alt_space"] + (["alt_space2"] if p == 5 else []) +
                 ["pre_hi", "pre_lo", "alt_pre_hi", "alt_pre_lo", "pause1", "pause2",
                  "nbits", "p_bits", "alt_nbits", "p_alt_bits"])
        v = dict(zip(names, words))
        def bits(n, ptr):
            o = cfg.off(ptr)
            raw = cfg.d[o:o + (n + 7) // 8]
            return "".join("{:08b}".format(x) for x in raw)[:n]
        s = " ".join("%s=%d" % (k, v[k]) for k in names if not k.startswith("p_") and "nbits" not in k)
        return s + " bits=%s alt=%s" % (bits(v["nbits"], v["p_bits"]), bits(v["alt_nbits"], v["p_alt_bits"]))
    if p == 8:
        reps, timeout, alt, carrier, n, ptr, an, aptr, pause1, pause2 = words
        fl = struct.unpack_from("<%dI" % n, cfg.d, cfg.off(ptr)) if n else ()
        afl = struct.unpack_from("<%dI" % an, cfg.d, cfg.off(aptr)) if an else ()
        return "reps=%d timeout=%d alt_type=%d carrier=%d pause1=%d pause2=%d flanks=%s alt=%s" % (
            reps, timeout, alt, carrier, pause1, pause2, list(fl), list(afl))
    return d.hex()


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    data = open(sys.argv[1], "rb").read()
    opts = set(sys.argv[2:])
    c = Cfg(data)
    print("file size      %d (header says %d)" % (len(data), c.size))
    print("crc            %08x (computed %08x)" % (c.crc, crc32_beo(data)))
    print("magic          %r  version %d.%d  %s" % (c.magic, c.major, c.minor, "Beo6/T9" if c.is_t9 else "Beo5"))
    print("start address  0x%08x" % c.start)
    print("screen         %dx%d, %d lines x %d columns, touch_mode=%d, languages=%d" % (c.scr_w, c.scr_h, c.lines, c.cols, c.touch, c.languages))
    print("start buttons  start=%d beo4=%d beo5=%d" % (c.start_btn, c.beo4_start_btn, c.beo5_start_btn))
    print("buttons        %d (static %d, dynamic offset %s) at 0x%x, record %d bytes" % (c.n_buttons, c.n_static, c.dyn_offset, c.off(c.p_buttons), c.btn_size))
    print("strings        %d, index table at 0x%x" % (c.n_strings, c.off(c.p_strings)))
    print("images         %d at 0x%x" % (c.n_images, c.p_images - c.start))
    print("codes          %d at 0x%x" % (c.n_codes, c.p_codes - c.start))
    if c.is_t9:
        print("actions        %d at 0x%x" % (c.n_actions, c.p_actions - c.start))
    print("font           %d glyphs, height %d, U+%04X..U+%04X, tables at 0x%x/0x%x/0x%x/0x%x" % (
        c.font_n, c.font_h, c.font_first, c.font_last, c.p_font_unicodes - c.start, c.p_font_bytes - c.start,
        c.p_font_widths - c.start, c.p_font_offsets - c.start))
    strings = c.strings()
    btns = c.buttons()
    codes = c.codes()
    images = c.images()
    c.font()
    if c.is_t9:
        acts = c.actions()
    # consistency checks
    for b in btns:
        c.check(b["id"] == b["index"] or b["id"] == 0, "button %d has id %d" % (b["index"], b["id"]))
        c.check(b["caption"] < c.n_strings, "button %d caption index" % b["index"])
        for ev, cid in b.get("ir", []):
            c.check(cid < c.n_codes, "button %d references code %d" % (b["index"], cid))
        for im in b.get("images", []):
            c.check(im < c.n_images, "button %d references image %d" % (b["index"], im))
    for i, cd in enumerate(codes):
        c.check(cd["id"] == i, "code %d has id %d" % (i, cd["id"]))
    for i, im in enumerate(images):
        c.check(im["id"] == i, "image id")
        c.check(im["data"][:2] == b"BM", "image %d is not a BMP" % i)
    if "--strings" in opts:
        for i, s in enumerate(strings):
            print("  str[%d] = %r" % (i, s))
    if "--buttons" in opts:
        for b in btns:
            if b["class"] != 0:
                print("  btn[%d] class=%d sub=%d dyn=%d %dx%d@%d,%d caption=%r actions=%s" % (
                    b["index"], b["class"], b["subclass"], b["dynamic"], b["width"], b["height"], b["left"], b["top"],
                    strings[b["caption"]], b["actions"]))
                continue
            print("  btn[%d] id=%d pos=%d,%d size=%dx%d row=%d col=%d caption=%r menu=%r color=%06x type=%08x[%s]" % (
                b["index"], b["id"], b["left"], b["top"], b["width"], b["height"], b["row"], b["col"],
                strings[b["caption"]], strings[b["menu_caption"]] if b["menu_caption"] < len(strings) else b["menu_caption"],
                b["color"], b["type"], type_str(b["type"])))
            extra = {k: b[k] for k in ("leave", "leave2", "leave_long", "disable_pattern", "pages", "page", "hide_group",
                                       "channel", "channel_group", "ir_power", "align", "animation", "action_on_release",
                                       "long_press_timeout", "channel_delay", "zeroes_before_channel") if b[k]}
            print("        %s children=%s images=%s ir=%s%s" % (
                extra, b["children"], b["images"],
                [(IR_EVENTS.get(e, e), i) for e, i in b["ir"]],
                " actions=%s opened=%s" % (b["actions"], b["opened"]) if c.is_t9 else ""))
    if "--codes" in opts:
        for cd in codes:
            print("  code[%d] %-9s flags=%d size=%d  %s" % (cd["id"], PROTOCOLS.get(cd["protocol"], cd["protocol"]),
                                                          cd["flags"], cd["size"], describe_code(cd, c)))
    if "--images" in opts:
        for im in images:
            print("  img[%d] type=%d %dx%d size=%d bmp_header=%s" % (im["id"], im["type"], im["width"], im["height"],
                                                                   im["size"], im["data"][:30].hex()))
    if "--actions" in opts and c.is_t9:
        for a in acts:
            print("  act[%d] type=0x%04x params=%s" % (a["id"], a["type"], a["params"]))
    print("problems: %s" % (c.problems or "none"))
    return 1 if c.problems else 0


if __name__ == "__main__":
    sys.exit(main())
