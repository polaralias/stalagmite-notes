import '@polaralias/workspace-ui/desktop.css';
import '@polaralias/workspace-ui/phone.css';
import './icons.css';
import { decodeChange, getAllChanges } from '@automerge/automerge';
import { encodeHeads } from '@automerge/automerge-repo';
import { createNoteEditor } from './note-editor.js';
import { mergeMarkdownEdit } from './markdown-edit.js';
import { editProperties, noteProperties, priorities, propertyFields } from './note-properties.js';
import { mountNoteFilters } from './note-filters.js';
import { accountFetch, accountKeyFor, setAccount } from './hosted-client.js';
import { mountHostedControls } from './hosted-controls.js';
import './library.css';
import { mountLibraryPrototypes } from './library-prototypes.js';
import { mountSplitLibrary } from './split-library.js';
import { pinIcon } from './split-icons.js';
import { editNoteFrontmatter, readNoteIdentity } from './split-note-frontmatter.js';
import { rankSearch, searchDocument } from './bm25.js';
import { mountNoteActions } from './note-actions.js';
import { openIncomingShare } from './incoming-share.js';

const newDraftKey = 'workspace-new-note';
const themeKey = 'workspace-theme';
const themes = ['studio', 'current', 'signal'];
const labels = { all: 'Notes', root: 'Notes root', knowledge: 'Notes', input: 'Data', raw: 'Source' };

function readDraft(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return undefined; }
}
const symbols = {
  layers: '<i class="ph ph-stack" aria-hidden="true"></i>',
  inbox: '<i class="ph ph-tray" aria-hidden="true"></i>',
  files: '<i class="ph ph-paperclip" aria-hidden="true"></i>',
  folder: '<i class="ph ph-folder" aria-hidden="true"></i>',
  note: '<i class="ph ph-file-text" aria-hidden="true"></i>'
};

function labelNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const formatDate = value => value
  ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(value)) : '';

function excerpt(markdown = '') {
  return markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .split(/\r?\n/).filter(line => line.trim() && !/^(#|```|\||<!--)/.test(line.trim()))
    .join(' ').replace(/[*_`]/g, '').slice(0, 135);
}

export async function mountLibrary(container, { repo, settings, originalAdapter, route }) {
  const user = settings.user;
  const request = (path, options) => accountFetch(user, path, options);
  const draftKeyFor = key => accountKeyFor(key, user);
  const phone = matchMedia(route.get('prototype') || route.get('layout') === 'original' ? '(max-width: 700px)' : '(max-width: 820px)');
  function setPresentation() {
    document.documentElement.dataset.workspaceUi = container.querySelector('.split-shell') ? 'split' : container.querySelector('[data-prototype]')
      ? 'prototype' : phone.matches ? 'phone' : 'desktop';
  }
  function setTheme(theme) {
    const selected = themes.includes(theme) ? theme : 'studio';
    document.body.classList.remove(...themes);
    document.body.classList.add(selected);
    const reader = container.querySelector('.folio-reader');
    reader?.classList.remove('studio-main', 'current-main', 'signal-main');
    reader?.classList.add(selected + '-main');
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',
      { studio: '#eee9e1', current: '#10191d', signal: '#dfdfd8' }[selected]);
    return selected;
  }
  const theme = setTheme(localStorage.getItem(themeKey));
  document.body.dataset.shortlistView = 'reader';
  phone.addEventListener('change', setPresentation);
  setPresentation();
  container.id = 'screen';
  container.innerHTML = `
    <div class="folio desktop-shell">
      <header class="folio-mobilebar">
        <button class="icon-button" data-menu aria-label="Open folders"><i class="ph ph-list" aria-hidden="true"></i></button>
        <span>placeholder</span>
        <button class="icon-button" data-back aria-label="Back to notes" hidden><i class="ph ph-list-bullets" aria-hidden="true"></i></button>
        <button class="icon-button" data-mobile-new aria-label="New note"><i class="ph ph-plus" aria-hidden="true"></i></button>
      </header>
      <aside class="folio-sidebar workspace-rail">
        <div class="folio-brand rail-brand"><strong class="brand">placeholder</strong></div>
        <button class="primary capture" data-open-capture><i class="ph ph-plus" aria-hidden="true"></i> New note</button>
        <button class="quiet" type="button" data-account hidden>Account</button>
        <nav aria-label="Library">
          <div data-views></div>
          <div class="folder-heading">
            <h2>Folders</h2>
            <button type="button" data-new-folder aria-label="New folder" title="New folder" hidden>
              <i class="ph ph-plus" aria-hidden="true"></i>
            </button>
          </div>
          <div data-folders></div>
          <section aria-labelledby="saved-views-heading" hidden>
            <h2 id="saved-views-heading">Saved views</h2>
            <div data-saved-view-links></div>
          </section>
        </nav>
        <label class="appearance theme-picker">Appearance
          <select data-theme aria-label="Appearance"><option value="studio">Studio</option><option value="current">Current</option><option value="signal">Signal</option></select>
        </label>
      </aside>
      <main class="folio-content">
        <section class="folio-index" aria-label="Documents">
          <header class="index-top">
            <h2 data-index-title>Notes</h2>
            <div class="index-actions">
              <button type="button" data-delete-folder hidden>Delete empty folder</button>
              <button type="button" data-add-data hidden>Add data</button>
              <button type="button" data-upload-source hidden>Upload source</button>
            </div>
            <p role="status" data-index-status></p>
            <label class="search-field"><i class="ph ph-magnifying-glass" aria-hidden="true"></i>
              <input type="search" placeholder="Search notes" aria-label="Search notes">
            </label>
            <div data-note-filters hidden></div>
            <div class="index-controls">
              <span data-result-count></span>
              <select data-sort aria-label="Sort order"><option value="new">Newest first</option><option value="name">Title A-Z</option><option value="old">Oldest first</option></select>
            </div>
          </header>
          <ol data-document-list></ol>
        </section>
        <section class="folio-reader app-main studio-main" aria-label="Reader">
          <div class="reader-bar document-tools">
            <span class="path" data-location></span>
            <div class="reader-actions">
              <span data-connection>Online</span>
              <button type="button" data-focus aria-pressed="false" hidden>Focus mode</button>
              <button type="button" data-close-draft hidden>Close draft</button>
              <button type="button" data-history hidden>History</button>
              <button type="button" data-properties hidden>Properties</button>
              <button type="button" data-share hidden>Share</button>
              <button type="button" data-move hidden>Move</button>
              <button type="button" data-restore-file hidden>Restore file</button>
              <button type="button" data-file-input hidden>File as note</button>
              <button type="button" class="primary" data-edit-note hidden>Edit</button>
              <button type="button" class="quiet" data-mode aria-pressed="false" hidden>Markdown</button>
              <button type="button" class="primary" data-create hidden>Create note</button>
            </div>
            <span role="status" data-save-status></span>
          </div>
          <div class="reader-inner reading-grid" data-note-panel hidden>
            <aside class="outline" aria-label="On this page" data-outline hidden>
              <strong>On this page</strong>
              <div data-outline-items></div>
            </aside>
            <article class="article">
            <div class="studio-intro">
            <h1 data-title></h1>
            <div class="note-fields" data-capture-fields hidden>
              <label>Title<input name="title" maxlength="180"></label>
              <label>Destination<select name="kind"><option value="knowledge">Notes</option><option value="input">Data</option></select></label>
              <div class="draft-folder" data-folder-field>
                <label>Folder<select name="folder"></select></label>
                <button type="button" data-draft-folder hidden>New folder</button>
              </div>
            </div>
            <p class="document-date" data-date></p>
            <details class="reader-contents" data-phone-outline hidden>
              <summary>On this page</summary>
              <div data-phone-outline-items></div>
            </details>
            <a class="note-source-jump" href="#note-sources" hidden>Sources</a>
            </div>
            <div class="editor-toolbar" role="toolbar" aria-label="Markdown formatting" hidden>
              <button type="button" class="icon-button" data-format="bold" aria-label="Bold" title="Bold"><i class="ph ph-text-b" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="italic" aria-label="Italic" title="Italic"><i class="ph ph-text-italic" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="heading" aria-label="Heading" title="Heading"><i class="ph ph-text-h-two" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="list" aria-label="Bullet list" title="Bullet list"><i class="ph ph-list-bullets" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="task" aria-label="Checklist" title="Checklist"><i class="ph ph-check-square" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="undo" aria-label="Undo" title="Undo"><i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="redo" aria-label="Redo" title="Redo"><i class="ph ph-arrow-clockwise" aria-hidden="true"></i></button>
            </div>
            <div data-editor></div>
            <textarea data-markdown aria-label="Full Markdown source" spellcheck="false" hidden></textarea>
            <pre class="read-only" data-record-body hidden></pre>
            </article>
            <section class="folio-sources evidence" id="note-sources" data-sources hidden>
              <h2 data-source-heading>Sources</h2>
              <div data-related></div>
              <p data-raw-status role="status" hidden></p>
            </section>
          </div>
          <div class="folio-empty" data-empty><i class="ph ph-file-text" aria-hidden="true"></i><p>Choose a record to open it.</p></div>
        </section>
      </main>
      <nav class="phone-navigation" aria-label="Workspace">
        <button type="button" data-phone-library><i class="ph ph-list-bullets" aria-hidden="true"></i>Library</button>
        <button type="button" data-phone-reader><i class="ph ph-book-open" aria-hidden="true"></i>Reader</button>
        <button type="button" data-phone-sources><i class="ph ph-paperclip" aria-hidden="true"></i>Sources</button>
      </nav>
    </div>
    <dialog class="folio-dialog" data-move-dialog aria-labelledby="move-title">
      <form>
        <h2 id="move-title">Move note</h2>
        <label>Folder<select name="folder"></select></label>
        <p data-move-status role="status"></p>
        <div class="dialog-actions">
          <button type="button" class="quiet" data-close-move>Cancel</button>
          <button type="submit" class="primary">Move</button>
        </div>
      </form>
    </dialog>
    <dialog class="folio-dialog" data-properties-dialog aria-labelledby="properties-title">
      <form>
        <h2 id="properties-title">Note properties</h2>
        ${propertyFields.map(([key, label, type]) => {
          const control = type === 'select' ?
            `<select name="${key}"><option value="">None</option>${priorities.map(priority =>
              `<option>${priority}</option>`).join('')}</select>` :
            `<input name="${key}" type="${type}" ${type === 'number' ? 'step="any"' : 'maxlength="100"'}
              ${key === 'tags' ? 'placeholder="Separate tags with commas"' : ''}>`;
          return `<label>${label}${control}</label>`;
        }).join('')}
        <p data-properties-status role="status"></p>
        <div class="dialog-actions">
          <button type="button" class="quiet" data-close-properties>Cancel</button>
          <button type="submit" class="primary">Save properties</button>
        </div>
      </form>
    </dialog>
    <dialog class="folio-dialog recovery-dialog" data-history-dialog aria-labelledby="history-title">
      <header><h2 id="history-title">Note history</h2><button type="button" class="quiet" data-close-history>Close</button></header>
      <label>Revision<select data-revisions></select></label>
      <div class="recovery-versions">
        <section><h3>Current note</h3><pre data-history-current></pre></section>
        <section><h3>Selected revision</h3><pre data-revision-preview></pre></section>
      </div>
      <p data-history-status role="status"></p>
      <button type="button" class="primary" data-restore>Restore this version</button>
    </dialog>
    <dialog class="folio-dialog recovery-dialog" data-recovery-dialog aria-labelledby="recovery-title">
      <header><h2 id="recovery-title">Review competing save</h2>
        <button type="button" class="icon-button" data-close-recovery aria-label="Close recovery"><i class="ph ph-x" aria-hidden="true"></i></button>
      </header>
      <p data-recovery-status role="status"></p>
      <div class="recovery-versions" hidden>
        <section><h3>Current note</h3><pre data-current-version></pre></section>
        <section><h3>Recovered file</h3><pre data-recovered-version></pre></section>
      </div>
      <a class="quiet recovery-download" data-recovery-download download="recovered-note.md" hidden>Download recovered Markdown</a>
    </dialog>`;
  const find = selector => container.querySelector(selector);
  const prototype = mountLibraryPrototypes(container, route.get('prototype'));
  const split = !prototype && route.get('layout') !== 'original' ? mountSplitLibrary(container, { hosted: Boolean(user) }) : null;
  if (prototype || split) {
    document.body.classList.remove(...themes);
    find('.folio-reader').classList.remove(theme + '-main', 'studio-main');
    setPresentation();
  }
  const filtersPanel = find('[data-note-filters]');
  const noteFilters = mountNoteFilters(filtersPanel, () => {
    renderList();
    renderSavedViewLinks();
  }, user && { views: settings.views ?? [], write: async (method, body) =>
    (await api('/api/views', method, body)).views }, {
    split: Boolean(split),
    folderContext: split ? () => selectedView.startsWith('folder:') ? selectedView.slice(7) : '' : undefined,
    clearFolder: split ? () => {
      if (!selectedView.startsWith('folder:')) return;
      selectedView = 'all';
      renderNavigation();
    } : undefined
  });
  const app = find('.folio');
  const filter = find('input[type=search]');
  filter.maxLength = 240;
  const status = find('[data-save-status]');
  const source = find('[data-markdown]');
  const editorElement = find('[data-editor]');
  const toolbar = find('.editor-toolbar');
  const reader = find('.folio-reader');
  const recoveryDialog = find('[data-recovery-dialog]');
  const captureFields = find('[data-capture-fields]');
  const titleInput = captureFields.querySelector('[name=title]');
  const kindInput = captureFields.querySelector('[name=kind]');
  const folderInput = captureFields.querySelector('[name=folder]');
  const draftDetails = split && labelNode('details', 'split-draft-details');
  if (draftDetails) {
    draftDetails.innerHTML = '<summary class="b">Note details</summary><div>' +
      '<label>Description<textarea name="description" rows="2"></textarea></label>' +
      '<label>Priority<select name="priority" aria-label="Priority"><option value="">None</option>' +
      priorities.map((value, index) => '<option value="' + value + '">P' + (index + 1) + '</option>').join('') +
      '</select></label><label>Tags<input name="tags" placeholder="Comma-separated tags"></label>' +
      '<label class="draft-pin"><input name="pinned" type="checkbox"> Pin note</label></div>';
    captureFields.append(draftDetails);
  }
  if (!split && !prototype) {
    const themeInput = find('[data-theme]');
    themeInput.value = theme;
    themeInput.addEventListener('change', () => localStorage.setItem(themeKey, setTheme(themeInput.value)));
  }
  const createButton = find('[data-create]');
  const mode = find('button[data-mode]:not([data-split-markdown]):not([data-split-visual])');
  const editNote = find('[data-edit-note]');
  const sourceJump = find('.note-source-jump');
  const closeDraftButton = find('[data-close-draft]');
  const focusButton = find('[data-focus]');
  const all = () => settings.records ?? [];
  const contents = new Map();
  const properties = new Map();
  const handles = new Map();
  const originalCache = new Map();
  let selectedView = route.get('view') === 'input' ? 'input' : 'all';
  let selected;
  let renderId = 0;
  let handle;
  let unsubscribe;
  let base;
  let pendingBase;
  let dirty = false;
  let saving;
  let autosaveTimer;
  let draftError = false;
  let creating;
  let sourceMode = false;
  const splitRanges = { input: null, raw: null };
  const closedFolders = new Set();
  let draggedNote;
  let noteActions;
  let editing = false;
  let savedOnDevice = false;
  const images = new Set();
  let recoveryUrl;
  let recoveryRequest = 0;
  const recordTitle = record => (split && properties.get(record.id)?.title) || record.title;
  const fieldsFromMarkdown = markdown => split ? { ...noteProperties(markdown), ...readNoteIdentity(markdown) } : noteProperties(markdown);
  const splitName = split && find('#ti');
  const splitParts = split && labelNode('div', 'split-details');
  let splitTagForm;
  if (split) find('#mr').prepend(splitParts);
  const inlineProperties = split && labelNode('div', 'split-property-fields');
  const fieldLabels = new Map([...propertyFields.map(([name, label]) => [name, label]),
    ['title', 'Name'], ['description', 'Description'], ['pinned', 'Pin']]);
  let propertyWrites = Promise.resolve();
  if (split) {
    const fields = propertyFields.filter(([key]) => key !== 'priority' && key !== 'tags');
    const fieldMarkup = ([key, label, type]) => '<label><span>' + label + '</span><input name="' + key + '" type="' + type +
      '" ' + (type === 'number' ? 'step="any"' : 'maxlength="100"') + '></label>';
    const quotes = fields.filter(([key]) => ['price', 'currency'].includes(key));
    inlineProperties.innerHTML = '<label><span>Description</span><textarea name="description" rows="2"></textarea></label>' +
      fields.filter(field => !quotes.includes(field)).map(fieldMarkup).join('') +
      '<details class="quote-properties"><summary>Quote details</summary><p>Currency is the code for the price, such as GBP.</p>' +
      quotes.map(fieldMarkup).join('') + '</details>' +
      '<p data-inline-property-status role="status"></p>';
    find('#mr').after(inlineProperties);
    inlineProperties.addEventListener('change', event => {
      const field = event.target;
      applySplitFields({ [field.name]: field.value });
    });
    inlineProperties.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.matches('input')) { event.preventDefault(); event.target.blur(); }
    });
  }
  const kindName = record => ({ knowledge: 'Note', input: 'Data entry', raw: 'Source' }[record.kind]);
  const displayLocation = record => {
    const path = record.folder?.replaceAll('/', ' / ');
    return split ? (record.kind === 'knowledge' ? path ?? '' : kindName(record)) : path || labels[record.kind];
  };
  const weekStart = stamp => {
    const date = new Date(stamp);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
  };
  const inRange = (record, range) => !range ||
    (record.createdAt?.startsWith(range.month ?? range.year) && (!range.week || weekStart(record.createdAt) === range.week));

  find('[data-close-recovery]').addEventListener('click', () => recoveryDialog.close());
  recoveryDialog.addEventListener('close', () => {
    recoveryRequest++;
    if (recoveryUrl) URL.revokeObjectURL(recoveryUrl);
    recoveryUrl = undefined;
  });

  function setStatus(text) {
    status.textContent = text;
    if (split) find('[data-split-opening]').textContent = find('[data-note-panel]').hidden ? text : '';
  }
  function connectionLabel() {
    const projected = settings.note?.id === selected?.id && settings.projectedHeads;
    if (settings.scanError) return settings.scanError;
    if (!navigator.onLine) return 'Offline';
    if (selected?.fileStatus === 'missing') return 'File missing from vault';
    if (selected?.fileStatus === 'duplicate') return 'Duplicate files · sync paused';
    if (selected?.fileStatus === 'unavailable') return 'File unavailable · sync paused';
    if (handle && savedOnDevice && projected && JSON.stringify([...projected].sort()) === JSON.stringify([...handle.heads()].sort())) {
      return 'Written to vault';
    }
    return savedOnDevice ? 'Waiting for vault' : 'Online';
  }
  function updateConnection() {
    find('[data-connection]').textContent = connectionLabel();
    find('[data-restore-file]').hidden = Boolean(creating) || selected?.editable === false || selected?.fileStatus !== 'missing';
    find('[data-move]').hidden = Boolean(creating) || !handle || selected?.kind !== 'knowledge' ||
      selected?.editable === false || Boolean(selected?.fileStatus);
    noteActions?.update(selected, creating, selectedView === 'all' || selectedView === 'root' || selectedView.startsWith('folder:'));
  }
  function currentMarkdown() {
    const markdown = sourceMode ? source.value : serialize();
    return sourceMode && base?.markdown.includes('\r\n') ? markdown.replace(/\r?\n/g, '\r\n') : markdown;
  }

  function updateSplitWordCount(markdown = '') {
    const body = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
    const count = body.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    find('#wc').textContent = count + (count === 1 ? ' word' : ' words');
  }

  function renderSplitDetails() {
    const markdown = handle ? currentMarkdown() : source.value;
    const fields = fieldsFromMarkdown(markdown);
    const canEdit = Boolean(handle && selected?.kind === 'knowledge' && selected.editable !== false && !creating);
    const title = selected?.kind === 'knowledge' && fields.title ? fields.title : selected && recordTitle(selected);
    if (title && !creating) find('[data-title]').textContent = title;
    if (document.activeElement !== splitName) splitName.value = title ?? '';
    splitName.readOnly = !canEdit;
    const tagFocused = document.activeElement?.id === 'tg';
    splitParts.replaceChildren();
    const summary = find('#metadata-summary');
    summary.textContent = '';
    updateSplitWordCount(markdown);
    const isNote = selected?.kind === 'knowledge';
    inlineProperties.hidden = !isNote;
    find('[data-split-properties-heading]').hidden = !isNote;
    for (const field of inlineProperties.querySelectorAll('input, textarea')) {
      field.disabled = !canEdit;
      if (field !== document.activeElement) field.value = fields[field.name] ?? '';
    }
    if (selected?.kind !== 'knowledge') {
      const date = formatDate(selected?.createdAt);
      summary.textContent = date;
      if (date) splitParts.append(labelNode('span', 'lb', date));
      const record = selected;
      if (record?.kind === 'raw' && record.editable !== false && !all().some(item => item.kind === 'input' && item.links.includes(record.id))) {
        const stage = labelNode('button', 'b chip', 'Stage as Data');
        stage.type = 'button';
        stage.dataset.stageSource = '';
        stage.addEventListener('click', async () => {
          stage.disabled = true;
          try {
            let markdown = '';
            if (/\.(md|txt|csv|json|log)$/i.test(record.title)) {
              const original = rawAdapter(record);
              await original.sync();
              markdown = await (await original.read())?.text() ?? '';
            }
            if (selected?.id === record.id) await openCapture(false, 'input', { record, markdown });
          } catch (error) { setStatus(error.message); }
          finally { stage.disabled = false; }
        });
        splitParts.append(stage);
      }
      find('#metadata').hidden = selected?.kind === 'raw' && !date;
      return;
    }
    const group = (label, className = '') => {
      const node = labelNode('div', 'property ' + className);
      node.append(labelNode('span', 'lb', label));
      splitParts.append(node);
      return node;
    };
    const chip = (label, pressed, action) => {
      const button = labelNode('button', 'b chip', label);
      button.type = 'button';
      button.disabled = !canEdit;
      button.setAttribute('aria-pressed', String(pressed));
      button.addEventListener('click', action);
      return button;
    };
    const priority = group('Priority');
    for (const [index, value] of ['', ...priorities].entries()) {
      priority.append(chip(index ? 'P' + index : 'None', value === (fields.priority || ''),
        () => applySplitFields({ priority: value })));
    }
    const folder = group('Folder');
    const picker = document.createElement('select');
    picker.id = 'fo';
    picker.setAttribute('aria-label', 'Current folder');
    fillFolders(picker, selected.folder ?? '');
    picker.disabled = !canEdit || Boolean(selected.fileStatus);
    picker.addEventListener('change', async () => {
      const destination = picker.value;
      picker.disabled = true;
      try {
        if (!await saveBeforeNavigation()) return;
        await moveNote(destination);
      } catch (error) { setStatus(error.message); }
      finally { if (picker.isConnected) renderSplitDetails(); }
    });
    folder.append(picker);
    const pin = chip(fields.pinned ? 'Pinned' : 'Pin', Boolean(fields.pinned),
      () => applySplitFields(current => ({ pinned: !current.pinned })));
    pin.insertAdjacentHTML('afterbegin', pinIcon(fields.pinned));
    group('Pin').append(pin);
    const tags = group('Tags', 'tags');
    for (const tag of fields.tags ?? []) {
      const remove = chip('#' + tag + (canEdit ? ' ×' : ''), true, () =>
        applySplitFields(current => ({ tags: (current.tags ?? []).filter(value => value !== tag).join(', ') })));
      if (canEdit) remove.setAttribute('aria-label', 'Remove tag ' + tag);
      tags.append(remove);
    }
    if (canEdit) {
      if (!splitTagForm) {
        splitTagForm = document.createElement('form');
        splitTagForm.innerHTML = '<input id="tg" aria-label="Add tag" placeholder="Add a tag"><button class="b chip">Add</button>';
        splitTagForm.addEventListener('submit', event => {
          event.preventDefault();
          const field = splitTagForm.querySelector('input');
          const tag = field.value.trim().toLowerCase().replace(/^#/, '').replace(/[\s,]+/g, '-');
          if (tag) {
            field.value = '';
            applySplitFields(current => ({ tags: [...new Set([...(current.tags ?? []), tag])].join(', ') }));
          }
          field.focus();
        });
      }
      tags.append(splitTagForm);
      if (tagFocused) splitTagForm.querySelector('input').focus();
    }
    summary.textContent = [fields.priority ? 'P' + (priorities.indexOf(fields.priority) + 1) : 'No priority',
      fields.pinned ? 'Pinned' : '', fields.tags?.length ? fields.tags.length + (fields.tags.length === 1 ? ' tag' : ' tags') : '']
      .filter(Boolean).join(' · ');
  }

  function applySplitFields(fields) {
    const target = handle;
    if (!target || selected?.editable === false || creating) return;
    const status = find('[data-inline-property-status]');
    status.textContent = 'Saving…';
    propertyWrites = propertyWrites.then(async () => {
      if (handle !== target || creating) return;
      while (dirty || saving) {
        if (!await flushNote()) { status.textContent = 'Could not save properties'; return; }
      }
      const before = currentMarkdown();
      const updates = typeof fields === 'function' ? fields(fieldsFromMarkdown(before)) : fields;
      const markdown = editNoteFrontmatter(before, recordTitle(selected), updates);
      if (markdown !== before) {
        source.value = markdown;
        if (!sourceMode) load(markdown);
        onEdit();
        const message = Object.keys(updates).map(key => fieldLabels.get(key) ?? key).join(', ');
        if (!await flushNote(message + ' updated')) { status.textContent = 'Could not save properties'; return; }
      }
      renderSplitDetails();
      status.textContent = 'Saved on this device';
    }).catch(error => {
      splitName.value = recordTitle(selected);
      status.textContent = error.message;
      setStatus(error.message);
    });
  }

  if (split) {
    splitName.addEventListener('change', () => applySplitFields({ title: splitName.value }));
    source.addEventListener('change', () => { if (!creating) renderSplitDetails(); });
    find('[data-action=export]').addEventListener('click', () => {
      const value = handle ? currentMarkdown() : source.value;
      const url = URL.createObjectURL(new Blob([value], { type: 'text/markdown' }));
      const link = labelNode('a');
      link.href = url;
      link.download = recordTitle(selected).replace(/[\\/:*?"<>|]/g, '_') + '.md';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  }

  function saveDraft(key, draft) {
    try {
      localStorage.setItem(key, JSON.stringify(draft));
      draftError = false;
      return true;
    } catch {
      draftError = true;
      setStatus('Could not keep a local draft. Keep this page open and try saving.');
      return false;
    }
  }

  function onEdit() {
    dirty = true;
    const markdown = currentMarkdown();
    if (split) updateSplitWordCount(markdown);
    if (creating) {
      const data = { title: titleInput.value, kind: kindInput.value, folder: folderInput.value, markdown };
      if (saveDraft(creating.draftKey, { ...creating, ...data })) setStatus('Draft saved on this device');
      return;
    }
    if (!handle) return;
    renderOutline();
    if (saveDraft(draftKeyFor('workspace-edit:' + selected.id), { base, pendingBase, markdown })) setStatus('Saving…');
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => void flushNote(), 700);
  }
  const commands = {
    bold: chain => chain.toggleBold(),
    italic: chain => chain.toggleItalic(),
    heading: chain => chain.toggleHeading({ level: 2 }),
    list: chain => chain.toggleBulletList(),
    task: chain => chain.toggleTaskList(),
    h1: chain => chain.toggleHeading({ level: 1 }),
    quote: chain => chain.toggleBlockquote(),
    code: chain => chain.toggleCode(),
    table: chain => chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }),
    undo: chain => chain.undo(),
    redo: chain => chain.redo()
  };
  const { editor, load, serialize } = createNoteEditor(editorElement, onEdit, ({ editor: current }) => {
    for (const key of ['bold', 'italic', 'heading', 'list', 'task']) {
      const type = { list: 'bulletList', task: 'taskList' }[key] ?? key;
      find('[data-format=' + key + ']').setAttribute('aria-pressed', String(current.isActive(type)));
    }
  }, () => selected?.kind === 'knowledge' && !creating ? selected.id : undefined);

  function setMode(value) {
    sourceMode = value;
    mode.setAttribute('aria-pressed', String(value));
    mode.textContent = value ? 'Visual' : 'Markdown';
    if (split) {
      reader.dataset.mode = value ? 'md' : 'rich';
      for (const [selector, active] of [['[data-split-markdown]', value], ['[data-split-visual]', !value]]) {
        const button = find(selector);
        button.classList.toggle('on', active);
        button.setAttribute('aria-pressed', String(active));
      }
    }
    renderEditorPresentation();
  }

  function renderEditorPresentation() {
    const split = app.dataset.prototype === 'workbench' && sourceMode && !phone.matches;
    app.classList.toggle('split-editor', split);
    if (split) load(source.value);
    const value = sourceMode;
    source.hidden = !value;
    editorElement.hidden = value && !split;
    for (const button of toolbar.querySelectorAll('[data-format]')) button.disabled = value;
    if (prototype) renderEditing();
    renderOutline();
  }

  function switchMode(value) {
    if (sourceMode === value) return;
    if (!value) load(source.value);
    else if (handle || creating) source.value = serialize();
    setMode(value);
  }
  mode.addEventListener('click', () => switchMode(!sourceMode));
  if (split) {
    find('[data-split-visual]').addEventListener('click', () => switchMode(false));
    find('[data-split-markdown]').addEventListener('click', () => switchMode(true));
  }
  let previewTimer;
  source.addEventListener('input', () => {
    if (app.classList.contains('split-editor')) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => {
        if (app.classList.contains('split-editor')) load(source.value);
      }, 100);
    }
    onEdit();
  });
  for (const button of toolbar.querySelectorAll('[data-format]')) {
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', () => commands[button.dataset.format](editor.chain().focus()).run());
  }

  function loadEditor(options) {
    const markdown = handle.doc().content;
    base = { markdown, heads: handle.heads() };
    pendingBase = undefined;
    contents.set(selected.id, markdown);
    source.value = markdown;
    load(markdown, options);
    renderOutline();
    if (split) renderSplitDetails();
  }

  function renderOutline() {
    const headings = creating || !handle || sourceMode ? [] : [...editorElement.querySelectorAll('h1,h2,h3,h4,h5,h6')];
    for (const target of [find('[data-outline-items]'), find('[data-phone-outline-items]')]) {
      target.replaceChildren(...headings.map((heading, index) => {
        heading.id = 'note-heading-' + index;
        const link = labelNode('a', '', heading.textContent);
        link.href = '#' + heading.id;
        link.addEventListener('click', event => {
          event.preventDefault();
          heading.scrollIntoView({ block: 'start' });
        });
        return link;
      }));
    }
    find('[data-outline]').hidden = find('[data-phone-outline]').hidden = !headings.length;
  }

  function renderEditing() {
    const canEdit = Boolean(handle && selected?.editable !== false);
    const editable = Boolean(creating) || (canEdit && (!prototype || editing));
    editNote.hidden = !prototype || Boolean(creating) || !canEdit;
    editNote.textContent = editing ? 'Done' : 'Edit';
    const visualEditable = editable && (!prototype || !sourceMode);
    reader.classList.toggle('has-formatting', visualEditable);
    editor.setEditable(visualEditable, false);
    source.readOnly = !editable;
    if (visualEditable) {
      editor.view.dom.setAttribute('role', 'textbox');
      editor.view.dom.setAttribute('aria-label', 'Visual Markdown editor');
      editor.view.dom.setAttribute('aria-multiline', 'true');
    } else {
      editor.view.dom.removeAttribute('role');
      editor.view.dom.removeAttribute('aria-label');
      editor.view.dom.removeAttribute('aria-multiline');
    }
    toolbar.hidden = !editable || (prototype && sourceMode);
  }

  editNote.addEventListener('click', () => {
    editing = !editing;
    if (editing && app.dataset.prototype === 'workbench' && !sourceMode) mode.click();
    else renderEditing();
  });
  sourceJump.addEventListener('click', event => {
    event.preventDefault();
    find('[data-sources]').scrollIntoView({ block: 'start' });
    find('[data-sources] button')?.focus({ preventScroll: true });
  });

  function renderEditorSession() {
    const drafting = Boolean(creating);
    const editable = drafting || Boolean(handle && selected?.editable !== false);
    const visible = drafting || Boolean(handle);
    app.classList.toggle('creating-note', drafting);
    reader.classList.toggle('is-creating', drafting);
    renderEditing();
    find('[data-history]').hidden = drafting || !handle;
    find('[data-properties]').hidden = Boolean(split) || drafting || !handle || !editable;
    find('[data-share]').hidden = !user || drafting || !handle || !selected?.canShare;
    find('[data-file-input]').hidden = drafting || selected?.kind !== 'input';
    captureFields.hidden = closeDraftButton.hidden = createButton.hidden = !drafting;
    mode.hidden = !visible;
    if (split) {
      const showModes = visible || selected?.kind === 'input';
      find('[data-split-visual]').hidden = find('[data-split-markdown]').hidden = !showModes;
      find('#ti').hidden = drafting;
      find('[data-title]').classList.toggle('draft-title', drafting);
      find('[data-action=export]').hidden = drafting || !showModes;
      find('#actions').hidden = drafting || selected?.kind === 'raw';
      find('#metadata').hidden = drafting || !selected;
      split.showDetails(!drafting && Boolean(selected));
    }
    focusButton.hidden = drafting || !selected;
    find('.phone-navigation').hidden = drafting;
    setMode(false);
    editorElement.hidden = !visible;
    updateConnection();
  }

  closeDraftButton.addEventListener('click', () => void saveBeforeNavigation());
  focusButton.addEventListener('click', () => {
    const focused = app.classList.toggle('focus-mode');
    reader.classList.toggle('focus-mode', focused);
    focusButton.setAttribute('aria-pressed', String(focused));
    focusButton.textContent = focused ? 'Exit focus' : 'Focus mode';
  });

  function trackNote(id, opened) {
    if (handles.has(id)) return;
    handles.set(id, opened);
    contents.set(id, opened.doc().content);
    properties.set(id, fieldsFromMarkdown(opened.doc().content));
    opened.on('change', () => {
      contents.set(id, opened.doc().content);
      properties.set(id, fieldsFromMarkdown(opened.doc().content));
      renderList();
    });
  }

  async function flushNote(message) {
    clearTimeout(autosaveTimer);
    if (saving) return saving;
    if (!dirty || !handle || creating) return true;
    const key = draftKeyFor('workspace-edit:' + selected.id);
    const markdown = currentMarkdown();
    const currentHandle = handle;
    let persisted = false;
    saving = Promise.resolve().then(async () => {
      const isData = selected.kind === 'input';
      if (new TextEncoder().encode(markdown).length > (isData ? 2 * 1024 : 64) * 1024) {
        throw new Error(isData ? 'Keep Data under 2 MiB' : 'Keep this note under 64 KiB');
      }
      if (/\n<!-- workspace-id: [a-f0-9-]{36} -->\n?$/.test(markdown)) throw new Error('Remove the workspace ID marker before saving');
      const editBase = pendingBase ?? base;
      if (markdown !== editBase.markdown) {
        const heads = mergeMarkdownEdit(currentHandle, editBase.heads, editBase.markdown, markdown, undefined, message);
        pendingBase = { markdown, heads };
        saveDraft(key, { base, pendingBase, markdown: currentMarkdown() });
      }
      await repo.flush();
      persisted = true;
      base = pendingBase ?? base;
      pendingBase = undefined;
      savedOnDevice = true;
      dirty = currentMarkdown() !== markdown;
      if (!dirty) {
        localStorage.removeItem(key);
        draftError = false;
        setStatus('Saved on this device');
      } else {
        saveDraft(key, { base, markdown: currentMarkdown() });
      }
      updateConnection();
      return true;
    }).catch(error => {
      setStatus(error.message);
      return false;
    }).finally(() => {
      saving = undefined;
      if (persisted && dirty) autosaveTimer = setTimeout(() => void flushNote(), 700);
      if (persisted && !dirty) refreshEditor();
    });
    return saving;
  }

  function refreshEditor() {
    if (!handle || creating || dirty || saving || editor.isFocused || document.activeElement === source) return;
    if (handle.doc().content !== base?.markdown) loadEditor();
  }

  editorElement.addEventListener('focusout', () => queueMicrotask(refreshEditor));
  source.addEventListener('blur', () => queueMicrotask(refreshEditor));

  async function saveBeforeNavigation() {
    await propertyWrites;
    if (creating) {
      if (dirty) onEdit();
      if (draftError || saving) return false;
      const returnTo = selected;
      const returnReader = creating.returnReader;
      creating = undefined;
      dirty = false;
      renderEditorSession();
      if (returnTo) {
        await select(returnTo, { navigate: false, mobile: returnReader });
        if (!returnReader) showPhoneReader(false);
      }
      else {
        find('[data-note-panel]').hidden = true;
        find('[data-empty]').hidden = false;
        showPhoneReader(false);
      }
      return true;
    }
    while (dirty || saving) {
      if (!await flushNote()) return false;
    }
    return true;
  }

  createButton.addEventListener('click', () => void createNote());
  function saveOnExit() {
    if (!dirty) return;
    onEdit();
    if (!creating) void flushNote();
  }
  window.addEventListener('pagehide', saveOnExit);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveOnExit();
  });
  window.addEventListener('beforeunload', event => {
    if (!draftError) return;
    event.preventDefault();
    event.returnValue = '';
  });

  function inView(record) {
    if (selectedView === 'raw' || selectedView === 'input') {
      return record.kind === selectedView && inRange(record, splitRanges[selectedView]);
    }
    if (record.kind !== 'knowledge') return false;
    if (selectedView === 'root') return !record.folder && noteFilters.matches(properties.get(record.id));
    if (selectedView === 'all') return noteFilters.matches(properties.get(record.id));
    const folder = selectedView.slice('folder:'.length);
    return (record.folder === folder || record.folder?.startsWith(folder + '/')) &&
      (!split || noteFilters.matches(properties.get(record.id)));
  }

  function propertyOrder(a, b, preset) {
    if (!preset) return 0;
    const first = properties.get(a.id) ?? {};
    const second = properties.get(b.id) ?? {};
    if (preset === 'awaiting') {
      const date = fields => /^\d{4}-\d{2}-\d{2}$/.test(fields['follow-up']) ? fields['follow-up'] : '9999';
      return date(first).localeCompare(date(second));
    }
    if (preset === 'quotes') {
      const currency = fields => String(fields.currency || 'zzzz').toUpperCase();
      const price = fields => Number.isFinite(fields.price) ? fields.price : Infinity;
      return currency(first).localeCompare(currency(second)) || price(first) - price(second);
    }
    return 0;
  }

  let search;
  function searchRanks(query, records) {
    if (!query || !navigator.onLine) {
      search?.controller.abort();
      search = undefined;
      return query ? rankSearch(records.map(record => searchDocument(record, contents.get(record.id))), query) : [];
    }
    const kind = ['raw', 'input'].includes(selectedView) ? selectedView : 'knowledge';
    const folder = selectedView.startsWith('folder:') ? selectedView.slice(7) : '';
    const params = new URLSearchParams({ query, kind, limit: '100', ...(folder && { folder }) });
    const key = params.toString();
    if (search?.key === key && !search.stale) return search.results;
    const previous = search;
    previous?.controller.abort();
    const controller = new AbortController();
    const current = { key, controller, results: previous?.key === key ? previous.results : undefined };
    search = current;
    const timer = setTimeout(async () => {
      try {
        const results = [];
        for (let offset = 0; ; offset += 100) {
          params.set('offset', String(offset));
          const response = await request('/api/search?' + params, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
          });
          if (user && response.status === 401) { setAccount(); location.reload(); return; }
          if (!response.ok) throw new Error('Search unavailable');
          const page = await response.json();
          results.push(...page.results);
          if (offset + page.results.length >= page.total || page.results.length < 100) break;
        }
        if (controller.signal.aborted) return;
        current.results = results;
      } catch {
        if (controller.signal.aborted) return;
        current.error = true;
      }
      renderList();
    }, 160);
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    return current.results;
  }

  function renderList() {
    if (draggedNote) return;
    const folderSelected = selectedView.startsWith('folder:');
    const onNotes = ['all', 'root'].includes(selectedView) || Boolean(split && folderSelected);
    noteActions?.update(selected, creating, onNotes || folderSelected);
    find('[data-delete-folder]').hidden = (!user && !split) || !folderSelected;
    find('[data-add-data]').hidden = (!user && !split) || selectedView !== 'input';
    find('[data-upload-source]').hidden = (!user && !split) || selectedView !== 'raw';
    if (split) {
      find('[data-open-capture]').hidden = !onNotes && !folderSelected;
      filter.placeholder = 'Search ' + (selectedView === 'raw' ? 'sources' : selectedView === 'input' ? 'data' : 'notes');
      noteFilters.updateContext();
      renderSplitDates();
    }
    filtersPanel.hidden = !onNotes;
    if (onNotes) noteFilters.updateTags(properties.values());
    const preset = onNotes ? noteFilters.preset : '';
    const query = filter.value.trim();
    const records = all().filter(inView);
    const ranks = searchRanks(query, records);
    const byId = new Map(records.map(record => [record.id, record]));
    const searchTitles = new Map((ranks ?? []).map(result => [result.id, result.title]));
    const items = query ? (ranks ?? []).map(result => byId.get(result.id)).filter(Boolean) : records;
    const sortControl = find('[data-sort]');
    sortControl.hidden = Boolean(preset || query);
    const sort = sortControl.value;
    if (!query) items.sort((a, b) => propertyOrder(a, b, preset) || (sort === 'name' ? recordTitle(a).localeCompare(recordTitle(b)) :
      ((a.createdAt ?? '').localeCompare(b.createdAt ?? '') * (sort === 'old' ? 1 : -1)) || recordTitle(a).localeCompare(recordTitle(b))));
    const list = find('[data-document-list]');
    list.replaceChildren();
    const incomplete = !navigator.onLine && (query || (onNotes && noteFilters.active)) &&
      (selectedView === 'input' ? all().filter(record => record.kind === 'input') : settings.notes ?? [])
        .some(note => selectedView !== 'raw' && !contents.has(note.id));
    const pending = query && ranks === undefined && !search?.error;
    find('[data-result-count]').textContent = search?.error ? 'Search unavailable' : pending ? 'Searching…' :
      items.length + (items.length === 1 ? ' record' : ' records') +
      (incomplete ? ' · Offline copy incomplete' : '');
    if (!items.length && !pending && !search?.error) list.append(labelNode('li', 'no-results', query || (onNotes && noteFilters.active) ?
      'No matching records.' : 'Nothing in this view yet.'));
    const groupDates = (app.dataset.prototype === 'timeline' || split && (selectedView === 'input' || selectedView === 'raw') &&
      !splitRanges[selectedView]?.month) && sort !== 'name' && !preset && !query;
    list.toggleAttribute('data-grouped-dates', groupDates);
    let lastDate;
    for (const record of items) {
      if (groupDates && record.createdAt) {
        const date = split ? record.createdAt.slice(0, 7) : new Date(record.createdAt).toDateString();
        if (date !== lastDate) {
          const label = new Intl.DateTimeFormat(undefined, { ...(split ? {} : { day: 'numeric' }), month: 'long', year: 'numeric' })
            .format(new Date(record.createdAt));
          list.append(labelNode('li', 'timeline-date-label', label));
          lastDate = date;
        }
      }
      const row = labelNode('li');
      const button = labelNode('button', 'record-row');
      button.type = 'button';
      button.dataset.recordId = record.id;
      if (record.kind === 'knowledge' && record.editable !== false && !record.fileStatus) {
        button.draggable = true;
        button.addEventListener('dragstart', event => {
          draggedNote = record;
          event.dataTransfer.setData('application/x-stalagmite-note', record.id);
          event.dataTransfer.effectAllowed = 'move';
        });
        button.addEventListener('dragend', () => {
          draggedNote = undefined;
          for (const target of container.querySelectorAll('.drop-target')) target.classList.remove('drop-target');
        });
      }
      if (record.id === selected?.id) button.setAttribute('aria-current', 'true');
      const top = labelNode('span', 'row-heading');
      if (split && properties.get(record.id)?.pinned) top.insertAdjacentHTML('afterbegin', pinIcon(true));
      top.append(labelNode('strong', '', searchTitles.get(record.id) ?? recordTitle(record)));
      if (!split) top.append(labelNode('span', 'row-date', formatDate(record.createdAt)));
      const preview = excerpt(contents.get(record.id));
      const fields = properties.get(record.id) ?? {};
      const details = preset === 'awaiting' ? [fields.project, fields['follow-up'] || 'No follow-up date'] :
        preset === 'quotes' ? [fields.project, fields.currency, Number.isFinite(fields.price) ? fields.price : 'No price'] : [];
      if (!preset && app.dataset.prototype === 'catalogue') details.push(fields.status);
      details.push(...(split ? [] : [fields.priority]), ...(fields.tags ?? []).map(tag => split ? '#' + tag : tag));
      const meta = labelNode('span', 'row-meta', record.folder?.split('/').at(-1) ||
        ({ raw: 'Original', input: 'Input', knowledge: 'Knowledge' }[record.kind]));
      button.append(top);
      if (split) {
        const secondary = labelNode('small', 'split-row-details');
        const priority = priorities.indexOf(fields.priority) + 1;
        if (priority) secondary.append(labelNode('span', 'pr p' + priority, 'P' + priority));
        const date = record.createdAt && new Intl.DateTimeFormat('en-GB', {
          day: 'numeric', month: 'short', year: 'numeric'
        }).format(new Date(record.createdAt));
        const upstream = record.links?.map(id => all().find(candidate => candidate.id === id)).find(Boolean);
        const fileType = record.kind === 'raw' && record.title.includes('.') ? record.title.split('.').at(-1).toUpperCase() : '';
        details.push(record.folder?.split('/').at(-1) || (upstream && recordTitle(upstream)) || fileType, date);
        const text = details.filter(value => value != null && value !== '' && value !== false).join(' · ');
        if (text) secondary.append((priority ? ' · ' : '') + text);
        button.append(secondary);
      } else {
        const metadata = details.filter(value => value != null && value !== '').join(' · ');
        if (metadata) button.append(labelNode('span', 'row-filter-meta', metadata));
        if (preview) button.append(labelNode('span', 'row-preview', preview));
        if (!preview || record.folder) button.append(meta);
      }
      button.addEventListener('click', () => {
        if (split && !phone.matches && selected?.id === record.id) void closeSplitRecord();
        else void select(record);
      });
      row.append(button);
      list.append(row);
    }
  }

  function renderSplitDates() {
    const section = find('[data-split-dates]');
    const timeView = selectedView === 'raw' || selectedView === 'input';
    section.hidden = !timeView;
    find('.library-section.folders').hidden = timeView;
    find('.saved-views').hidden = timeView;
    const noteTab = find('[data-views] button');
    if (selectedView === 'root' || selectedView.startsWith('folder:')) noteTab?.setAttribute('aria-current', 'true');
    if (!timeView) return;
    const range = splitRanges[selectedView];
    const dated = all().filter(record => record.kind === selectedView && record.createdAt);
    const dates = dated.map(record => record.createdAt);
    const fingerprint = JSON.stringify([selectedView, range, dates]);
    if (section.dataset.dates === fingerprint) return;
    section.dataset.dates = fingerprint;
    section.replaceChildren(labelNode('h2', '', 'Date range'));
    const unique = values => [...new Set(values)].sort().reverse();
    function add(label, next, className = '') {
      const button = labelNode('button', 'row ' + className);
      button.type = 'button';
      button.append(labelNode('span', '', label), labelNode('small', '', String(dated.filter(record => inRange(record, next)).length)));
      if (JSON.stringify(next) === JSON.stringify(range)) button.classList.add('on');
      button.addEventListener('click', () => {
        splitRanges[selectedView] = next;
        renderList();
        section.querySelector('.row.on')?.focus({ preventScroll: true });
      });
      section.append(button);
    }
    const dateLabel = (date, options) => new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(date));
    add('View all', null);
    for (const year of unique(dates.map(date => date.slice(0, 4)))) {
      add(year, { year });
      if (range?.year !== year) continue;
      for (const month of unique(dates.filter(date => date.startsWith(year)).map(date => date.slice(0, 7)))) {
        add(dateLabel(month + '-01', { month: 'long' }), { year, month }, 'range-month');
        if (range.month !== month) continue;
        for (const week of unique(dates.filter(date => date.startsWith(month)).map(weekStart))) {
          add('Week of ' + dateLabel(week, { day: 'numeric', month: 'short' }), { year, month, week }, 'range-week');
        }
      }
    }
  }

  function renderNavigation() {
    if (draggedNote) return;
    const views = find('[data-views]');
    const folders = find('[data-folders]');
    views.replaceChildren();
    folders.replaceChildren();
    function add(parent, value, text, symbol, count, depth = 0) {
      const button = labelNode('button', 'view-row');
      button.type = 'button';
      button.style.setProperty('--depth', depth);
      button.innerHTML = symbols[symbol];
      button.append(labelNode('span', 'view-label', text));
      if (depth && app.dataset.prototype === 'folders') {
        const hierarchy = labelNode('span', 'folder-ancestry', value.slice(7).split('/').slice(0, -1).join(' / '));
        hierarchy.setAttribute('aria-hidden', 'true');
        button.querySelector('.view-label').prepend(hierarchy);
      }
      if (count !== undefined) button.append(labelNode('span', 'view-count', String(count)));
      if (selectedView === value) button.setAttribute('aria-current', 'true');
      const destination = value === 'root' ? '' : value.startsWith('folder:') ? value.slice(7) : undefined;
      if (destination !== undefined) {
        button.addEventListener('dragover', event => {
          if (!draggedNote || draggedNote.folder === destination) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          button.classList.add('drop-target');
        });
        button.addEventListener('dragleave', () => button.classList.remove('drop-target'));
        button.addEventListener('drop', async event => {
          button.classList.remove('drop-target');
          if (!draggedNote) return;
          event.preventDefault();
          const record = draggedNote;
          draggedNote = undefined;
          try { if (await saveBeforeNavigation()) await moveNote(destination, record); }
          catch (error) { find('[data-index-status]').textContent = error.message; }
        });
      }
      button.addEventListener('click', async () => {
        if (!await saveBeforeNavigation()) return;
        selectedView = value;
        find('[data-index-status]').textContent = '';
        filter.value = '';
        if (!split?.drawerOpen) showPhoneReader(false);
        renderNavigation();
        renderList();
      });
      parent.append(button);
    }
    add(views, 'all', 'Notes', 'layers', all().filter(record => record.kind === 'knowledge').length);
    if (split) find('[data-split-note-count]').textContent = all().filter(record => record.kind === 'knowledge').length;
    add(views, 'input', 'Data', 'inbox', all().filter(record => record.kind === 'input').length);
    add(views, 'raw', split ? 'Sources' : 'Source', 'files', all().filter(record => record.kind === 'raw').length);
    const total = all().filter(record => record.kind === 'knowledge');
    add(folders, 'all', 'All', 'layers', total.length);
    add(folders, 'root', 'Notes root', 'folder', total.filter(record => !record.folder).length);
    const counts = new Map((settings.folders ?? []).filter(Boolean).map(folder => [folder, 0]));
    for (const record of all()) {
      if (record.kind !== 'knowledge' || !record.folder) continue;
      const parts = record.folder.split('/');
      for (let index = 1; index <= parts.length; index++) {
        const path = parts.slice(0, index).join('/');
        counts.set(path, (counts.get(path) ?? 0) + 1);
      }
    }
    for (const [path, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
      const parts = path.split('/');
      if (!split) add(folders, 'folder:' + path, parts.at(-1), 'folder', count, parts.length - 1);
      else {
        if (parts.slice(1).some((_, index) => closedFolders.has(parts.slice(0, index + 1).join('/')))) continue;
        const row = labelNode('div', 'split-subfolder');
        row.style.paddingInlineStart = (parts.length - 1) * 12 + 'px';
        const hasChildren = [...counts.keys()].some(candidate => candidate.startsWith(path + '/'));
        const expander = labelNode(hasChildren ? 'button' : 'span', 'cr', hasChildren ? closedFolders.has(path) ? '▸' : '▾' : '');
        if (hasChildren) {
          expander.type = 'button';
          expander.setAttribute('aria-expanded', String(!closedFolders.has(path)));
          expander.setAttribute('aria-label', (closedFolders.has(path) ? 'Expand ' : 'Collapse ') + parts.at(-1));
          expander.addEventListener('click', () => {
            if (closedFolders.has(path)) closedFolders.delete(path);
            else closedFolders.add(path);
            renderNavigation();
          });
        }
        row.append(expander);
        add(row, 'folder:' + path, parts.at(-1), 'folder', count);
        folders.append(row);
      }
    }
    if (!counts.size) folders.append(labelNode('p', 'no-folders', 'No folders yet'));
    renderSavedViewLinks();
    find('[data-index-title]').textContent = labels[selectedView] ??
      selectedView.slice('folder:'.length).split('/').at(-1);
  }

  function renderSavedViewLinks() {
    const links = find('[data-saved-view-links]');
    const options = noteFilters.viewOptions();
    links.closest('section').hidden = split ? ['input', 'raw'].includes(selectedView) : !options.length;
    if (split) find('.saved-views > .row').classList.toggle('on', selectedView === 'all' && !noteFilters.active);
    if (links.children.length !== options.length ||
        options.some(([key, name], index) => links.children[index].dataset.view !== key ||
          links.children[index].textContent !== name)) {
      links.replaceChildren(...options.map(([key, name]) => {
        const button = labelNode('button', 'view-row saved-view-row');
        button.type = 'button';
        button.dataset.view = key;
        button.innerHTML = symbols.note;
        button.append(labelNode('span', 'view-label', name));
        button.addEventListener('click', async () => {
          if (!await saveBeforeNavigation()) return;
          selectedView = 'all';
          filter.value = '';
          if (!split?.drawerOpen) showPhoneReader(false);
          const folder = noteFilters.selectView(key);
          if (split && folder) selectedView = 'folder:' + folder;
          renderNavigation();
          if (split && folder) renderList();
          if (phone.matches) filtersPanel.querySelector('summary').focus();
        });
        return button;
      }));
    }
    for (const button of links.children) {
      button.setAttribute('aria-pressed', String((selectedView === 'all' || split && selectedView.startsWith('folder:')) &&
        noteFilters.selectedView === button.dataset.view));
    }
  }

  function rawAdapter(record) {
    if (!originalCache.has(record.id)) {
      originalCache.set(record.id, originalAdapter({ rawPath: record.href, rawDigest: record.digest, title: record.title }));
    }
    return originalCache.get(record.id);
  }

  function showSources(record) {
    for (const url of images) URL.revokeObjectURL(url);
    images.clear();
    const links = find('[data-related]');
    const rawStatus = find('[data-raw-status]');
    if (split) links.after(rawStatus);
    links.replaceChildren();
    const related = record.kind === 'raw' ? [record] : record.links.map(id => all().find(item => item.id === id)).filter(Boolean);
    if (split) {
      const lineage = find('#links');
      const linked = new Map([...related, ...all().filter(item => item.links?.includes(record.id))]
        .filter(item => item.id !== record.id).map(item => [item.id, item]));
      lineage.replaceChildren();
      if (linked.size) {
        lineage.append(labelNode('span', 'lb', 'Linked records'));
        for (const item of linked.values()) {
          const button = labelNode('button', 'b chip', kindName(item) + ' · ' + recordTitle(item));
          button.type = 'button';
          button.addEventListener('click', () => void select(item, { followLink: true }));
          lineage.append(button);
        }
      }
      lineage.append(sourceJump);
      lineage.hidden = !linked.size && !related.length;
    }
    const raw = related.filter(item => item.kind === 'raw');
    rawStatus.hidden = !raw.length;
    const recovery = settings.note?.id === record.id ? settings.recoveries ?? [] : [];
    find('[data-source-heading]').textContent = recovery.length ? 'Sources and recovery' : 'Sources';
    find('[data-sources]').hidden = !related.length && !recovery.length;
    sourceJump.hidden = !(prototype || split) || find('[data-sources]').hidden;
    sourceJump.textContent = recovery.length ? 'Sources and recovery' : split ? 'Sources' : `Sources (${related.length})`;
    if (split && recovery.length) find('#links').hidden = false;
    find('[data-phone-sources]').disabled = find('[data-sources]').hidden;
    let sourceCard;
    for (const item of related) {
      const row = labelNode('div', 'source-row');
      const icon = labelNode('span', 'source-icon');
      icon.innerHTML = symbols[item.kind === 'raw' ? 'files' : 'note'];
      row.append(icon);
      const label = labelNode('span', 'source-label');
      label.append(labelNode('strong', '', item.title));
      if (!split || item.kind !== 'raw') label.append(labelNode('small', '', labels[item.kind]));
      row.append(label);
      const open = labelNode('button', split ? 'b' : 'quiet', item.kind === 'raw' ? 'Open original' : 'Open');
      open.type = 'button';
      const display = labelNode('div', 'original-preview');
      open.addEventListener('click', async () => {
        if (item.kind !== 'raw') return void select(item, { followLink: Boolean(split) });
        open.disabled = true;
        let bytes;
        try {
          bytes = await rawAdapter(item).read();
          if (!bytes && navigator.onLine) {
            await rawAdapter(item).sync();
            bytes = await rawAdapter(item).read();
          }
        } catch { /* The row reports unavailable content below. */ }
        finally { open.disabled = false; }
        if (!display.isConnected) return;
        if (!bytes) {
          display.replaceChildren(labelNode('p', '', 'Original unavailable on this device'));
          return;
        }
        // Earlier vaults cached PDFs under the generic binary type.
        if (split && bytes.type === 'application/octet-stream' && await bytes.slice(0, 5).text() === '%PDF-') {
          bytes = bytes.slice(0, bytes.size, 'application/pdf');
        }
        if (!display.isConnected) return;
        const url = URL.createObjectURL(bytes);
        images.add(url);
        if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(bytes.type)) {
          const image = document.createElement('img');
          image.alt = item.title;
          image.src = url;
          display.replaceChildren(image);
        } else {
          const download = labelNode('a', split ? 'b source-download' : '', 'Download ' + item.title);
          download.href = url;
          download.download = item.title;
          if (split && (bytes.type === 'application/pdf' || bytes.type === 'text/plain')) {
            const preview = document.createElement('iframe');
            preview.title = item.title;
            preview.src = url;
            if (bytes.type === 'text/plain') preview.setAttribute('sandbox', '');
            display.replaceChildren(preview, download);
          } else {
            display.replaceChildren(download);
          }
        }
      });
      if (split && item.kind === 'raw') {
        const actions = labelNode('div', 'source-card-actions');
        if (item.mime?.startsWith('image/') || /\.(pdf|txt|md|csv|log)$/i.test(item.title)) actions.append(open);
        const download = labelNode('button', 'b', 'Download original');
        download.type = 'button';
        download.addEventListener('click', async () => {
          download.disabled = true;
          try {
            const original = rawAdapter(item);
            if (navigator.onLine) await original.sync();
            const blob = await original.read();
            if (!blob) throw new Error('Original unavailable on this device');
            const url = URL.createObjectURL(blob);
            images.add(url);
            const link = document.createElement('a');
            link.href = url;
            link.download = item.title;
            link.click();
          } catch (error) { setStatus(error.message); }
          finally { download.disabled = false; }
        });
        actions.append(download);
        row.append(actions);
      } else row.append(open);
      if (split) {
        const card = labelNode('div', 'split-source-card');
        if (item.id === record.id) sourceCard = card;
        card.append(row, display);
        links.append(card);
      } else links.append(row, display);
    }
    if (record.kind === 'raw' && record.intake) {
      const intake = labelNode('div', 'source-intake');
      const { status: intakeStatus, dataId, error } = record.intake;
      intake.append(labelNode('span', 'extraction-status status-' + intakeStatus, intakeStatus === 'complete' ? 'Extraction complete' :
        intakeStatus === 'failed' ? 'Extraction failed. ' + (error ?? '') : 'Extraction queued'));
      const data = all().find(item => item.id === dataId);
      if (data) {
        const open = labelNode('button', split ? 'b' : 'quiet', 'Open extracted Data');
        open.type = 'button';
        open.addEventListener('click', () => void select(data, { followLink: Boolean(split) }));
        intake.append(open);
      }
      if (intakeStatus === 'failed' && record.canExtract) {
        const retry = labelNode('button', split ? 'b' : 'quiet', 'Retry extraction');
        retry.type = 'button';
        retry.addEventListener('click', async () => {
          retry.disabled = true;
          try { await api('/api/records/' + record.id + '/extract', 'POST'); await refresh(); }
          catch (error) { setStatus(error.message); retry.disabled = false; }
        });
        intake.append(retry);
      }
      (sourceCard ?? links).append(intake);
    }
    if (record.kind === 'raw' && navigator.onLine) {
      const imageList = labelNode('section', 'source-image-list');
      (sourceCard ?? links).append(imageList);
      void api('/api/records/' + record.id + '/images', 'GET').then(({ images }) => {
        if (!images.length || !imageList.isConnected) return;
        imageList.append(labelNode('h3', '', images.length > 1 ? 'Source images' : 'Source image'));
        for (const image of images) {
          const row = labelNode('div', 'source-image-card');
          const preview = document.createElement('img');
          preview.alt = image.title;
          preview.src = image.path;
          preview.loading = 'lazy';
          row.append(preview, labelNode('strong', '', image.title));
          const actions = labelNode('div', 'source-card-actions');
          const status = labelNode('p', 'image-status');
          status.setAttribute('role', 'status');
          const control = (label, action) => {
            const button = labelNode('button', 'b', label);
            button.type = 'button';
            button.addEventListener('click', async () => {
              button.disabled = true;
              try { await action(); } catch (error) { status.textContent = error.message; }
              finally { button.disabled = false; }
            });
            actions.append(button);
          };
          control('Copy path', async () => {
            await navigator.clipboard.writeText(image.path);
            status.textContent = 'Copied image path';
          });
          if (!image.automatic) control('Extract text', async () => {
            status.textContent = 'Reading image…';
            const data = await api(image.path + '/ocr', 'POST');
            await refresh();
            if (selected?.id === record.id) await select(data, { followLink: true });
          });
          row.append(actions, status);
          imageList.append(row);
        }
      }).catch(() => {});
    }
    for (const item of recovery) {
      const open = labelNode('button', 'quiet recovery-link', 'Recover competing file save');
      open.type = 'button';
      open.addEventListener('click', async () => {
        const recoveryId = ++recoveryRequest;
        const recoveryStatus = find('[data-recovery-status]');
        const versions = find('.recovery-versions');
        const download = find('[data-recovery-download]');
        recoveryStatus.textContent = 'Loading saved file';
        versions.hidden = download.hidden = true;
        recoveryDialog.showModal();
        try {
        const response = await request(item.href);
          if (!response.ok) throw new Error();
          const blob = await response.blob();
          const original = await blob.text();
          if (!recoveryDialog.open || recoveryId !== recoveryRequest) return;
          find('[data-current-version]').textContent = handle?.doc().content ?? '';
          find('[data-recovered-version]').textContent = original;
          recoveryUrl = URL.createObjectURL(blob);
          download.href = recoveryUrl;
          recoveryStatus.textContent = '';
          versions.hidden = download.hidden = false;
        } catch {
          if (recoveryId === recoveryRequest) recoveryStatus.textContent = 'Reconnect to retrieve the recovered save.';
        }
      });
      links.append(open);
    }
    rawStatus.textContent = raw.length ? 'Syncing originals' : '';
    if (split && raw.length) (sourceCard ?? links).append(rawStatus);
    if (raw.length) Promise.all(raw.map(item => rawAdapter(item).sync())).then(() => {
      if (selected?.id === record.id) rawStatus.textContent = raw.length === 1 ? 'Original available offline' : 'Originals available offline';
    }).catch(() => {
      if (selected?.id === record.id) rawStatus.textContent = 'Some originals are unavailable on this device';
    });
  }

  async function select(record, { navigate = true, mobile = true, followLink = false } = {}) {
    if (!await saveBeforeNavigation()) return;
    if (split && followLink) {
      selectedView = record.kind === 'knowledge' ? 'all' : record.kind;
      noteFilters.clear();
      filter.value = '';
      renderNavigation();
    }
    const generation = ++renderId;
    unsubscribe?.();
    unsubscribe = undefined;
    if (selected?.id !== record.id) splitTagForm?.reset();
    selected = record;
    void noteActions?.updateReview(record);
    handle = undefined;
    editing = false;
    savedOnDevice = false;
    renderEditorSession();
    find('[data-empty]').hidden = true;
    find('[data-note-panel]').hidden = true;
    if (mobile) showPhoneReader(true);
    app.classList.remove('show-menu');
    find('[data-back]').hidden = !mobile;
    find('[data-title]').textContent = record.title;
    find('[data-date]').textContent = formatDate(record.createdAt);
    find('[data-location]').textContent = displayLocation(record);
    setStatus('Opening record');
    if (split) {
      find('#item-kind').textContent = kindName(record);
      find('#metadata').open = true;
      find('[data-inline-property-status]').textContent = '';
    }
    renderList();
    if (navigate) {
      const url = new URL(location.href);
      url.searchParams.set('app', 'vault');
      url.searchParams.set('id', record.id);
      history.replaceState(null, '', url);
    }
    try {
      if (record.url) {
        const opened = handles.get(record.id) ?? await repo.find(record.url);
        if (generation !== renderId) return;
        handle = opened;
        trackNote(record.id, handle);
        find('[data-record-body]').hidden = true;
        renderEditorSession();
        loadEditor({ resetUndo: true });
        const draft = record.editable !== false && readDraft(draftKeyFor('workspace-edit:' + record.id));
        if (draft?.base && typeof draft.markdown === 'string') {
          base = draft.base;
          if (draft.pendingBase) {
            try {
              if (handle.view(draft.pendingBase.heads).doc().content === draft.pendingBase.markdown) base = draft.pendingBase;
            } catch { /* The browser closed before this revision reached durable storage. */ }
          }
          load(draft.markdown, { resetUndo: true });
          renderEditorSession();
          onEdit();
        }
        const watch = () => {
          if (!saving) refreshEditor();
          updateConnection();
        };
        handle.on('change', watch);
        unsubscribe = () => opened.off('change', watch);
      } else {
        toolbar.hidden = editorElement.hidden = source.hidden = true;
        const body = find('[data-record-body]');
        let text = '';
        if (record.kind === 'input') {
          const response = await request(record.href);
          if (!response.ok) throw new Error('Input record is unavailable');
          text = await response.text();
        }
        if (generation !== renderId) return;
        body.textContent = split ? '' : text;
        body.hidden = !text || Boolean(split);
        if (split) {
          source.value = text;
          if (record.kind === 'input') {
            load(text, { resetUndo: true });
            setMode(false);
          }
        }
      }
      if (generation !== renderId) return;
      find('[data-note-panel]').hidden = false;
      if (split) renderSplitDetails();
      showSources(record);
      if (!dirty) setStatus('');
      updateConnection();
      (split ? find('.sc') : reader).scrollTop = 0;
    } catch {
      if (generation === renderId) setStatus('This record is unavailable on this device');
    }
  }

  async function closeSplitRecord() {
    if (!await saveBeforeNavigation()) return;
    renderId++;
    unsubscribe?.();
    unsubscribe = undefined;
    selected = handle = base = pendingBase = undefined;
    void noteActions?.updateReview();
    savedOnDevice = false;
    for (const url of images) URL.revokeObjectURL(url);
    images.clear();
    renderEditorSession();
    find('[data-note-panel]').hidden = true;
    find('[data-empty]').hidden = false;
    setStatus('');
    const url = new URL(location.href);
    url.searchParams.delete('id');
    history.replaceState(null, '', url);
    showPhoneReader(false);
    renderList();
  }

  async function warmNotes() {
    await Promise.allSettled((settings.notes ?? []).map(async note => {
      const handle = await repo.find(note.url);
      trackNote(note.id, handle);
    }));
    await repo.flush();
    renderList();
  }

  let updating;
  async function refresh() {
    if (!navigator.onLine) return;
    if (updating) return updating;
    updating = (async () => {
      const currentId = selected?.id;
      const response = await request('/workspace.json' + (currentId ? '?id=' + encodeURIComponent(currentId) : ''),
        { signal: AbortSignal.timeout(8000) });
      if (user && response.status === 401) { setAccount(); location.reload(); return; }
      if (!response.ok) return;
      const next = await response.json();
      const nextRecord = next.records.find(item => item.id === currentId);
      const sourcesChanged = JSON.stringify(settings.recoveries) !== JSON.stringify(next.recoveries) ||
        JSON.stringify(selected?.links) !== JSON.stringify(nextRecord?.links) ||
        JSON.stringify(selected?.intake) !== JSON.stringify(nextRecord?.intake);
      settings = next;
      if (search) search.stale = true;
      localStorage.setItem(accountKeyFor('workspace-config', user), JSON.stringify(settings));
      repo.updateRecords?.(settings.records.filter(record => record.url));
      if (user) noteFilters.updateViews(next.views ?? []);
      renderNavigation();
      renderList();
      if (currentId && selected?.id === currentId && !creating) {
        if (!nextRecord) {
          unsubscribe?.();
          selected = handle = undefined;
          void noteActions?.updateReview();
          renderEditorSession();
          find('[data-note-panel]').hidden = true;
          find('[data-empty]').hidden = false;
          setStatus('This record is unavailable');
          return;
        }
        selected = all().find(item => item.id === currentId) ?? selected;
        void noteActions?.updateReview(selected);
        find('[data-location]').textContent = displayLocation(selected);
        if (sourcesChanged) showSources(selected);
        updateConnection();
      }
      if ((settings.notes ?? []).some(note => !handles.has(note.id))) void warmNotes();
    })().catch(() => {}).finally(() => { updating = undefined; });
    return updating;
  }

  function fillFolders(input, folder) {
    const folders = settings.folders ?? [''];
    input.replaceChildren(...folders.map(path => new Option(path || 'Notes root', path)));
    if (!folders.includes(folder)) {
      const unavailable = new Option(folder + ' (unavailable)', folder);
      unavailable.disabled = true;
      input.add(unavailable);
    }
    input.value = folder;
  }

  async function openCapture(fromInput = false, destination, original, shared) {
    if (!await saveBeforeNavigation()) return;
    const inputRecord = fromInput && selected?.kind === 'input' ? selected : undefined;
    const upstream = inputRecord || original?.record;
    const draftKey = draftKeyFor(shared ? newDraftKey + ':shared:' + shared.id : upstream ? newDraftKey + ':' + upstream.id :
      destination === 'input' ? newDraftKey + ':data' : newDraftKey);
    const draft = readDraft(draftKey);
    creating = { draftKey, requestId: draft?.requestId ?? crypto.randomUUID(), sourceId: upstream?.id,
      properties: draft?.properties ?? {},
      returnReader: app.classList.contains('show-note') };
    titleInput.value = draft?.title ?? shared?.title ?? (original ? original.record.title.replace(/\.[^.]+$/, '') : inputRecord?.title) ?? '';
    kindInput.value = destination ?? draft?.kind ?? (!user && !inputRecord && selectedView === 'input' ? 'input' : 'knowledge');
    kindInput.closest('label').hidden = Boolean(user);
    fillFolders(folderInput, draft?.folder ?? (selectedView.startsWith('folder:') ? selectedView.slice(7) : ''));
    find('[data-folder-field]').hidden = kindInput.value !== 'knowledge';
    base = undefined;
    const stagedMarkdown = inputRecord && (handle?.doc().content ?? (split ? source.value : find('[data-record-body]').textContent));
    source.value = draft?.markdown ?? shared?.markdown ?? original?.markdown ?? (stagedMarkdown || '');
    if (split) {
      draftDetails.hidden = kindInput.value !== 'knowledge';
      draftDetails.open = Boolean(inputRecord);
      const fields = { ...fieldsFromMarkdown(source.value), ...creating.properties };
      for (const key of ['description', 'priority', 'tags']) {
        draftDetails.querySelector('[name=' + key + ']').value = Array.isArray(fields[key]) ? fields[key].join(', ') : fields[key] ?? '';
      }
      draftDetails.querySelector('[name=pinned]').checked = Boolean(fields.pinned);
      updateSplitWordCount(source.value);
    }
    load(source.value, { resetUndo: true });
    find('[data-title]').textContent = inputRecord ? 'File as note' : destination === 'input' ? 'Add data' : 'New note';
    find('[data-date]').textContent = '';
    sourceJump.hidden = true;
    find('[data-location]').textContent = '';
    find('[data-record-body]').hidden = find('[data-empty]').hidden = find('[data-sources]').hidden = true;
    if (split) find('#links').hidden = true;
    find('[data-note-panel]').hidden = false;
    showPhoneReader(true);
    renderEditorSession();
    setStatus(draft ? 'Draft saved on this device' : '');
    titleInput.focus();
    if (upstream || shared) onEdit();
    return true;
  }

  async function api(path, method, payload) {
    const response = await request(path, { method, ...(payload !== undefined && {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save the note');
    return result;
  }
  const postRecord = (path, payload) => api(path, 'POST', payload);

  async function createNote() {
    if (!creating || saving) return;
    const { requestId, sourceId, draftKey } = creating;
    const kind = kindInput.value;
    const folder = kind === 'knowledge' ? folderInput.value : undefined;
    const title = titleInput.value.trim();
    let markdown = currentMarkdown();
    if (!title || !markdown.trim()) { setStatus('Enter a title and note content'); return; }
    if (!navigator.onLine) { setStatus('Draft saved on this device. Reconnect to create the note.'); return; }
    if (kind === 'knowledge' && folderInput.selectedOptions[0]?.disabled) {
      setStatus('Choose an existing folder');
      return;
    }
    createButton.disabled = closeDraftButton.disabled = find('[data-draft-folder]').disabled = true;
    titleInput.disabled = kindInput.disabled = folderInput.disabled = true;
    const properties = creating.properties;
    if (draftDetails) for (const control of draftDetails.querySelectorAll('input, textarea, select')) control.disabled = true;
    editor.setEditable(false, false);
    source.readOnly = true;
    try {
      if (split && kind === 'knowledge') markdown = editNoteFrontmatter(markdown, title, { ...properties, title });
      saving = postRecord('/capture', { requestId, sourceId, kind, title, markdown, folder });
      const result = await saving;
      saving = undefined;
      creating = undefined;
      dirty = false;
      localStorage.removeItem(draftKey);
      draftError = false;
      renderEditorSession();
      selectedView = result.kind === 'input' ? 'input' : result.folder ? 'folder:' + result.folder : 'all';
      await refresh();
      await select(result);
    } catch (error) {
      await refresh();
      fillFolders(folderInput, folder ?? '');
      setStatus(error.message);
    } finally {
      saving = undefined;
      createButton.disabled = closeDraftButton.disabled = find('[data-draft-folder]').disabled = false;
      titleInput.disabled = kindInput.disabled = folderInput.disabled = false;
      if (draftDetails) for (const control of draftDetails.querySelectorAll('input, textarea, select')) control.disabled = false;
      if (prototype) renderEditing();
      else {
        source.readOnly = selected?.editable === false && !creating;
        if (creating) editor.setEditable(true, false);
      }
    }
  }

  find('[data-open-capture]').addEventListener('click', () => void openCapture(false, user ? 'knowledge' : undefined));
  find('[data-mobile-new]').addEventListener('click', () => void openCapture(false, user ? 'knowledge' : undefined));
  find('[data-add-data]').addEventListener('click', () => void openCapture(false, 'input'));
  find('[data-file-input]').addEventListener('click', () => void openCapture(true));
  titleInput.addEventListener('input', onEdit);
  folderInput.addEventListener('change', onEdit);
  if (draftDetails) draftDetails.addEventListener('input', event => {
    const field = event.target;
    creating.properties[field.name] = field.type === 'checkbox' ? field.checked : field.value;
    onEdit();
  });
  kindInput.addEventListener('change', () => {
    find('[data-folder-field]').hidden = kindInput.value !== 'knowledge';
    if (draftDetails) draftDetails.hidden = kindInput.value !== 'knowledge';
    onEdit();
  });

  const moveDialog = find('[data-move-dialog]');
  const moveFolder = moveDialog.querySelector('select');
  const moveStatus = find('[data-move-status]');
  find('[data-move]').addEventListener('click', async () => {
    await refresh();
    if (!handle || selected.fileStatus || creating || !await saveBeforeNavigation()) return;
    fillFolders(moveFolder, selected.folder);
    moveStatus.textContent = '';
    moveDialog.showModal();
  });
  find('[data-close-move]').addEventListener('click', () => moveDialog.close());
  async function moveNote(folder, record = selected) {
    const { id, folder: from } = record;
    const moved = await postRecord('/move', { id, from, folder });
    selectedView = moved.folder ? 'folder:' + moved.folder : 'root';
    await refresh();
    await select(moved);
    setStatus('Note moved');
  }
  moveDialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    const folder = moveFolder.value;
    button.disabled = true;
    try {
      await moveNote(folder);
      moveDialog.close();
    } catch (error) {
      await refresh();
      fillFolders(moveFolder, folder);
      moveStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  find('[data-restore-file]').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (!await saveBeforeNavigation()) return;
    button.disabled = true;
    try {
      const restored = await postRecord('/restore-file', { id: selected.id });
      await refresh();
      await select(restored);
      setStatus('File restored to the vault');
    } catch (error) {
      setStatus(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const propertiesDialog = find('[data-properties-dialog]');
  const propertiesForm = propertiesDialog.querySelector('form');
  const propertiesStatus = find('[data-properties-status]');
  let propertiesBase;
  find('[data-properties]').addEventListener('click', async () => {
    if (!await saveBeforeNavigation()) return;
    propertiesBase = { markdown: handle.doc().content, heads: handle.heads() };
    const fields = fieldsFromMarkdown(propertiesBase.markdown);
    for (const [key] of propertyFields) {
      propertiesForm.elements.namedItem(key).value = key === 'tags' ? fields.tags?.join(', ') ?? '' : fields[key] ?? '';
    }
    propertiesStatus.textContent = '';
    propertiesDialog.showModal();
  });
  find('[data-close-properties]').addEventListener('click', () => propertiesDialog.close());
  propertiesForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      const fields = Object.fromEntries(new FormData(propertiesForm));
      const markdown = editProperties(propertiesBase.markdown, fields);
      if (markdown !== propertiesBase.markdown) {
        mergeMarkdownEdit(handle, propertiesBase.heads, propertiesBase.markdown, markdown);
        await repo.flush();
        savedOnDevice = true;
        loadEditor();
        setStatus('Properties saved on this device');
        updateConnection();
      }
      propertiesDialog.close();
    } catch (error) {
      propertiesStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  const historyDialog = find('[data-history-dialog]');
  const revisionInput = find('[data-revisions]');
  const restoreButton = find('[data-restore]');
  const historyStatus = find('[data-history-status]');
  function showRevision() {
    historyStatus.textContent = '';
    const markdown = revisionInput.value ? handle.view([revisionInput.value]).doc().content : handle.doc().content;
    find('[data-history-current]').textContent = handle.doc().content;
    find('[data-revision-preview]').textContent = markdown;
    restoreButton.disabled = !revisionInput.value || markdown === handle.doc().content;
  }
  find('[data-history]').addEventListener('click', async () => {
    if (!await saveBeforeNavigation()) return;
    const document = handle.doc();
    const revisions = getAllChanges(document).map(decodeChange).reverse();
    revisionInput.replaceChildren(new Option('Current version', ''), ...revisions.map((revision, index) => {
      const date = revision.time > 0 ? new Date(revision.time * 1000).toLocaleString() : 'Time unavailable';
      return new Option((revision.message || 'Revision ' + (revisions.length - index)) + ' · ' + date, encodeHeads([revision.hash])[0]);
    }));
    if (revisions.length) revisionInput.selectedIndex = 1;
    showRevision();
    historyDialog.showModal();
  });
  find('[data-close-history]').addEventListener('click', () => historyDialog.close());
  revisionInput.addEventListener('change', showRevision);
  restoreButton.addEventListener('click', async () => {
    const markdown = handle.view([revisionInput.value]).doc().content;
    const current = handle.doc().content;
    restoreButton.disabled = true;
    try {
      mergeMarkdownEdit(handle, handle.heads(), current, markdown);
      await repo.flush();
      savedOnDevice = true;
      historyDialog.close();
      loadEditor();
      setStatus('Restored as a new version');
      updateConnection();
    } catch (error) {
      historyStatus.textContent = error.message;
      restoreButton.disabled = false;
    }
  });

  find('[data-menu]').addEventListener('click', () => {
    find('[data-menu]').setAttribute('aria-expanded', String(app.classList.toggle('show-menu')));
  });
  function showPhoneReader(value) {
    app.classList.toggle('show-note', value);
    app.classList.remove('show-menu');
    if (!app.dataset.prototype || phone.matches) find('[data-menu]').setAttribute('aria-expanded', 'false');
    find('[data-back]').hidden = !value;
    find('[data-phone-library]').setAttribute('aria-pressed', String(!value));
    find('[data-phone-reader]').setAttribute('aria-pressed', String(value));
    if (prototype) prototype.navigate(value);
    if (split) split.navigate(value);
  }
  async function showLibrary() { if (await saveBeforeNavigation()) showPhoneReader(false); }
  find('[data-back]').addEventListener('click', showLibrary);
  if (split) {
    find('#close-item').addEventListener('click', () => void closeSplitRecord());
    find('[data-split-all-notes]').addEventListener('click', () => {
      noteFilters.clear();
      find('[data-views] button').click();
    });
  }
  find('[data-phone-library]').addEventListener('click', showLibrary);
  find('[data-phone-reader]').addEventListener('click', () => { if (selected) showPhoneReader(true); });
  find('[data-phone-sources]').addEventListener('click', () => {
    if (find('[data-sources]').hidden) return;
    showPhoneReader(true);
    find('[data-sources]').scrollIntoView({ block: 'start' });
  });
  filter.addEventListener('input', renderList);
  find('[data-sort]').addEventListener('change', renderList);
  if (prototype) {
    app.addEventListener('prototypechange', () => {
      if (handle || creating) renderEditorPresentation();
      renderNavigation();
      renderList();
    });
    phone.addEventListener('change', () => {
      if (handle || creating) renderEditorPresentation();
    });
  }
  function connection() {
    updateConnection();
    renderList();
    if (navigator.onLine) {
      void refresh();
      if (selected) showSources(selected);
    }
  }
  window.addEventListener('online', connection);
  window.addEventListener('offline', connection);
  noteActions = mountNoteActions({
    container, actions: split ? find('#actions > div') : find('.reader-actions'),
    libraryActions: split ? find('[data-folders]').parentElement : find('.folio-index'),
    noticeAnchor: split ? find('#record .hd') : find('.reader-actions'), api, request,
    flush: async () => {
      if (!await saveBeforeNavigation()) return false;
      if (selected?.url && repo.syncRecord) await repo.syncRecord(selected.url);
      return true;
    },
    current: () => ({ record: selected && { ...selected, title: recordTitle(selected) }, markdown: currentMarkdown() }),
    notes: () => all().filter(record => record.kind === 'knowledge').map(record => ({ ...record, title: recordTitle(record) })),
    refresh, setStatus,
    onDeleted: async () => {
      await closeSplitRecord();
      await refresh();
      setStatus('Note moved to Deleted');
    },
    onRestored: async record => {
      await refresh();
      await select(record);
      setStatus('Note restored');
    },
    onRename: async () => { await refresh(); setStatus('File renamed'); },
    insertImage(path, alt) {
      if (sourceMode) {
        const caption = alt.replace(/[\\\[\]\r\n]/g, ' ');
        source.setRangeText('\n\n![' + caption + '](' + path + ')\n\n', source.selectionStart, source.selectionEnd, 'end');
        onEdit();
      } else editor.chain().focus().setImage({ src: path, alt }).run();
    }
  });
  if (user || split) {
    find('[data-account]').hidden = !user;
    find('[data-new-folder]').hidden = find('[data-draft-folder]').hidden = false;
    mountHostedControls(container, { user, mcpEnabled: settings.mcpEnabled, googleSignIn: settings.googleSignIn,
      googleAdminsManaged: settings.googleAdminsManaged, api,
      listFolders: () => settings.folders,
      current: () => ({ record: selected, folder: selectedView.startsWith('folder:') ? selectedView.slice(7) : '',
        draftFolder: folderInput.value }),
      refresh, flush: saveBeforeNavigation,
      signOut: async () => { await api('/api/logout', 'POST'); setAccount(); location.reload(); },
      selectSource: async record => { selectedView = 'raw'; await refresh(); await select(record); },
      selectFolder: async folder => {
        if (split) {
          const parts = folder.split('/');
          for (let index = 1; index < parts.length; index++) closedFolders.delete(parts.slice(0, index).join('/'));
        }
        selectedView = folder ? 'folder:' + folder : 'all';
        await refresh();
        if (!split?.drawerOpen) showPhoneReader(false);
      },
      selectDraftFolder: folder => {
        if (!creating) return;
        settings.folders = [...new Set([...settings.folders, folder])].sort((a, b) => a.localeCompare(b));
        fillFolders(folderInput, folder);
        onEdit();
        renderNavigation();
      }
    });
  }
  updateConnection();
  showPhoneReader(false);
  renderNavigation();
  renderList();
  const requested = route.get('id');
  const initial = requested ? all().find(record => record.id === requested) : split && phone.matches ? undefined : settings.note;
  if (initial) {
    if (initial.kind !== 'knowledge') selectedView = initial.kind;
    await select(initial, { navigate: false, mobile: Boolean(requested) });
    renderNavigation();
  }
  const incoming = route.get('incoming-share');
  if (incoming) void openIncomingShare({
    container, id: incoming, api, setStatus,
    openDraft: (title, markdown) => openCapture(false, 'knowledge', undefined, { id: incoming, title, markdown }),
    selectSource: async record => { selectedView = 'raw'; await refresh(); await select(record); }
  }).catch(() => setStatus('Could not open the shared content. Try sharing again.'));
  void warmNotes();
  setInterval(() => void refresh(), 5000);
}
