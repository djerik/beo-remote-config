# Step 5: Can anything be read back from the remote?

Examined 2026-11-29. Everything is static analysis of the material step 4 left behind (`vendor/work/usb/beo5_a.c`, the decompilation of `Beo5.bin` 1.45b) and of B&O's decompiled .NET code. No remote was connected during the work, and no B&O program has been run. The only thing that comes from a real device is the owner's reply to command `0xB` (180 bytes), fetched with the web tool earlier the same day.

Source tags: **[fw5]** = read in the code of `Beo5.bin` 1.45b (function address given), **[.NET]** = decompiled C#, **[device]** = seen in replies from the owner's Beo5 (1.45b, hardware revision F), **[inferred]** = conclusion without direct code, **[not examined]** = the routine exists but has not been read.

## Short answer

- **The configuration cannot be read back over USB.** No command on the data channel and no console word sends the flash contents at `0x10100000`. **[fw5]**
- **Command `0xA` is a pure read, but not of the configuration.** It returns the firmware's table in working memory of what can change per button during use: channel number and hidden/shown. No texts, menus, images or IR codes. **[fw5]**
- **The console word `button n` prints most of one button record** (text, position, type, leave target, children), but neither IR codes, images nor channel data. So the menu structure could in principle be transcribed, but a working configuration cannot be recreated. The output also requires `copy_serial_to_usb`, which changes the remote's state. **[fw5]**
- Built: named service counters and a button that fetches the `0xA` table as a file. The console is not built (reasons in section 4).

## How it was found

- `python -I analysis/rb_counters.py` interprets the counter reply according to B&O's structure (the owner's reply is built in).
- `python -I analysis/rb_console_words.py` lists the words the console routines compare against (2 on the USB debug channel and 46 in the serial console, including parameter words such as `off` and `exit`).
- `python -I analysis/usb_fwtool.py vendor/work/usb/in/beo5.bin hex <address>` was used to look up small strings (`"0"`, `"1"`, `"on"`).

Functions, for anyone who wants to check:

| What | Where in `Beo5.bin` |
|---|---|
| `process_usb_command` (all data commands) | `0800eed4` |
| USB sending (data and debug) | `08020aec` |
| Text from USB's debug channel | `080106cc` |
| The serial console's state machine and word list | `0800a700` |
| Printing one button (`page`, `stack`, `controller`, `button n`) | `0800c76c` |
| Printing the `type` bit mask | `0800c068` |
| Button state: reset from configuration / load / save | `08009b94` / `08009c68` / `08009d1c` |
| Relocating the configuration to the flash address | `08009e14` |
| Time counters (every tick) | around `08024b30` (line 25378 in `beo5_a.c`) |
| ATI telegrams | `0802ba2c` with subroutines `0802acf4`–`0802b698` |

## 1. The service counters (command `0xB`, 180 bytes)

### Layout **[.NET]**

`SERVICE_COUNTERS.cs` is a structure the reply is copied straight into (`Marshal.PtrToStructure` in `TabPageFinalize.GetSC`). 45 words of 32 bits, little-endian:

| Word | Field | Unit |
|---|---|---|
| 0–9 | ten counters (see the table below) | count |
| 10–34 | `keypad_press_count[25]` | count per key |
| 35 | `mute_count` | count |
| 36–43 | `on_`, `active_`, `in_charger_`, `in_usb_milliseconds`, each 64 bits (low word first) | milliseconds |
| 44 | `battery_gone_low_count` | count |

The four times fall on an 8-byte boundary (offset 144), so there is no padding. B&O's tool shows the times as whole hours (`/ 3600000`, rounded down).

### Cross-check against the firmware **[fw5]**

The counter block lives at `08173eb4` and is copied unchanged into the reply (`0800eed4`, case `0xB`: 180 bytes). The following fields have been found where the firmware increments them, and they match B&O's names:

- word 0 is incremented once at boot (`0800e678`);
- words 1–4 are incremented on wake-up, depending on the event (ball, screen, key, wheel);
- word 5 on one particular event in the main loop (no. 5), which according to B&O's name is a controlled power-down (the event's meaning is **[inferred]** from the name);
- word 6 after a completed configuration transfer (USB command 1);
- word 7 when the user has entered a new channel number on the remote;
- words 36–43 are incremented by `(ticks × 1000 + 64) >> 7`, i.e. 128 ticks per second converted to milliseconds: word 36 always, word 38 only in the active power states, word 40 only when two status bits for the charger are set, word 42 from when USB is connected until it is removed;
- word 44 in the same routine as the times, when a measured value drops below a threshold (that it is the battery voltage is **[inferred]** from B&O's name).

The block is stored as record 3 in the firmware's storage (`0802d998(3, …, 0xB4)`) and read at boot. If the record cannot be read, **all counters are reset**. **[fw5]** That the storage is flash is **[inferred]** from the write routine starting with the same preparation as the flash write.

The key names (words 10–34) are B&O's own from `SERVICE_COUNTERS.keypad()`. Which physical keys "Keypad" and "Joystick" cover on a Beo5 has not been examined.

### The owner's numbers **[device]**

| Word | B&O's name | Name in the tool | Value |
|---|---|---|---|
| 0 | Power Up's | Power-ups | 62 |
| 1 | Wake on ball | Woken by the ball | 440 |
| 2 | Wake on Touch | Woken by a touch on the screen | 25 |
| 3 | Wake on Keys | Woken by a key | 0 |
| 4 | Wake on Wheel | Woken by the wheel | 0 |
| 5 | Power Down's | Controlled power-downs | 12 |
| 6 | Configuration Download | Configuration downloads | 6 |
| 7 | Channel Edits | Channel number edits | 0 |
| 8 | Default configuration selected | Default configuration selected | 5 |
| 9 | Touch pad press | Touch screen presses | 1,808 |
| 10 | Key None | Key: none | 0 |
| 11 | Keypad Up | Key: up | 137 |
| 12 | Keypad Down | Key: down | 102 |
| 13 | Keypad Right | Key: right | 106 |
| 14 | Keypad Left | Key: left | 89 |
| 15 | Keypad Play | Key: play | 92 |
| 16 | Keypad Stop | Key: stop | 90 |
| 17 | Keypad Back | Key: back | 256 |
| 18 | Keypad St.by | Key: standby | 330 |
| 19 | Joystick Up | Joystick: up | 85 |
| 20 | Joystick Down | Joystick: down | 342 |
| 21 | Joystick Right | Joystick: right | 97 |
| 22 | Joystick Left | Joystick: left | 85 |
| 23 | Key Green | Key: green | 45 |
| 24 | Key Yellow | Key: yellow | 48 |
| 25 | Key Blue | Key: blue | 59 |
| 26 | Key Red | Key: red | 76 |
| 27 | Key OK | Key: OK | 552 |
| 28 | Key Digits | Key: digits | 0 |
| 29 | Key Return | Key: return | 0 |
| 30 | Key Scene | Key: scene | 0 |
| 31 | Wheel Right | Wheel: right | 1,387 |
| 32 | Wheel Left | Wheel: left | 1,353 |
| 33 | Wheel Right Fast | Wheel: fast right | 0 |
| 34 | Wheel Left Fast | Wheel: fast left | 30 |
| 35 | Mute | Mute | 30 |
| 36–37 | Total On Time | Total on time | 110,654,750,875 ms = 30,737.4 hours (approx. 1,281 days = 3.5 years) |
| 38–39 | Active Time | Active | 35,574,080 ms = 9.9 hours |
| 40–41 | In Charger | In the charger | 1,388,928,127 ms = 385.8 hours (approx. 16 days) |
| 42–43 | In USB | Connected to USB | 56,729,552 ms = 15.8 hours |
| 44 | Battery Low | Battery low | 28 |

### Do the numbers look reasonable?

**The interpretation is right; the amount of use is small.**

- All 45 words give values in a sensible range. The four 64-bit times have high words of 0x19, 0, 0, 0; if the layout were shifted by one word, the times would be meaningless. "Total on time" is the only one that needs the high word, and 3.5 years is a plausible value.
- The numbers are mutually consistent: 465 wake-ups and 9.9 hours of active time give 77 seconds per wake-up; wheel right and left are almost equal (1,387 versus 1,353); "Configuration downloads" is 6; "Channel number edits" is 0, and the "digits" key is also 0.
- **But they do not cover 13 years of daily use.** The on time is 3.5 years, not 13, and approx. 7,300 presses in all (screen, keys and wheel) correspond to a couple of presses a day for 3.5 years. Two explanations fit the code, and the numbers cannot tell them apart: either the remote has been used little and lain without power for long periods (62 power-ups, only 12 controlled power-downs and 28 low-battery events point to many discharges), or the counters have been reset along the way, which the firmware does if the stored record cannot be read. **[inferred]**
- "In the charger" is only 386 hours of 30,737. The counter only runs while two particular status bits are set **[fw5]**; whether that means "standing in the charger" or "actively charging" has not been examined.

## 2. Command `0xA`: what the 120,004 bytes are

### The code **[fw5, `0800eed4` case 10]**

```
source   = *(08169fb8 + 0x9ec0)       // pointer in the controller's state
reply[1] = 0x1D4C4                    // length 120004
reply[0] = 0                          // status
copy 0x1D4C4 bytes from source to the reply buffer (0847b174)
send 0x1D4CC bytes on the data channel
```

The pointer is set in one place, at boot (`0800e678`), to the fixed address `08142310` in working memory. The block ends exactly where the next variable begins (`08142310 + 0x1D4C4 = 0815f7d4`). So the command always reads the same RAM block, whether or not there is a configuration.

### The contents **[fw5]**

```
0        u32   checksum of the configuration the table belongs to
4 + 4·i  u16   button i: current channel number
6 + 4·i  u8    button i: bit 0 = hidden, bit 1 = selection in the setup menu
7 + 4·i  u8    unused
```

30,000 records (the firmware's limit on the number of buttons) of 4 bytes plus 4 = 120,004.

- The table is filled from the configuration in `08009b94`: channel number = the button record's `channel` field (offset `0x2E`), hidden = `type` bit `0x40` (`BUTTON_HIDDEN_MASK`). Only records up to `buttons_count` are touched; the rest is whatever was in memory (zero after boot **[inferred]**).
- It changes when the user enters a new channel number on the remote (the same place that increments word 7) or hides/shows buttons in the setup menu.
- It is stored as storage record 2 (`08009d1c`) and read at boot and after a new configuration (`08009c68`). If the stored checksum does not match the configuration's, the records are reset from the configuration. **So when the configuration is overwritten, the user's changed channel numbers and hidden buttons are lost.**
- The checksum in word 0 is the first word of the configuration **as it lies in flash**. The firmware relocates the file to `0x10100000` before it is written and recomputes the checksum (`08009e14`), so the number is not the same as the `crc` field in the file that was sent. Word 0 is only written when the table is saved, so right after a new configuration it may be the old one's.

### Side effects **[fw5]**

None. The branch consists of one copy from RAM to the reply buffer and one send. It does not write to flash, does not touch the storage, changes no state and empties no buffer (unlike commands 7 and 8).

What is worth knowing:

- **The send blocks.** `08020aec` stays in its loop until all bytes have been fetched by the PC, or until the USB state is no longer "configured". If the PC fetches only part of the reply, the remote's main task waits until the rest has been fetched or the cable is unplugged. **[fw5]** That it then continues normally is **[inferred]**.
- The reply is 120,012 bytes = 1,875 full packets of 64 bytes and one short one of 12, so the transfer ends on a short packet without an empty packet.
- The same send routine has delivered the counter reply (188 bytes, three packets) correctly to the owner's Beo5 **[device]**. A transfer of 1,876 packets has not been tested.
- B&O's PC component never sends `0xA` (step 4). What the command is for is unknown; presumably factory testing or debugging **[inferred]**.
- The Beo6 application (`T9.bin`) also has a code `0xA` (step 4). Its contents are **[not examined]**.

### Usefulness

Small. The table has no texts, so without the configuration you do not know what button 137 is called. It can be used:

- to see whether the user has changed channel numbers or hidden buttons on the remote itself (for the owner, "Channel number edits" is 0);
- to read a fingerprint of the stored configuration (word 0). A file believed to be the same could be confirmed by relocating it to `0x10100000` the way the firmware does and comparing the checksum. This is not built.

## 3. Is there another command that sends the configuration?

**No.** **[fw5]**

- `process_usb_command` has the branches 0, 1, 2, 4, 7, 8, 9, `0xA`, `0xB` and "unknown" (`0x2018`); code 3 is only answered in the flash loop. There is no code that takes an address or reads from flash, apart from version info (code 9), which fetches the configuration's date text.
- The data channel is written from only two functions in the whole firmware: `process_usb_command` and the flash loop (`0800eba8`). So there is no hidden sender elsewhere.
- The ATI telegrams (code 4) have been reviewed at the call level: key simulation, GPIO, ADC, battery, IR test, display test, backlight and reading/writing the production data block (132 bytes at `08169244`). No group builds an address from the telegram's bytes or reads from `0x10100000`, and the reply is at most approx. 250 bytes. The subroutines `0802acf4`–`0802b698` have only been read for what they call and write; the meaning of the individual telegrams is **[not examined]**. Several of them change state or write production data, so they are in any case not read-only.
- Note for any flash read by other means: what lies in flash is the file with all pointers relocated from `start_address` to `0x10100000` and a new checksum. The conversion is a plain addition and can be reversed.

## 4. The text console

### The path from USB to the console **[fw5]**

- Text on debug out (`0x04`) is null-terminated (at most 255 characters) and passed to `080106cc`.
- `copy_serial_to_usb` and `no_copy_serial_to_usb` are handled there: they set and clear one flag in working memory (`081674b0`). Nothing else.
- All other text is put character by character into the serial console's queue followed by CR and LF. The console (`0800a700`) is the same one the serial port uses and has **one shared state**: 0 = waiting for a word, 1/2 = receiving a configuration file (`dcfg`), 3 = `icon`, 4 = `kcon`, 5 = the ATI machine (`atim`). The state cannot be read over USB.
- Output always goes to the serial port. Only when the flag is set is it also sent on debug in (`0x83`). **Without `copy_serial_to_usb`, no reply comes on USB.** This confirms the assumption in step 4.
- With the flag set, every character and every string is sent as its own USB transfer with the blocking routine from section 2. **Every single output from the firmware then waits for the PC to read debug in**, including output the firmware produces on its own. If nobody reads, the remote stalls at the next output for as long as USB is connected and configured. **[fw5]** The flag lives in RAM and is not saved; whether it survives sleep has not been examined. The remote has had only 62 power-ups, so RAM probably lives a long time **[inferred]**.

### The word list in 1.45b **[fw5]**

All words are compared exactly (the whole line), except those with a parameter. Anything else gives `Error: Unknown message.` Lines over 128 characters are rejected.

| Word | What the code does | Class |
|---|---|---|
| `copy_serial_to_usb` / `no_copy_serial_to_usb` | sets/clears copying of output to USB | changes state (RAM) |
| `version` | prints one line: firmware, hardware revision, configuration version, SVN revision 7321, build date Feb 11 2011 | reads |
| `help`, `config` | empty functions; print nothing | no effect |
| `page` | prints the current page and its sub-buttons | reads, see caveat |
| `stack` | prints the buttons on the current zone's stack | reads, see caveat |
| `controller` | prints the controller's current buttons (page, animation, selected, panel-off etc.) | reads, see caveat |
| `button n` | prints button `n` and its sub-buttons | reads, see caveat |
| `adc`, `adc 0`…`adc 7` | measures and prints ADC inputs (light, battery temperature, board temperature, battery voltage, 1V8, VBUS, hardware revision, charger id) | reads (starts a measurement) |
| `adc_low`, `adc_wake` | switches GPIO and ADC to low power/awake | changes state |
| `bat 0`…`bat 15` | puts the battery/charging state machine into a state (`lifetest on` is the same as `bat 14`) | changes state. **Correction to step 4, which called it a reading** |
| `batlog 0`…`batlog 7` | sets the battery log level | changes state (RAM) |
| `tdbg` | toggles touch debug output | changes state (RAM) |
| `touch on/off/1/0` | switches the touch frequencies on/off | changes state |
| `backlight …`, `kbacklight …`, `light_on`, `light_off` | backlight | changes state |
| `power` | toggles a power management flag | changes state (RAM) |
| `normal power` | back to the normal power state | changes state |
| `low power` | sets GPIO to stop mode and **enters an infinite loop** | halts the device |
| `power_off` | switches off | switches off |
| `stop_charge`, `charge_level` | toggle the charging circuit's control signals | changes state |
| `ir on`, `ir off`, `ir low` | IR transmission on/off/low **and saves the setting to storage** (`08009cb4` → `0802d998(0, …)`) | **writes to storage** |
| `audio_test`, `audio_stop` | audio test | changes state |
| `production on/off`, `lifetest on/off`, `adaptive on/off`, `humid on/off` | test and production modes | changes state |
| `icon`, `kcon` | switch console mode: subsequent lines are interpreted as simulated presses (`th`/`tp`/`kp` + number) until `exit` | changes state; can press buttons |
| `atim` | starts the ATI machine: subsequent characters are interpreted as ATI telegrams | changes state; can write production data |
| `dcfg` | subsequent bytes are received as a configuration file, validated and **written to flash** | **writes flash** |
| `xcfg` | xmodem reception of a configuration, then as `dcfg` | **writes flash** |
| `xbin` | xmodem reception of firmware; with the signature `Beo5App` **it is flashed, and the device halts** | **writes flash** |

`Beo5.bin` has no words for reading memory or flash (BeoLo's `r`/`rr` do not exist here) and no `reset`.

Caveat for `page`, `stack`, `controller` and `button n`: they only read **[fw5]**, but they do not check whether there is a valid configuration. `button n` compares `n` with `buttons_count` read directly from flash; without a valid configuration the number is random, and the code follows an invalid pointer. They must only be used when version info says "has configuration". The consequence of an invalid pointer (presumably a restart) is **[inferred]**.

### What `button n` prints, and what is missing **[fw5, `0800c76c`]**

Printed:

- `button id`, `caption` and `menu_caption` as text. Only the low byte of each UTF-16 character is sent, so Latin-1 letters such as æ, ø and å survive, while characters above U+00FF come out wrong.
- `type` as 32 bits (0/1 in groups of 8) and then as names (`BUTTON_IS_SOURCE_MASK` etc.).
- `row`, `column`, `left`, `top`, `width`, `height`, `color`, `animation`, `hide_group`.
- `leave` (type and value) and `leave2`.
- `Visible`/`Hidden` (from the table in section 2), the five low bits of `disablePattern`, `sub buttons count`.
- For the button asked about (not for the sub-buttons): each sub-button with the same information, in order.

Not printed:

- **The IR codes**: neither the button's list of code ids, the event types nor the code table itself.
- **The images**: neither image ids nor image data.
- `channel`, `channel_group`, `channel_delay`, `zeroes_before_channel` (the channel number can, however, be fetched with `0xA`).
- `leaveLong`: due to a bug in the firmware, the line "leave long" prints the value of `leave` again.
- `pages_number`, `current_page`, `nIRPowerMode`, `nAllignType`, the long-press time, the header's fields (start buttons, screen dimensions) and the font.

**Conclusion:** by asking about each button, one could transcribe the menu tree: names, positions, types and where the buttons lead. That is enough to rebuild the appearance in the editor by hand, but not a configuration that sends the right IR codes. For B&O's own products the codes can possibly be recovered from the product choice; for third-party equipment they are lost. **[inferred]**

### Why the console is not built

1. It is not a pure read. Replies require `copy_serial_to_usb`, which changes the remote's state and makes every later output depend on someone reading the debug channel. If the flag stays set (the tab is closed, the cable stays in, or the remote is later plugged into a PC where nothing reads), the remote can stall until the cable is unplugged. The clean-up (`no_copy_serial_to_usb`) would be yet another send, which the tool must not perform on its own.
2. It does not yield a configuration that can be sent back.
3. The console shares state with the serial port, and the state cannot be read. After a restart it is 0, and only `dcfg`, `icon`, `kcon` and `atim` change it, so the risk is small, but it cannot be ruled out from the PC.
4. None of this has been seen against a real device yet, not even that `copy_serial_to_usb` actually gives text on `0x83`.

The write filter therefore continues to reject everything on the debug channel, and `sendTextCommand()` exists only as a method that reports "not built". The tests in `web/tests/usb/read.test.mjs` send the whole word list through both filters and require rejection.

### If the owner nevertheless wants to transcribe the menu tree

That is a decision for the owner, not a technical obstacle. A responsible design would be:

- Allowed words, each on its own button: `copy_serial_to_usb`, `no_copy_serial_to_usb`, `version`, `page`, `stack`, `controller`, and `button <n>` with `n` as 1–5 digits. Everything else is rejected in the filter, including any word with other characters, trailing spaces or line breaks.
- `page`, `stack`, `controller` and `button` only when version info from the same connection says "has configuration".
- Listening on the debug channel must have started before `copy_serial_to_usb` can be sent, and the page must clearly show that copying is switched on until `no_copy_serial_to_usb` has been sent.
- The first attempt should only be `copy_serial_to_usb`, `version`, `no_copy_serial_to_usb`, to see whether any text comes at all.

With one press per button, a whole configuration (several hundred to a few thousand buttons) becomes unmanageable; a loop over all numbers would require relaxing the one-press-per-request rule.

## 5. What is built

| What | Where | What the user presses |
|---|---|---|
| The service counters as a table with names (English/Danish), hours and days; raw hex below | `web/js/remote-read.js` (`parseServiceCounters`), `web/js/editor/send-drawer.js` | "Get service counters" (unchanged request: code `0xB`) |
| Code `0xA` allowed in the write filter, only as exactly 4 bytes on the data channel | `web/js/protocol.js` (`READ_ONLY_COMMANDS`) | – |
| Fetching the button state with download as `.bin` and a short interpretation | `BeoProtocol.getButtonState()`, `parseButtonState()`, the "Button state (command 0xA)" section | first read version info, then "Read button state (untested)" and confirm in the dialog |
| Simulated device: counters in the correct layout and a `0xA` reply | `web/js/mock-transport.js` | – |

`getButtonState()` only sends when version info from the current connection shows a Beo5 with firmware 1.45b; other firmware versions have not been reviewed. The timeout for the reply is 60 seconds. Nothing is sent automatically. Codes 0 and 2 still cannot pass any filter.

## 6. What is safe to try first?

Read only, and confirmed against the owner's Beo5:

1. Codes `9` and `0xF` (version info). **[device]**
2. Code `0xB` (service counters). **[device]**

Read only according to the code, but untested:

3. Code `0xA` (button state). Leave the cable in until the 120,004 bytes have been fetched. If it stalls: unplug the cable, plug it in again, and fetch version info to see that the remote answers.

Changes state; only after a deliberate decision (not built):

4. `copy_serial_to_usb` → `version` → `no_copy_serial_to_usb`, with listening on the debug channel running the whole time.
5. Then possibly `page` and `button n`, only with a valid configuration.

Never send: `dcfg`, `xcfg`, `xbin`, `atim`, `icon`, `kcon`, `low power`, `power_off`, `ir on/off/low`, `bat n`, `production on`, `lifetest on`, `stop_charge`, `charge_level`.

## 7. What would it take to get the configuration itself out?

None of this has been examined; these are possibilities, not recommendations. **[inferred]**

- **The original project file.** B&O's tool builds the configuration from an XML project file on the dealer's or installer's PC. If it exists, it is the whole configuration.
- **Hardware access.** Flash can be read via the processor's debug port or serial bootstrap if the board is opened (step 4, section 6).
- **Modified firmware** with a read command. The firmware does not check the checksum of an application file, so it is technically possible, but that is exactly the risky flashing the project stays away from.

## Open questions

- Does `0xA` work on a real Beo5 (1,876 packets in a row), and how long does it take?
- Are the records after `buttons_count` zero, or are there leftovers from an earlier, larger configuration?
- Does the remote continue normally if a `0xA` fetch is interrupted by unplugging the cable?
- Does `copy_serial_to_usb` give text on `0x83`, and does the flag survive sleep?
- What happens with `button n` without a valid configuration (restart or hang)?
- What do "Keypad" versus "Joystick" mean in the key counters on a Beo5, and what exactly does "In the charger" measure?
- Were the owner's counters reset along the way, or has the remote simply been used little?
- The contents of `0xA` on Beo6 (`T9.bin`) and in older Beo5 firmware.
- The meaning of the individual ATI telegrams (code 4).
