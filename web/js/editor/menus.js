// Popover menus in the top bar (File, Tools, theme, language, problems).
// One menu is open at a time; a click outside or Esc closes it, and the arrow
// keys move between the items.

import { h } from './dom.js';

let openMenu = null; // { button, pop }

export function closeMenus(refocus = false) {
  if (!openMenu) return;
  const { button, pop } = openMenu;
  openMenu = null;
  button.setAttribute('aria-expanded', 'false');
  pop.hidden = true;
  if (refocus) button.focus();
}

/**
 * A button with a popover. `fill(pop)` is called every time the menu opens, so the content is current.
 * @param {Object} o
 * @param {HTMLElement} o.button
 * @param {string} [o.role]            'menu' | 'dialog'
 * @param {string} [o.cls]             extra classes on the popover
 * @param {(pop: HTMLElement) => void} o.fill
 * @param {string} [o.label]
 * @returns {{node: HTMLElement, pop: HTMLElement, open: () => void, close: () => void}}
 */
export function popoverMenu({ button, role = 'menu', cls = '', fill, label }) {
  const pop = h('div', { class: `popover ${cls}`.trim(), role, hidden: true, 'aria-label': label ?? null });
  button.setAttribute('aria-haspopup', role === 'menu' ? 'menu' : 'dialog');
  button.setAttribute('aria-expanded', 'false');
  const open = () => {
    closeMenus();
    fill(pop);
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    openMenu = { button, pop };
    const first = pop.querySelector('[role^="menuitem"]:not(:disabled), button:not(:disabled), a[href]');
    first?.focus();
  };
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (openMenu?.button === button) closeMenus();
    else open();
  });
  pop.addEventListener('click', (event) => {
    if (event.target.closest('[role^="menuitem"]') && !event.target.closest('[data-keep-open]')) closeMenus();
    event.stopPropagation();
  });
  pop.addEventListener('keydown', (event) => {
    const items = [...pop.querySelectorAll('[role^="menuitem"]:not(:disabled), .problem')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenus(true);
    }
  });
  const node = h('div', { class: 'menu' }, button, pop);
  return { node, pop, open, close: closeMenus };
}

/** A menu item: text, optional description and keyboard shortcut. */
export function menuItem({ text, small, kbd, onclick, disabled = false, role = 'menuitem', checked, iconNode, dataset }) {
  return h('button', {
    type: 'button',
    role,
    disabled,
    dataset,
    'aria-checked': checked == null ? null : String(Boolean(checked)),
    onclick,
  }, iconNode ?? null, small ? h('span', { class: 'mi-text' }, h('span', null, text), h('small', null, small)) : h('span', null, text), kbd ? h('kbd', null, kbd) : null);
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', () => closeMenus());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openMenu) closeMenus(true);
  });
}
