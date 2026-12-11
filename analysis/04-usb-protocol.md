# Step 4: the USB protocol ("ATI over USB")

Examined 2026-11-28. Everything is static analysis of `AtiDriverUSBBeo5.ocx` (the PC side) and the firmware files `Beo5.bin`, `T9.bin`, `BeoLo/Beolo_T9.bin` (the device side). No B&O program has been run, and no remote has been connected. Nothing here has been confirmed against a real device.

Source tags in the text: **[ocx]** = seen in the ocx, **[fw5]** = `Beo5.bin`, **[fw6]** = `T9.bin`, **[beolo]** = `Beolo_T9.bin`, **[.NET]** = decompiled C#, **[inferred]** = conclusion without direct code.

## How it was found

- `python -I analysis/usb_ghidra.py ocx` and `... raw <file> <name> 0x08000000 0x20` run Ghidra 12.2 headless and write the decompilation to `vendor/work/usb/<name>_decomp.c`. Ghidra 12.2 requires JDK 25; a portable Temurin 25 is placed in `vendor/tools/jdk25` (the installed JDK 21 is untouched).
- `analysis/usb_annotate.py` inserts strings/values at literal pool references (`*_a.c`).
- `analysis/usb_fwbase.py` finds the load address: all three firmware files are linked to `0x08000000` with file offset `0x20` (after the header). That is RAM; the code is copied from flash (`0x10000000`) and run from RAM.
- `analysis/usb_fwtool.py`, `usb_ocx_dis.py`, `usb_ocx_dispmap.py`, `usb_strings.py` are small lookup tools (disassembler, xref, MFC dispatch map).
- The register addresses (USB controller at `0x00212000`, watchdog `0x00201000`, GPIO `0x0021C000`, flash at `0x10000000`, SDRAM at `0x08000000`) match the Freescale i.MX1/MXL (MC9328). **[inferred]**

Important functions, for anyone who wants to check:

| What | Where |
|---|---|
| ocx: open WinUSB / kernel driver | `10001aa0` / `10001030` |
| ocx: send command and read reply | `10005ab0` |
| ocx: connection handshake | `10005590` |
| ocx: send file (all types) | `10003f60` → `10003d30` |
| ocx: error texts | `10006ff0` |
| Beo5 `process_usb_command` | `0800eed4` |
| Beo5 loop during flashing | `0800eba8` |
| Beo5 flash write (app / beolo) | `08015d28` / `08015e58` |
| Beo5 ATI telegrams | `0802ba2c` |
| Beo6 app `process_usb_command` | `0808c198` |
| BeoLo (Beo6) `process_usb_command` | `080424ac` |
| BeoLo main loop / boot choice | `08042c5c` / `08042f70` |

## 1. Transport and framing

### Endpoints **[ocx + fw5 + beolo]**

| Endpoint | Channel | Use |
|---|---|---|
| `0x02` OUT (64) | data | commands and files from the PC |
| `0x81` IN (64) | data | replies and progress messages |
| `0x04` OUT (32) | debug | text commands (plain ASCII) |
| `0x83` IN (32) | debug | console text from the device |

The ocx uses pipe indices, not addresses: index 0 = data in, 1 = data out, 2 = debug in, 3 = debug out (WinUSB: `WinUsb_QueryPipe(…, 0..3)`; kernel driver: `\PIPE00`..`\PIPE03` in the same order). The firmware uses channel 0 = controller endpoint 1/2 and channel 1 = endpoint 3/4.

### One message = one USB transfer

There is **no magic, no sequence numbers and no checksum at the transport layer**. The frame is the bulk transfer itself: it ends with a short packet. **[ocx + fw5 + beolo]**

- PC → device: the whole message is written in one call. If the length is an exact multiple of the packet size (64 on data, 32 on debug), the ocx afterwards sends a packet of length 0. **[ocx]** The firmware ends reception on the controller's "end of transfer". **[fw5, beolo]** A WebUSB client must send the zero-length packet itself.
- Device → PC: the same rule; the firmware itself sends a zero-length packet at a multiple of the packet size. **[beolo; fw5 presumed the same]**
- The PC reads in chunks of 256 bytes until a read returns fewer than 256. **[ocx]**
- All numbers are 32-bit little-endian. **[ocx + fw]**

### Request (data channel)

```
u32 command code
...  optional data (file or parameters)
```

Minimum length 4. The maximum length is determined by the device's receive buffer: **Beo5 app 2 MB** (`0x200000`) **[fw5]**, Beo6 app only 8 KB (it does not accept files) **[fw6]**. A transfer that is too long gives status `0x2023`.

### Reply (data channel)

```
u32 status      0 = OK, otherwise error code (see table)
u32 length N    number of bytes that follow
N bytes data
```

On an error for a file command, the data may be an ASCII explanation (e.g. `Bad signature - Expecting binary with signature "Beo5App"`). **[fw5]** The ocx shows it in parentheses after the error text. **[ocx]**

### Progress

`status = 0, length = 8, u32 total, u32 remaining` (16 bytes in all). **[ocx + fw5 + beolo]**

- **Beo5:** the PC asks itself with command 3. **[fw5 + .NET]**
- **Beo6 (BeoLo):** the device sends the messages unsolicited on data in while it flashes; the ocx has a thread that reads them. A message with status ≠ 0 is an error. **[beolo + ocx]**

### Timeouts **[ocx]**

- Reading replies: 100 seconds per read, after which the pipe is aborted and the error becomes `0x1019` "Read timeout".
- Writing is synchronous without its own timeout.
- .NET waits 100 ms between connection and extended version info, and polls for progress every 100 ms on Beo5. **[.NET]**

## 2. Commands

| Code | Name (ocx method) | Request | Reply | Beo5 app | Beo6 app | BeoLo (Beo6) |
|---|---|---|---|---|---|---|
| `0` | Send application (`SendApplication`) | `0` + the whole `.bin` file | status (+text) | yes, flashes itself | no (`0x2018`) | yes |
| `1` | Send configuration (`SendConfiguration`) | `1` + the configuration file | status (+text) | yes, flashes itself | no | yes |
| `2` | Send BeoLo (`SendBeolo`) | `2` + the BeoLo file | status (+text) | yes (max. 16 KB code) | no | yes |
| `3` | Progress (`GetFlashingProgress`) | code only | total, remaining | only while flashing | no | no |
| `4` | ATI telegram (`SendAndPostReplyToBuffer`) | `4` + telegram | reply telegram | yes | yes | no |
| `7` | Fetch one buffered telegram (`GetSingleTelegramBufferEntry`) | code only | ≤ 64 bytes; `0x2013` if empty | yes | yes | no |
| `8` | Fetch all buffered telegrams (`GetAllTelegramBufferEntries`) | code only | n × 64 bytes | yes | yes | no |
| `9` | Version info (on connection) | code only | 88 bytes | yes | yes | yes |
| `0xA` | Large data dump (120004 bytes) | code only | 120004 bytes | yes | yes | no |
| `0xB` | Service counters (`GetCounterValues`) | code only | 180 bytes | yes | yes | no |
| `0xC` | WiFi upgrade (`UpgradeWifi`) | `0xC` + packed text block + CRC | status | no | no | yes |
| `0xD` | Go to BeoLo for upgrade | `0xD`, `u32 type` (8 bytes) | status | no (`0x2018`) | yes, restarts | replies status `0x10` "Ready for upgrade" |
| `0xE` | Animation (`SendAnimationConfiguration`) | `0xE` + file (`AnimConf`) | status | no | no | yes |
| `0xF` | Extended version info (`GetExtendedVersionInfoValues`) | code only | 116 bytes | no (`0x2018`) | yes | yes |

The columns "Beo5 app", "Beo6 app", "BeoLo" are read directly from the three `process_usb_command` functions. An unknown code gives status `0x2018` and length 0. Code `0xA` is not used by the ocx; its contents have not been examined.

`type` in `0xD` and in the ocx's internal file type: 0 = application, 1 = BeoLo, 2 = configuration, 3 = WiFi, 4 = animation. **[ocx + fw6 + beolo]**

There is **no USB command for battery level**: `GetBatteryLevel` in the ocx returns a constant 100 without talking to the device. **[ocx]** `OpenDebugChannel`/`CloseDebugChannel` do not send anything either; they only switch forwarding of debug text to events on and off. **[ocx]** `InitUSBTest` simply repeats the device search. **[ocx]**

### Handshake on connection **[ocx]**

1. Open the four pipes (WinUSB also resets all four with `WinUsb_ResetPipe`).
2. Start a thread that continuously reads debug in (chunks of up to 3071 bytes).
3. Send `0xF`. **Status 0 ⇒ the device is a Beo6; anything else ⇒ Beo5.** For a Beo6, byte 97 of the reply is read: 0 = BeoLo is running, 1 = the application is running.
4. Send `9`. The reply's data (88 bytes) is passed on in the `DeviceAttached` event; on status ≠ 0, 8 zero bytes are passed.
5. The event's name is composed of `Beo5`/`Beo6`, `Kernel`/`WinUSB` and `application`/`beolo`.

If the device does not reply at all, "An attached device does not respond. Try restarting the device." is shown.

### Version info, code 9 (88 bytes) **[fw5 + fw6 + beolo + .NET]**

| Offset | Contents | `Beo5.bin` | `T9.bin` |
|---|---|---|---|
| 0 | firmware major | 1 | 3 |
| 1 | firmware minor | 45 | 40 |
| 2 | letter | `b` | `a` |
| 3 | hardware revision (measured with the ADC) | 4–7 = Rev D–G | 11–14 |
| 4, 5 | supported configuration version | 0, 46 | 0, 23 |
| 6 | has a valid configuration (0/1) | | |
| 8–71 | the configuration's date, UTF-16LE, null-terminated: the text of fixed record 78 (`Setup\Info\LastConfiguration`), which B&O's tool sets to `DateTime.Today.ToShortDateString()` (ApplyRules); the base file's default is "01/01/2008" **[.NET + seen on a real Beo5 2026-12-10]** | | |
| 72–87 | Beo5 ID/serial number, 8 characters UTF-16LE | | |

.NET uses the hardware revision (≤ 10 = Beo5, > 10 = Beo6) to choose the firmware file and the sequence. **[.NET]**

### Extended version info, code 0xF (116 bytes) **[fw6 + beolo + .NET]**

As above, plus: 88–90 BeoLo version, 91–93 WiFi version, 94–96 animation version, 97 mode (0 = BeoLo, 1 = application).

### File transfer on Beo5 **[fw5 + ocx + .NET]**

1. The PC sends `code + the whole file` as one transfer. The ocx only checks that the file is at least 32 bytes and that the length field in the header (offset 4) equals the file size; otherwise `0x1011` "Invalid file header". **The ocx does not verify the checksum.**
2. The device validates and replies once:
   - application: signature `Beo5App` (otherwise `0x2008`), the header's revision byte (offset 11) must be 4–7 (otherwise `0x2009`), size (otherwise `0x2010`). **The checksum in the header is not checked by the firmware, and the revision is not compared with the device's own.**
   - configuration: length, CRC, signature `Beo5Cfg`, version and structure are fully checked before anything is written (`0x2019` or `0x2024` with an explanatory text).
   - BeoLo: signature `BeoLo`, revision 4–7, at most 16 KB of code.
3. If the status is 0, flashing starts immediately in a background task. From then on, only code 3 is answered; everything else gets `0x2022` "Command is not supported after flashing has started".
4. The PC polls with code 3 until `remaining = 0`. The firmware then waits approx. 3 seconds for a final request. **[fw5; the 3 seconds are inferred from 384 ticks at 128 Hz]**
5. After an application or BeoLo, the device shuts down/restarts by itself. After a configuration, the configuration is reloaded without a restart, and the counter "Config. Download" is incremented.

### File transfer on Beo6 **[ocx + fw6 + beolo + .NET]**

1. If the application is running: the PC sends `0xD` + type. The application stores "upgrade pending" in flash, replies status 0 and restarts into BeoLo.
2. The device enumerates again (same PID `7134`); the handshake shows "beolo".
3. The ocx now sends `code + file` itself. BeoLo replies status 0 (8 bytes), flashes and sends progress messages. Errors give status ≠ 0, and BeoLo restarts via the watchdog.
4. At `remaining = 0`, .NET sends the text command `reset` on the debug channel.

BeoLo checks that the transfer's length matches the header's length field, as well as signature and size. The WiFi "file" is a folder that the ocx packs into a text block (`name\n`, `count\n`, bytes, `\n` per file; at the end `CRC\n` + 8 hex digits, CRC-32 with polynomial `0x04C11DB7`, MSB first, initial value `0xFFFFFFFF`, inverted). **[ocx]**

### ATI telegrams, code 4 **[fw5; only partly reviewed]**

This is where the strings "Unsupported telegram protocol version" etc. belong. The telegram is the production/test protocol (the same as on the serial port, where it has a CRC and sequence number; over USB it is sent raw).

```
0   recipient       (swapped with 1 in the reply)
1   sender
2   protocol version = 1       otherwise 0x201C
3   protocol type    = 0x0A or 0x40, otherwise 0x201D
4   ?
5   repeated in the reply
6-7 command group, big-endian (seen: 0x74, 0x24, 0x70, 0x7C, 0xE0, 0x1B)
8   N = number of data bytes
9   subcommand
10… N data bytes
```

The total length must be `10 + N`, otherwise `0x201B`. The request is padded to a multiple of 4; the reply is `status, length, reply telegram`. The groups cover, among other things, key simulation, reading GPIO/ADC, counters and **writing production data (serial number)**. The configuration tool does not use them. They are not needed to program a remote.

### Error codes **[ocx; the same table exists in the firmware]**

`0x1xxx` originate in the PC component, `0x2xxx` come from the device.

| Code | Text | Code | Text |
|---|---|---|---|
| `0x10` | Ready for upgrade | `0x2013` | ERROR_DEVICE_TELEGRAM_BUFFER_EMPTY |
| `0x100` | USB transfer pending | `0x2018` | Invalid command |
| `0x1007` | Cannot write to device | `0x2019` | Bad configuration file |
| `0x1008` | Cannot read from device | `0x201A` | ERROR_DEVICE_USB_WRONG_TRANSFER_SIZE |
| `0x1011` | Invalid file header | `0x201B` | Bad telegram length |
| `0x1016` | Wrong telegram length | `0x201C` | Unsupported telegram protocol version |
| `0x1019` | Read timeout | `0x201D` | Unsupported telegram protocol type |
| `0x2005` | ERROR_DEVICE_USB_DEVICE_NOT_CONFIGURED | `0x201E` | Unsupported telegram command |
| `0x2006` | ERROR_DEVICE_USB_INCORRECT_HEADER | `0x201F` | Bad telegram |
| `0x2008` | Bad signature | `0x2022` | Command is not supported after flashing has started |
| `0x2009` | Incorrect hardware revision | `0x2023` | USB transfer too long |
| `0x200A` | Configuration file is too long | `0x2024` | Configuration version mismatch |
| `0x2010` | Binary file is too long | `0x2025` | Battery too LOW |
| `0x2011` | Binary file is too short | `0x3001`–`0x3005` | WiFi upgrade |

## 3. The text console (the debug channel)

- PC → device: the command is sent as raw 8-bit characters without a terminator, one transfer per command. **[ocx]** The firmware null-terminates it itself; at most 255 characters on Beo5. **[fw5]**
- Device → PC: free text on debug in.
- **Beo5:** two commands are handled directly: `copy_serial_to_usb` and `no_copy_serial_to_usb` (switch copying of the serial port's output to USB on/off). Everything else is fed character by character into the serial console followed by CR LF. **[fw5]** So you probably have to send `copy_serial_to_usb` first to see replies. **[inferred]**
- The only thing the configuration tool itself sends is `reset` (only in the Beo6 sequence). **[.NET]**

### Beo5 commands (words found in `Beo5.bin`; explanations from the help text in `Beo5IntermediaryRevE.bin`, the final firmware has no help text)

| Command | Effect |
|---|---|
| `help`, `version`, `exit` | help, version line |
| `page`, `stack`, `controller`, `button n`, `config` | show information about page, zone stack, controller, button, configuration (read only) |
| `adc`, `adc n`, `adc_low`, `adc_wake`, `bat n`, `batlog n` | ADC and battery readings |
| `backlight on/off`, `kbacklight on/off`, `light_on`, `light_off` | backlight |
| `touch on/off`, `tdbg`, `icon`, `kcon` | touch debug, console mode |
| `ir on/off/low`, `audio_test`, `audio_stop` | IR and audio test |
| `power`, `normal power`, `low power`, `power_off` | power management |
| `stop_charge`, `charge_level` | charging circuit |
| `production on/off`, `lifetest on/off`, `adaptive on/off`, `humid on/off` | production/test modes |
| `atim` | starts the ATI machine on the serial port |
| `xbin`, `xcfg`, `dcfg` | **xmodem download of firmware/configuration, which is then written to flash** |

`Beo5.bin` has no `reset` command. **[fw5]**

### BeoLo (Beo6) **[beolo, own help text]**

`r[w|s|b] ADDR`, `w[w|s|b] ADDR VAL`, `rr`, `wr`, `baud`, `load|xbin`, `flash init`, `fe|flash erase BLOCK`, `fe_storage`, `fe_all`, `fw ADDR VAL`, `fwstat`, `blerase`, `blinv`, `blval`, `appinv`, `appval`, `reset`, `power_off`, `echo`, `h|help`. Almost all of them write to memory or flash; only `fwstat` and `help` are harmless.

### The Beo6 application **[fw6, word list only]**

As Beo5 plus, among others, `reset`, `source_reset`, `meminfo`, `clocks`, `wifi …`, `lcd_on/off`, `vtune`, `read register`, `write register`.

## 4. Key question A: the same protocol over the kernel driver and WinUSB?

**Yes. Above the transport there is only one protocol implementation.** **[ocx]**

Evidence:

- The classes `DeviceKMD` and `DeviceWinUsb` inherit from `Device` and differ only in a table of 11 transport functions (open, close, write data, write debug, read data, read debug, result, abort). Handshake, commands, file transfer and progress live in shared code that calls through the table.
- Both transports do the same thing: one write call per message plus a zero-length packet at a multiple of the packet size (kernel driver: fixed 64/32; WinUSB: the size the pipe reports).
- **No VID/PID check anywhere.** The device is found by interface GUID alone. The device path is only used for `CreateFile`.
- **Beo5 or Beo6 is decided by the reply to command `0xF`**, not by driver or PID. The name in `DeviceAttached` is composed independently, so "Beo5 … WinUSB" is a combination the code can explicitly form (and the INF does indeed have a Beo5 WinUSB id, `7136`).
- The only Beo6-specific thing in the shared code is controlled by this flag: `0xD` before a file transfer and the thread that listens for progress. For a Beo5 both are skipped.
- The .NET side chooses the sequence based on the hardware revision in the version info, not on the driver either. **[.NET]**
- The USB descriptors are identical apart from the PID, the endpoint order is the same, and the Beo5 and Beo6 firmware have the same EP0 handling (only `GET_DESCRIPTOR` for device, configuration and strings 0–2; everything else is rejected). **[fw5 + beolo]**

**Answer:** if a Beo5 (`0CD4:6124`) is bound to WinUSB with `DeviceInterfaceGUID {2389F4C2-1777-447C-AA65-BB92E75F1EBA}`, the unchanged ocx is expected to find it, complete the handshake (`0xF` → `0x2018` ⇒ "Beo5", then `9`) and run the Beo5 sequence.

**Confidence: high, estimated 85–90 %.** What could overturn it, and what only a real device can settle:

- The WinUSB path calls `WinUsb_ResetPipe` on all four pipes when opening. That sends `CLEAR_FEATURE(ENDPOINT_HALT)`, which the kernel-driver path never sends. The firmware does not handle that request itself; it is assumed that the USB controller does it in hardware, as it evidently does on the Beo6 with the same controller and the same code. **[inferred]**
- The ocx takes only the first device per GUID, and the WinUSB search overwrites any kernel-driver device. Irrelevant with one remote.
- `WINUSB.DLL` must be loadable; otherwise you get an error event.

## 5. Key question B: the same protocol version in Beo5 and Beo6?

- **The transport layer has no version field.** Framing, reply format and progress format are the same in `Beo5.bin`, `T9.bin` and BeoLo (same code, same register access). **[fw5 + fw6 + beolo]**
- **ATI telegrams:** both require protocol version 1 and give `0x201C` otherwise. **[fw5 + fw6]**
- **The command set differs**, see the table: the Beo5 application flashes by itself (0, 1, 2, 3) and does not know `0xC`–`0xF`; the Beo6 application knows `0xD` and `0xF` and leaves flashing to BeoLo. The shared commands (4, 7, 8, 9, `0xA`, `0xB`) have the same format.
- The configuration file's version differs (46 versus 23); that belongs to the file format, not to the USB protocol.

Confidence: high for the three files in the package. Older Beo5 firmware (before 1.45b) has not been examined beyond the fact that `Beo5IntermediaryRevE.bin` (1.03) has the same headers and error texts.

## 6. Key question C: recovery after failed flashing

### Beo6 **[beolo]** – yes, it can be recovered over USB

- Flash: vector page at `0x10000000` (reset points to `0x10040000`), BeoLo 1st copy `0x10040000`, 2nd copy `0x10060000`, application `0x10080000`, configuration `0x106C0000`, animation `0x116C0000`, status block `0x11FE0000`.
- At boot, BeoLo only starts the application if it is marked valid and nothing is waiting for an upgrade (and a particular key is not held down). Otherwise BeoLo stays put with USB active and accepts codes 0, 1, 2, 9, `0xC`–`0xF`.
- After a failed write the application is marked invalid, and BeoLo stays put. There are two BeoLo copies, so a BeoLo update also has a safety net.
- BeoLo has an inactivity limit when it has been started for an upgrade ("Flashing timeout or error. Resetting...").

### Beo5 – a bootloader exists, but it is not in the package

Found in `Beo5.bin` **[fw5]**:

- Flash sectors: 8 × 8 KB from `0x10000000`, then 64 KB; 4 MB in all.
- `0x10000000`–`0x100001FF`: vector page. The reset vector points to **`0x10004000`**.
- `0x10004000`–`0x10007FFF`: **a Beo5 BeoLo of at most 16 KB.** Command 2 writes exactly there and requires the signature `BeoLo`.
- `0x10008000`–…: the application (at most 1 MB). In `Beo5.bin` the area corresponding to `0x200`–`0x7FFF` is all zeros; those bytes are not written.
- `0x10100000`: the configuration.

Every restart thus goes through a bootloader at `0x10004000`. **What it does if the application is invalid is unknown:** the file is not in the 6.84 package (only `Beolo_T9.bin`), and the tool never updates BeoLo on a Beo5 (only at hardware revision > 7). **[.NET]** 16 KB is small; a plain copy-and-start loader or an xmodem loader on the serial port is more likely than a USB loader. **[inferred, low confidence]**

There is no sign of a USB update mode in ROM. The processor appears to be an i.MX1/MXL, whose built-in bootstrap uses the UART and requires access to a pin on the board. **[inferred]** That the Beo5's PID `6124` equals Atmel's SAM-BA PID appears to be a coincidence; the firmware sets that PID itself.

### What "Command is not supported after flashing has started" means **[fw5]**

- The error (`0x2022`) is given by the Beo5 application itself while its own flash task is running. The application runs from RAM and overwrites its own flash copy; there is no switch to a bootloader.
- **The point of no return is the device's reply with status 0 to code 0, 1 or 2.** There is no abort command; all validation happens before the reply.
- Order for an application: first sector 0 is erased and rewritten (the vector page, 512 bytes; the first 4 bytes and the reset address are set by the firmware itself), then the application from `0x10008000`. The BeoLo sectors are not touched.
- The most dangerous moment: power failure while sector 0 is erased (milliseconds). Then there is no reset vector, and only hardware access helps.
- If it is interrupted later, the vector page and BeoLo are intact, but the application is half-written. Whether the device can then be recovered depends on the unknown Beo5 BeoLo.
- The firmware and the ocx do **not** check the application file's checksum. A corrupted file with a correct signature and length will be flashed.

A configuration is far less dangerous: it is fully validated (including CRC) before writing, lives in its own area (`0x10100000`), and a failed write leaves a running application without a valid configuration, which still answers on USB. **[fw5; the last part inferred from the version info having a "has configuration" flag]**

## 7. What is safe to try first?

Read only (in the order they should be tried):

1. Code `9` – version info. Sent on every connection by the original tool.
2. Code `0xF` – on a Beo5 simply status `0x2018` is expected. Also sent on every connection.
3. Listen passively on debug in (`0x83`).
4. Code `0xB` – service counters (180 bytes).
5. Code `3` outside flashing – `0x2018` expected on Beo5.
6. Text: `copy_serial_to_usb`, then `version`, `config`, `page`, `stack`, `adc`.

Use with care:

- Codes `7`/`8` read, but empty the telegram buffer.
- Code `0xA` reads, but is not used by the original tool and is untested.
- Code `4` (ATI telegrams) can change state and write production data. Avoid until the individual telegrams are understood.

Writes to flash:

- Code `1` (configuration) – the actual goal; validated by the device before writing.
- Code `0` (application) – no checksum check in the device; verify it yourself and choose the file according to the hardware revision.
- Code `2` (BeoLo) – **never send to a Beo5.** There is no Beo5 BeoLo file in the package, and the command overwrites the bootloader.
- Code `0xD` (Beo6 only) – writes the status block and restarts into BeoLo.
- The text commands `xbin`, `xcfg`, `dcfg`, `production on`, `lifetest on`, `power_off`, `stop_charge`, `charge_level` and the whole BeoLo console.

## Open questions (require a real device or a USB capture)

- Does a Beo5 bound to WinUSB actually work (especially `WinUsb_ResetPipe` on open)?
- Does a Beo5 with older firmware reply `0x2018` to `0xF`, as `Beo5.bin` 1.45b does?
- What does the Beo5's bootloader at `0x10004000` do with an invalid application? It could be read by dumping flash (a BeoLo-like `rr` command does not exist on the Beo5, for instance) or observed at boot on the serial port.
- The exact behaviour after flashing finishes on a Beo5 (does it switch off or restart?), and how long erasing the configuration area takes before the first progress reply arrives.
- How often BeoLo sends progress messages, and whether a final message comes besides `remaining = 0`.
- Does the firmware send a zero-length packet on Beo5 exactly like BeoLo (assumed, same code)?
- Must `copy_serial_to_usb` be sent before text replies appear on debug in?
- The contents of code `0xA` (120004 bytes) and the layout of the 180 counter bytes beyond what .NET shows.
- The meaning of bytes 4 and 5 in the ATI telegram and the full set of command groups.
