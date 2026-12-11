// Images in the browser: read a file, scale and crop on a canvas, and make
// ImageAssets (PNG as data URL) from RGBA pieces. The logic (cropping, colours,
// cutting into pieces) lives in picture.js.

import { newId } from '../design/model.js';
import { t } from '../i18n.js';
import { containRect, countColours, coverRect, ditherTo252, fitWithin } from './picture.js';

/** Load an image file (or Blob) as an image element. */
export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t('{file} could not be read as a picture.', { file: file.name || t('The file') })));
    };
    image.src = url;
  });
}

/**
 * Draw an image at W × H and return RGBA.
 * @param {'cover'|'contain'} fit   cover: fill the area and crop; contain: the whole image with a black border
 */
export function drawFitted(image, W, H, fit = 'cover') {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#000';
  context.fillRect(0, 0, W, H);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  if (fit === 'contain') {
    const r = containRect(w, h, W, H);
    context.drawImage(image, r.dx, r.dy, r.dw, r.dh);
  } else {
    const r = coverRect(w, h, W, H);
    context.drawImage(image, r.sx, r.sy, r.sw, r.sh, 0, 0, W, H);
  }
  const data = context.getImageData(0, 0, W, H).data;
  return { width: W, height: H, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** RGBA → PNG as data URL. */
export function rgbaToDataUrl(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  const data = new ImageData(new Uint8ClampedArray(image.rgba.buffer.slice(image.rgba.byteOffset, image.rgba.byteOffset + image.rgba.byteLength)), image.width, image.height);
  context.putImageData(data, 0, 0);
  return canvas.toDataURL('image/png');
}

/** ImageAsset from an RGBA image. */
export function assetFromRgba(image, name, origin) {
  return {
    id: newId('img'),
    name: String(name || t('Image')).slice(0, 80),
    width: image.width,
    height: image.height,
    dataUrl: rgbaToDataUrl(image),
    ...(origin ? { origin } : {}),
  };
}

/**
 * An image from a file for one button: scaled down to fit a cell
 * (smaller images keep their size, because the remote draws images
 * at their own pixel size), and reduced to at most 252 colours if it has more.
 * @param {File} file
 * @param {{width:number, height:number}} cell
 */
export async function cellAssetFromFile(file, cell) {
  const image = await loadImageFile(file);
  const size = fitWithin(image.naturalWidth, image.naturalHeight, cell.width, cell.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, size.width, size.height);
  const data = context.getImageData(0, 0, size.width, size.height).data;
  let rgba = { width: size.width, height: size.height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  if (countColours(rgba) > 252) rgba = ditherTo252(rgba);
  const name = file.name.replace(/\.[a-z0-9]+$/i, '');
  return assetFromRgba(rgba, name, { db: 'file', label: file.name });
}

/** Is it an image that was dragged in (a file of type image/*)? */
export function dragHasFiles(event) {
  return [...(event.dataTransfer?.types ?? [])].includes('Files');
}

export function imageFiles(list) {
  return [...(list ?? [])].filter((file) => /^image\//.test(file.type) || /\.(png|jpe?g|gif|bmp|webp|svg)$/i.test(file.name));
}
