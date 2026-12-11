// Problems in the design: the editor's own checks (text too long, image too
// large, button without a code, fixed positions that cannot be used) and the compiler's
// warnings and errors, tied to the place in the design they concern.
//
// Pure functions without DOM; tested in web/tests/editor/problems.test.mjs.

import { t } from '../i18n.js';
import { imagePositionOf } from './image-position.js';
import { layoutButtons } from './layout.js';

/**
 * @typedef {Object} Target  Where a problem is; used to jump there.
 * @property {string} zoneId
 * @property {string} [sourceId]
 * @property {string} [parentId]   the button whose submenu the button is in
 * @property {string} [buttonId]
 * @property {number} [page]       1-based page on the level the button is on
 * @property {'select'|'keys'} [tab]
 * @property {string} [field]      'label' | 'image' | 'codes' | 'name'
 *
 * @typedef {Object} Problem
 * @property {'warn'|'error'} level
 * @property {string} kind         'caption' | 'image' | 'nocode' | 'position' | 'name' | 'compile'
 * @property {string} text
 * @property {string} [where]      "Living room › TV › page 1"
 * @property {Target|null} target
 */

/** Number of characters as the user sees them (not UTF-16 units). */
export const charCount = (text) => [...String(text ?? '')].length;

const hasCodes = (button) => Object.values(button.events || {}).some((list) => Array.isArray(list) && list.length > 0);

/** Is the button's text shown on the screen? Not when the button shows only its image. */
export function showsCaption(button, design) {
  const asset = button.imageId ? design.images?.[button.imageId] : null;
  return !(asset && imagePositionOf(button) === 'only');
}

/** Is an image larger than a cell on the model? */
export function imageTooLarge(asset, model) {
  return Boolean(asset) && (asset.width > model.cellPx.width || asset.height > model.cellPx.height);
}

/**
 * The editor's own checks of the design for the selected model.
 * @param {object} design
 * @param {import('../design/models.js').RemoteModel} model
 * @returns {Problem[]}
 */
export function localProblems(design, model) {
  const problems = [];
  const max = model.maxCaption;
  const grid = model.grid;

  const checkName = (name, where, target, what) => {
    const n = charCount(name);
    if (n > max) {
      problems.push({
        level: 'warn',
        kind: 'name',
        where,
        target: { ...target, field: 'name' },
        text: what === 'zone'
          ? t('The room name “{name}” is {n} characters. There is room for about {max}.', { name, n, max })
          : t('The source name “{name}” is {n} characters. There is room for about {max}.', { name, n, max }),
      });
    }
  };

  const checkButtons = (buttons, zone, source, parent) => {
    const layout = layoutButtons(buttons, grid);
    for (const button of buttons) {
      const at = layout.where.get(button.id);
      const where = [zone.name, source.name, parent ? parent.label : null, t('page {page}', { page: at?.page ?? 1 })].filter(Boolean).join(' › ');
      const target = { zoneId: zone.id, sourceId: source.id, parentId: parent?.id ?? null, buttonId: button.id, page: at?.page ?? 1 };
      const label = button.label ?? '';
      const asset = button.imageId ? design.images?.[button.imageId] : null;
      const caption = showsCaption(button, design);
      if (caption && charCount(label) > max) {
        problems.push({ level: 'warn', kind: 'caption', where, target: { ...target, field: 'label' }, text: t('“{label}” is {n} characters. There is room for about {max}.', { label, n: charCount(label), max }) });
      }
      if (imageTooLarge(asset, model)) {
        problems.push({
          level: 'warn',
          kind: 'image',
          where,
          target: { ...target, field: 'image' },
          text: t('The picture for “{label}” is {w} × {h} pixels; a cell on {model} is {cw} × {ch}. It is drawn at full size and covers the neighbours.', {
            label: label || asset.name, w: asset.width, h: asset.height, model: model.name, cw: model.cellPx.width, ch: model.cellPx.height,
          }),
        });
      }
      if (layout.conflicts.includes(button.id)) {
        problems.push({ level: 'warn', kind: 'position', where, target, text: t('“{label}” has a fixed position that is taken or does not exist on {model}. It has been placed automatically.', { label: label || t('(no text)'), model: model.name }) });
      }
      if (caption && !hasCodes(button) && !(button.children?.length)) {
        problems.push({ level: 'warn', kind: 'nocode', where, target: { ...target, field: 'codes' }, text: t('The button “{label}” sends no code.', { label: label || t('(no text)') }) });
      }
      if (!parent && button.children?.length) checkButtons(button.children, zone, source, button);
    }
  };

  for (const zone of design.zones) {
    checkName(zone.name ?? '', zone.name, { zoneId: zone.id }, 'zone');
    for (const source of zone.sources) {
      checkName(source.name ?? '', `${zone.name} › ${source.name}`, { zoneId: zone.id, sourceId: source.id }, 'source');
      checkButtons(source.buttons || [], zone, source, null);
    }
  }
  return problems;
}

/**
 * Find the place in the design that a compiler message is about. The messages
 * have the form 'Zone "Living room" › source "TV" › button "More" › button "Netflix": …'
 * (in both languages the names are in quotes in that order), or
 * 'Image "name": …'.
 * @returns {Target|null}
 */
export function mapCompileMessage(design, text) {
  const message = String(text ?? '');
  const head = message.split(/:\s/)[0];
  const names = [...head.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  if (names.length === 0) return null;

  // An image: find the first button or source that uses it.
  if (!head.includes('›') && names.length === 1) {
    const asset = Object.values(design.images || {}).find((a) => a.name === names[0] || a.id === names[0]);
    if (asset) return findImageUser(design, asset.id);
    if (!/^(Zone|Rum)\b/i.test(head)) return null;
  }

  const zone = design.zones.find((z) => (z.name ?? '') === names[0]);
  if (!zone) return null;
  const target = { zoneId: zone.id };
  if (names.length < 2) return target;
  const source = zone.sources.find((s) => (s.name ?? '') === names[1]);
  if (!source) return target;
  target.sourceId = source.id;
  if (/›[^›"]*(valg af kilden|selecting the source|source is selected)/i.test(head)) target.tab = 'select';
  if (/›\s*(tasten|the key|key)\s/i.test(head)) target.tab = 'keys';
  if (names.length < 3) return target;
  const button = (source.buttons || []).find((b) => (b.label ?? '') === names[2]);
  if (!button) return target;
  if (names.length >= 4 && button.children?.length) {
    const child = button.children.find((b) => (b.label ?? '') === names[3]);
    if (child) {
      const page = layoutButtons(button.children).where.get(child.id)?.page ?? 1;
      return { ...target, parentId: button.id, buttonId: child.id, page };
    }
  }
  const page = layoutButtons(source.buttons).where.get(button.id)?.page ?? 1;
  return { ...target, parentId: null, buttonId: button.id, page };
}

function findImageUser(design, imageId) {
  for (const zone of design.zones) {
    for (const source of zone.sources) {
      if (source.imageId === imageId) return { zoneId: zone.id, sourceId: source.id };
      for (const button of source.buttons || []) {
        if (button.imageId === imageId) return { zoneId: zone.id, sourceId: source.id, parentId: null, buttonId: button.id, page: layoutButtons(source.buttons).where.get(button.id)?.page ?? 1 };
        for (const child of button.children || []) {
          if (child.imageId === imageId) return { zoneId: zone.id, sourceId: source.id, parentId: button.id, buttonId: child.id, page: layoutButtons(button.children).where.get(child.id)?.page ?? 1 };
        }
      }
    }
  }
  return null;
}

/**
 * Merge the editor's and the compiler's problems into one list.
 * @param {object} design
 * @param {Problem[]} local
 * @param {{warnings?: string[], issues?: string[], error?: string|null, ignore?: string[]}} compiled
 * @returns {Problem[]}
 */
export function collectProblems(design, local, { warnings = [], issues = [], error = null, ignore = [] } = {}) {
  const out = [];
  const seen = new Set();
  const add = (problem) => {
    const key = `${problem.kind}|${problem.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(problem);
  };
  // The compiler's warnings about oversized images and moved buttons say the
  // same as the editor's own checks; then only the editor's are shown.
  const covered = (text, target) => {
    if (!target?.buttonId) return false;
    const mine = local.filter((p) => p.target?.buttonId === target.buttonId).map((p) => p.kind);
    if (mine.includes('image') && /\d+\s*×\s*\d+/.test(text)) return true;
    return mine.includes('position') && /flyttet til side|moved to page/i.test(text);
  };
  const fromCompiler = (text, level) => {
    const target = mapCompileMessage(design, text);
    if (level === 'warn' && covered(String(text), target)) return;
    add({ level, kind: 'compile', text: String(text), target });
  };
  for (const text of issues) fromCompiler(text, 'error');
  if (error && !issues.length) add({ level: 'error', kind: 'compile', text: String(error), target: mapCompileMessage(design, error) });
  for (const problem of local) add(problem);
  for (const text of warnings) if (!ignore.includes(text)) fromCompiler(text, 'warn');
  return out;
}

/** The problems belonging to one button (for highlighting on the screen and in the fields). */
export function problemsFor(problems, buttonId) {
  return problems.filter((p) => p.target?.buttonId === buttonId);
}

/** Does the source (or room) have problems? For the dot in the tree. */
export function hasProblemsIn(problems, { zoneId, sourceId }) {
  return problems.some((p) => p.target && p.target.zoneId === zoneId && (sourceId == null || p.target.sourceId === sourceId));
}
