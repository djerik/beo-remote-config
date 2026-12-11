// The pure logic of the new UI: drag and drop in the design, automatic building,
// problems tied to buttons, room picture and gallery.
//
//   node --test "web/tests/editor/*.test.mjs"

import test from 'node:test';
import assert from 'node:assert/strict';

import { createButton, createDesign, createSource, createZone } from '../../js/design/model.js';
import { MODELS } from '../../js/design/models.js';
import { layoutButtons } from '../../js/editor/layout.js';
import { addButtonAt, firstFreeCell, moveInList, moveSourceTo, placeButton } from '../../js/editor/ops.js';
import { collectProblems, localProblems, mapCompileMessage, problemsFor } from '../../js/editor/problems.js';
import { createAutoBuilder } from '../../js/editor/autobuild.js';
import { buildPictureSource, containRect, countColours, coverRect, cutTiles, ditherTo252, fitWithin, pictureArea, tileBytes } from '../../js/editor/picture.js';
import { compileDesign, encodeBmp, loadBase, validateConfig } from '../../js/cfg/index.js';

const G = MODELS.beo5.grid;
const code = (n) => ({ type: 'rc5', carrierHz: 36000, address: 1, command: n, gap: 89108 });
const btn = (label, extra = {}) => Object.assign(createButton(label), { events: { short: [code(1)] } }, extra);
const at = (list, id) => {
  const w = layoutButtons(list, G).where.get(id);
  return w && [w.page, w.row, w.column];
};

// --- Drag and drop ----------------------------------------------------------------

test('a button dragged to an empty cell gets a fixed position there', () => {
  const list = [btn('A'), btn('B'), btn('C')];
  assert.ok(placeButton(list, list[0].id, { page: 1, row: 3, column: 2 }, G));
  assert.deepEqual(at(list, list[0].id), [1, 3, 2]);
  // The others float up into the free cells.
  assert.deepEqual(at(list, list[1].id), [1, 1, 1]);
});

test('two automatically floating buttons swap places and still float', () => {
  const [a, b, c] = [btn('A'), btn('B'), btn('C')];
  const list = [a, b, c];
  assert.ok(placeButton(list, a.id, { page: 1, row: 1, column: 3 }, G));
  assert.deepEqual(at(list, a.id), [1, 1, 3]);
  assert.deepEqual(at(list, c.id), [1, 1, 1]);
  assert.equal(a.position, undefined);
  assert.equal(c.position, undefined);
});

test('a fixed button and a floating button swap places', () => {
  const a = btn('A', { position: { page: 1, row: 4, column: 3 } });
  const b = btn('B');
  const list = [a, b];
  assert.ok(placeButton(list, a.id, { page: 1, row: 1, column: 1 }, G));
  assert.deepEqual(at(list, a.id), [1, 1, 1]);
  assert.deepEqual(at(list, b.id), [1, 4, 3]);
});

test('two fixed buttons swap fixed positions, also on another page', () => {
  const a = btn('A', { position: { page: 1, row: 1, column: 1 } });
  const b = btn('B', { position: { page: 2, row: 2, column: 2 } });
  const list = [a, b];
  assert.ok(placeButton(list, a.id, { page: 2, row: 2, column: 2 }, G));
  assert.deepEqual(a.position, { page: 2, row: 2, column: 2 });
  assert.deepEqual(b.position, { page: 1, row: 1, column: 1 });
});

test('dropping a button on its own position changes nothing', () => {
  const list = [btn('A')];
  assert.equal(placeButton(list, list[0].id, { page: 1, row: 1, column: 1 }, G), false);
  assert.equal(list[0].position, undefined);
});

test('new button in an empty position, and the first free cell', () => {
  const list = [btn('A'), btn('B')];
  const added = addButtonAt(list, { page: 1, row: 2, column: 3 }, 'New');
  assert.deepEqual(at(list, added.id), [1, 2, 3]);
  assert.deepEqual(firstFreeCell(list, 1, G), { page: 1, row: 1, column: 3 });
  assert.deepEqual(firstFreeCell([], 2, G), { page: 2, row: 1, column: 1 });
});

test('the order in a list is changed (codes in a macro, on selecting a source)', () => {
  const list = ['a', 'b', 'c', 'd'];
  assert.ok(moveInList(list, 0, 2));
  assert.deepEqual(list, ['b', 'c', 'a', 'd']);
  assert.ok(moveInList(list, 3, 0));
  assert.deepEqual(list, ['d', 'b', 'c', 'a']);
  assert.equal(moveInList(list, 1, 1), false);
});

test('sources are moved within a room and to another room', () => {
  const design = createDesign('T');
  const livingRoom = createZone('Stue');
  const kitchen = createZone('Køkken');
  const [tv, radio, light] = [createSource('TV'), createSource('Radio'), createSource('Lys')];
  livingRoom.sources.push(tv, radio, light);
  design.zones.push(livingRoom, kitchen);
  // Insert before position 0 (before TV): Lys first.
  assert.ok(moveSourceTo(design, light.id, livingRoom.id, 0));
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['Lys', 'TV', 'Radio']);
  // Position 3 = after Radio (the index is counted before the removal).
  assert.ok(moveSourceTo(design, light.id, livingRoom.id, 3));
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['TV', 'Radio', 'Lys']);
  assert.equal(moveSourceTo(design, tv.id, livingRoom.id, 1), false, 'same position');
  assert.ok(moveSourceTo(design, radio.id, kitchen.id));
  assert.deepEqual(livingRoom.sources.map((s) => s.name), ['TV', 'Lys']);
  assert.deepEqual(kitchen.sources.map((s) => s.name), ['Radio']);
});

// --- Problems -----------------------------------------------------------------------

function sampleDesign() {
  const design = createDesign('T');
  const zone = createZone('Stue');
  const tv = createSource('TV');
  const long = btn('Undertekster til/fra');
  const silent = createButton('P4');
  const more = btn('Mere');
  more.children = [btn('Netflix'), createButton('Tom')];
  tv.buttons.push(long, silent, more);
  zone.sources.push(tv);
  design.zones.push(zone);
  design.images.big = { id: 'big', name: 'stort', width: 200, height: 60, dataUrl: '' };
  const pic = createButton('Billede');
  pic.imageId = 'big';
  tv.buttons.push(pic);
  return { design, zone, tv, long, silent, more, pic };
}

test('the editor finds captions that are too long, images that are too large and buttons without a code', () => {
  const { design, long, silent, more, pic } = sampleDesign();
  const problems = localProblems(design, MODELS.beo5);
  const kinds = (b) => problemsFor(problems, b.id).map((p) => p.kind).sort();
  assert.deepEqual(kinds(long), ['caption']);
  assert.deepEqual(kinds(silent), ['nocode']);
  assert.deepEqual(kinds(pic), ['image', 'nocode'].filter((k) => k !== 'nocode'), 'a button that only shows its image does not need a code to make sense');
  const child = more.children[1];
  const childProblem = problemsFor(problems, child.id)[0];
  assert.equal(childProblem.kind, 'nocode');
  assert.equal(childProblem.target.parentId, more.id);
  const caption = problemsFor(problems, long.id)[0];
  assert.match(caption.text, /20 characters/);
  assert.equal(caption.target.field, 'label');
  assert.equal(caption.where, 'Stue › TV › page 1');
});

test('model change: what fits on the Beo5 can be too large on a model with smaller cells', () => {
  const design = createDesign('T');
  const zone = createZone('Stue');
  const source = createSource('TV');
  design.images.cell = { id: 'cell', name: 'celle', width: 107, height: 50, dataUrl: '' };
  const pic = btn('Billede', { imageId: 'cell' });
  const fixed = btn('Fast', { position: { page: 1, row: 4, column: 3 } });
  source.buttons.push(pic, fixed);
  zone.sources.push(source);
  design.zones.push(zone);
  assert.equal(localProblems(design, MODELS.beo5).length, 0);
  const small = { ...MODELS.beo5, name: 'Lille', grid: { rows: 3, columns: 3 }, cellPx: { width: 80, height: 48 }, maxCaption: 3 };
  const kinds = localProblems(design, small).filter((p) => p.target.buttonId).map((p) => `${p.kind}:${p.target.buttonId === pic.id ? 'pic' : 'fixed'}`).sort();
  assert.deepEqual(kinds, ['caption:fixed', 'image:pic', 'position:fixed']);
});

test('the compiler\'s messages are tied to the button, the source or the image', () => {
  const { design, zone, tv, more, pic } = sampleDesign();
  const child = more.children[0];
  assert.deepEqual(mapCompileMessage(design, `Zone "Stue" › source "TV" › button "Mere" › button "Netflix": the event "x" must be a list of codes.`), {
    zoneId: zone.id, sourceId: tv.id, parentId: more.id, buttonId: child.id, page: 1,
  });
  assert.deepEqual(mapCompileMessage(design, 'Zone "Stue" › source "TV" › selecting the source, code 1: invalid'), { zoneId: zone.id, sourceId: tv.id, tab: 'select' });
  assert.deepEqual(mapCompileMessage(design, 'Zone "Stue" › source "TV" › button "x"'), { zoneId: zone.id, sourceId: tv.id }, 'unknown button: the source');
  assert.equal(mapCompileMessage(design, 'Zone "Stue": the zone has no sources.').zoneId, zone.id);
  assert.equal(mapCompileMessage(design, 'The image "stort": is 200×60 pixels').buttonId, pic.id);
  assert.equal(mapCompileMessage(design, 'Not yet tested on a real remote.'), null);
  // The Danish UI's version of the same messages.
  assert.equal(mapCompileMessage(design, 'Zone "Stue" › kilde "TV" › knap "Mere": knappen har hverken tekst eller billede.').buttonId, more.id);
  assert.deepEqual(mapCompileMessage(design, 'Zone "Stue" › kilde "TV" › valg af kilden, kode 1: ugyldig'), { zoneId: zone.id, sourceId: tv.id, tab: 'select' });
});

test('the problems are merged without duplicates, and errors come first', () => {
  const { design, pic } = sampleDesign();
  const local = localProblems(design, MODELS.beo5);
  const all = collectProblems(design, local, {
    warnings: ['Not tested', 'The image "stort": is 200×60 pixels, larger than a button', 'Zone "Stue": something'],
    issues: ['Zone "Stue" › source "TV": the source has no name.'],
    ignore: ['Not tested'],
  });
  assert.equal(all[0].level, 'error');
  assert.equal(all.filter((p) => p.target?.buttonId === pic.id).length, 1, 'the compiler\'s image warning is covered by the editor\'s');
  assert.ok(all.some((p) => p.text === 'Zone "Stue": something'));
  assert.ok(!all.some((p) => p.text === 'Not tested'));
});

// --- Automatic building -------------------------------------------------------------

function fakeTimers() {
  let now = 0;
  let seq = 0;
  const pending = new Map();
  return {
    setTimeout: (fn, ms) => { seq += 1; pending.set(seq, { fn, at: now + ms }); return seq; },
    clearTimeout: (id) => pending.delete(id),
    now: () => now,
    async advance(ms) {
      now += ms;
      for (const [id, item] of [...pending]) {
        if (item.at <= now) {
          pending.delete(id);
          item.fn();
        }
      }
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    },
  };
}

test('the build waits until the changes stop, and builds only the newest', async () => {
  const timers = fakeTimers();
  const built = [];
  const states = [];
  const builder = createAutoBuilder({ delay: 500, timers, build: async (r) => { built.push(r); return { size: r }; }, onState: (s) => states.push(s.phase) });
  builder.schedule(1);
  await timers.advance(200);
  builder.schedule(2);
  await timers.advance(200);
  builder.schedule(3);
  await timers.advance(499);
  assert.deepEqual(built, []);
  await timers.advance(1);
  assert.deepEqual(built, [3]);
  assert.equal(builder.state.phase, 'done');
  assert.equal(builder.state.stale, false);
  assert.deepEqual(builder.state.result, { size: 3 });
  assert.equal(states[0], 'waiting');
});

test('a change during the build gives a new build afterwards; the result is kept on failure', async () => {
  const timers = fakeTimers();
  const built = [];
  let release;
  const builder = createAutoBuilder({
    delay: 100,
    timers,
    build: (r) => {
      built.push(r);
      if (r === 1) return new Promise((resolve) => { release = () => resolve({ ok: r }); });
      if (r === 2) return Promise.reject(new Error('error in 2'));
      return Promise.resolve({ ok: r });
    },
  });
  builder.schedule(1);
  await timers.advance(100);
  assert.deepEqual(built, [1]);
  builder.schedule(2);
  await timers.advance(100); // the delay has passed, but 1 is still being built
  assert.deepEqual(built, [1]);
  assert.equal(builder.state.stale, true);
  release();
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.deepEqual(built, [1, 2]);
  assert.equal(builder.state.phase, 'failed');
  assert.deepEqual(builder.state.result, { ok: 1 }, 'the latest good result is kept');
  assert.match(builder.state.error.message, /error in 2/);
  const state = await builder.now(3);
  assert.equal(state.phase, 'done');
  assert.deepEqual(state.result, { ok: 3 });
  assert.deepEqual(built, [1, 2, 3]);
  // now() without changes does not build again.
  await builder.now(3);
  assert.deepEqual(built, [1, 2, 3]);
});

// --- Room picture and gallery --------------------------------------------------------

function gradient(width, height) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      rgba[i] = Math.round((x / (width - 1)) * 255);
      rgba[i + 1] = Math.round((y / (height - 1)) * 255);
      rgba[i + 2] = (x * 7 + y * 3) % 256;
      rgba[i + 3] = 255;
    }
  }
  return { width, height, rgba };
}

test('the picture area and the crops follow the model\'s dimensions', () => {
  assert.deepEqual(pictureArea(MODELS.beo5), { width: 320, height: 200 });
  assert.deepEqual(coverRect(640, 400, 320, 200), { sx: 0, sy: 0, sw: 640, sh: 400 });
  const tall = coverRect(400, 800, 320, 200);
  assert.equal(tall.sw, 400);
  assert.equal(tall.sh, 250);
  assert.equal(tall.sy, 275);
  assert.deepEqual(fitWithin(20, 20, 107, 50), { width: 20, height: 20 });
  assert.deepEqual(fitWithin(400, 100, 107, 50), { width: 107, height: 27 });
  assert.deepEqual(containRect(100, 100, 107, 50), { dx: 29, dy: 0, dw: 50, dh: 50, scale: 0.5 });
});

test('the room picture is cut into one tile per cell at the column edges', () => {
  const picture = gradient(320, 200);
  const tiles = cutTiles(picture, MODELS.beo5);
  assert.equal(tiles.length, 12);
  assert.ok(tiles.every((tile) => tile.image.width === 107 && tile.image.height === 50));
  // Tile 2 (row 1, column 2) starts at x = 106 (the column at 106.5 rounded down).
  const second = tiles[1];
  assert.deepEqual([second.row, second.column, second.n], [1, 2, 2]);
  assert.equal(second.image.rgba[0], picture.rgba[106 * 4]);
  // Tile 12: x = 213, y = 150.
  const last = tiles[11];
  assert.equal(last.image.rgba[1], picture.rgba[(150 * 320 + 213) * 4 + 1]);
});

test('the colour reduction gives at most 252 colours, so each tile becomes an 8-bit BMP', () => {
  const picture = gradient(320, 200);
  assert.ok(countColours(picture) > 256);
  const reduced = ditherTo252(picture);
  assert.ok(countColours(reduced) <= 252);
  for (const tile of cutTiles(reduced, MODELS.beo5)) {
    assert.equal(encodeBmp(tile.image).bitCount, 8);
    assert.ok(tileBytes(tile.image) > 0);
  }
});

test('gallery and room picture build sources that compile and have one page per picture', async () => {
  const design = createDesign('Galleri');
  const zone = createZone('Galleri');
  const decoded = new Map();
  const pagesFor = (titles) => titles.map((title, p) => ({
    title,
    tiles: cutTiles(ditherTo252(gradient(320, 200)), MODELS.beo5).map((tile) => {
      const id = `img-${title}-${p}-${tile.n}`;
      design.images[id] = { id, name: `${title} ${tile.n}`, width: tile.image.width, height: tile.image.height, dataUrl: '' };
      decoded.set(id, tile.image);
      return { ...tile, asset: { id } };
    }),
  }));
  const gallery = buildPictureSource({ name: 'Billeder', pages: pagesFor(['Et', 'To', 'Tre']) });
  const room = buildPictureSource({ name: 'Rummet', pages: pagesFor(['Stue']) });
  assert.equal(gallery.buttons.length, 36);
  assert.deepEqual(layoutButtons(gallery.buttons, G).pages.length, 3);
  assert.ok(gallery.buttons.every((b) => b.imagePosition === 'only' && b.position));
  assert.equal(room.buttons.length, 12);
  zone.sources.push(gallery, room);
  design.zones.push(zone);
  assert.equal(localProblems(design, MODELS.beo5).length, 0, 'picture buttons without text and code are not a problem');
  const result = await compileDesign(design, await loadBase('beo5'), { decodeImage: async (a) => decoded.get(a.id) });
  assert.equal(validateConfig(result.bytes).ok, true);
  assert.ok(result.stats.images >= 48, `${result.stats.images} images`);
});

test('Beo6: the picture area and the tiles follow the cell positions with gaps', () => {
  const beo6 = MODELS.beo6;
  const area = pictureArea(beo6);
  assert.deepEqual(area, { width: 320, height: 177 - 30 + 44 });
  const picture = gradient(area.width, area.height);
  const tiles = cutTiles(picture, beo6);
  assert.equal(tiles.length, 12);
  assert.ok(tiles.every((tile) => tile.image.width === 98 && tile.image.height === 44));
  // Row 2, column 3: x = 216, y = 79 - 30 = 49.
  const tile = tiles[5];
  assert.deepEqual([tile.row, tile.column], [2, 3]);
  assert.equal(tile.image.rgba[0], picture.rgba[(49 * 320 + 216) * 4]);
  assert.equal(tile.image.rgba[1], picture.rgba[(49 * 320 + 216) * 4 + 1]);
});
