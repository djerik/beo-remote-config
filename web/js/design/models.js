// Remote control models: the screen's dimensions and properties, shared by the
// user interface, the compiler and the emulator.
//
// Contract between js/cfg/ (compilation), js/emulator/ and the new user interface.
// Only change values with evidence, and record the evidence in `evidence`.
//
// Coordinates come in two kinds:
//   units   the configuration file's own coordinates (the buttons' left/top/width/height)
//   px      screen pixels (images are drawn at their own pixel size and are not clipped)

/**
 * @typedef {Object} RemoteModel
 * @property {'beo5'|'beo6'} id
 * @property {string} name
 * @property {boolean} supported          can be compiled and sent by the tool
 * @property {boolean} confirmed          the dimensions are confirmed on a real remote
 * @property {{width:number, height:number}} screenPx      the whole screen in pixels
 * @property {'landscape'|'portrait'} orientation
 * @property {{width:number, height:number}} screenUnits   the configuration's coordinate system
 * @property {number} titlePx            height of the title bar in pixels
 * @property {{rows:number, columns:number}} grid          the user's button grid per page
 * @property {{width:number, height:number}} cellPx        one button cell in pixels (largest image)
 * @property {number[]} columnPx         left edge of each column in pixels
 * @property {number[]} [rowPx]          top edge of each row in pixels (only where the rows are
 *                                       not packed tightly: otherwise titlePx + n · cellPx.height)
 * @property {number} maxCaption         roughly how many characters fit in one cell
 * @property {string[]} softKeys         the soft keys, left to right (Beo5: glass keys
 *                                       below the screen; Beo6: fields at the bottom of the screen)
 * @property {{top:number, width:number, height:number}} [softKeyPx]
 *                                       the soft keys' fields on the screen (Beo6 only; left
 *                                       edge as columnPx)
 * @property {number} maxConfigBytes
 * @property {string} evidence
 */

/** @type {Readonly<Record<'beo5'|'beo6', RemoteModel>>} */
export const MODELS = Object.freeze({
  beo5: Object.freeze({
    id: 'beo5',
    name: 'Beo5',
    supported: true,
    confirmed: true,
    screenPx: { width: 320, height: 240 },
    orientation: 'landscape',
    screenUnits: { width: 640, height: 120 },
    titlePx: 40,
    grid: { rows: 4, columns: 3 },
    cellPx: { width: 107, height: 50 },
    columnPx: [0, 106.5, 213],
    maxCaption: 12,
    softKeys: ['+', '↺', '⌓'],
    maxConfigBytes: 0x200000,
    evidence: 'Confirmed on a real Beo5 (firmware 1.45b) 2026-12-06; see analysis/02-config-format.md, "Confirmed on a real Beo5".',
  }),
  // Beo6 ("T9"): derived from B&O's T9 code and files and confirmed byte for byte against
  // B&O's T9 serializer (web/tests/cfg/refcompare.test.mjs), but not on a device.
  // See analysis/02-config-format.md, the section "Beo6 ("T9"): compilation and proof".
  beo6: Object.freeze({
    id: 'beo6',
    name: 'Beo6',
    supported: true,
    confirmed: false,
    screenPx: { width: 320, height: 240 },
    orientation: 'landscape',
    screenUnits: { width: 320, height: 240 },
    titlePx: 30,
    grid: { rows: 4, columns: 3 },
    cellPx: { width: 98, height: 44 },
    columnPx: [6, 111, 216],
    rowPx: [30, 79, 128, 177],
    maxCaption: 11,
    softKeys: ['+', '↺', '⌓'],
    softKeyPx: { top: 226, width: 98, height: 14 },
    maxConfigBytes: 0x01000000,
    evidence: 'Not tested on a real Beo6. Sources: '
      + 'screen 320×240 and 1 unit = 1 pixel: Beo5Config_T9 (screen_width 320, screen_height 240), '
      + 'ScreenPositions.BEO5_SCREEN_WIDTH_T9/HEIGHT_T9 and B&O\'s own T9 records (coordinates up to 320×240); '
      + 'landscape: the user interface and the start-up animation work in 320×240, while the panel\'s GRAM is 240×320 '
      + '(analysis/07-beo6-hardware.md), so B&O\'s tool stores the images rotated '
      + '(BitmapUtilities.RotateImage = mirroring in the diagonal: the design\'s pixel (x, y) becomes (y, x) in the stored BMP, '
      + 'so a 98×44 cell is stored as 44×98); '
      + 'grid 4×3 with 98×44 cells at x = 6/111/216, y = 30/79/128/177: ScreenPositions.'
      + 'AddBeo5CoordonatesToScreenPosition6X3_T9 (screen type "6x3", which B&O uses for sources and buttons), '
      + 'and B&O\'s own records in ConfigurationDefaultT9.xml; title bar down to y = 30 (the menu text 240×28 at '
      + '(40, 1), BUTTON_T_T9.PerformAdditionalAdjustmentsForDefaultMenuCaption; the 90×35 page-turn fields in '
      + 'the corners, SetNavLeft/SetNavRight); '
      + 'the soft keys are fields at the bottom of the screen, 98×14 at y = 226 (AddLastRow_T9) with B&O\'s icons '
      + 'Images\\DigitsT9.bmp ("+"), UpBackT9.bmp (back arrow) and SceneT9.bmp (half circle), which the rule engine '
      + 'adds (ApplyRules.AddImagesForSoftKeys); screens without their own soft keys get the fixed records 1-3 '
      + '(Beo5Config_T9.AddDefaultDigits/UpBack/SceneButton); '
      + 'caption length: the Beo6 font\'s Latin-1 letters are on average 8.5 pixels wide (7.5 for lower case), i.e. about 11 '
      + 'characters in 98 pixels (the ASCII characters are in the firmware and have not been measured); '
      + 'size: T9.bin 3.40 rejects files of 0x8C bytes or less and over 16 MB (0x01000000), '
      + 'which is the configuration area in flash from 0x106C0000 to the animation at 0x116C0000 '
      + '(analysis/cfg6_fw_validate.py).',
  }),
});

/** The model for a design (default Beo5). */
export function modelOf(design) {
  return MODELS[design?.remote?.model] ?? MODELS.beo5;
}
