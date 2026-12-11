"""Find the MFC dispatch map in AtiDriverUSBBeo5.ocx: method name -> DISPID -> function address.
Usage: usb_ocx_dispmap.py <ocx>"""
import struct, sys
d = open(sys.argv[1], "rb").read()
pe = struct.unpack_from("<I", d, 0x3c)[0]
nsec = struct.unpack_from("<H", d, pe + 6)[0]; optsz = struct.unpack_from("<H", d, pe + 20)[0]
base = struct.unpack_from("<I", d, pe + 24 + 28)[0]
secs = []
for i in range(nsec):
    s = pe + 24 + optsz + i * 40
    vsz, va, rsz, ptr = struct.unpack_from("<IIII", d, s + 8); secs.append((va, max(vsz, rsz), ptr))
def off2va(o):
    for va, sz, ptr in secs:
        if ptr <= o < ptr + sz: return base + va + o - ptr
def va2off(v):
    for va, sz, ptr in secs:
        if base + va <= v < base + va + sz: return v - base - va + ptr
def wstr(v):
    o = va2off(v)
    if o is None: return None
    e = o
    while d[e:e + 2] != b"\0\0" and e - o < 200: e += 2
    try: return d[o:e].decode("utf-16le")
    except Exception: return None
names = ["SelectDevice", "GetAttachedDevicesCount", "SendConfiguration", "SendApplication", "SendBeolo", "SendTextCommand",
         "GetFlashingProgress", "SendAndPostReplyToBuffer", "GetSingleTelegramBufferEntry", "GetAllTelegramBufferEntries",
         "OpenDebugChannel", "CloseDebugChannel", "GetCounterValues", "UpgradeWifi", "SendAnimationConfiguration",
         "GetExtendedVersionInfoValues", "InitUSBTest", "GetBatteryLevel"]
for n in names:
    pat = n.encode("utf-16le") + b"\0\0"
    o = d.find(pat)
    while o >= 0:
        if d[o - 2:o] == b"\0\0" or True:
            v = off2va(o)
            p = d.find(struct.pack("<I", v))
            while p >= 0:
                f = struct.unpack_from("<IiIHHIIII", d, p)
                print("%-30s entry@%08x dispid=%d vt=%d pfn=%08x pfnSet=%08x" % (n, off2va(p), f[1], f[3], f[5], f[6]))
                p = d.find(struct.pack("<I", v), p + 1)
        o = d.find(pat, o + 2)
