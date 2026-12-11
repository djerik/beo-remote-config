// The "Add source" dialog: one place to choose how a new source is made. Each
// card opens the existing wizard (B&O product, device from database, activity,
// room from Home Assistant) or the new ones: room picture and gallery.

import { createSource } from '../design/model.js';
import { t } from '../i18n.js';
import { openActivityWizard } from './activity-wizard.js';
import { openBoWizard } from './bo-wizard.js';
import { openDeviceWizard } from './device-wizard.js';
import { h } from './dom.js';
import { haInUse, openHaRoom } from './ha-ui.js';
import { icon } from './icons.js';
import { openPictureDialog } from './picture-dialog.js';

/** A modal dialog in the new UI's look (Esc and clicking outside close it). */
export function modal({ cls = '', labelledBy, onClose } = {}) {
  const opener = document.activeElement;
  const dialog = h('dialog', { class: `kdlg ${cls}`.trim(), 'aria-labelledby': labelledBy ?? null });
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
    if (opener?.isConnected) opener.focus?.();
  });
  document.body.append(dialog);
  return { dialog, open: () => dialog.showModal(), close: () => dialog.open && dialog.close() };
}

/**
 * @param {Object} ctx
 * @param {string} zoneId
 */
export function openAddSource(ctx, zoneId) {
  const { store } = ctx;
  const zone = store.design.zones.find((z) => z.id === zoneId);
  if (!zone) return;
  const say = ctx.say;
  const titleId = `add-source-${Math.random().toString(36).slice(2, 7)}`;
  const m = modal({ labelledBy: titleId });

  const card = (iconName, title, text, action, { quiet = false, testid } = {}) => h('button', {
    type: 'button',
    class: `choice-card${quiet ? ' card-quiet' : ''}`,
    dataset: { card: testid },
    onclick: () => {
      m.close();
      // The wizard opens once the chooser has closed, so focus can return.
      setTimeout(() => action(), 0);
    },
  }, h('span', { class: 'card-ic' }, icon(iconName)), h('strong', null, title), h('span', null, text));

  const cards = [
    card('bo', t('B&O product'), t('Television, speaker or music system from Bang & Olufsen.'), () => openBoWizard({ store, zoneId, say }), { testid: 'bo' }),
    card('db', t('Device from database'), t('Search thousands of IR remotes, e.g. LG, Sonos, Apple TV.'), () => openDeviceWizard({ store, zoneId, say }), { testid: 'device' }),
    card('layers', t('Activity of several devices'), t('“Watch a film”: switch on TV, amplifier and player at once.'), () => openActivityWizard({ store, zoneId, say }), { testid: 'activity' }),
    haInUse(store) ? card('ha', t('Room from Home Assistant'), t('Lights, covers and scenes from an area in Home Assistant.'), () => openHaRoom(store, { zoneId }), { testid: 'ha-room' }) : null,
    card('image', t('Room picture'), t('A photo of the room where you tap the lamp to switch it on.'), () => openPictureDialog(ctx, { zoneId, mode: 'room' }), { testid: 'room-picture' }),
    card('gallery', t('Gallery'), t('Full-screen photos – one page per picture.'), () => openPictureDialog(ctx, { zoneId, mode: 'gallery' }), { testid: 'gallery' }),
    card('empty', t('Empty source'), t('Start from scratch and build the buttons yourself.'), () => {
      store.update((d) => {
        const source = createSource(t('New source'), 'video');
        d.zones.find((z) => z.id === zoneId).sources.push(source);
        Object.assign(store.ui, { zoneId, sourceId: source.id, parentId: null, buttonId: null, page: 1, hardKey: null, tab: 'buttons', select: 'source' });
      });
      ctx.focusField('name');
    }, { quiet: true, testid: 'empty' }),
  ];

  m.dialog.append(
    h('header', { class: 'dlg-head' },
      h('div', null, h('p', { class: 'micro' }, t('Room: {name}', { name: zone.name })), h('h2', { id: titleId }, t('Add source'))),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Close'), onclick: () => m.close() }, icon('x'))),
    h('div', { class: 'cards' }, cards),
    h('footer', { class: 'dlg-foot' },
      h('span', { class: 'hint' }, haInUse(store) ? t('You can always change picture, codes and name afterwards.') : t('You can always change picture, codes and name afterwards. “Room from Home Assistant” appears when Home Assistant is switched on under Tools.')),
      h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, t('Cancel'))),
  );
  m.open();
  m.dialog.querySelector('.choice-card')?.focus();
}
