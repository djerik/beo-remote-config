// The BMP encoder: checked with an independent decoder and against the images in
// B&O's default configuration.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { encodeBmp, parseConfig } from '../../js/cfg/index.js';
import { REF_DEFAULT, TOOL_DIR, read, skipRefs, readBmp24, decodeBmp } from './helpers.mjs';

function makeImage(width, height, colorAt) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = colorAt(x, y);
      rgba.set([r, g, b, a], 4 * (y * width + x));
    }
  }
  return { width, height, rgba };
}

// Small deterministic random generator, so the test is the same from run to run.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('few colours give 8-bit RLE8 with a palette, and the image can be decoded again', () => {
  const rand = rng(1);
  const colors = [[0, 0, 0], [255, 255, 255], [230, 30, 30], [20, 40, 160], [1, 2, 3]];
  for (const [width, height] of [[1, 1], [2, 3], [3, 2], [5, 4], [7, 7], [15, 15], [16, 9], [92, 21], [213, 25], [300, 2]]) {
    // A mix of long runs and single pixels, so both runs and "absolute" blocks are used.
    let current = colors[0];
    const image = makeImage(width, height, () => {
      if (rand() < 0.45) current = colors[Math.floor(rand() * colors.length)];
      return current;
    });
    const bmp = encodeBmp(image);
    assert.equal(bmp.bitCount, 8, `${width}x${height}`);
    assert.ok(bmp.colors <= colors.length);
    const dv = new DataView(bmp.data.buffer);
    assert.equal(String.fromCharCode(bmp.data[0], bmp.data[1]), 'BM');
    assert.equal(dv.getUint32(2, true), bmp.data.length); // bfSize
    assert.equal(dv.getUint32(10, true), 54 + 4 * bmp.colors); // bfOffBits
    assert.equal(dv.getUint16(28, true), 8); // biBitCount
    assert.equal(dv.getUint32(30, true), 1); // BI_RLE8
    assert.equal(dv.getUint32(34, true), bmp.data.length - 54); // biSizeImage, as the tool sets it
    assert.equal(dv.getUint32(46, true), bmp.colors); // biClrUsed
    const back = decodeBmp(bmp.data);
    assert.deepEqual(back.rgba, image.rgba, `${width}x${height}`);
  }
});

test('exactly 255 colours is still a palette; 256 colours give 24-bit', () => {
  const with255 = makeImage(255, 2, (x) => [x, 0, 0]);
  const a = encodeBmp(with255);
  assert.equal(a.bitCount, 8);
  assert.equal(a.colors, 255);
  assert.deepEqual(decodeBmp(a.data).rgba, with255.rgba);

  const with256 = makeImage(256, 2, (x) => [x, 255 - x, 7]);
  const b = encodeBmp(with256);
  assert.equal(b.bitCount, 24);
  const dv = new DataView(b.data.buffer);
  assert.equal(dv.getUint32(10, true), 54);
  assert.equal(dv.getUint32(30, true), 0);
  assert.equal(b.data.length, 54 + 256 * 3 * 2);
  assert.deepEqual(decodeBmp(b.data).rgba, with256.rgba);
});

test('24-bit: rows are padded to 4 bytes', () => {
  const rand = rng(7);
  const image = makeImage(19, 17, () => [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)]);
  const bmp = encodeBmp(image);
  assert.equal(bmp.bitCount, 24);
  assert.equal(bmp.data.length, 54 + 60 * 17);
  assert.deepEqual(decodeBmp(bmp.data).rgba, image.rgba);
});

test('transparent pixels are composited onto black', () => {
  const image = makeImage(2, 1, (x) => (x === 0 ? [200, 100, 50, 0] : [200, 100, 50, 128]));
  const back = decodeBmp(encodeBmp(image).data);
  assert.deepEqual(Array.from(back.rgba), [0, 0, 0, 255, 100, 50, 25, 255]);
});

test('wrong dimensions are rejected', () => {
  assert.throws(() => encodeBmp({ width: 2, height: 2, rgba: new Uint8Array(4) }), /pixel data/);
  assert.throws(() => encodeBmp({ width: 0, height: 2, rgba: new Uint8Array(0) }), /at least 1 pixel/);
});

const arrows = ['ArrowUp.bmp', 'ArrowDown.bmp', 'ArrowLeft.bmp', 'ArrowRight.bmp'].map((f) => path.join(TOOL_DIR, 'Images', f));
const skipArrows = skipRefs || (arrows.every((f) => existsSync(f)) ? false : 'B&O\'s image files are missing under vendor/msi');

test('the tool\'s own images: toolQuirks gives byte-identical BMP files', { skip: skipArrows }, () => {
  const embedded = parseConfig(read(REF_DEFAULT)).images;
  arrows.forEach((file, i) => {
    const source = readBmp24(file);
    const bmp = encodeBmp(source, { toolQuirks: true });
    assert.deepEqual(bmp.data, embedded[i].data, path.basename(file));
    assert.equal(embedded[i].width, source.width);
    assert.equal(embedded[i].height, source.height);
  });
});

test('the tool\'s own images: without toolQuirks every pixel is kept', { skip: skipArrows }, () => {
  for (const file of arrows) {
    const source = readBmp24(file);
    assert.deepEqual(decodeBmp(encodeBmp(source).data).rgba, source.rgba, path.basename(file));
  }
});

test('experiment: 4-bit BMP only on request and only with at most 16 colours', async () => {
  const { decodeBmp } = await import('../../js/emulator/bmp.js');
  const make = (w, h, colors) => {
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) { const c = (i * 7 + Math.floor(i / w)) % colors; rgba.set([c * 13 % 256, 255 - c * 11 % 256, c * 37 % 256, 255], i * 4); }
    return { width: w, height: h, rgba };
  };
  for (const [w, h] of [[107, 50], [1, 1], [3, 2], [16, 3], [9, 7]]) {
    const image = make(w, h, 16);
    const out = encodeBmp(image, { bits4: true });
    assert.equal(out.bitCount, 4, `${w}x${h}`);
    assert.equal(String.fromCharCode(out.data[0], out.data[1]), 'BM');
    assert.deepEqual(Array.from(decodeBmp(out.data).rgba), Array.from(image.rgba), `${w}x${h} round trip`);
  }
  // Without the request, or with more than 16 colours: as before (8-bit RLE).
  assert.equal(encodeBmp(make(20, 4, 16)).bitCount, 8);
  assert.equal(encodeBmp(make(20, 4, 17), { bits4: true }).bitCount, 8);
});
