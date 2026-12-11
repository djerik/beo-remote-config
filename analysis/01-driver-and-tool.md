# Step 1: driver type and the tool's structure

Examined 2026-11-28 from `CTSetup_6.84.exe` (SHA-256 `8660D5F8…0167011`, valid signature from Bang & Olufsen A/S). Everything was found by static analysis; nothing has been run, and no remote has been connected.

## Extraction

1. `python -I analysis/isx_extract.py vendor/CTSetup_6.84.exe vendor/extracted` extracts the InstallShield stream (10 files, including `Configuration Tool.msi`).
2. `msiexec /a "vendor\extracted\Configuration Tool.msi" /qn TARGETDIR=<path>\vendor\msi` extracts the MSI without installing it (1616 files, 474 MB).

The program lives in `vendor/msi/WinRoot/Bang & Olufsen/Beo5 Configuration Tool/`.

## Findings

### Two USB modes, each with its own driver

`Beo5Driver/Beo.inf` (DriverVer 04/27/2012, 1.1.10.0), VID `0CD4`:

| PID | Model | Driver |
|---|---|---|
| `6124` | Beo5 | B&O's own kernel driver `Beo5Usb.sys` |
| `6125` | Beo6 | B&O's own kernel driver `Beo5Usb.sys` |
| `7136` | Beo5 | WinUSB (built into Windows) |
| `7134`, `7135` | Beo6 | WinUSB (built into Windows) |

The WinUSB devices are registered with interface GUID `{2389F4C2-1777-447C-AA65-BB92E75F1EBA}`.

### The kernel driver exists only in 32-bit

- The INF refers to `Beo5Usb.sys` for x86, amd64 and ia64, but the package contains only `x86/Beo5Usb.sys` (15 KB, version 1.1.9.0).
- The file itself is not signed. The catalog `beo.cat` is signed with a B&O certificate that expired 2014-06-08.
- The PDB path is `d:\beo5\apps\usb\windriver\bulkusb\sys\objfre_wxp_x86\…`: it is based on Microsoft's `bulkusb` sample and built for Windows XP. The imports are plain USBD calls. So it is a thin pipe to bulk endpoints, not protocol logic.

Consequence: devices that enumerate as `6124`/`6125` cannot get a driver on any 64-bit Windows. That explains the 32-bit requirement.

### USB communication lives in a native ActiveX component

- `AtiDriverUSBBeo5.ocx` (1.7 MB, x86, native C++, version 3.4.0.0, unsigned).
- Contains a class `DeviceWinUsb` and calls `WinUsb_Initialize`, `WinUsb_QueryPipe`, `WinUsb_ReadPipe`, `WinUsb_WritePipe`, `WinUsb_ResetPipe`, `WinUsb_FlushPipe`, `WinUsb_AbortPipe`.
- The transfer is thus read/write on USB pipes. That is the kind of traffic WebUSB can do.

### The rest is .NET with debug symbols

- `Beo5CT.exe`, `Beo5ConfigToolBL.dll`, `Common.dll`, `DriverInstaller.exe` are .NET (x86, require .NET Framework 3.5 SP1).
- `Beo5ConfigToolBL.pdb` and `Common.pdb` are included, so decompilation also yields the names of local variables.
- `Beo5ConfigToolBL.XmlSerializers.dll` and `ICSharpCode.SharpZipLib.dll` point to XML serialization and zip compression in the business logic.
- `Firmware/` contains `Beo5.bin`, `T9.bin`, a series of `Beo5Intermediary Rev D–G` files and a `Wififirmware` folder.

## Assessment

- **WinUSB devices (`713x`)** should be able to run on 64-bit Windows with the existing tool. The only problem is the driver package from 2012: Windows 11 rejects it with "INF is missing a digital signature" according to forum reports. A new INF that simply binds the VID/PID to WinUSB with the same interface GUID (or Zadig) is the cheapest possible solution. Not tested.
- **Kernel-driver devices (`612x`)** require either 32-bit Windows or a new implementation. A new 64-bit kernel driver is not realistic to get signed; binding the device to WinUSB and talking to it directly is the way.

## Open questions

- What decides whether a remote enumerates as `612x` or `713x`? Hypothesis: the firmware version (a forum user had to upgrade a Beo6 from 2.11a to 3.00a to be recognized on 64-bit), or that `612x` is a bootloader/update mode. The `Intermediary` firmware files may be the bridge between the two. PID `6124` is also Atmel's SAM-BA bootloader PID (under Atmel's own VID), which may point to an Atmel processor. All of this is guesswork until the code has been read or a device has been connected.
- Does the ocx speak the same protocol over both drivers?
- What does the serialization from XML to raw format look like?

## Step 2: which mode does which remote use?

Resolved from the firmware files in `Firmware/` (`python -I analysis/find_usb_ids.py <files>`). The firmware is unencrypted, and the USB device descriptor can be read directly.

| Firmware file | Device | PID in descriptor | Driver |
|---|---|---|---|
| `Beo5.bin` | Beo5 | `6124` | kernel driver (32-bit only) |
| `Beo5Intermediary Rev D/E/D2/E2/F2/G2` | Beo5, hardware rev. D–G | `6124` | kernel driver (32-bit only) |
| `T9.bin` | Beo6 | `7134` | WinUSB |
| `BeoLo/Beolo_T9.bin` (loader) | Beo6 | `7134` | WinUSB |

- **No Beo5 firmware in the 6.84 package uses the WinUSB id `7136`.** A Beo5 therefore enumerates as `6124` regardless of hardware revision, and also after updating to the latest firmware. This agrees with the forum statement "there is no 64 bit USB receiver in the Beo5 firmware".
- `7136` (Beo5) and `7135` (Beo6) are listed in the INF, but no firmware in the package uses them.
- A Beo6 with firmware from this package uses WinUSB, which agrees with the forum statement about "New USB driver for 64 bit" in Beo6 firmware 3.00a.

### The USB interface is the same on Beo5 and Beo6

Both descriptors: USB 1.1, vendor-specific class `FF/FF/FF`, one interface, four bulk endpoints:

| Endpoint | Direction | Packet size | Presumed use |
|---|---|---|---|
| `0x81` | IN | 64 | data |
| `0x02` | OUT | 64 | data |
| `0x83` | IN | 32 | debug |
| `0x04` | OUT | 32 | debug |

The firmware refers to the channels as `USB_CHANNEL_DATA` and `USB_CHANNEL_DEBUG`; the assignment to endpoints is a guess based on the sizes. Vendor-specific class means that WebUSB does not block the device.

### The ocx finds devices by interface GUID, not by PID

`AtiDriverUSBBeo5.ocx` contains two interface GUIDs and no VID/PID strings:

- `{00873FDF-61A8-11D1-AA5E-00C04FB1728B}` (the bulkusb sample's GUID, also found in `Beo5Usb.sys`) together with the device names `\PIPE00`–`\PIPE03`: the kernel-driver path.
- `{2389F4C2-1777-447C-AA65-BB92E75F1EBA}`: the WinUSB path.

### Hypothesis to be tested

If a Beo5 (`0CD4:6124`) is bound to WinUSB with interface GUID `{2389F4C2-…}`, the ocx will find it via its WinUSB path, and the original tool may be able to run on 64-bit Windows 10/11 unchanged.

Uncertainties:
- It has not been shown that the ocx's WinUSB path speaks the same telegram protocol as the Beo5 firmware expects (the firmware has the error "Unsupported telegram protocol version"). B&O itself chose not to do this for the Beo5; the reason is unknown.
- On Windows 11, an unsigned INF requires either a self-signed catalog (which Zadig does automatically) or setting the GUID in the registry after a Zadig installation.

### The firmware's structure

As seen with `python -I analysis/fw_overview.py <file>`:

- A 32-byte header: 4 bytes checksum (algorithm unknown; neither plain CRC32 nor a byte sum), 4 bytes length (= the file size), 4 version bytes (`01 2d 00 06` in `Beo5.bin`, `03 28 00 0e` in `T9.bin`; the last byte follows the hardware revision), the text `PCB_REV_F` or `PCB_REV_N` respectively, and `Beo5App`.
- From offset `0x20` in `Beo5.bin`: a classic ARM vector table (`18 f0 9f e5` × 8) followed by ordinary 32-bit ARM code. Unencrypted and uncompressed.
- `T9.bin` (Beo6) has the same header and vector table, but the first 256 KB after that do not look like ARM code; the contents have not been examined.
- USB strings: `Bang & Olufsen` and `Beo5` or `Beo6` respectively.
- Neither `MSFT100` nor `WINUSB` occurs in any of the files. The remotes therefore have no Microsoft OS descriptor and do not ask Windows for WinUSB themselves; the driver must be bound manually.

### The .NET side

Decompiled with ilspycmd 8.2 into `vendor/decompiled/`. The ocx's interface (`Interop.AtiDriverUSBBeo5Lib`): `SendConfiguration(file)`, `SendApplication(file)`, `SendBeolo(file)`, `SendAnimationConfiguration(file)`, `UpgradeWifi(path)`, `SendTextCommand(text)`, `SendAndPostReplyToBuffer(telegram)`, `GetExtendedVersionInfoValues()`, `GetBatteryLevel()`, debug channel open/close, and the events `DeviceAttached` (with version info), `TextReceived`, `ProgressBarUpdated`.

Consequence: the .NET part produces the serialized configuration file (the firmware expects the signature `Beo5Cfg`), and the ocx sends the file. The USB framing itself lives in the native ocx and in the firmware, not in the .NET code.

## Next steps

1. Connect a Beo5 and confirm PID `6124` in Device Manager (Details → Hardware Ids).
2. Test the hypothesis: bind `0CD4:6124` to WinUSB with GUID `{2389F4C2-…}` and see whether the original tool finds the device.
3. Read the serialization in `Beo5ConfigToolBL` (the `Beo5Cfg` format).
4. Find the USB framing in the ocx or by sniffing a transfer.
