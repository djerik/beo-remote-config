// The overview as data: what each button and key sends, in plain language
// (Danish or English, as the user chooses).
// Pure logic without DOM (tested in Node); the view is in overview.js.

import { EVENTS, HARD_KEYS } from '../design/model.js';
import { formatNumber, t, tc } from '../i18n.js';
import { effectiveKey } from './activity.js';
import { layoutButtons } from './layout.js';

const KIND_LABEL = { video: t('video'), audio: tc('source type', 'audio'), other: t('other') };

/** One code as plain text. */
export function plainCode(code) {
  switch (code?.type) {
    case 'pause':
      return code.ms >= 1000 ? t('wait {s} sec.', { s: formatNumber(code.ms / 1000, { maximumFractionDigits: 1 }) }) : t('wait {ms} ms', { ms: code.ms });
    case 'beo': {
      let name = code.label || `B&O ${code.address} / ${code.command}`;
      if (code.link) name = t('{name} (link room)', { name });
      if (code.follow) name = t('{name} (to the selected source)', { name });
      return name;
    }
    case 'nec':
    case 'rc5':
    case 'raw':
      return code.label || t('unnamed IR code');
    default:
      return t('unknown code');
  }
}

/** A code list as text: "Samsung: POWER, wait 500 ms, Denon: POWER ON". */
export function plainCodes(codes) {
  return (codes || []).map(plainCode).join(t(', then '));
}

/** The events of a button or key: [{ event, label, text }] for those that send something. */
export function plainEvents(events) {
  return EVENTS.filter((event) => events?.[event.name]?.length).map((event) => ({ event: event.name, label: event.label, text: plainCodes(events[event.name]) }));
}

function describeButtons(buttons) {
  const layout = layoutButtons(buttons || []);
  return layout.pages
    .map((cells, i) => ({
      page: i + 1,
      buttons: cells
        .filter(Boolean)
        .map((button) => {
          const where = layout.where.get(button.id);
          return {
            label: button.label || t('(no text)'),
            hasImage: Boolean(button.imageId),
            imageId: button.imageId ?? null,
            row: where.row,
            column: where.column,
            sends: plainEvents(button.events),
            submenu: button.children?.length ? describeButtons(button.children) : null,
          };
        }),
    }))
    .filter((page) => page.buttons.length);
}

/**
 * @param {import('../design/model.js').Design} design
 * @returns {{name:string, zones:Array}}  see the fields below
 */
export function describeDesign(design) {
  return {
    name: design.name || t('Untitled'),
    modified: design.modified || null,
    zones: design.zones.map((zone) => ({
      name: zone.name || t('(no name)'),
      keys: HARD_KEYS.filter((key) => plainEvents(zone.hardKeys?.[key.name]).length).map((key) => ({ label: key.label, sends: plainEvents(zone.hardKeys[key.name]) })),
      sources: zone.sources.map((source) => ({
        name: source.name || t('(no name)'),
        kind: KIND_LABEL[source.kind] ?? source.kind,
        imageId: source.imageId ?? null,
        devices: (source.devices || []).map((d) => `${d.label}${d.role ? ` (${d.role})` : ''}`),
        select: plainCodes(source.select),
        pages: describeButtons(source.buttons),
        keys: HARD_KEYS.map((key) => {
          const effective = effectiveKey(zone, source, key.name);
          return effective.from === 'default' ? null : { label: key.label, from: effective.from, sends: plainEvents(effective.events) };
        }).filter(Boolean),
        defaultKeys: HARD_KEYS.filter((key) => effectiveKey(zone, source, key.name).from === 'default').map((key) => key.label),
      })),
    })),
  };
}

/** The overview as plain text (for tests and for copying). */
export function overviewText(design) {
  const data = describeDesign(design);
  const lines = [data.name, ''];
  const sends = (list) => list.map((s) => `${s.label.toLowerCase()}: ${s.text}`).join('; ');
  for (const zone of data.zones) {
    lines.push(t('ZONE: {name}', { name: zone.name }));
    for (const key of zone.keys) lines.push(`  ${t('For the whole room – {key}: {sends}', { key: key.label, sends: sends(key.sends) })}`);
    for (const source of zone.sources) {
      lines.push(`  ${t('SOURCE: {name} ({kind})', { name: source.name, kind: source.kind })}`);
      if (source.devices.length) lines.push(`    ${t('Devices: {devices}', { devices: source.devices.join(', ') })}`);
      if (source.select) lines.push(`    ${t('When the source is selected:')} ${source.select}`);
      const walk = (pages, indent) => {
        for (const page of pages) {
          lines.push(`${indent}${t('Page {n}', { n: page.page })}`);
          for (const button of page.buttons) {
            lines.push(`${indent}  ${button.label}: ${button.sends.length ? sends(button.sends) : button.submenu ? t('opens a submenu') : t('sends nothing')}`);
            if (button.submenu) walk(button.submenu, `${indent}    `);
          }
        }
      };
      walk(source.pages, '    ');
      for (const key of source.keys) lines.push(`    ${key.label}${key.from === 'zone' ? ` ${t('(from the zone)')}` : ''}: ${sends(key.sends)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
