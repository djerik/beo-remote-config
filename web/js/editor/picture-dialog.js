// The "Room picture" and "Gallery" wizards: pick images, see them on the screen, and
// create a source where each cell is a button with its own piece of the image.
//
//   Room picture  one image across the whole picture area, cut into one piece per cell;
//                 each piece is a button (image only) that can get a code afterwards
//   Gallery       several images, one per page, so the arrows in the title bar page through them
//
// The images are reduced to at most 252 colours with error diffusion, so each piece
// becomes an 8-bit BMP (as in analysis/trial_gallery.mjs). The space the images
// take is shown against the model's limit for the configuration size.

import { modelOf } from '../design/models.js';
import { t, tn } from '../i18n.js';
import { modal } from './add-source.js';
import { formatBytes, h } from './dom.js';
import { icon } from './icons.js';
import { moveInList } from './ops.js';
import { buildPictureSource, columnLeft, cutTiles, ditherTo252, pictureArea, rowTop, tileBytes } from './picture.js';
import { assetFromRgba, drawFitted, imageFiles, loadImageFile, rgbaToDataUrl } from './picture-io.js';

const stem = (name) => String(name).replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();

/**
 * @param {Object} ctx
 * @param {{zoneId: string, mode: 'room'|'gallery'}} options
 */
export function openPictureDialog(ctx, { zoneId, mode }) {
  const { store } = ctx;
  const zone = store.design.zones.find((z) => z.id === zoneId);
  if (!zone) return;
  const model = modelOf(store.design);
  const area = pictureArea(model);
  const gallery = mode === 'gallery';
  const titleId = `pic-${Math.random().toString(36).slice(2, 7)}`;
  const m = modal({ cls: 'picture-dlg', labelledBy: titleId });

  /** @type {Array<{file: File, image: HTMLImageElement, title: string, cache: Map<string, object>}>} */
  const pictures = [];
  let fit = 'cover';
  let name = gallery ? t('Gallery') : t('Room picture');
  let nameTouched = false;
  let busy = false;

  const fileInput = h('input', {
    type: 'file', accept: 'image/*', multiple: gallery, class: 'visually-hidden', tabIndex: -1, 'aria-hidden': 'true',
    dataset: { role: 'picture-files' },
    onchange: () => {
      const files = imageFiles(fileInput.files);
      fileInput.value = '';
      addFiles(files);
    },
  });
  const body = h('div', { class: 'picture-body' });
  const status = h('p', { class: 'status-line', role: 'status' });
  const create = h('button', { type: 'button', class: 'btn-primary', dataset: { action: 'create-picture-source' }, disabled: true, onclick: () => createSource() }, gallery ? t('Create gallery') : t('Create room picture'));

  /** The image processed for the screen: reduced and cut into pieces. */
  function processed(picture) {
    const key = fit;
    if (!picture.cache.has(key)) {
      const reduced = ditherTo252(drawFitted(picture.image, area.width, area.height, fit));
      const tiles = cutTiles(reduced, model);
      const bytes = tiles.reduce((sum, tile) => sum + tileBytes(tile.image), 0);
      picture.cache.set(key, { reduced, tiles, bytes, preview: rgbaToDataUrl(reduced) });
    }
    return picture.cache.get(key);
  }

  async function addFiles(files) {
    if (!files.length) return;
    busy = true;
    draw();
    for (const file of gallery ? files : files.slice(0, 1)) {
      try {
        const image = await loadImageFile(file);
        const entry = { file, image, title: stem(file.name).slice(0, model.maxCaption) || t('Image'), cache: new Map() };
        if (gallery) pictures.push(entry);
        else pictures.splice(0, pictures.length, entry);
        if (!gallery && !nameTouched) name = stem(file.name).slice(0, model.maxCaption) || name;
      } catch (error) {
        status.textContent = error.message;
      }
    }
    busy = false;
    draw();
  }

  function screenPreview(src, label) {
    const cellsPx = [];
    for (let r = 0; r < model.grid.rows; r += 1) {
      for (let c = 0; c < model.grid.columns; c += 1) cellsPx.push({ left: columnLeft(model, c), top: rowTop(model, r) });
    }
    return h('div', { class: 'pic-screen', style: { width: `${area.width * 1.5}px` } },
      h('div', { class: 'pic-title', style: { height: `${model.titlePx * 1.5}px` } }, gallery && pictures.length > 1 ? [h('span', null, '<-'), h('span', null, label), h('span', null, '->')] : [h('span'), h('span', null, label), h('span')]),
      h('div', { class: 'pic-area', style: { height: `${area.height * 1.5}px` } },
        h('img', { src, alt: '', width: area.width * 1.5, height: area.height * 1.5 }),
        h('div', { class: 'pic-grid' },
          cellsPx.map((p) => h('span', { style: { left: `${p.left * 1.5}px`, top: `${p.top * 1.5}px`, width: `${model.cellPx.width * 1.5}px`, height: `${model.cellPx.height * 1.5}px` } })))));
  }

  function draw() {
    const totals = pictures.map(processed);
    const bytes = totals.reduce((sum, p) => sum + p.bytes, 0);
    const current = ctx.build.latest()?.bytes?.length ?? 0;
    const limit = model.maxConfigBytes;
    const projected = current + bytes;
    const over = projected > limit;

    const fitSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('Fit') },
      [['cover', t('Fill the screen (crop)')], ['contain', t('Whole picture (black border)')]].map(([value, text]) => h('button', {
        type: 'button', 'aria-pressed': String(fit === value), onclick: () => { fit = value; draw(); },
      }, text)));

    const drop = h('div', {
      class: 'drop-zone',
      ondragover: (event) => { event.preventDefault(); drop.classList.add('over'); },
      ondragleave: () => drop.classList.remove('over'),
      ondrop: (event) => { event.preventDefault(); drop.classList.remove('over'); addFiles(imageFiles(event.dataTransfer?.files)); },
    },
    icon(gallery ? 'gallery' : 'image'),
    h('span', null, gallery ? t('Drag pictures here, or') : t('Drag a picture here, or')),
    h('button', { type: 'button', class: 'btn sm', dataset: { action: 'pick-picture' }, onclick: () => fileInput.click() }, gallery ? (pictures.length ? t('Add more pictures…') : t('Choose pictures…')) : (pictures.length ? t('Choose another picture…') : t('Choose image…'))));

    let previews;
    if (!pictures.length) {
      previews = h('p', { class: 'field-note' }, t('The picture fills the area below the title line: {w} × {h} pixels on {model}, cut into {n} fields of {cw} × {ch}.', { w: area.width, h: area.height, model: model.name, n: model.grid.rows * model.grid.columns, cw: model.cellPx.width, ch: model.cellPx.height }));
    } else if (!gallery) {
      previews = screenPreview(totals[0].preview, name);
    } else {
      previews = h('ol', { class: 'pic-list' }, pictures.map((picture, index) => {
        const item = h('li', {
          draggable: 'true',
          ondragstart: (event) => { event.dataTransfer.setData('text/x-pic', String(index)); event.dataTransfer.effectAllowed = 'move'; },
          ondragover: (event) => { if ([...event.dataTransfer.types].includes('text/x-pic')) { event.preventDefault(); item.classList.add('over'); } },
          ondragleave: () => item.classList.remove('over'),
          ondrop: (event) => {
            const from = Number(event.dataTransfer.getData('text/x-pic'));
            if (!Number.isInteger(from)) return;
            event.preventDefault();
            moveInList(pictures, from, index);
            draw();
          },
        },
        h('span', { class: 'pic-num' }, String(index + 1)),
        h('img', { src: totals[index].preview, alt: '', width: area.width / 2, height: area.height / 2 }),
        h('div', { class: 'pic-meta' },
          h('input', { class: 'input sm', type: 'text', value: picture.title, maxLength: 40, 'aria-label': t('Name of picture {n}', { n: index + 1 }), oninput: (event) => { picture.title = event.target.value; } }),
          h('span', { class: 'faint' }, `${picture.file.name} · ${formatBytes(totals[index].bytes)}`)),
        h('div', { class: 'pic-actions' },
          h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': t('Move up'), disabled: index === 0, onclick: () => { moveInList(pictures, index, index - 1); draw(); } }, '↑'),
          h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': t('Move down'), disabled: index === pictures.length - 1, onclick: () => { moveInList(pictures, index, index + 1); draw(); } }, '↓'),
          h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': t('Remove'), onclick: () => { pictures.splice(index, 1); draw(); } }, icon('x'))));
        return item;
      }));
    }

    const space = pictures.length
      ? h('div', { class: `space${over ? ' over' : ''}` },
          h('div', { class: 'bar' }, h('span', { style: { width: `${Math.min(100, (projected / limit) * 100)}%` } }), h('span', { class: 'bar-current', style: { width: `${Math.min(100, (current / limit) * 100)}%` } })),
          h('p', null, t('The pictures take up {size} ({tiles}). With the rest of the design the configuration will be about {total} of {limit}.', {
            size: formatBytes(bytes),
            tiles: tn(pictures.length * model.grid.rows * model.grid.columns, '{n} piece', '{n} pieces'),
            total: formatBytes(projected),
            limit: formatBytes(limit),
          })),
          over ? h('p', { class: 'field-note warn' }, icon('alert'), h('span', null, t('That is more than {model} can hold. Remove a picture.', { model: model.name }))) : null)
      : null;

    body.replaceChildren(...[
      h('p', { class: 'lead' }, gallery
        ? t('Each picture fills the whole screen below the title line and gets its own page; the arrows in the corners of the title line step between them. The pictures are just to look at – the buttons send no codes.')
        : t('The picture fills the whole screen below the title line and is cut into one piece per field. Each piece becomes a button that you can give a code afterwards – e.g. the lamp that switches on the light.')),
      drop,
      pictures.length ? h('div', { class: 'pic-options' },
        h('label', { class: 'field-inline' }, h('span', { class: 'micro' }, t('Source name')), h('input', { class: 'input', type: 'text', value: name, maxLength: 40, dataset: { role: 'picture-name' }, oninput: (event) => { name = event.target.value; nameTouched = true; } })),
        fitSeg) : null,
      busy ? h('p', { class: 'field-note' }, t('Loading…')) : null,
      previews,
      space,
      h('p', { class: 'field-note' }, t('The colours are reduced to at most 252 per piece with error diffusion, so each piece can be stored as an 8-bit image. The approach has been tried on a real Beo5.')),
    ].filter(Boolean));
    create.disabled = busy || !pictures.length || over;
    status.textContent = pictures.length ? tn(pictures.length, '{n} picture chosen.', '{n} pictures chosen.') : '';
  }

  function createSource() {
    if (!pictures.length) return;
    const pages = pictures.map((picture) => {
      const { tiles } = processed(picture);
      const title = (picture.title || t('Image')).trim();
      return {
        title,
        tiles: tiles.map((tile) => ({ ...tile, asset: assetFromRgba(tile.image, `${title} ${tile.n}`, { db: 'file', label: picture.file.name }) })),
      };
    });
    const source = buildPictureSource({ name: (name || (gallery ? t('Gallery') : t('Room picture'))).trim(), pages });
    store.update((design) => {
      for (const page of pages) for (const tile of page.tiles) design.images[tile.asset.id] = tile.asset;
      design.zones.find((z) => z.id === zoneId)?.sources.push(source);
      Object.assign(store.ui, { zoneId, sourceId: source.id, parentId: null, buttonId: null, page: 1, tab: 'buttons', select: 'source', hardKey: null });
    });
    m.close();
    ctx.say('info', gallery
      ? t('The gallery “{name}” has been created with {n} pages. Try it and use the arrows in the title line.', { name: source.name, n: pages.length })
      : t('The room picture “{name}” has been created. Click a field on the screen to give it a code.', { name: source.name }));
  }

  m.dialog.append(
    h('header', { class: 'dlg-head' },
      h('div', null, h('p', { class: 'micro' }, t('Room: {name}', { name: zone.name })), h('h2', { id: titleId }, gallery ? t('Gallery') : t('Room picture'))),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('Close'), onclick: () => m.close() }, icon('x'))),
    body,
    fileInput,
    h('footer', { class: 'dlg-foot' }, status, h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, t('Cancel')), create)),
  );
  draw();
  m.open();
  m.dialog.querySelector('[data-action="pick-picture"]')?.focus();
  return { add: addFiles, close: m.close };
}
