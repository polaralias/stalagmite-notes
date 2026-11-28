import { createNoteEditor } from '../../src/note-editor.js';
import { noteProperties, priorities, propertyFields } from '../../src/note-properties.js';
import { folders as sampleFolders, records as sampleRecords, views as sampleViews } from './fixtures.js';
import { editNoteFrontmatter, readNoteIdentity } from '../../src/split-note-frontmatter.js';
import { pinIcon } from '../../src/split-icons.js';

const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const id = () => crypto.randomUUID();
const dataKey = 'notes-split-workspace-v3';
const themeKey = 'notes-split-theme';
const names = { note: ['Note', 'Notes'], data: ['Data entry', 'Data'], source: ['Source', 'Sources'] };
const format = (value, options) => new Intl.DateTimeFormat('en-GB', options).format(value);
const day = value => format(value, { day: 'numeric', month: 'short', year: 'numeric' });
const month = value => {
  const date = new Date(value);
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
};
const week = value => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return date.getTime();
};
const priorityName = number => priorities[number - 1] || '';
const priorityNumber = value => priorities.indexOf(value) + 1;

function readLocal(key) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

const saved = readLocal(dataKey);
let workspace;
try { workspace = saved && JSON.parse(saved); }
catch { announce('The saved workspace could not be read. Export any changes you make here.'); }
const canSave = !saved || Boolean(workspace);
const folders = workspace?.folders ?? structuredClone(sampleFolders);
const views = workspace?.views ?? structuredClone(sampleViews);
const records = workspace?.records ?? sampleRecords.map(({ pri, tags, description, ...record }) => record.t === 'note'
  ? { ...record, md: editNoteFrontmatter(record.md, record.ti, { description, priority: priorityName(pri), tags: tags.join(', ') }) }
  : record);
let migrated = false;
for (const record of records.filter(item => item.t === 'note')) {
  try {
    const markdown = editNoteFrontmatter(record.md, record.ti);
    const title = readNoteIdentity(markdown).title;
    if (markdown !== record.md || title !== record.ti) {
      record.md = markdown;
      record.ti = title;
      migrated = true;
    }
  } catch { /* Keep incomplete Markdown drafts available for repair. */ }
}
const state = {
  tab: 'note', selected: 'n1', view: 'all', folder: null, pin: false, tags: [], priority: null, filtersOpen: false,
  ranges: { data: null, source: null }, search: '', sort: 'recent', mode: 'rich'
};
const find = recordId => records.find(record => record.id === recordId);
const current = () => find(state.selected);
const titleOf = record => record?.ti || 'Untitled';
const children = parent => folders.filter(folder => folder.p === parent);
const descendants = parent => [parent, ...children(parent).flatMap(folder => descendants(folder.id))];
const folderPath = folderId => {
  const folder = folders.find(candidate => candidate.id === folderId);
  return folder ? [...folderPath(folder.p), folder.n] : [];
};
const folderOptions = selected => folders.map(folder => `<option value="${escape(folder.id)}" ${folder.id === selected ? 'selected' : ''}>
  ${escape(folderPath(folder.id).join(' / '))}</option>`).join('');
const status = $('#st');
const rich = $('#rich');
const markdown = $('#md');
const editorPane = $('#ed');
const library = $('#lib');
const librarySheet = $('#library-sheet');
const dialog = $('#details');
const { editor, load, serialize } = createNoteEditor(rich, () => changeMarkdown(serialize()), ({ editor: active }) => {
  const marks = { bold: 'bold', italic: 'italic', ul: 'bulletList', task: 'taskList', bq: 'blockquote', code: 'code' };
  for (const [command, mark] of Object.entries(marks)) {
    $(`[data-c="${command}"]`).setAttribute('aria-pressed', String(active.isActive(mark)));
  }
  for (const level of [1, 2]) {
    $(`[data-c="h${level}"]`).setAttribute('aria-pressed', String(active.isActive('heading', { level })));
  }
});
let autosave;
let pending = migrated && Boolean(workspace);
const previousBodies = new Map();

function announce(text) {
  const alert = $('#alert');
  alert.textContent = text;
  alert.hidden = !text;
}

function persist() {
  clearTimeout(autosave);
  if (!pending) return;
  for (const [record, before] of previousBodies) {
    if (record.md !== before.md) record.history = [before, ...(record.history ?? [])].slice(0, 12);
  }
  previousBodies.clear();
  try {
    if (!canSave) throw new Error();
    localStorage.setItem(dataKey, JSON.stringify({ folders, records, views }));
    status.textContent = 'Saved on this device';
    pending = false;
  } catch {
    status.textContent = 'Could not save on this device';
    announce('Your changes are still open. Download the Markdown before closing this page.');
  }
}

function changed(record) {
  if (record?.t === 'note') record.u = Date.now();
  pending = true;
  status.textContent = 'Saving locally…';
  clearTimeout(autosave);
  autosave = setTimeout(() => { persist(); renderList(); }, 500);
}

function changeMarkdown(value) {
  const record = current();
  if (!record || record.t === 'source' || record.md === value) return;
  if (!previousBodies.has(record)) previousBodies.set(record, { md: record.md, at: Date.now() });
  record.md = value;
  if (record.t === 'note') {
    const title = readNoteIdentity(value).title?.trim();
    if (title) {
      record.ti = title;
      if (document.activeElement !== $('#ti')) $('#ti').value = title;
    }
  }
  changed(record);
  renderWordCount();
  renderOutline();
}

function matchesView(record, view) {
  if (record.t !== 'note' || (view.pin && !record.pin)) return false;
  if (view.folder && !descendants(view.folder).includes(record.f)) return false;
  if (view.pri == null && !view.tags?.length) return true;
  const props = noteProperties(record.md);
  return (view.pri == null || priorityNumber(props.priority) === view.pri) &&
    (view.tags ?? []).every(tag => props.tags?.includes(tag));
}

function rangeMatches(record, range) {
  return !range || ((!range.y || month(record.d).startsWith(range.y)) &&
    (!range.m || month(record.d) === range.m) && (!range.w || week(record.d) === range.w));
}

function visibleRecords() {
  const query = state.search.trim().toLowerCase();
  const filtered = records.filter(record => record.t === state.tab && (state.tab === 'note'
    ? matchesView(record, { pin: state.pin, folder: state.folder, tags: state.tags, pri: state.priority })
    : rangeMatches(record, state.ranges[state.tab])) && (!query ||
      [record.ti, record.md, folderPath(record.f).join('/'), find(record.from)?.ti]
        .some(value => String(value ?? '').toLowerCase().includes(query))));
  const stamp = record => record.t === 'note' ? record.u : record.d;
  return filtered.sort((a, b) => state.sort === 'title' ? titleOf(a).localeCompare(titleOf(b))
    : (stamp(a) - stamp(b)) * (state.sort === 'old' ? 1 : -1) || titleOf(a).localeCompare(titleOf(b)));
}

function row(action, value, label, count, active, extra = '') {
  return `<button class="row${active ? ' on' : ''}" data-a="${action}" data-id="${escape(value)}"
    ${active ? 'aria-current="true"' : ''} ${extra}><span>${label}</span><small>${count}</small></button>`;
}

function renderFolderTree(parent, depth = 0) {
  return children(parent).map(folder => {
    const hasChildren = children(folder.id).length > 0;
    return `<div class="fr" style="--depth:${Math.min(depth, 6)}">
      ${hasChildren ? `<button class="cr" data-a="fold" data-id="${escape(folder.id)}" aria-expanded="${!folder.c}"
        aria-label="${escape((folder.c ? 'Expand ' : 'Collapse ') + folder.n)}">${folder.c ? '▸' : '▾'}</button>` : '<span class="cr"></span>'}
      ${row('folder', folder.id, escape(folder.n), records.filter(record => matchesView(record, { folder: folder.id })).length,
        state.folder === folder.id)} </div>${folder.c ? '' : renderFolderTree(folder.id, depth + 1)}`;
  }).join('');
}

function renderRange() {
  const range = state.ranges[state.tab];
  const dates = records.filter(record => record.t === state.tab).map(record => record.d);
  const ranges = [{ label: 'View all' }];
  const years = [...new Set(dates.map(date => month(date).slice(0, 4)))].sort().reverse();
  for (const y of years) {
    ranges.push({ y, label: y });
    if (range?.y !== y) continue;
    for (const m of [...new Set(dates.map(month).filter(value => value.startsWith(y)))].sort().reverse()) {
      ranges.push({ y, m, label: format(new Date(m + '-01T10:00:00'), { month: 'long' }) });
      if (range.m !== m) continue;
      const weeks = [...new Set(dates.filter(date => month(date) === m).map(week))].sort((a, b) => b - a);
      for (const w of weeks) ranges.push({ y, m, w, label: 'Week of ' + format(w, { day: 'numeric', month: 'short' }) });
    }
  }
  return ranges.map(entry => row('range', '', entry.label, dates.filter(d => rangeMatches({ d }, entry)).length,
    range?.y === entry.y && range?.m === entry.m && range?.w === entry.w,
    `data-y="${entry.y ?? ''}" data-month="${entry.m ?? ''}" data-week="${entry.w ?? ''}"`)).join('');
}

function chip(action, value, name, selected) {
  return `<button class="b chip${selected ? ' on' : ''}" data-a="${action}" data-id="${escape(value)}"
    ${selected == null ? '' : `aria-pressed="${selected}"`}>${name}</button>`;
}

function renderNavigation() {
  $('#tabs').innerHTML = Object.entries(names).map(([kind, [, label]]) => `<button class="b${kind === state.tab ? ' on' : ''}"
    data-a="tab" data-id="${kind}" aria-pressed="${kind === state.tab}">${label} <small>${records.filter(record => record.t === kind).length}</small></button>`).join('');
  $('#search').placeholder = 'Search ' + names[state.tab][1].toLowerCase();
  const create = { note: '+ New note', data: '+ New data entry', source: '+ Add source' };
  const top = `<div class="sec"><button class="b nw" data-a="new">${create[state.tab]}</button></div>`;
  if (state.tab !== 'note') {
    $('#nav').innerHTML = top + `<section class="sec"><h4>Date range</h4><div class="ranges">${renderRange()}</div></section>`;
    return;
  }
  const availableTags = [...new Set(records.filter(record => record.t === 'note')
    .flatMap(record => noteProperties(record.md).tags ?? [])), ...state.tags];
  const tags = [...new Set(availableTags)].sort();
  const filtering = Boolean(state.folder || state.pin || state.tags.length || state.priority != null);
  const allViews = [{ id: 'all', n: 'All notes' }, ...views];
  $('#nav').innerHTML = top + `<section class="sec library-section saved-views" aria-labelledby="saved-heading"><h4 id="saved-heading">Saved views</h4>${allViews.map(view =>
    row('view', view.id, escape(view.n), records.filter(record => matchesView(record, view)).length,
      view.id === state.view && (view.id !== 'all' || !filtering))).join('')}</section>
    <details class="sec library-section filters" ${state.filtersOpen ? 'open' : ''}><summary>Filters${filtering ? ' · Active' : ''}</summary>
      <div class="filter-fields">
      <div class="filter-group">
        <div class="ch">${chip('filter-pin', '', pinIcon(state.pin) + 'Pinned only', state.pin)}</div>
      </div>
      <div class="filter-group">
        <h4>Priority</h4>
        <div class="ch">${[0, 1, 2, 3].map(index => chip('filter-priority', index, index ? 'P' + index : 'No priority', state.priority === index)).join('')}</div>
      </div>
      ${tags.length ? `<div class="filter-group"><h4>Tags</h4>
        <div class="ch">${tags.map(tag => chip('tag', tag, '#' + escape(tag), state.tags.includes(tag))).join('')}</div>
      </div>` : ''}
      ${filtering ? '<div class="ch"><button class="b" data-a="clear">Clear filters</button><button class="b" data-a="save-view">Save view</button></div>' : ''}
      </div>
    </details>
    <section class="sec library-section folders" aria-labelledby="folders-heading"><h4 id="folders-heading">Folders</h4>${renderFolderTree(null)}
      <button class="b add-folder" data-a="new-folder">+ New folder</button></section>`;
}

function renderList() {
  const list = visibleRecords();
  const countLabel = names[state.tab][list.length === 1 ? 0 : 1].toLowerCase();
  $('#count').textContent = list.length + ' ' + (state.tab === 'data' && list.length !== 1 ? 'entries' : countLabel);
  let previousMonth;
  $('#items').innerHTML = list.map(record => {
    let group = '';
    if (state.tab !== 'note' && !state.ranges[state.tab]?.m && state.sort !== 'title' && month(record.d) !== previousMonth) {
      previousMonth = month(record.d);
      group = `<h4 class="gh">${format(record.d, { month: 'long', year: 'numeric' })}</h4>`;
    }
    const props = record.t === 'note' ? noteProperties(record.md) : {};
    const priority = priorityNumber(props.priority);
    const details = record.t === 'note' ? [
      priority ? `<span class="pr p${priority}">P${priority}</span>` : '',
      ...(props.tags ?? []).map(tag => '#' + escape(tag)), escape(folderPath(record.f).at(-1)), day(record.u)
    ] : [record.t === 'source' ? escape(record.k.toUpperCase()) : record.from ? escape(titleOf(find(record.from))) : 'Manual', day(record.d)];
    const selected = record.id === state.selected;
    return group + `<button class="row it${selected ? ' on' : ''}" data-a="open" data-id="${escape(record.id)}"
      ${selected ? 'aria-current="true"' : ''}><span class="t">${record.pin ? pinIcon(true) + '<span class="sr">Pinned: </span>' : ''}
      ${escape(titleOf(record))}</span><small>${details.filter(Boolean).join(' · ')}</small></button>`;
  }).join('') || '<div class="empty">No matching records. Try another search or view.</div>';
}

function renderLibrary() {
  const focused = library.contains(document.activeElement) ? document.activeElement : null;
  const navTop = $('#nav').scrollTop;
  renderNavigation();
  renderList();
  $('#nav').scrollTop = navTop;
  if (!focused?.dataset.a || focused.isConnected) return;
  const replacement = [...library.querySelectorAll('button[data-a]')].find(button =>
    Object.entries(focused.dataset).every(([key, value]) => button.dataset[key] === value));
  replacement?.focus({ preventScroll: true });
}

function renderProperties() {
  const record = current();
  if (!record) return;
  const meta = $('#mr');
  const linked = $('#links');
  const summary = $('#metadata-summary');
  if (record.t === 'note') {
    const fields = noteProperties(record.md);
    const description = readNoteIdentity(record.md).description;
    const count = fields.tags?.length ?? 0;
    const priority = priorityNumber(fields.priority);
    summary.textContent = [priority ? 'P' + priority : 'No priority',
      record.pin ? 'Pinned' : '', count ? count + (count === 1 ? ' tag' : ' tags') : ''].filter(Boolean).join(' · ');
    meta.innerHTML = `<div class="property"><span class="lb">Priority</span>${[0, 1, 2, 3]
      .map(index => chip('set-priority', index, index ? 'P' + index : 'None', priorityNumber(fields.priority) === index)).join('')}</div>
      <div class="property"><label class="lb" for="fo">Folder</label><select id="fo">${folderOptions(record.f)}</select></div>
      ${chip('pin', '', pinIcon(record.pin) + (record.pin ? 'Pinned' : 'Pin'), Boolean(record.pin))}
      <div class="property tags"><span class="lb">Tags</span>${(fields.tags ?? [])
        .map(tag => `<button class="b chip on" data-a="remove-tag" data-id="${escape(tag)}" aria-label="Remove tag ${escape(tag)}">#${escape(tag)} ×</button>`).join('')}
        <form id="tag-form"><input id="tg" aria-label="Add tag" placeholder="Add a tag"><button class="b chip">Add</button></form></div>
      ${description ? `<p class="note-description">${escape(description)}</p>` : ''}`;
  } else if (record.t === 'data') {
    summary.textContent = day(record.d);
    meta.innerHTML = chip('convert', '', 'File as note', null) + `<span class="lb">${day(record.d)}</span>`;
  } else {
    summary.textContent = record.k.toUpperCase();
    meta.innerHTML = `<span class="pr">${escape(record.k.toUpperCase())}</span><span class="lb">${day(record.d)}</span>
      ${record.hasFile ? chip('download-source', '', 'Download original', null) : ''}
      ${chip('convert', '', 'Stage as Data', null)}`;
  }
  const parent = find(record.from);
  const dependants = records.filter(item => item.from === record.id);
  const links = [...(parent ? [parent] : []), ...dependants];
  linked.hidden = !links.length;
  linked.innerHTML = '<span class="lb">Linked records</span>' + links.map(item =>
    chip('linked', item.id, escape(names[item.t][0] + ' · ' + titleOf(item)), null)).join('');
  $('#path').textContent = [names[record.t][0], ...folderPath(record.f)].join(' / ');
}

function renderWordCount() {
  const body = current()?.md.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '') ?? '';
  const count = body.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  $('#wc').textContent = count + (count === 1 ? ' word' : ' words');
}

function renderOutline() {
  const headings = state.mode === 'rich' ? [...rich.querySelectorAll('h1,h2,h3,h4,h5,h6')] : [];
  const outline = $('#outline');
  outline.hidden = !headings.length;
  $('#headings').replaceChildren(...headings.map(heading => {
    const button = document.createElement('button');
    button.className = 'b';
    button.textContent = heading.textContent;
    button.addEventListener('click', () => {
      outline.open = false;
      heading.scrollIntoView({ block: 'start' });
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    });
    return button;
  }));
}

function showPane(pane, focus = false) {
  $('#app').dataset.m = pane;
  if (focus && matchMedia('(max-width: 820px)').matches) {
    const target = pane === 'ed' ? $('#library-back') : $('#items .it.on') ?? $('#tabs button');
    target?.focus({ preventScroll: true });
  }
}

function returnLibrary() {
  if (library.parentElement === librarySheet) $('#app').prepend(library);
  $('#library-open').setAttribute('aria-expanded', 'false');
}

function closeLibrarySheet() {
  if (librarySheet.open) librarySheet.close();
  returnLibrary();
}

function switchMode(mode, resetUndo = false) {
  const record = current();
  if (!record) return;
  state.mode = editorPane.dataset.mode = mode;
  if (mode === 'rich') load(record.md, { resetUndo });
  else markdown.value = record.md;
  document.querySelectorAll('.ft [data-mode]').forEach(button => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  });
  renderOutline();
}

function openRecord(record, show = true, mode = record?.t === 'data' ? 'md' : 'rich') {
  persist();
  state.selected = record?.id;
  $('#blank').hidden = Boolean(record);
  $('#record').hidden = !record;
  if (!record) {
    editorPane.setAttribute('aria-label', 'Reading pane');
    return;
  }
  editorPane.dataset.t = record.t;
  editorPane.setAttribute('aria-label', names[record.t][0]);
  $('#item-kind').textContent = names[record.t][0];
  $('#metadata').open = record.t !== 'note' || !compact.matches;
  $('#ti').value = record.ti;
  $('#ti').readOnly = markdown.readOnly = record.t === 'source';
  editor.setEditable(record.t !== 'source', false);
  $('#actions').open = false;
  $('#actions').hidden = record.t === 'source';
  $('[data-action=properties]').hidden = record.t !== 'note';
  status.textContent = record.t === 'source' ? 'Read-only original' : pending ? 'Local save unavailable' : 'On this device';
  switchMode(mode, true);
  renderProperties();
  renderWordCount();
  $('.sc').scrollTop = 0;
  if (show) {
    closeLibrarySheet();
    showPane('ed', true);
  }
}

function closeRecord() {
  const selected = state.selected;
  openRecord(undefined);
  closeLibrarySheet();
  showPane('lib');
  renderList();
  const row = [...$('#items').children].find(item => item.dataset.id === selected);
  (row ?? $('#tabs button'))?.focus({ preventScroll: true });
}

function navigateTo(record, mode) {
  if (!record) return;
  state.tab = record.t;
  state.search = $('#search').value = '';
  state.ranges[record.t] = null;
  Object.assign(state, { view: 'all', folder: null, pin: false, tags: [], priority: null });
  openRecord(record, true, mode);
  renderLibrary();
}

function createRecord(kind, fields = {}) {
  const timestamp = Date.now();
  const record = { id: id(), t: kind, ti: '', md: '', ...(kind === 'note'
    ? { u: timestamp, f: state.folder ?? folders[0]?.id } : { d: timestamp }), ...fields };
  if (kind === 'note') {
    try {
      record.md = editNoteFrontmatter(record.md, record.ti);
      record.ti = readNoteIdentity(record.md).title;
    } catch { /* Preserve staged Data with malformed frontmatter in Markdown mode. */ }
  }
  records.push(record);
  changed(record);
  navigateTo(record);
  if (kind !== 'source') {
    $('#ti').focus();
    $('#ti').select();
  }
}

function formDialog(title, markup, submit) {
  $('#details-title').textContent = title;
  $('#details-content').innerHTML = '<form id="details-form">' + markup +
    '<p id="form-error" role="alert"></p><button class="b primary" type="submit">Save</button></form>';
  $('#details-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      submit(new FormData(event.currentTarget));
      dialog.close();
    } catch (error) { $('#form-error').textContent = error.message; }
  });
  dialog.showModal();
}

function editFields(fields) {
  changeMarkdown(editNoteFrontmatter(current().md, current().ti, fields));
  switchMode(state.mode);
  renderProperties();
  renderLibrary();
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function fileStorage(operation, fileId, blob) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('notes-split-originals', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('files', operation === 'put' ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('files');
      const result = operation === 'put' ? store.put(blob, fileId) : store.get(fileId);
      transaction.oncomplete = () => { db.close(); resolve(result.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}

function changeFilter(apply) {
  state.view = 'all';
  apply();
  renderLibrary();
}

library.addEventListener('toggle', event => {
  if (event.target.matches('.filters') && event.target.isConnected) state.filtersOpen = event.target.open;
}, true);

library.addEventListener('click', event => {
  const button = event.target.closest('button[data-a]');
  if (!button) return;
  const { a, id: value } = button.dataset;
  state.filtersOpen = library.querySelector('.filters')?.open ?? state.filtersOpen;
  switch (a) {
    case 'new':
      if (state.tab === 'source') $('#upload').click();
      else createRecord(state.tab);
      return;
    case 'open':
      if (!compact.matches && state.selected === value) closeRecord();
      else { openRecord(find(value)); renderList(); }
      return;
    case 'tab': {
      state.tab = value;
      state.search = $('#search').value = '';
      if (!compact.matches && current() && current().t !== value) openRecord(visibleRecords()[0], false);
      renderLibrary();
      return;
    }
    case 'view': {
      const view = views.find(item => item.id === value);
      Object.assign(state, { view: value, folder: view?.folder ?? null, pin: Boolean(view?.pin),
        tags: [...(view?.tags ?? [])], priority: view?.pri ?? null });
      break;
    }
    case 'folder': changeFilter(() => { state.folder = state.folder === value ? null : value; }); return;
    case 'fold': {
      const folder = folders.find(item => item.id === value);
      folder.c = !folder.c;
      changed();
      break;
    }
    case 'range':
      state.ranges[state.tab] = button.dataset.y ? { y: button.dataset.y,
        m: button.dataset.month || undefined, w: Number(button.dataset.week) || undefined } : null;
      break;
    case 'tag': changeFilter(() => {
      state.tags = state.tags.includes(value) ? state.tags.filter(tag => tag !== value) : [...state.tags, value];
    }); return;
    case 'filter-pin': changeFilter(() => { state.pin = !state.pin; }); return;
    case 'filter-priority': changeFilter(() => { state.priority = state.priority === +value ? null : +value; }); return;
    case 'clear': changeFilter(() => Object.assign(state, { folder: null, pin: false, tags: [], priority: null })); return;
    case 'new-folder':
      formDialog('New folder', `<label>Folder name<input name="name" required maxlength="100"></label>
        <label for="parent-folder">Parent folder</label>
        <select id="parent-folder" name="parent"><option value="">Library root</option>${folderOptions(state.folder)}</select>`, data => {
        const name = data.get('name').trim();
        const parent = data.get('parent') || null;
        if (parent && !folders.some(folder => folder.id === parent)) throw new Error('Choose an existing parent folder.');
        if (!name || /[\\/]/.test(name) || children(parent).some(folder => folder.n.toLowerCase() === name.toLowerCase())) {
          throw new Error('Enter a unique folder name without slashes.');
        }
        const created = { id: id(), n: name, p: parent };
        folders.push(created);
        for (let ancestor = parent; ancestor;) {
          const folder = folders.find(candidate => candidate.id === ancestor);
          folder.c = false;
          ancestor = folder.p;
        }
        changed(); renderLibrary(); renderProperties();
        dialog.addEventListener('close', () => {
          library.querySelector(`[data-a="folder"][data-id="${created.id}"]`)?.focus();
        }, { once: true });
      });
      return;
    case 'save-view':
      formDialog('Save view', '<label>View name<input name="name" required maxlength="100"></label>', data => {
        const name = data.get('name').trim();
        if (!name) throw new Error('Enter a view name.');
        const view = { id: id(), n: name, folder: state.folder, pin: state.pin, tags: [...state.tags], pri: state.priority };
        views.push(view);
        state.view = view.id;
        changed(); renderLibrary();
      });
      return;
  }
  renderLibrary();
});

editorPane.addEventListener('click', async event => {
  const button = event.target.closest('button[data-a]');
  const record = current();
  if (!button || !record) return;
  const { a, id: value } = button.dataset;
  try {
    if (a === 'pin') { record.pin = !record.pin; changed(record); renderProperties(); renderLibrary(); $('[data-a=pin]').focus(); }
    if (a === 'set-priority') { editFields({ priority: priorityName(+value) }); $('button[data-a=set-priority][aria-pressed=true]').focus(); }
    if (a === 'remove-tag') { editFields({ tags: (noteProperties(record.md).tags ?? []).filter(tag => tag !== value).join(', ') }); $('#tg').focus(); }
    if (a === 'linked') navigateTo(find(value), 'rich');
    if (a === 'download-source') {
      const blob = await fileStorage('get', record.id);
      if (!blob) throw new Error('This original is unavailable on this device.');
      download(blob, record.ti);
    }
    if (a === 'convert') {
      if (record.t === 'data') createRecord('note', { ti: record.ti, md: record.md, from: record.id });
      else {
        const existing = records.find(item => item.t === 'data' && item.from === record.id);
        if (existing) { navigateTo(existing); return; }
        const blob = record.hasFile && await fileStorage('get', record.id);
        const readable = blob && (/\.(md|txt|csv|json|log)$/i.test(record.ti) || /^text\/plain/.test(blob.type));
        const md = readable ? await blob.text() : '';
        createRecord('data', { ti: record.ti.replace(/\.[^.]+$/, ''), from: record.id, md });
        if (!readable) announce('Data entry created. Add the Markdown from the linked original.');
      }
    }
  } catch (error) { announce(error.message); }
});

$('#mr').addEventListener('submit', event => {
  if (event.target.id !== 'tag-form') return;
  event.preventDefault();
  const tag = $('#tg').value.trim().toLowerCase().replace(/^#/, '').replace(/[\s,]+/g, '-');
  if (!tag) return;
  try {
    const tags = new Set(noteProperties(current().md).tags ?? []);
    tags.add(tag);
    editFields({ tags: [...tags].join(', ') });
    $('#tg').focus();
  } catch (error) { announce(error.message); }
});

$('#mr').addEventListener('change', event => {
  if (event.target.id !== 'fo') return;
  current().f = event.target.value;
  changed(current());
  renderProperties();
  renderLibrary();
  $('#fo').focus();
});

$('#upload').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const fileId = id();
    await fileStorage('put', fileId, file);
    const k = file.name.includes('.') ? file.name.split('.').at(-1).slice(0, 12) : 'file';
    createRecord('source', { id: fileId, ti: file.name, k, hasFile: true,
      md: 'Original file saved on this device. Download it to open it.' });
  } catch { announce('The original could not be stored on this device.'); }
});

$('#actions').addEventListener('click', event => {
  const action = event.target.closest('button')?.dataset.action;
  if (!action) return;
  $('#actions').open = false;
  const record = current();
  if (action === 'export') download(new Blob([record.md], { type: 'text/markdown;charset=utf-8' }),
    titleOf(record).replace(/[\\/:*?"<>|]/g, '_').replace(/\.md$/i, '') + '.md');
  if (action === 'properties') {
    const values = noteProperties(record.md);
    const { description } = readNoteIdentity(record.md);
    const fields = propertyFields.filter(([key]) => key !== 'priority' && key !== 'tags');
    formDialog('Note properties', `<label>Name<input name="title" required value="${escape(record.ti)}"></label>
      <label>Description<textarea name="description" rows="3">${escape(description)}</textarea></label>` + fields.map(([key, label, type]) =>
      `<label>${label}<input name="${key}" type="${type}" ${type === 'number' ? 'step="any"' : ''}
        value="${escape(values[key])}"></label>`).join(''), data => editFields(Object.fromEntries(data)));
  }
  if (action === 'history') {
    persist();
    const history = record.history ?? [];
    $('#details-title').textContent = 'Local history';
    $('#details-content').innerHTML = history.length ? `<label for="versions">Version</label><select id="versions">${history.map((version, index) =>
      `<option value="${index}">${day(version.at)} · ${format(version.at, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</option>`).join('')}
      </select><pre id="version-body"></pre><button id="restore-version" class="b primary">Restore as new edit</button>`
      : '<p>No earlier versions yet. A version is kept when Markdown changes.</p>';
    if (history.length) {
      const showVersion = () => { $('#version-body').textContent = history[$('#versions').value].md; };
      $('#versions').addEventListener('change', showVersion);
      $('#restore-version').addEventListener('click', () => {
        let value = history[$('#versions').value].md;
        if (record.t === 'note') {
          try { value = editNoteFrontmatter(value, record.ti); } catch { /* Restore the draft as it was. */ }
        }
        changeMarkdown(value); switchMode(state.mode); renderProperties(); dialog.close();
      });
      showVersion();
    }
    dialog.showModal();
  }
});

const commands = {
  bold: chain => chain.toggleBold(), italic: chain => chain.toggleItalic(),
  h1: chain => chain.toggleHeading({ level: 1 }), h2: chain => chain.toggleHeading({ level: 2 }),
  ul: chain => chain.toggleBulletList(), task: chain => chain.toggleTaskList(),
  bq: chain => chain.toggleBlockquote(), code: chain => chain.toggleCode(),
  table: chain => chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }),
  undo: chain => chain.undo(), redo: chain => chain.redo()
};
$('#tb').addEventListener('pointerdown', event => { if (event.target.closest('button')) event.preventDefault(); });
$('#tb').addEventListener('click', event => {
  const command = commands[event.target.closest('button')?.dataset.c];
  if (command) command(editor.chain().focus()).run();
});
$('.ft').addEventListener('click', event => {
  const mode = event.target.closest('button')?.dataset.mode;
  if (mode && mode !== state.mode) switchMode(mode);
});
$('#library-back').addEventListener('click', () => {
  persist();
  showPane('lib', true);
});
$('#close-item').addEventListener('click', closeRecord);
$('#library-open').addEventListener('click', () => {
  if (librarySheet.open) return;
  librarySheet.append(library);
  librarySheet.showModal();
  $('#library-open').setAttribute('aria-expanded', 'true');
  $('#library-sheet-title').focus();
});
librarySheet.addEventListener('close', () => { if (!librarySheet.open) returnLibrary(); });
librarySheet.addEventListener('click', event => {
  if (event.target !== librarySheet) return;
  const bounds = librarySheet.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) closeLibrarySheet();
});
$('#close-details').addEventListener('click', () => dialog.close());
$('#search').addEventListener('input', event => { state.search = event.target.value; renderList(); });
$('#sort').addEventListener('change', event => { state.sort = event.target.value; renderList(); });
$('#ti').addEventListener('input', event => {
  const record = current();
  if (record.t !== 'note') {
    record.ti = event.target.value;
    changed(record);
    return;
  }
  try {
    changeMarkdown(editNoteFrontmatter(record.md, record.ti, { title: event.target.value }));
    switchMode(state.mode);
  } catch (error) { announce(error.message); }
});
$('#ti').addEventListener('blur', () => {
  if (current()?.t === 'note') $('#ti').value = current().ti;
});
markdown.addEventListener('input', event => changeMarkdown(event.target.value));
markdown.addEventListener('change', renderProperties);
window.addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const compact = matchMedia('(max-width: 820px)');
compact.addEventListener('change', () => {
  if (!compact.matches) closeLibrarySheet();
  $('#metadata').open = current()?.t !== 'note' || !compact.matches;
});
const theme = $('#theme');
const storedTheme = readLocal(themeKey);
theme.value = ['light', 'dark', 'system'].includes(storedTheme) ? storedTheme : 'system';
function setTheme() {
  document.documentElement.dataset.theme = theme.value === 'system' ? (systemTheme.matches ? 'dark' : 'light') : theme.value;
}
theme.addEventListener('change', () => {
  try { localStorage.setItem(themeKey, theme.value); } catch { /* The choice still applies in this tab. */ }
  setTheme();
});
systemTheme.addEventListener('change', setTheme);
setTheme();
openRecord(compact.matches ? undefined : current() ?? records[0], false);
showPane('lib');
renderLibrary();
