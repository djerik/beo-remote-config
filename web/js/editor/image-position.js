// The button's image position (SoftButton.imagePosition) without DOM dependencies,
// so the pure logic modules (problems.js etc.) can use it in Node.

/** The button's image position, with the model's default ('only'). */
export function imagePositionOf(button) {
  return button?.imagePosition === 'left' || button?.imagePosition === 'right' ? button.imagePosition : 'only';
}
