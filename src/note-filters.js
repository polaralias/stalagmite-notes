import { priorities, tagKey } from './note-properties.js';
import { pinIcon } from './split-icons.js';

const storageKey = 'workspace-saved-note-views';
const presets = { awaiting: 'Awaiting reply', quotes: 'Quotes' };
const maxTags = 10;
const empty = { tags: [], priority: '', preset: '', pin: false };
const noPriority = 'none';

function readViews() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (!Array.isArray(stored)) return [];
    return stored.filter(view => typeof view?.name === 'string' &&
      ['', noPriority, ...priorities].includes(view.priority) &&
      ['', ...Object.keys(presets)].includes(view.preset)).map(view => ({
      name: view.name,
      tags: [...new Set((Array.isArray(view.tags) ? view.tags : [view.tag])
        .filter(value => typeof value === 'string').map(tagKey).filter(Boolean))].slice(0, maxTags),
      priority: view.priority,
      preset: view.preset,
      ...(view.pin === true && { pin: true }),
      ...(typeof view.folder === 'string' && view.folder && { folder: view.folder })
    }));
  } catch {
    return [];
  }
}

export function mountNoteFilters(element, onChange, account, { split = false, folderContext, clearFolder } = {}) {
  element.innerHTML = `
    <details class="note-filters${split ? ' sec library-section filters' : ''}">
      <summary>Filters <span data-active-filter></span></summary>
      <div class="${split ? 'filter-fields' : ''}">
      ${split ? `<div class="filter-group"><div class="ch"><button type="button" class="b chip" data-filter-pin aria-pressed="false">
        ${pinIcon(false)}Pinned only</button></div></div>
        <div class="filter-group"><h4>Priority</h4><div class="ch" data-priority-chips></div></div>
        <div class="filter-group" data-tag-group hidden><h4>Tags</h4><div class="ch" data-tag-chips></div></div>` : ''}
      <label ${split ? 'hidden' : ''}>Saved view<select data-saved-view></select></label>
      <label ${split ? 'hidden' : ''}>Add tag<select data-tag-filter></select></label>
      <div role="group" aria-label="Selected tags" class="note-filter-tags" data-selected-tags hidden></div>
      <label ${split ? 'hidden' : ''}>Priority filter<select data-priority-filter>
        <option value="">Any priority</option><option value="none">No priority</option>
        ${priorities.map(value => `<option>${value}</option>`).join('')}
      </select></label>
      <div class="note-filter-actions">
        <button type="button" data-clear-filters disabled>Clear filters</button>
        <button type="button" data-remove-view hidden>Remove saved view</button>
      </div>
      <form>
        <label>View name<input name="viewName" required maxlength="60"></label>
        <button type="submit">Save view</button>
      </form>
      <p role="status" data-filter-status></p>
      </div>
    </details>`;
  const find = selector => element.querySelector(selector);
  const savedView = find('[data-saved-view]');
  const tag = find('[data-tag-filter]');
  const selectedTags = find('[data-selected-tags]');
  const priority = find('[data-priority-filter]');
  const clear = find('[data-clear-filters]');
  const remove = find('[data-remove-view]');
  const active = find('[data-active-filter]');
  const status = find('[data-filter-status]');
  const form = find('form');
  let views = account ? account.views : readViews();
  let storing = false;
  let filters = { ...empty };
  let knownTags = new Map();
  let chipSignature;

  function renderChips() {
    if (!split) return;
    const pin = find('[data-filter-pin]');
    if (pin.getAttribute('aria-pressed') !== String(filters.pin)) pin.innerHTML = pinIcon(filters.pin) + 'Pinned only';
    pin.setAttribute('aria-pressed', String(filters.pin));
    const signature = JSON.stringify([filters.priority, filters.tags, [...knownTags]]);
    if (chipSignature === signature) return;
    chipSignature = signature;
    const focused = document.activeElement?.dataset.filterChoice;
    const makeChip = (key, label, selected, action) => {
      const button = document.createElement('button');
      button.className = 'b chip';
      button.type = 'button';
      button.dataset.filterChoice = key;
      button.textContent = label;
      button.setAttribute('aria-pressed', String(selected));
      button.addEventListener('click', action);
      return button;
    };
    const values = [noPriority, ...priorities];
    find('[data-priority-chips]').replaceChildren(...values.map((value, index) =>
      makeChip('priority:' + value, index ? 'P' + index : 'No priority', filters.priority === value, () => {
        filters.priority = filters.priority === value ? '' : value;
        priority.value = filters.priority;
        changeFilters();
      })));
    const tags = [...knownTags].sort(([, a], [, b]) => a.localeCompare(b));
    find('[data-tag-group]').hidden = !tags.length;
    find('[data-tag-chips]').replaceChildren(...tags.map(([key, label]) => {
      const selected = filters.tags.includes(key);
      const button = makeChip('tag:' + key, '#' + label, selected, () => {
        filters.tags = selected ? filters.tags.filter(value => value !== key) : [...filters.tags, key];
        changeFilters();
      });
      button.disabled = !selected && filters.tags.length >= maxTags;
      return button;
    }));
    if (focused) [...element.querySelectorAll('[data-filter-choice]')]
      .find(button => button.dataset.filterChoice === focused)?.focus({ preventScroll: true });
  }

  function viewOptions() {
    return views.map((view, index) => ['saved:' + index, view.name]);
  }

  function renderViews(selected = '') {
    savedView.replaceChildren(new Option('Choose a saved view', ''),
      ...viewOptions().map(([key, name]) => new Option(name, key)));
    savedView.value = selected;
    remove.hidden = !selected.startsWith('saved:');
  }

  function renderTags() {
    const options = [...knownTags].filter(([key]) => !filters.tags.includes(key))
      .sort(([, a], [, b]) => a.localeCompare(b));
    const atLimit = filters.tags.length >= maxTags;
    tag.replaceChildren(new Option(atLimit ? '10 tags selected' : 'Choose a tag', ''),
      ...options.map(([key, label]) => new Option(label, key)));
    tag.disabled = atLimit || !options.length;
    selectedTags.hidden = split || !filters.tags.length;
    selectedTags.replaceChildren(...filters.tags.map(key => {
      const label = knownTags.get(key) ?? key;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label + ' ×';
      button.setAttribute('aria-label', 'Remove tag ' + label);
      button.addEventListener('click', () => {
        filters.tags = filters.tags.filter(value => value !== key);
        changeFilters();
        (tag.disabled ? priority : tag).focus();
      });
      return button;
    }));
  }

  function renderCriteria() {
    const criteria = [
      presets[filters.preset],
      filters.pin ? 'Pinned' : '',
      filters.tags.length === 1 ? knownTags.get(filters.tags[0]) ?? filters.tags[0] :
        filters.tags.length ? filters.tags.length + ' tags' : '',
      filters.priority === noPriority ? 'No priority' : filters.priority
    ].filter(Boolean);
    const filtering = Boolean(criteria.length || folderContext?.());
    active.textContent = filtering ? split ? '· Active' : '(' + criteria.join(' · ') + ')' : '';
    clear.disabled = !filtering;
    if (split) {
      clear.hidden = !filtering;
      form.hidden = !filtering;
      renderChips();
    }
  }

  function apply() {
    renderCriteria();
    status.textContent = '';
    onChange();
  }

  async function store(next, action, value) {
    try {
      if (account) views = await account.write(action, value);
      else {
        localStorage.setItem(storageKey, JSON.stringify(next));
        views = next;
      }
      return true;
    } catch (error) {
      status.textContent = account ? error.message : 'Could not update saved views on this device.';
      return false;
    }
  }

  function selectView(key) {
    savedView.value = key;
    const saved = key.startsWith('saved:') ? views[Number(key.slice(6))] : undefined;
    filters = saved ? { tags: [...saved.tags], priority: saved.priority, preset: saved.preset, pin: Boolean(saved.pin) } : { ...empty, preset: key };
    priority.value = filters.priority;
    renderTags();
    remove.hidden = !saved;
    apply();
    return saved?.folder;
  }
  savedView.addEventListener('change', () => selectView(savedView.value));
  function changeFilters() {
    savedView.value = '';
    remove.hidden = true;
    renderTags();
    apply();
  }
  tag.addEventListener('change', () => {
    if (!tag.value || filters.tags.length >= maxTags || filters.tags.includes(tag.value)) return;
    filters.tags = [...filters.tags, tag.value];
    changeFilters();
  });
  priority.addEventListener('change', () => {
    filters.priority = priority.value;
    changeFilters();
  });
  if (split) find('[data-filter-pin]').addEventListener('click', () => {
    filters.pin = !filters.pin;
    changeFilters();
  });
  function clearFilters() {
    filters = { ...empty };
    priority.value = '';
    changeFilters();
  }
  clear.addEventListener('click', () => {
    clearFolder?.();
    clearFilters();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (storing) return;
    const name = form.elements.viewName.value.trim();
    if (!name || clear.disabled) {
      status.textContent = 'Choose at least one filter and enter a view name.';
      return;
    }
    if (views.some(view => view.name.toLowerCase() === name.toLowerCase())) {
      status.textContent = 'A view with that name already exists.';
      return;
    }
    const { pin, ...criteria } = filters;
    const folder = folderContext?.();
    const saved = { name, ...criteria, ...(pin && { pin }), ...(folder && { folder }) };
    storing = true;
    const success = await store([...views, saved], 'POST', { view: saved });
    storing = false;
    if (!success) return;
    renderViews('saved:' + views.findIndex(view => view.name === name));
    form.reset();
    status.textContent = account ? 'View saved to your account.' : 'View saved on this device.';
    onChange();
  });
  remove.addEventListener('click', async () => {
    if (storing || !savedView.value.startsWith('saved:')) return;
    const index = Number(savedView.value.slice(6));
    storing = true;
    const success = await store(views.filter((_, position) => position !== index), 'DELETE', { name: views[index].name });
    storing = false;
    if (!success) return;
    renderViews();
    status.textContent = 'Saved view removed.';
    onChange();
  });
  renderViews();
  renderTags();
  if (split) { clear.hidden = form.hidden = true; renderChips(); }

  return {
    viewOptions,
    updateContext: renderCriteria,
    clear: clearFilters,
    selectView,
    updateViews(next) {
      if (!account || storing || JSON.stringify(views) === JSON.stringify(next)) return;
      const previous = savedView.value;
      const name = previous.startsWith('saved:') ? views[Number(previous.slice(6))]?.name : undefined;
      views = next;
      const index = name ? views.findIndex(view => view.name === name) : -1;
      renderViews(name ? index < 0 ? '' : 'saved:' + index : previous);
      onChange();
    },
    get selectedView() { return savedView.value; },
    get preset() { return filters.preset; },
    get active() { return Boolean(filters.pin || filters.tags.length || filters.priority || filters.preset); },
    matches(fields) {
      if (filters.pin && !fields?.pinned) return false;
      if (!filters.tags.every(key => fields?.tags?.some(value => tagKey(value) === key))) return false;
      if (filters.priority === noPriority) {
        if (!fields || fields.priority) return false;
      } else if (filters.priority && fields?.priority !== filters.priority) return false;
      if (filters.preset === 'awaiting') return /^awaiting[\s_-]+reply$/i.test(String(fields?.status ?? '').trim());
      if (filters.preset === 'quotes') return Boolean(fields?.currency || Number.isFinite(fields?.price));
      return true;
    },
    updateTags(properties) {
      const next = new Map();
      for (const fields of properties) {
        for (const value of fields.tags ?? []) {
          const key = tagKey(value);
          if (!next.has(key)) next.set(key, value);
        }
      }
      if (next.size === knownTags.size && [...next].every(([key, value]) => knownTags.get(key) === value)) return;
      knownTags = next;
      renderTags();
      renderChips();
    }
  };
}
