// A source's own digit page on the "Digits" soft key (123).
//
// BACKGROUND. The remote's fixed digit page (record 1 with children 28-39) sends
// the B&O commands CIFFER_0-9 to the active source's B&O address (code flag 2). A
// source controlled with other codes gets nothing out of it. But the format has a
// way: a screen can have its OWN "Digits" soft key with children. B&O's own
// tool uses it:
//
//   - ConfigurationDefault.xml has 29 screens with a child
//     <hardKey stName="…\Digits" stButtonType="softKey" …> holding ten <source_item>
//     (the digits, with their own codes and positions) and the inner soft keys
//     "…\Digits\Digits" and "…\Digits\UPBack" (both stLeave="Back 2"), e.g.
//     zones\Standard\BeoVision7-40\TV\Av\CD\Track\Digits.
//   - The serializer turns such a soft key into a record with SOFT_KEY and HOOVER on
//     the soft-key row (row 5, column 0) and adds the fixed scene key
//     (record 3) as a child (BUTTON_T.PerformAdditionalAdjustments). In the
//     finished file it does not have the IS_DIGITS_PAGE bit; only the fixed
//     record 1 does. See records 153, 284 and 436 in the base file and the digitstest reference.
//   - B&O's emulator (EmulatorBL.PopulateHardKeys) and ours (rule R3) use
//     the screen's own key instead of the standard key.
//
// CONVENTION. The design model has no field (yet) for a source's digits, so
// the compiler recognises the keypad that the "Device from database" and
// "Activity" guides already create (js/editor/keymap.js, keypadButtons): screen buttons
// labelled "0"-"9". The rule is deliberately narrow:
//
//   - at least 8 distinct digits (the same limit the guide uses for a keypad),
//   - each digit button sends something on a short press, sends no B&O command
//     (B&O's own digits already have the fixed digit page), and has no submenu,
//   - the digits are either (a) together on one page among the source's own buttons or
//     (b) together in one submenu at the source's first level, on one page.
//
// The digit page gets all buttons from that page (a) or that submenu (b), at the
// same positions. The buttons also stay where they were; the digit page is an
// extra way to reach them. If recognition is turned off (options.ownDigitPages = false),
// the design is compiled as before.
//
// The proposal for a proper solution is a field in the model (Source.digits); see
// the report on B&O sources. This file is the only one that knows the convention.

/** Fewer distinct digits than this is not a keypad. */
export const MIN_KEYPAD_DIGITS = 8;

function isDigitButton(button) {
  if (!button || typeof button !== 'object') return false;
  if (!/^[0-9]$/.test(String(button.label ?? '').trim())) return false;
  if (Array.isArray(button.children) && button.children.length > 0) return false;
  const events = button.events || {};
  if (!Array.isArray(events.short) || events.short.length === 0) return false;
  for (const list of Object.values(events)) {
    if (!Array.isArray(list)) return false;
    if (list.some((code) => !code || code.type === 'beo')) return false;
  }
  return true;
}

const distinctDigits = (buttons) => new Set(buttons.filter(isDigitButton).map((b) => String(b.label).trim())).size;

/**
 * Finds the source's own keypad according to the convention above.
 *
 * @param {import('../design/model.js').Source} source
 * @param {(buttons: object[]) => {positions: {page:number,row:number,column:number}[]}} layout
 *        the compiler's button placement (layoutButtons)
 * @returns {null|{where:('page'|'submenu'), page:number, parent:(object|null),
 *   items:{button:object, position:{page:number,row:number,column:number}}[]}}
 *        `items` are the digit page's buttons with positions; the page is always 1.
 */
export function findKeypad(source, layout) {
  const buttons = source && Array.isArray(source.buttons) ? source.buttons.filter(Boolean) : [];
  if (buttons.length === 0) return null;

  // (a) the digits are among the source's own buttons, together on one page
  if (distinctDigits(buttons) >= MIN_KEYPAD_DIGITS) {
    const { positions } = layout(buttons);
    const pages = [...new Set(positions.map((p) => p.page))].sort((x, y) => x - y);
    for (const page of pages) {
      const onPage = buttons.map((button, i) => ({ button, position: positions[i] })).filter((x) => x.position.page === page);
      if (distinctDigits(onPage.map((x) => x.button)) >= MIN_KEYPAD_DIGITS) {
        return {
          where: 'page',
          page,
          parent: null,
          items: onPage.map((x) => ({ button: x.button, position: { ...x.position, page: 1 } })),
        };
      }
    }
  }

  // (b) the digits are in one submenu, on one page
  for (const parent of buttons) {
    const kids = Array.isArray(parent.children) ? parent.children.filter(Boolean) : [];
    if (distinctDigits(kids) < MIN_KEYPAD_DIGITS) continue;
    const { positions } = layout(kids);
    if (new Set(positions.map((p) => p.page)).size !== 1) continue;
    return {
      where: 'submenu',
      page: positions[0].page,
      parent,
      items: kids.map((button, i) => ({ button, position: { ...positions[i], page: 1 } })),
    };
  }
  return null;
}
