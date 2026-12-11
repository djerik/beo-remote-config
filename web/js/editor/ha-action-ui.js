// Choose what an HA button does in Home Assistant: area → entity → action.
//
// With a connection, the entity is picked from Home Assistant's list (with name and icon,
// optionally filtered by area), and the action from a short list for its type.
// Without a connection, the entity's id is typed (e.g. light.living_room); the action list
// follows the type in the id, and "Other action…" allows any action name and
// data as JSON. So the design can be prepared without Home Assistant.
//
// The caller stores the choice in the code's origin (js/ha/actions.js).

import { t } from '../i18n.js';
import { actionChoices, domainOf, isEntityId, makeAction, parseDataText } from '../ha/actions.js';
import { cleanName } from '../ha/triggers.js';
import { field, h, select } from './dom.js';
import { ha } from './ha-connection.js';

const NONE = '';
const OTHER = '*';

/** Fetch a grey preview of an mdi icon. Errors are ignored. */
async function previewIcon(img, icon, stillWanted) {
  try {
    const sources = await import('../sources/index.js');
    const [hit] = await sources.searchIcons(icon);
    const svg = await sources.fetchIconSvg(hit);
    if (!stillWanted()) return;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/currentColor/g, '#888888'))}`;
    img.hidden = false;
  } catch {
    // Without a preview, the icon can still be fetched later.
  }
}

/**
 * @param {Object} options
 * @param {HTMLInputElement|null} [options.nameInput]  the name field, which may get a suggestion
 * @param {string|null} [options.buttonId]            on-screen button (so the icon can be put on it)
 * @param {{entity?:string, action?:object}|null} [options.initial]  the saved choice
 * @returns {{node: Node, result: () => {entity: string|null, action: object|null}, entity: () => object|null, wantsIcon: () => boolean}}
 *   result() throws an Error with a user-facing message if the choice is incomplete
 */
export function actionPicker({ nameInput = null, buttonId = null, initial = null } = {}) {
  const connected = ha.status === 'on' && ha.entities.length > 0;
  const uid = Math.random().toString(36).slice(2, 8);
  const initialEntity = initial?.entity ?? initial?.action?.target?.entity_id ?? '';
  const initialAreaTarget = initial?.action?.target?.area_id ?? '';

  // --- Area (only with a connection) ---
  const area = connected && ha.areaList.length
    ? select([{ value: '', label: t('(all areas)') }, ...ha.areaList.map((a) => ({ value: a.id, label: a.name }))], '', { dataset: { role: 'ha-area-filter' } })
    : null;

  // --- Entity ---
  const entityInput = h('input', {
    type: connected ? 'search' : 'text',
    value: '',
    spellcheck: false,
    autocomplete: 'off',
    placeholder: connected ? t('search by name, e.g. Living room ceiling light') : t('entity ID, e.g. light.living_room'),
    dataset: { role: 'ha-entity' },
  });
  const listId = `ha-entities-${uid}`;
  const datalist = h('datalist', { id: listId });
  if (connected) entityInput.setAttribute('list', listId); // "list" can only be set as an attribute
  const fillDatalist = () => {
    const wanted = area?.value || '';
    const list = ha.entities.filter((e) => !wanted || ha.areaOf.get(e.entityId) === wanted);
    datalist.replaceChildren(...list.map((e) => h('option', { value: e.name }, e.entityId)));
  };
  if (connected) fillDatalist();
  area?.addEventListener('change', fillDatalist);

  const preview = h('img', { class: 'ha-entity-icon', alt: '', width: 24, height: 24, hidden: true });
  const info = h('span', { class: 'hint' });
  const useIcon = h('input', { type: 'checkbox', dataset: { role: 'ha-entity-use-icon' } });
  const useIconLabel = h('label', { class: 'ha-entity-use check', hidden: true }, useIcon, ` ${t('Put the entity\'s icon on the button, to the left of the text')}`);

  // --- Action ---
  const actionSelect = h('select', { dataset: { role: 'ha-action' } });
  const otherInput = h('input', { type: 'text', spellcheck: false, placeholder: 'light.turn_on', dataset: { role: 'ha-action-other' } });
  const otherField = field(t('Action name'), otherInput);
  const dataInput = h('input', { type: 'text', spellcheck: false, placeholder: '{"brightness_pct": 50}', dataset: { role: 'ha-action-data' } });
  const dataField = field(t('Data (JSON, optional)'), dataInput);
  const fieldsBox = h('div', { class: 'ha-action-fields' });
  let fieldInputs = [];

  let chosen = null; // entity from Home Assistant
  let nameWasSuggested = Boolean(nameInput) && !nameInput.value;
  nameInput?.addEventListener('input', () => { nameWasSuggested = false; });

  const findEntity = (text) => {
    const wanted = text.trim().toLowerCase();
    if (!wanted) return null;
    return ha.entities.find((e) => e.name.toLowerCase() === wanted || e.entityId === wanted) ?? null;
  };
  const entityId = () => chosen?.entityId ?? (isEntityId(entityInput.value.trim()) ? entityInput.value.trim() : '');

  const fillActions = (keep) => {
    const id = entityId();
    const choices = id ? actionChoices(id) : [];
    const options = [
      ...choices.map((c) => ({ value: c.id, label: `${c.label} (${c.id})` })),
      { value: OTHER, label: t('Other action…') },
      { value: NONE, label: t('No action (event only)') },
    ];
    const previous = keep ?? actionSelect.value;
    actionSelect.replaceChildren(...options.map((o) => h('option', { value: o.value }, o.label)));
    if (options.some((o) => o.value === previous) && previous !== '') actionSelect.value = previous;
    else actionSelect.value = choices[0]?.id ?? (id ? OTHER : NONE);
    showFields();
  };

  const showFields = (initialData = null) => {
    const value = actionSelect.value;
    otherField.hidden = value !== OTHER;
    dataField.hidden = value !== OTHER;
    const choice = actionChoices(entityId() || domainOf(value)).find((c) => c.id === value);
    fieldInputs = (choice?.fields ?? []).map((f) => ({
      key: f.key,
      input: h('input', { type: 'number', min: f.min, max: f.max, step: f.step, value: initialData?.[f.key] ?? f.value, dataset: { role: `ha-action-field-${f.key}` } }),
      label: f.label,
    }));
    fieldsBox.replaceChildren(...fieldInputs.map((f) => field(f.label, f.input)));
  };
  actionSelect.addEventListener('change', () => showFields());

  const updateEntity = () => {
    chosen = connected ? findEntity(entityInput.value) : null;
    preview.hidden = true;
    useIconLabel.hidden = true;
    useIcon.checked = false;
    fillActions();
    const text = entityInput.value.trim();
    if (!chosen) {
      if (!text) info.textContent = connected ? '' : t('Without a connection to Home Assistant, type the entity ID; the actions follow the type before the dot.');
      else if (isEntityId(text)) info.textContent = connected ? t('{id} does not exist in Home Assistant right now, but can be used anyway.', { id: text }) : '';
      else info.textContent = connected ? t('No entity with that name. Pick one from the list, type an ID such as light.living_room, or leave the field empty.') : t('Type an ID such as light.living_room.');
      return;
    }
    if (nameInput && (nameWasSuggested || !nameInput.value.trim())) {
      nameInput.value = cleanName(chosen.name);
      nameWasSuggested = true;
    }
    if (!chosen.icon) {
      info.textContent = t('{id}: the entity has no icon.', { id: chosen.entityId });
      return;
    }
    info.textContent = chosen.own
      ? t('{id}: the entity\'s own icon is {icon}.', { id: chosen.entityId, icon: chosen.icon })
      : t('{id}: the entity has no icon of its own; {icon} is a guess based on its type.', { id: chosen.entityId, icon: chosen.icon });
    if (buttonId) {
      useIconLabel.hidden = false;
      useIcon.checked = !initial; // when editing, the button's image only changes if the user asks for it
    }
    const mine = chosen;
    previewIcon(preview, mine.icon, () => chosen === mine);
  };
  entityInput.addEventListener('change', updateEntity);
  entityInput.addEventListener('input', () => {
    if (!connected || findEntity(entityInput.value) || entityInput.value.trim() === '') updateEntity();
  });

  // --- Starting point: the saved choice ---
  if (initialEntity && !initialAreaTarget) {
    const known = connected ? ha.entities.find((e) => e.entityId === initialEntity) : null;
    entityInput.value = known ? known.name : initialEntity;
  }
  nameWasSuggested = nameWasSuggested && !initialEntity;
  updateEntity();
  if (initialAreaTarget) info.textContent = t('The action applies to the area {area}. Pick an entity to change that.', { area: ha.areaList.find((a) => a.id === initialAreaTarget)?.name ?? initialAreaTarget });
  if (initial?.action) {
    const stored = initial.action;
    const offered = [...actionSelect.options].some((o) => o.value === stored.action);
    actionSelect.value = offered ? stored.action : OTHER;
    if (!offered) {
      otherInput.value = stored.action;
      dataInput.value = stored.data ? JSON.stringify(stored.data) : '';
    }
    showFields(stored.data);
  } else if (initial && !initial.action) {
    actionSelect.value = NONE;
    showFields();
  }

  const node = h(
    'div',
    { class: 'ha-entity ha-action-picker', dataset: { role: 'ha-action-picker' } },
    h('div', { class: 'form-grid' }, area ? field(t('Area in Home Assistant'), area) : null, field(connected ? t('Entity, scene or script') : t('Entity in Home Assistant (ID)'), entityInput)),
    datalist,
    h('p', { class: 'ha-entity-info' }, preview, ' ', info),
    useIconLabel,
    h('div', { class: 'form-grid' }, field(t('Action in Home Assistant'), actionSelect), otherField, dataField),
    fieldsBox,
  );

  function result() {
    const value = actionSelect.value;
    const text = entityInput.value.trim();
    if (value === NONE) return { entity: chosen?.entityId ?? (isEntityId(text) ? text : null), action: null };
    // A saved area target ("All off") is kept when the entity has not been changed.
    if (initialAreaTarget && !text) {
      const actionId = value === OTHER ? otherInput.value.trim() : value;
      return { entity: null, action: makeAction({ actionId, areaId: initialAreaTarget, data: value === OTHER ? parseDataText(dataInput.value) : undefined }) };
    }
    const id = entityId();
    if (!id) throw new Error(text ? t('"{text}" is neither an entity from the list nor an ID such as light.living_room.', { text }) : t('Pick an entity in Home Assistant, or type its ID.'));
    if (value === OTHER) return { entity: id, action: makeAction({ actionId: otherInput.value.trim(), entityId: id, data: parseDataText(dataInput.value) }) };
    const data = Object.fromEntries(fieldInputs.map((f) => [f.key, f.input.value]));
    return { entity: id, action: makeAction({ actionId: value, entityId: id, data: fieldInputs.length ? data : undefined }) };
  }

  return {
    node,
    result,
    entity: () => chosen,
    wantsIcon: () => Boolean(buttonId && chosen?.icon && useIcon.checked && !useIconLabel.hidden),
  };
}
