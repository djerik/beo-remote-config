# Step 7: Beo6 – hardware, interfaces and what new firmware would take

Examined 2026-11-30. Everything is static analysis of `T9.bin` (Beo6 application 3.40a, built 27 March 2014), `BeoLo/Beolo_T9.bin` (BeoLo 1.01w, built 21 February 2012), `Animation/Animation.anm` and `Wififirmware/*`, plus the Ghidra decompilation from step 4 (`vendor/work/usb/t9_a.c`, `beolo_a.c`). No remote has been connected, no B&O program has been run, and no firmware image that could be sent to a device has been written. The Beo5 is covered by a separate review; comparisons with the Beo5 rely only on `04-usb-protocol.md`.

Source tags: **[fw]** = read in `T9.bin` (address given; addresses are RAM addresses, base `0x08000000` at file offset `0x20`), **[beolo]** = read in `Beolo_T9.bin`, **[ref.manual]** = NXP reference manual or register definitions in open projects that reproduce it, **[web]** = public source (URL in section 12), **[hyp]** = hypothesis/inference without direct evidence.

## Short answer

- **SoC: Freescale i.MX1 family (MC9328MXL or MC9328MX1, ARM920T), the same family as the Beo5.** All peripheral addresses, register offsets, interrupt numbers and the PLL formula match i.MX1 exactly; i.MX21/i.MX27 and Atmel/Samsung are ruled out. **[fw + beolo + ref.manual]**
- **The "non-code" first half of `T9.bin` is just zeros.** File offset `0x20`–`0x7FFFF` corresponds to flash `0x10000000`–`0x1007FFFF` (vector page, production data, BeoLo 1 and 2), which BeoLo does not write from the application file (only the first 512 bytes). Code starts at file offset `0x80020`, data and strings from about `0x108000`. **[fw]**
- **Display: TFT with built-in driver IC and GRAM on EIM chip select 5** (command at `0x16000000`, data at `0x16800000`, 18-bit bus, RGB666). The i.MX1's own LCD controller is only used for a PWM output (keypad backlight). **[fw]**
- **Touch and "ball" sensor: Analog Devices AD714x capacitance-to-digital converter (AD7142/AD7147 register set) on CSPI1.** Keys: 4×4 matrix on GPIO. ADC: external SPI ADC behind an 8-channel analog multiplexer. **[fw]**
- **IR: hardware carrier from TIMER2 (toggle output), envelope driven by the TIMER1 interrupt; durations in µs.** **[fw]**
- **Wi-Fi: Redpine RS9110-N-11-22 over SPI, driven by the i.MX1's SSI block as SPI master, with DMA.** TCP/IP, DHCP and sockets run in the module (WiSeConnect-like API). The functional firmware lives in the module's own flash; the Beo6 only stores the module's "soft bootloader" and loads it every time the module starts. **[fw + beolo + web]**
- **The BeoSound 5 protocol is XMPP (jabber:client) on TCP port 5222** against the "Server IP" entered in the Beo6, without SASL/TLS, with the B&O namespaces `beonet:player`, `beonet:content`, `beonet:renderer`, `beonet:power`, `beonet:automation` and entity caps (XEP-0115). Cover art is fetched over HTTP from `http://<server>:8080/?path=…&width=…&height=…`. **Port 1122 is only a test command in the console**, not a protocol. **[fw]**
- **RTOS: µC/OS-II** with named threads, TLSF allocator and ezxml. **[fw]**
- **An application that fails during flashing can always be recovered over USB** (BeoLo stays in loader mode as long as the application is not marked valid). **An application that flashed correctly but crashes can only be recovered if the key combination for forced loader mode works** (PA19 low + matrix key 1, not tested). The dangerous moments are erasing/writing the vector page and updating BeoLo. **[beolo]**
- **Recommended first step:** a fake XMPP server on port 5222 that the unmodified Beo6 is pointed at via "Server IP". It changes nothing in the remote and reveals the real protocol (section 11).

## How it was found

| Script | Does |
|---|---|
| `python -I analysis/hw6_periph.py <file>` | counts literal-pool constants per i.MX1 peripheral block and 64K-aligned flash addresses |
| `python -I analysis/hw6_funcmap.py <*_a.c> <out>` | maps which functions touch which peripheral block, with strings from callers; output in `vendor/work/hw6/t9_funcmap.txt`, `beolo_funcmap.txt` |
| `python -I analysis/hw6_armscan.py <file> <start> <end>` | linear ARM sweep with constant tracking (catches `mov`+`orr` addresses that Ghidra does not show); output `vendor/work/hw6/t9_armscan.txt` |
| `python -I analysis/hw6_layout.py <file> [block]` | entropy/zero/ARM share per block; output `vendor/work/hw6/t9_layout.txt` |
| `python -I analysis/hw6_anim.py <anm> [dir]` | parses `Animation.anm` and writes the frames as PPM to `vendor/work/hw6/anim/` |
| `python -I analysis/hw6_wifi.py <dir> <out>` | converts the Redpine text files to binary (analysis only) in `vendor/work/hw6/wifi/` and shows size/content |

`vendor/work/hw6/t9_console_dis.txt` is a disassembly of the console interpreter (`0808324c`, which Ghidra could not decompile). `vendor/work/hw6/beolo_process_usb.c` is BeoLo's `process_usb_command`.

Key functions:

| What | Where |
|---|---|
| BeoLo reset entry (SDRAM init, copy selection, copy to RAM) | `08040000` **[beolo]** |
| BeoLo boot selection | `08042f70` **[beolo]** |
| BeoLo key matrix at boot / PA19 | `08040548` / `08040758` **[beolo]** |
| BeoLo status block read / write | `080438ec` / `08044234` **[beolo]** |
| BeoLo write application / write BeoLo | `08044414` / `08044310` **[beolo]** |
| App reset entry (runs from flash `0x10080000`) | `08080000` **[fw]** |
| App init chain | `0808023c` **[fw]** |
| GPIO pin setup (port×32+pin, mode) | `080c4a78` **[fw]** |
| LCD: CS5 setup / init sequence + image copy / register write | `080bb8c0` / `080bbcb0` / `080b9c78` **[fw]** |
| LCD backlight (PWM) / keypad backlight (LCDC PWMR) | `080bbac0` / `080c3f34` **[fw]** |
| CSPI1 modes / transfer | `080c37cc` / `080c3b24` **[fw]** |
| AD714x write / read | `080bcaec` / `080bcd78` **[fw]** |
| ADC channel (mux) / ADC measurement | `080c2b48` / `080c2e88` **[fw]** |
| IR: timer setup / transmission | `080c53c0`, `080c5414` / `080c6910` (and `080c766c`, `080c7d80`, `080c83e4`) **[fw]** |
| PLL frequency (computed from SPCTL0) | `080ca504` **[fw]** |
| Flash driver (block programming, VPB) | `080b8630`, `080b84cc` **[fw]** |
| Wi-Fi boot (SSI + DMA) | `080ce848`, `080cecb0`, `080cbf20`… **[fw]** |
| XMPP default port 5222, "Server IP" parsing | the function with literal pool `08097098` (sscanf `%3u.%3u.%3u.%3u:%5u`), default set at `0809125c` **[fw]** |
| Image over HTTP to LCD | `08100998` → `080b7a5c` **[fw]** |
| Animation loaded from flash | `080dfd..` (uses `0x116C0000`) **[fw]** |

## 1. SoC

### Evidence for i.MX1

- **Peripheral blocks**, read as absolute addresses in the decompilation (access counts in `t9_a.c` / `beolo_a.c`) **[fw + beolo]**, compared with the i.MX1 memory map **[ref.manual]**:

  | Address | i.MX1 block | Use in Beo6 |
  |---|---|---|
  | `0x00201000` | WDOG | watchdog reset ("Performing watchdog hardware reset in 0,5 seconds...") |
  | `0x00202000` / `0x00203000` | TIMER1 / TIMER2 | IR envelope and carrier, delays |
  | `0x00204000` | RTC | time of day |
  | `0x00205000` | LCDC | only `PWMR` (`+0x2C`) and `RMCR` (`+0x34`) → PWM output |
  | `0x00206000` | UART1 | serial console / ATI telegrams (`+0x40` UTX, `+0x80..+0x90` UCR1–4/UFCR, `+0x98` USR2, `+0xA4/A8` UBIR/UBMR) |
  | `0x00208000` | PWM | LCD backlight |
  | `0x00209000` | DMA | Wi-Fi transfers |
  | `0x00212000` | USBD | USB device (all endpoint registers `+0x30`…`+0x128`) |
  | `0x00213000` | CSPI1 | ADC and AD714x |
  | `0x00218000` | SSI | Wi-Fi module's SPI |
  | `0x0021B000` | CRM (PLL) | `CSCR` `+0x00`, `SPCTL0` `+0x0C`, `PCDR` `+0x20` |
  | `0x0021B800` | system control | `FMCR` `+0x808`, `GPCR` `+0x80C` |
  | `0x0021C000`–`0x0021C3FF` | GPIO port A–D | keys, mux, control signals |
  | `0x00220000` | EIM | `CS0U/L` (flash), `CS5U/L` (LCD) |
  | `0x00221000` | SDRAMC | `SDCTL0` |
  | `0x00223000` | AITC | interrupt controller |

- **GPIO register layout:** the pin function `080c4a78` uses a table of port bases `0x0021C000/100/200/300` (`08109820`) and writes `+0x00` (DDIR), `+0x04/+0x08` (OCR1/OCR2 for pin < 16 / ≥ 16), `+0x1C` (DR), `+0x20` (GIUS), `+0x40` (PUEN). That is the i.MX1 GPIO module. **[fw + ref.manual]**
- **Clock dividers:** CSPI computes its bit rate from `PCDR[7:4]` (PERCLK2), timers and UART from `PCDR[3:0]` (PERCLK1), and the Wi-Fi code changes `PCDR[22:16]` (PERCLK3, the SSI clock) to 0x7F and later 2. These are exactly the i.MX1's three PERCLK dividers. **[fw `080c37cc`, `080c6910`, `080c4ed8`/`080c4ef4`]**
- **The PLL formula** in `080ca504`: `f = 2 · fref · (MFI + MFN/(MFD+1)) / (PD+1)` from `SPCTL0` (`0x0021B00C`) with `fref = 0x1000000` = 16.777216 MHz = 32.768 kHz × 512. That is the i.MX1 system PLL with a 32 kHz crystal. **[fw + ref.manual]**
- **Interrupt numbers:** 59 (TIMER1) for the IR envelope, 41 (CSPI1) for SPI, 11 (GPIO port A) in LCD init. They match the i.MX1 AITC table. **[fw `080c53c0`, `080c3b24`, `080bb8c0` + ref.manual (NuttX `imx1/irq.h`)]**
- **Memory map:** SDRAM (CSD0) at `0x08000000`, NOR flash on CS0 `0x10000000`–`0x11FFFFFF` (32 MB, exactly the size of CS0 on i.MX1), LCD on CS5 `0x16000000`. **[fw + beolo + ref.manual]**
- **Ruled out:** i.MX21 has peripherals at `0x10000000`, SDRAM at `0xC0000000` and CS0 at `0xC8000000`. **[ref.manual (barebox `imx21-regs.h`)]** i.MX27 has the same structure as i.MX21. Atmel and Samsung SoCs have entirely different addresses.
- **The core:** the Ghidra language ARMv5T works. The CP15 write in the app entry enables I-cache (bit 12), D-cache (bit 2) and alignment checking (bit 1), and the code uses no Thumb. That matches ARM920T (ARMv4T). **[fw `080800b0`]**

### MXL or MX1?

The firmware touches neither ASP (`0x00215000`, touch ADC, only on MX1), BTA, UART3 nor SSI2. Battery and temperature are measured with an external ADC, and touch with an external capacitance converter. That fits the **MC9328MXL**, which lacks those blocks, best. It could still be an MX1 where the blocks simply go unused. **[fw + ref.manual; the choice is hyp]**

### Clock setup

- Neither BeoLo nor the application writes `MPCTL0` or `SPCTL0`. The PLLs therefore run with their reset values, and the frequencies are computed at run time. The console word `clocks` prints them. **[fw + beolo]**
- `CSCR` is set in the startup code to `0x0F008003` (BeoLo) and `0x2F008003` (app). That gives MPEN=SPEN=1 and PRESC=1; the bit fields for the USB and CLKO dividers are set. Later the code sets `USB_DIV = 1` (`CSCR & 0xE3FFFFFF | 0x04000000`), which gives 48 MHz for USB if the system PLL runs at 96 MHz. **[beolo `08040050`, fw `08080044`; that the PLL is 96 MHz is hyp]**
- In stop mode the MPLL is switched off (`CSCR & ~1`), and the CPU waits with CP15 "wait for interrupt". **[fw `080ca60c`]**

## 2. File structure

### `T9.bin`

| File offset | Content |
|---|---|
| `0x00`–`0x1F` | header: CRC-32/BZIP2 over the file from offset 4 (`0xE75E9CA5`, verified), length `0x11868C` = file size, `03 28 00 0E` = version 3.40, (letter), hardware revision 14; `"PCB_REV_N"` at `0x0C`, `"Beo5App"` at `0x16` **[fw, verified with Python]** |
| `0x20`–`0x5F` | vector table (`LDR pc,[pc,#0x18]` × 8 and 8 addresses); reset = `0x10040000` (BeoLo), the rest in app RAM (`080c482c`, …) |
| `0x60`–`0x7FFFF` | **zeros only** **[fw, `hw6_layout.py`]** |
| `0x80020`–`0x107FFF` | ARM code (75–87 % of the words have condition E) |
| `0x108000`–`0x11868B` | constants, strings, tables, initialized data |

"PCB_REV_N" matches hardware revision 14: N is the 14th letter of the alphabet. **[fw; the connection is hyp]**

The BeoLo file is built the same way: zeros up to `0x40020`, where the code starts (corresponding to flash `0x10040000`). **[beolo]**

### `Animation.anm` (boot animation, "AnimConf")

The format is read from the code that uses flash `0x116C0000` (`080dfd..`), and from BeoLo code `0xE`: **[fw + beolo]**

```
0x00 u32 version          (0x00000162; BeoLo stores bytes >>16, >>8, &0xFF as the animation version in the 0xF reply)
0x04 u32 file length      (37116)
0x08 u32 frame count N    (8; the app uses at most 100)
0x0C 8 bytes "AnimConf"   (BeoLo rejects anything else: 0x2008)
0x14 u32 24   0x18 u32 120 (meaning unknown; perhaps interval/position) [hyp]
0x1C N × { u32 offset (= data offset − 4), u32 width ≤ 320, u32 height ≤ 240 }
then frame data: width × height × u32, RGB666 in bits 17..0
```

The 8 frames are 34×34 greyscale images; they can be viewed in `vendor/work/hw6/anim/`. The file has no checksum beyond the length. **[fw]**

### `Wififirmware/*`

See section 7. The content is not ARM code, except `ffdata`, which has Thumb-like `BX LR` patterns (`0x4770`) [hyp].

## 3. Memory

- **Flash:** 32 MB NOR on CS0, 16-bit, 256 uniform blocks of 128 KB each. This follows from the block address table in both app and BeoLo (`08109134` / `0804c7a4`: `0x10000000 + n·0x20000`, n = 0..255). The BeoLo help says "erases the given flash block(0-255)". **[fw + beolo]**
  - The command set is JEDEC/AMD-like (addresses `0x555`/`0x2AA` as `0x10000AAA`/`0x10000554`). There is per-block programming with the commands `0x38`/`0x33`/`0x29` ("dr_flash_quick_write") and `0xE0` for "VPB" (volatile protection bits). **[fw `080b8630`, `080b84cc`]**
  - This suggests a 1.8 V burst NOR from Samsung (K8x family) or Spansion, but the exact part has not been found. **[hyp, low]**
- **SDRAM:** on CSD0 `0x08000000`, initialized by both BeoLo and the app with the i.MX1 sequence (precharge `0x90020200` → read `0x08200000` → auto-refresh `0xA0020200` → 8 reads → mode register `0xB0020200`, read `0x08088C00` → normal `0x80024200`/`0x80024267`). **[beolo `08040058`, fw `0808004c`]**
  - BeoLo uses a buffer at `0x087FFF98`, just below 8 MB, and the application's data and heap extend up to about `0x0844xxxx`.
  - So the size is at least 8 MB, probably exactly 8 MB. **[beolo + fw; hyp]**
- **Flash layout:**

  | Flash | Content | Evidence |
  |---|---|---|
  | `0x10000000` (block 0) | vector page (512 bytes written) | BeoLo `08044414`/`08044310` |
  | `0x10020000` (block 1) | production data (serial no. etc., 0x84 bytes in the version reply) | `0804a788`, `fs_save_production_data` |
  | `0x10040000` | BeoLo copy 1 (128 KB) | reset vector, `08040110` |
  | `0x10060000` | BeoLo copy 2 (128 KB) | `08040160`, `08044310` |
  | `0x10080000`–`0x1063FFFF` | application, at most `0x5C0000` bytes | BeoLo code 0 (size limit) |
  | `0x10640000` / `0x10660000`… | Wi-Fi boot table / soft-bootloader images (`sbinst*`, `sbdata*`) | `wifi_boot_table`, `0804761c` |
  | `0x106C0000` | configuration (up to 16 MB of space) | BeoLo code 1 |
  | `0x116C0000` | animation | BeoLo code `0xE`, app `080dff04` |
  | `0x11AC0000`… | storage blocks (service counters etc.; `fe_storage` erases from here) | BeoLo `08041abc` |
  | `0x11FE0000` | status block (0x28 bytes, one halfword per part) | `080438ec` |

- **The application runs from RAM.** Its startup code sits at flash `0x10080000`, initializes SDRAM and then copies flash `0x10000000`–`0x1011866B` to `0x08000000`. The link address is therefore `0x08000000`, and the code starts at `0x08080000`. **[fw `08080000`–`080800ec`]**

## 4. Display and touch

### Display

- **Bus:** EIM CS5 is set up with `CS5U = 0`, `CS5L = 0xF01`, and PA23 is switched to its peripheral function (CS5). Commands are written to `0x16000000` (register number << 1), data to `0x16800000` (address bit A23 = RS). Register values are written as `(v & 0xFF00) << 2 | (v & 0xFF) << 1`, while GRAM data (`R22`) is written raw. This is an 18-bit "80-system" bus where 16-bit registers sit on DB17–10/DB8–1. **[fw `080bb8c0`, `080b9c78`, `080b9c5c`]**
- **Init sequence** (37 pairs at `0810ff38`, 3 at `08109758`):
  - `R07`, `R10`–`R13` (power)
  - `R30`–`R39` (gamma)
  - `R50`–`R53` = window 0..239 × 0..319
  - `R60 = 0xA700` (320 lines, GS)
  - `R61`, `R6A`, `R80`–`R82`
  - `R90`, `R92`–`R94`
  - `R01 = 0x0100`, `R02 = 0x0200`, `R03 = 0x1030`
  - `RA4 = 1` (calibration)
  - `R22` (GRAM write)

  This is the register set of 240×320 driver ICs of the ILI932x/Renesas R6150x type. That `R30`–`R39` are contiguous and that `RA4` exists points to the Renesas R61505 family, but the model is not established. No ID is read back. **[fw; model hyp, medium-low]**
- **Resolution:** the panel's GRAM is 240 × 320 (portrait), while the UI and animation work in 320 × 240 (animation: width ≤ 320, height ≤ 240). So the panel is rotated 90°, or the image is written rotated. **[fw; hyp about orientation]**
- **Pixel format:** a full image is sent as `0x4B000` bytes = 320 × 240 × 4, one 32-bit word per pixel with RGB666 in the low 18 bits (same as `Animation.anm`). The copy is done by the CPU; no DMA to the LCD has been seen. **[fw `080bbcb0`]**
- **"Deep standby":** `080bbbd0` switches off the PWM backlight and writes `R07`, `R10`–`R12` (power down). "adjust_lcd_frame_frequency" exists as a string. **[fw]**

### Backlight

- **LCD backlight = i.MX1 PWM (PA2 = PWMO).** The console word `backlight off` calls `080e8840(0x4E21)`, which switches the PWM off. Brightness is a PWM period/threshold, mapped to 10 steps. **[fw `080835cc`, `080bbac0`, `080bba8c`]**
- **Keypad backlight = the LCDC contrast PWM** (`PWMR = level | 0x500`, `RMCR = 2`, PD11 as peripheral function). The console word `kbacklight` calls `080c3ea8`/`080c4098` → `080c3f34`. **[fw]**
- **Light sensor:** ADC channel 0 "LIGHT_SENSE", presumably for automatic brightness. **[fw string; use hyp]**

### Touch

- CSPI1 mode 4 (16-bit words, 5 MHz) is used with the command words `0xE000 | addr` (write) and `0xE400 | addr` (read), 10-bit register address. **[fw `080bcaec`/`080bcd78`, `080c37cc`]**
- This is the SPI format of the Analog Devices AD7142/AD7147 (5-bit "enable word" 11100, R/W bit, 10-bit address). The register usage matches as well:

  | Register | Use |
  |---|---|
  | `0x000` (PWR_CONTROL) | set to 3 = shutdown |
  | `0x002` bit 14 (AMB_COMP_CTRL0 FORCED_CAL) | set to force calibration |
  | `0x008`–`0x00A` | interrupt status |
  | `0x00B`… | 12 CDC results |
  | `0x080 + 8·n` | stage configuration |

  **[fw; component choice hyp, medium-high]**
- The strings show that the touch driver handles hover, press and wake-up: "TOUCHPAD_HOOVER", "TOUCHPAD_WAKE_UP_ON_BALL_EVENT", "…ON_SCREEN_EVENT", "Touch frequencies enabled/disabled", `vtune 0–3`, "test_x_y_coordinates", the thread "dr_touchpad_main_thread". **[fw]**
- "Ball" is probably the rounded back (wake-up when the remote is picked up). This is supported by the counters "Wake on Ball", "Wake on Touch" and "Press Sensor". **[hyp]**
- Whether the screen touch itself also uses AD714x electrodes, or whether there are several chips, is not settled. There is no other touch controller in the code: no I2C access, no UART2 and no ASP. **[fw; hyp]**

## 5. Keys, wheel and ADC

### Keys

- 4×4 matrix: rows on PB12–15, columns on PD16–19. The code first reads PD16–19, then reverses direction and reads PB12–15. Key code = `row' + 1 + column' · 4` (1–16). **[beolo `08040548`; same registers in app `080c3cb8`]**
- The table `08109804` maps code → key name: 1 LEFT, 2 GREEN, 3 BACK, 4 YELLOW, 5 UP, 6 JOY_UP, 7 BLUE, 8 PLAY, 9 JOY_DOWN, 10 JOY_LEFT, 11 DOWN, 12 JOY_RIGHT, 13 RED, 14 STOP, 15 STAND_BY, 16 RIGHT. The names are in the table `081097a0`; in addition there are OK, DIGITS, RETURN, ARENA and WHEEL_*. **[fw; that app and BeoLo use the same encoding is hyp]**
- PA19 is read separately with pull-up (`080444d8(0x13,4)`). **[beolo `08040758`]**

### Wheel

"WHEEL_RIGHT/LEFT(_FAST)", "Wheel Left Fast" and counters exist. The wheel is presumably read on port D (`0x0021C324` in `080c3e28`/`080c41bc`), but the decoder has not been reviewed. **[fw; hyp]**

### ADC

- The console knows 8 channels **[fw strings]**:

  | Channel | Name |
  |---|---|
  | 0 | LIGHT_SENSE |
  | 1 | BAT_TEMP |
  | 2 | BOARD_TEMP |
  | 3 | VBAT_SENSE |
  | 4 | 1V8 |
  | 5 | VBUS |
  | 6 | HW Revision |
  | 7 | CHARGE_ID |

- The channel is selected with three GPIO outputs PC8, PC9 and PC10 (bits 0, 1, 2 of the channel number) to an analog multiplexer. Then an external SPI ADC on CSPI1 (mode 2) is read 90 times, and the median value is taken. **[fw `080c2b48`, `080c2e88`]**
- The i.MX1 has no general-purpose ADC, so this arrangement is necessary. **[ref.manual]**
- The hardware revision (11–14) is a resistor divider on channel 6. Both app and BeoLo read it for the version reply. **[fw + beolo]**

## 6. IR transmitter

- **Carrier in hardware:**
  - TIMER2 is set up with `TCTL = 0x22`: clock = PERCLK1, OM = 1, so the output toggles on compare.
  - The compare value is `TCMP = (PERCLK1 / frequency) / 2 − 1`, so the output toggles at twice the carrier frequency and forms a square wave.
  - The frequency is in the IR entry's field `+0x0C` (in Hz).
  - **[fw `080c53c0`, `080c6910`]**
- **Envelope (pulse/pause):**
  - TIMER1 runs with interrupt 59 (`080c463c(0x3b,…)`).
  - Durations are converted as `PERCLK1/64 · d / 15625` = `PERCLK1 · d / 10⁶`. **So the time unit for durations is microseconds.** There is also a fixed 10 µs tick (`(PERCLK1>>6)·10 / 2⁶·…`).
  - The fields `+0x10`, `+0x12`, `+0x08`, `+0x0A`, `+0x0C`, `+0x0E` in the IR entry are presumably durations for start, 0, 1 and repeat patterns. The exact field meaning follows the configuration format (`02-config-format.md`) and has not been cross-checked here.
  - **[fw; field meaning hyp]**
- **Output:** PD31 is switched between GPIO (low, IR off) and its peripheral function. On i.MX1 that is probably TMR2OUT. The carrier is thus switched on and off by toggling the pin mux in the TIMER1 interrupt. **[fw `080c5414`, `0x0021C320/338` bit 31; pin function hyp]**
- **"ir low"** (`080c5308`) switches to low transmit power, presumably with a GPIO controlling the LED current. **[fw; hyp]**
- A Beo5 comparison has not been made here; the Beo5 note does not mention the same timer arrangement.

## 7. The Wi-Fi module

- **Part:** the strings "Redpine", "RS9110-N-11-22" and "Wireless Client" in T9 **[fw `0x08110710`]**. The RS9110-N-11-22 is an 802.11b/g/n module with UART or SPI host interface and a built-in TCP/IP stack, WEP/WPA2-PSK and FCC ID `XF6-RS9110N1122`. **[web: datasheet, fccid.io]**
  - B&O forums say the Beo6 only uses 2.4 GHz b/g. **[web]**
- **Host interface: SPI, driven by the i.MX1's SSI block.** **[fw + beolo]**
  - The function names are Redpine's SPI protocol: "rp_dr_spi_wait_start_token", "rp_dr_spi_memwrite", "rp_dr_spi_frame_read", "rp_dr_spi_framedescriptor_read", "rp_dr_rcv_cardready".
  - The registers are SSI's: `SCSR |= 0x9100`, `STCR`/`SRCR |= 0x428`, enable/disable via bit 9/10, status bit 6.
  - FMCR (`0x0021B808`) gets `|= 0x28`, which selects the SSI clock pins.
  - PERCLK3 is set to /128 during boot and then /3.
  - There is a "WIFI SSI error" text, and DMA (`0x00209000`) is used for block transfers.
  - The module's interrupt is a GPIO ("wait for wifi IRQ ...").
  - **[fw `080cbf20`–`080cc480`, `080cc398`, `080cb084`; beolo strings]**
- **The firmware parts and loading:**

  | File | Size (binary) | Role |
  |---|---|---|
  | `sbinst1`, `sbinst2`, `sbdata1`, `sbdata2` | 16 B, 1008 B, 32 B, 32 KB | "soft bootloader" (instructions/data); stored by BeoLo in the host's flash (`wifi_boot_table` at `0x10640000`, images from `0x10660000`) and written into the module's RAM with SPI memwrite **every time the module is powered on** ("wifi power on - Power on and loads the bootloader") |
  | `iuinst1`, `iuinst2`, `iudata` | 9.5 KB, 4 B, 400 B | "image upgrader"; used only during upgrade |
  | `ffinst1`, `ffinst2`, `ffdata` | 64 KB, 30 KB, 19 KB | "functional firmware"; written by the upgrader into **the module's own flash** ("upgrade specific image", "WIFI upgrade donne frame received", "WIFI wait for card ready") |

  The names sb/iu/ff are inferred from the strings "WIFI bootloader upgrade", "WIFI upgrader upgrade" and "WIFI functional FW upgrade". **[beolo + fw; name interpretation hyp, high]** No public source explains them. **[web: not found]**
- **Upgrade:** USB code `0xC` in BeoLo receives the folder as a text block with CRC-32 (`[bowifi_check_binary_crc]`). Then the boot sequence is stored, and IU and FF are uploaded to the module. **[beolo]**
- **TCP/IP in the module:**
  - The host asks the module for IP address, netmask, gateway and DHCP lease ("Network: ipaddr", "DHCP: lease_time").
  - It opens, sends on, receives on, waits on (`select`), accepts and closes sockets with calls such as "wifi_socket_open/send/recv/recv_non_block/select/accept/close", both TCP and UDP, multicast included.
  - In other words an offloaded socket API, as in Redpine's WiSeConnect.
  - **[fw]**
- **Other control commands** (the console words `wifi …`) **[fw]**:
  - scan, join (SSID, key, encryption `none|wep|wpa|wpa2`, channel)
  - roaming list (add/delete/clear, "reroam")
  - RSSI, MAC address
  - power mode (full/medium/low)
  - FCC/RF test traffic
  - firmware version
  - a "connection manager" thread (`connmng_thread`) that switches the module on/off based on battery and timeout

  **WPA2-PSK is supported** (also in the menu in the user guide). **[fw + web]**
- **WPS:** the registration protocol appears to run on the host. The strings "Wi-Fi Easy and Secure Key Derivation", "WFA-SimpleConfig-Enrollee-1-0" and "1-0050F204-1" exist, and the code has SHA-256 constants (`08109930`) and AES tables. **[fw; that it is host-side is hyp]**
- **What the application uses Wi-Fi for:** the BeoNet/XMPP connection to the BeoSound 5 (section 8) and HTTP fetching of cover images. The HTTP client lives on the host and has chunked transfer, Basic/Digest auth and `User-Agent: T9 1.00`. The images are decoded with a JPEG decoder (zigzag table at `08109107`; BMP is also recognized via `"BM"`). There is also the test word `wifi get image URL`, which draws an HTTP image at (30, 40). **[fw `08089284` → `08100998`; JPEG hyp, medium]**
- **Port 1122:** only in the console code (`08087ffc`: "Opening TCP server, port = 1122", port `0x462` set in a local struct) as a test server. It is not opened in normal operation. **[fw]**

## 8. The BeoSound 5 protocol (BeoNet over XMPP)

What the strings and code show **[fw]**:

- **Transport:**
  - The Beo6 is an **XMPP client**: `<stream:stream xmlns="jabber:client" xmlns:stream="http://etherx.jabber.org/streams">`, `</stream:stream>`, stream error conditions (`urn:ietf:params:xml:ns:xmpp-stanzas`: bad-request, item-not-found, service-unavailable…).
  - It connects to the "Server IP" from the menu (Setup → Wireless → Server IP **[web: Beo6 User Guide]**).
  - The field is parsed as `a.b.c.d` or `a.b.c.d:port` (`%3u.%3u.%3u.%3u:%5u`), **default port 5222 (`0x1466`)**, and the default address is `192.168.1.1`.
  - **[fw: literal pools `08097098`, `08091244`–`0809125c`]**
- **No login:** there are no SASL, STARTTLS, bind or session strings. The stream goes straight to stanzas. **[fw: absence of strings; hyp medium-high]**
- **XMPP extensions:**
  - presence/subscribe/subscribed/unsubscribe(d) and message/iq
  - service discovery (`http://jabber.org/protocol/disco#info`, `identity`, `category`, `feature`)
  - **entity caps** (`http://jabber.org/protocol/caps`, `sha-1`, the verification string `client/product//beonet<`, the fields `node="beonet"`, `dbver`, `txtvers`)
  - data forms (`jabber:x:data`, `field`, `value`) and ping (`urn:xmpp:ping`)
  - `jid\20escaping`, "local_peer_message"/"local_peer_iq"
- **B&O namespaces and key elements:**

  | Namespace | Seen |
  |---|---|
  | `beonet:netmanager` | (function `080a3108`) |
  | `beonet:player` | `connect`, `disconnect`, `select`, `enqueue`, `enqueue-mots`, `replace_after(-mots)`, `random`, `queue-id`, `query-queue`, `first-offset`, `last-offset`, `reseed`, `remove`, `clear`, `play_flow`, `pause_flow`, `set_playback_rate`, `join_player`; properties `.streaming_technologies`, `.content_profiles`, `.pq_profiles`, `.instance_ids`, `.friendly_name`, `.stream_ability` |
  | states | `state` (ready/stopped/connecting/tuning/buffering/playing/waking-server/tricking), `volume`, `muted`, `loudness`, `balance`, `treble`, `playback-rate`, `queue-position`, `content-id`, `content-type`, `content-peer`, `content-revision`, `pq-revision` |
  | `beonet:content` | `.profiles`, `.instance_ids`, `.ability`; queries with `list-id`, `query_index`, `filters`, `filter_by`, `order_by`, `static_filter`, `seed_column`, `id_prefix`, `first`, `count`, `offset`, `after-position`; replies `query_result`, `query_index_result`, `reseed_result`, `attr_column`, `seed_offset` |
  | content profiles | `bs5-music-1_0` (element `track`), `bs5-music-queue-1_0`, `music-1-beta`, `music-1-beta3`; fields `track.title`, `track.id`, `track.index`, `track.exclude-from-mots`, `album`, `title`, `album-artist`, `album.album-artist.name`; the source is called `NMUSIC` |
  | cover art | `extra-small-cover-url`, `small-cover-url`, `medium-cover-url`, `large-cover-url`; the Beo6 builds `http://<server>:8080/?path=<path>&width=81&height=81` (also 108 and 150) |
  | `beonet:renderer` | `select-player`, `standby-renderer`, `current-player-instance-id`, `peer_jid`, `.delay`, `.streaming_technologies`, `.profiles`, `.instance_ids`, `audio_only_renderer` |
  | `beonet:power` | `request`, `time`, `release`, `token`, `renew` (e.g. waking the server) |
  | `beonet:automation` | `jsonconfig` (the Beo6 asks), `timestamp` (reply parsed as `%ld`), `virtualbutton` |
  | own properties | `beonet.ir_selections`, `beonet.ir_address`, `beonet.serial_number`, `beonet.max_goto_sleep_time`, `beonet.max_wakeup_time` |

- **Roles:** the callbacks `on_rcb_online/offline/remote_error`, `on_rp_…` and `on_rr_…` show three kinds of peers. The names suggest RCB = the remote's "control box"/server, RP = player and RR = renderer. The error texts are "Please wait, starting WiFi and BCP...", "Could not reach BCP connected state !", "Could not attach to RCB !" and "Timeout waiting for query reply !". "BCP" is B&O's name for the protocol layer (`osal_bcp_thread`, the console words `bcpinit`, `bcptestconnect`, `bcpconn`). **[fw; role interpretation hyp]**
- **Discovery:** there are no mDNS/DNS-SD strings (`_tcp`, `.local`). The server is therefore found via the manually entered IP address. "255.255.255.255" is validated in the BCP code (`080a4478`), so a UDP broadcast variant cannot be ruled out. **[fw; hyp]**
- **Still to find:** the exact stanzas (order, `to`/`from` JIDs, `id` format, what the Beo6 expects first) require a review of `0809a…`–`080b4…` or a capture from a real BeoSound 5. The fake server in section 11 yields the first half directly.

## 8a. Power, battery and charger

- **Battery:** 2-cell NiMH 2.4 V, approx. 1200–1350 mAh (4/5AA), B&O no. 8700091, with a 50 kΩ NTC. Without the NTC the pack does not charge. **[web: Beoworld wiki/forum and battery retailers]** That matches ADC channel 1 "BAT_TEMP". **[fw]**
- **Charging is controlled by software:** the states "Startup Charge", "Fast Test Charge", "Fast Charge", "Primary Charge", "Trickle On/Off", "Maintain On/Off", "InCradle, NoCharge", "Discharging", "Temp Stop" and "Shutdown" are a NiMH algorithm in the application. **[fw `0x08117500`]**
  - The outputs "STOP_CHARGE" and "CHARGE_LEVEL" are GPIOs (the console words `stop_charge`, `charge_level`).
  - The ADC channels VBAT_SENSE, VBUS and CHARGE_ID are used; CHARGE_ID presumably distinguishes table charger, service charger and USB.
  - BeoLo has its own limited charging ("[beolo] Charging stopped"), and Beoworld describes loader mode as charging for only 2 hours. **[beolo + web; CHARGE_ID interpretation hyp]**
- **Power hold:** the very first thing both BeoLo and the app do is set all of port B as output and high (`0x0021C100/108/11C = 0xFFFFFFFF`). Presumably one of the pins keeps the power supply on. **[beolo `08040000`, fw `08080000`; hyp]**
- **Low power:** "low power" and "Configuring GPIO pins and going into stop mode" exist, and the MPLL is switched off. Wake-up happens via key, wheel, touch or ball (counters). Wi-Fi is switched off after "wifi timeout", and the error "Battery too LOW" (`0x2025`) rejects an upgrade. **[fw]**

## 9. Software and boot

### RTOS and structure **[fw]**

- **µC/OS-II** ("uC/OS-II Idle", "uC/OS-II Stat"). Semaphores, mutex and delays are `0810330c` (create), `08105108` (pend), `0810507c` (post) and `0810464c` (delay).
- **Threads:** `serial_thread`, `sched_thread_func`, `scan_thread`, `power_thread_func`, `connmng_thread`, `data_mgmt_thread`, `osal_bcp_thread`, `dr_wifi_receive_thread`, `dr_touchpad_main_thread` and the animation thread.
- **Libraries:** TLSF heap, ezxml (with self-test), own HTTP client, base64, MD5 (Digest auth), SHA-256/AES (WPS).
- **Events and UI:** event names such as KEYPAD_*, TOUCHPAD_*, USB_*, WHEEL_WAKEUP_EVENT, POWER_STATE_CHANGED_EVENT; UI events such as APP_EVENT_* and UI_EVENT_*.
- **Console:** on UART1 (ATI telegrams and text) and on the USB debug channel (`copy_serial_to_usb`).

### Boot **[beolo `08040000`, `08042f70`; fw `08080000`]**

1. Reset: the i.MX1 boots from CS0, which is mirrored to address 0. The vector page at `0x10000000` has `LDR pc` → **`0x10040000` (BeoLo 1)**. BeoLo itself writes this reset address on every update.
2. BeoLo 1 runs from flash: sets port B high, GPCR and CSCR, and initializes SDRAM. Then it sets up stacks and copies the first `0xCB` bytes (vectors) to `0x08000000`.
3. **Copy selection:** the halfword at `0x11FE0020` (the status block's BeoLo field) = 1 or 2 → jump to **BeoLo 2 at `0x10060000`**. Otherwise "ran from copy 1" is recorded (`0xF0` at `0x080000C8`). The selected copy (128 KB) is copied to RAM `0x08040000`, BSS is cleared, and the code jumps to `08042f70`. **BeoLo 2 is not checked before the jump.**
4. `08042f70` reads the status block (`0x11FE0000`, 0x28 bytes) and sets the BeoLo version. The application is started **only** when:
   - the app field == 1 (valid), and
   - no field (BeoLo, configuration, Wi-Fi, animation) is 2 ("upgrade pending"), and
   - **not** (PA19 low **and** matrix key code 1).

   Then: "[beolo] Application OK, launching from address 0x10080000", jump to flash.
5. Otherwise USB, console and charging are started ("[beolo] start_beolo"), and BeoLo stays put (main loop `08042c5c`). If it was started because an upgrade is pending, there is a timeout ("Flashing timeout or error. Resetting..."). After a reset the upgrade is still pending, and BeoLo runs again.
6. The application at `0x10080000` initializes SDRAM again, enables caches, copies itself to `0x08000000` and runs from there.

### Validation in BeoLo **[beolo `080424ac`]**

| Part (code) | Check before writing |
|---|---|
| Application (0) | length = header field; signature `Beo5App`; size ≤ `0x5C0000`. **No CRC, no hardware revision, no signature in the cryptographic sense.** |
| BeoLo (2) | length; signature `BeoLo`; size ≤ 128 KB. No CRC. |
| Configuration (1) | full check (CRC, `Beo5Cfg`, version) before and after |
| Wi-Fi (`0xC`) | CRC-32 over the text block |
| Animation (`0xE`) | length; `AnimConf` |

- Only the xmodem path in the console (`load|xbin`) additionally checks "SOFTWARE_REVISION" and the header's hardware revision. **[beolo strings]**
- At startup the application only checks version bytes in its own RAM copy (`0x612803` = 'a', 40, 3 in `0808023c`).

### Status fields **[beolo `08044234`]**

- Halfword 0 = app, 1/`0x10` = BeoLo, 2 = configuration, 3 = Wi-Fi, 4 = animation.
- The values are 1 = valid, 2 = upgrade pending (set by the app's code `0xD` via `080b9720(type, 2)`), 0 = invalid, `0xFE` = unknown/normalized.

### The update sequence

See `04-usb-protocol.md`: `0xD` → reset → BeoLo → code 0/1/2/`0xC`/`0xE` with progress messages. New here:

- **Application:** BeoLo itself sets word 0 = `0xE59FF018` and the reset address = `0x10040000` in the file's vector page and writes **block 0 (the vector page, 512 bytes)** first, then the rest from `0x10080000`.
  - On success app = 1 is set, and **the configuration field is reset** (`+4 = 0`). On failure app = 0 is set.
  - **[beolo `08044414`, `080424ac`]**
- **BeoLo:** the vector page is rewritten with the existing words 1–7 and 9–127 and the new reset address. The new BeoLo is written to **copy 2** (`0x10060000`), unless the BeoLo field is 3; in that case it is written to copy 1. The field is set to 1 on success and 0 on failure. **[beolo `08044310`]**

### Can a bad application always be recovered over USB?

- **Interrupted or failed app flashing: yes.**
  - The app's `0xD` sets the app field to 2 before rebooting.
  - BeoLo only sets it to 1 once the whole write has succeeded, and to 0 on failure.
  - On power loss it is still 2.
  - In all three cases BeoLo stays in loader mode with USB, and a new application can be sent. The BeoLo copies are not touched.
  - **[beolo]**
- **Correctly flashed but defective application (crashes, hangs, disables USB): only via the key combination.**
  - The app field is 1, so BeoLo starts it. A watchdog reset just leads back to the same app.
  - The only way without opening the remote is to hold the PA19 key and matrix key code 1 down at boot. Code 1 is LEFT, if the app's table applies.
  - Which physical keys these are, and whether it works, is **not tested**.
  - An application that never answers `0xD` can therefore only be recovered this way.
  - **[beolo `08040548`/`08040758`; key name hyp]**
- **Dangerous moments, where things can go wrong with no way back over USB:**
  1. **Erasing and rewriting block 0 (the vector page)** on every app and BeoLo update. If the remote loses power here, the reset vector is missing. The window is short: one block erase (typically 0.5–2 s for 128 KB NOR) plus 512 bytes. **[beolo; duration hyp]**
  2. **BeoLo update (code 2):**
     - The field is 2 during the write (set by `0xD`), and the early startup code jumps to copy 2 when the field is 1 **or 2**, without checking it.
     - A power loss in the middle of copy 2, or a "valid" but defective BeoLo file, can therefore produce a device that does not boot. Copy 1 is only used when the field is 0 or unknown.
     - (On ARM920T, erased flash, `0xFFFFFFFF`, executes as "never" instructions and slides on down into the app area; that hardly rescues anything.)
     - **[beolo `08040128`–`0804016c`; last point hyp]**
  3. The console words `fe_all`, `blerase`, `fe`/`fw` on blocks 0–3, and `wr`.
- **Last resort:** the i.MX1's built-in bootstrap mode (UART, selected with BOOT pins) or JTAG on the ARM920T. Both require opening the remote and finding test points. **[ref.manual; no B&O documentation found]**

## 10. Public information

- **The Beo6's own FCC filing (with internal photos) has not been found.** B&O's FCC grantee code is TTU, but searches for the Beo6 returned nothing, and fccid.io/fcc.report blocked automated reading. The Beo6 declares FCC Part 15/IC compliance and a SAR of 0.136 W/kg ("Remote Control with WLAN"). **[web: Beo6 Getting Started]**
- **The Redpine module's FCC ID:** `XF6-RS9110N1122` (first grant 2013 as a rename of `XF6-RS9110N1124`). The dates are later than the launch of the Beo6 Wi-Fi (~2010), so the Beo6 may carry an older grant. **[web: fccid.io]**
- **RS9110-N-11-22 datasheet v2.0:** UART or SPI host, SPI slave up to 25 MHz, built-in TCP/IP stack (can be bypassed in SPI mode), WEP and WPA2-PSK. That matches the code. **[web, search snippets only]**
- **No open driver for the RS9110.** Linux `rsi_91x` only covers RS9113/RS9116 over SDIO/USB. Zephyr and NuttX have nothing, and Silicon Labs' WiSeConnect SDK covers RS9116/SiWx91x. **[web: the Linux source tree]**
- **i.MX1 in open projects:** **[web]**
  - Linux mainline still has i.MX1 with device tree (`mach-imx1.c`, `imx1.dtsi`); the board files were removed in 2016.
  - U-Boot removed the i.MX1 code (~2022).
  - barebox still has `imx1.c` and the `scb9328` board.
  - NuttX has `arch/arm/src/imx1`, but no board.
  - Zephyr does not have i.MX1.
- **Service:** a "Beo6 Type 1711 Service Manual" (module level) exists, but not publicly. Beoworld has a PDF about "black screen" = loader mode and 2-hour charging. The display and touch are glued together and replaced as one unit. The flat cable can short-circuit during battery replacement. **[web: Beoworld, search snippets only]**
- **The user guide** describes the Wireless menu: On/Off, WPS (push button), Auto, Manual with Open/WPA/WPA2, List, Status and Server IP. It also mentions BeoSound 5 two-way operation of N.MUSIC (album, artist, queue, MOTS, cover art). **[web]**
- **No public documentation or reverse engineering of the BeoNet/XMPP protocol between the Beo6 and the BeoSound 5 has been found.** **[web]**

## 11. What new firmware would take

### Option A: patch the original application

- **Rules:** new file with the same header. The length field must equal the file size (ocx and BeoLo check it). The signature is `Beo5App`. The CRC-32/BZIP2 from offset 4 should be recomputed, even though BeoLo does not check it; the .NET side has not been examined for this. The version bytes can be changed freely. The size may be up to `0x5C0000` (currently `0x11868C`). **[beolo + fw]**
- **Space:** plenty of flash (≈ 4.6 MB free in the app area). In RAM, data and heap extend to about `0x0844xxxx` of 8 MB [hyp]. New code can be placed after `0x0811866C` in both file and flash (copied along to RAM if the copy limit `0x0811866C` in `080800d0` is also patched).
- **Good hooks:**
  - The "HTTP image to LCD" function (`08100998`, already exists): a small patch could fetch a PNG/JPEG generated by Home Assistant (e.g. `http://ha:8123/...` through a small converter) and show it on a page or in standby.
  - The HTTP client, ezxml and the socket API also exist.
  - A new console word or a new page could call them.
- **Effort:** 1–3 months for a hobbyist with Ghidra: understand the UI engine, find a page/button to hijack, write ARM code (arm-none-eabi-gcc `-marm -march=armv4t`) and insert it with a patch tool.
- **Risk:** medium. Every test requires an app flash, which passes through the vector page's dangerous moment, and a defective app requires the key combination. Legally this is a modification of B&O's copyrighted firmware for personal use; it should not be redistributed.

### Option B: a new application from scratch on top of BeoLo

- **Tools:** arm-none-eabi-gcc/binutils, ARM mode, ARMv4T (ARM920T), no FPU.
- **Link and entry:** link at `0x08000000` with code from `0x08080000` (or another RAM location). The startup code must sit at flash address `0x10080000` and be position-independent: SDRAM init (copy BeoLo's sequence), caches, copy to RAM, stack, BSS.
- **File:** header as in `T9.bin`, zeros up to file offset `0x80020`, vector table at `0x20` (BeoLo sets reset itself). Upload over USB with the existing ocx or web client: `0xD` from the old app, then code 0 to BeoLo.
- **The new app must itself be able to return to BeoLo**: code `0xD` over USB (write app field = 2 in the status block and reset); otherwise the key combination is the only way.

| Part | What has to be built | Known enough? | Estimated effort (hobby) |
|---|---|---|---|
| Boot, SDRAM, clocks, UART console, watchdog, interrupts | copy sequences from BeoLo, AITC/GPIO drivers | yes | 1–2 weeks |
| Display | CS5 setup, init table (exists), framebuffer copy RGB666 | yes | 1–2 weeks |
| Backlight | PWM (PA2) and LCDC PWMR | yes | days |
| Keys | 4×4 matrix + PA19 | yes | days |
| Wheel | decoder on port D | partly | 1 week |
| Touch | AD714x stages and calibration, coordinate calculation, hover/ball | registers known, algorithm unknown | 4–8 weeks |
| ADC/battery | mux + SPI ADC, channel table known | yes | 1 week |
| **Charging** | NiMH algorithm with NTC, STOP_CHARGE/CHARGE_LEVEL | logic must be recreated; **safety-critical** | 3–6 weeks, otherwise do not charge in your own firmware |
| IR | TIMER2 carrier + TIMER1 envelope, µs tables from the configuration | yes | 1–2 weeks |
| USB (only `0xD` + possibly console) | i.MX1 USBD, endpoint setup (BeoLo's code is a template) | yes | 2–3 weeks |
| **Wi-Fi** | SSI-as-SPI + DMA, Redpine's frame format, boot-loading of sbinst/sbdata, management commands (join, DHCP, sockets) | the protocol must be extracted from T9/BeoLo; no documentation, no open driver | 2–4 months |
| Network/app | HTTP or MQTT client over the module's sockets, UI | – | 1–2 months |

- **Reusing open projects:**
  - NuttX `arch/arm/src/imx1` provides interrupt, timer and UART, and maybe an RTOS skeleton, but no board, no LCD and nothing for AD714x or Redpine.
  - barebox has i.MX1 init, which can serve as a reference.
  - Linux with device tree still exists, but 8 MB RAM and unsupported Wi-Fi make it unrealistic.
  - **[web]**
- **Total:** 6–12 months of hobby work.
- **Risk:** medium-high. Every iteration flashes, and a hanging app requires the key combination. Charging and power hold must be right from the first attempt, otherwise the battery may be damaged or the device switches off immediately.

### Option C: emulate a BeoSound 5 on the network (no firmware change)

- **What the Beo6 expects:**
  - An XMPP server at `Server IP:5222` (the port can be specified) without login.
  - It must answer disco#info/caps and presence.
  - Then iq queries in `beonet:content` (lists with filter/sort/offset → `query_result` with `bs5-music-1_0` tracks/albums), `beonet:player` (state, volume, queue, play/pause) and `beonet:renderer`.
  - Plus an HTTP server on port 8080 that serves JPEG covers for `/?path=…&width=81|108|150&height=…`.
- **What Home Assistant can display:**
  - Lists and titles (e.g. "albums" = rooms and "tracks" = devices with status in the title).
  - Cover images (generated status images at 81/108/150 px).
  - "Now playing" fields (title, album, artist, volume, state).
- **What it can receive:** selections in the lists, play/stop/queue commands and volume. These can be translated into HA actions. `beonet:automation` (`jsonconfig`, `virtualbutton`) also suggests that the Beo6 can send "virtual buttons" to the server. This needs confirming, as it would be the cleanest way to control HA. **[fw; hyp]**
- **Limitation:** it is only shown where the Beo6 configuration has a BeoSound 5/N.MUSIC page (set up in the configuration tool). The layout is B&O's.
- **Effort:** 1–2 months, most of it spent getting the protocol exactly right. With a capture from a real BS5 (ports 5222 and 8080) it goes faster.
- **Risk:** almost none. The remote is not modified, and everything can be turned off by setting Server IP back.

### Recommended first step (low risk)

1. **Fake server, listening only:**
   - Set up a TCP listener on port 5222 and an HTTP listener on 8080 on a machine on the same Wi-Fi, e.g. a small Python script with `asyncio`.
   - Set the Beo6's Wireless → Server IP to the machine's address.
   - Log everything, and answer `<stream:stream>` with a minimal stream header.

   **This proves:**
   - that the Beo6 connects as an XMPP client on 5222 without login
   - which first stanza and which JIDs it uses
   - which `beonet:*` queries it sends when the N.MUSIC page is opened

   This is the foundation for option C, and nothing in the remote is changed. The precondition is that the Beo6 configuration has a BeoSound 5 source; otherwise it may not connect at all.
2. **Confirm the recovery path before ever flashing an application:**
   - Try the key combination at boot to find the PA19 key (probably standby or a key outside the matrix) and LEFT.
   - Check that the ocx/web client then reports "beolo".
   - Run `fwstat` on the debug channel, which only reads, and look at the five status fields.

   **This proves** that a defective custom application can be recovered without opening the remote. Without that proof, options A and B should not be attempted. (If the combination does not work: do not flash your own code.)

## 12. Sources

- NXP MC9328MXL Reference Manual: https://www.nxp.com/docs/en/reference-manual/MC9328MXLRM.pdf (memory map table 3-1; too large to fetch in this session, offsets confirmed via NuttX headers)
- NXP MC9328MX1 RM: https://www.nxp.com/docs/en/reference-manual/MC9328MX1RM.pdf · MC9328MX21 RM: https://www.nxp.com/docs/en/reference-manual/MC9328MX21RM.pdf · MXL datasheet: https://cache.nxp.com/docs/en/data-sheet/MC9328MXL.pdf
- NuttX i.MX1 memory map: https://raw.githubusercontent.com/apache/nuttx/master/arch/arm/src/imx1/imx_memorymap.h (read; all block offsets) · interrupt numbers: https://raw.githubusercontent.com/apache/nuttx/master/arch/arm/include/imx1/irq.h (read; TIMER1 59, TIMER2 58, CSPI1 41, GPIO A 11)
- barebox i.MX1/i.MX21 registers (`include/mach/imx/imx1-regs.h`, `imx21-regs.h`) and NuttX documentation: https://nuttx.apache.org/docs/12.4.0/platforms/arm/imx1/index.html
- Linux: removal of i.MX1 board files 2016: https://lists.infradead.org/pipermail/linux-arm-kernel/2016-September/456058.html · `rsi_91x`: https://github.com/torvalds/linux/blob/master/drivers/net/wireless/rsi/rsi_91x_sdio.c
- Redpine RS9110-N-11-22 FCC: https://fccid.io/XF6-RS9110N1122 · datasheet: https://www.mouser.com/datasheet/2/368/RS9110-N-11-22_DataSheet-1859084.pdf (search snippets only)
- B&O Beo6 Getting Started (FCC/IC, SAR): https://bnoservice.nl/media/manuals/BEOREMOTE/Beo6/Getting%20Started_MULTI_cd85ff79503b6bd2758a6e720a4aac56.pdf
- B&O Beo6 User Guide (Wireless menu, Server IP, WPA2, battery): https://bnoservice.nl/media/manuals/BEOREMOTE/Beo6/User%20Guide_EN_26d6e4f756b485305dae174ee55a0a3f.pdf
- B&O BeoSound 5 User Guide: https://bnoservice.nl/media/manuals/BEOSOUND/Beosound%205/User%20Guide_EN_5d769adebed1fad0788b972b1a919073.pdf
- Beoworld: "Beo6 Service Charger and black screen problem": https://forum.beoworld.org/wp-content/uploads/2023/02/Beo6-Service-Charger-and-black-screen-problem.pdf · service manual mention: https://forum.beoworld.org/forums/reply/70829/beo-6_service · battery wiki: https://archivedforum2.beoworld.org/wikis/beo5-6/battery-replacement-procedure.aspx (all search snippets only)
- Batteries: https://batteriesamerica.com/products/cs-beb500sl-battery-for-bang-olufsen-beo5-beo6-replaces-bang-olufsen-hhr-120aab33-f1x2 · https://batteryweb.com/collections/remote-control/products/bang-olufsen-beo5-replacement-battery-24v-1200mah-ni-mh
- Not found: Beo6 FCC filing with internal photos, teardown, chip markings, public service manual, Redpine programming manual for the RS9110, documentation of BeoNet/BCP.

## 13. Component overview

| Component | Evidence | Confidence |
|---|---|---|
| SoC Freescale i.MX1 (ARM920T), probably MC9328MXL | peripheral addresses, GPIO/PCDR/PLL registers, IRQ numbers, CS map **[fw + beolo + ref.manual]** | high (family) / medium (MXL rather than MX1) |
| SDRAM ≥ 8 MB (probably 8) on CSD0 | SDRAMC sequence, buffer at `0x087FFF98` **[beolo]** | high / medium |
| NOR flash 32 MB, 256 × 128 KB, 16-bit, AMD command set + VPB | block table, commands **[fw + beolo]** | high (size/layout) / low (manufacturer) |
| TFT 240×320 with driver IC (ILI932x/R6150x type) on EIM CS5, 18-bit bus, RGB666 | `080bb8c0`, init table **[fw]** | high (bus) / medium-low (model) |
| LCD backlight via i.MX1 PWM (PA2) | `080bbac0`, console `backlight` **[fw]** | high |
| Keypad backlight via LCDC contrast PWM (PD11) | `080c3f34`, console `kbacklight` **[fw]** | high |
| Capacitive touch/ball/hover: AD714x (AD7142/AD7147) on CSPI1 | SPI command words `0xE000`/`0xE400`, registers **[fw]** | medium-high |
| ADC: external SPI ADC + 8-channel mux (PC8–10) | `080c2b48`, `080c2e88` **[fw]** | high (principle) / low (chip) |
| Keys: 4×4 matrix PB12–15 × PD16–19 + PA19 | `08040548`, name table **[beolo + fw]** | high |
| IR: TIMER2 carrier (toggle), TIMER1 envelope, PD31, µs units | `080c53c0`, `080c6910` **[fw]** | high (principle) / medium (pin) |
| Wi-Fi Redpine RS9110-N-11-22 over SPI via SSI + DMA, offloaded TCP/IP | strings, `rp_dr_spi_*`, SSI registers **[fw + beolo + web]** | high |
| USB device i.MX1 USBD, VID `0CD4` PID `7134` | descriptor at `08109850` **[fw]** | high |
| Serial console UART1 | `080cb904` et al. **[fw]** | high |
| RTC, watchdog | `0x00204000`, `0x00201000` **[fw]** | high |
| Battery 2 × NiMH 2.4 V ~1200–1350 mAh with 50 kΩ NTC, software-controlled charging | charge states, ADC channels **[fw + web]** | high (type) / medium (details) |
| RTOS µC/OS-II | strings **[fw]** | high |
| BeoLo with two copies, status block, USB recovery | `08040000`, `08042f70` **[beolo]** | high |

## Open questions

- Which physical key is PA19, and does PA19 + LEFT work as forced loader mode? (Decisive for options A/B.)
- The PLLs' actual frequencies (reset values; the console word `clocks` shows them).
- The exact LCD driver and touch chip(s) (requires opening the unit and reading chip markings, or an FCC filing with photos).
- The SDRAM size (decoding `SDCTL0` against the reference manual).
- The field meaning in the IR entries, `0x14`/`0x18` in `Animation.anm`, and the wheel decoder.
- Redpine's SPI frame format and the management command codes (to be extracted from `rp_dr_*` in BeoLo and `dr_wifi_*` in T9).
- The exact XMPP sequence: first stanza, JIDs, whether the server must send something first, and what `beonet:automation`/`virtualbutton` is used for. The fake server will answer that.
- Whether the Beo6 uses UDP broadcast for discovery (the string "255.255.255.255").
- Whether the .NET tool verifies the application's CRC before sending.
