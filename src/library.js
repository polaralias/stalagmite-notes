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

const newDraftKey = 'workspace-new-note';
const themeKey = 'workspace-theme';
const themes = ['studio', 'current', 'signal'];
const labels = { all: 'Notes', knowledge: 'Notes', input: 'Data', raw: 'Source' };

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
  const phone = matchMedia('(max-width: 700px)');
  function setPresentation() {
    document.documentElement.dataset.workspaceUi = phone.matches ? 'phone' : 'desktop';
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
  const filtersPanel = find('[data-note-filters]');
  const noteFilters = mountNoteFilters(filtersPanel, () => {
    renderList();
    renderSavedViewLinks();
  }, user && { views: settings.views ?? [], write: async (method, body) =>
    (await api('/api/views', method, body)).views });
  const app = find('.folio');
  const filter = find('input[type=search]');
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
  const themeInput = find('[data-theme]');
  themeInput.value = theme;
  setTheme(theme);
  themeInput.addEventListener('change', () => localStorage.setItem(themeKey, setTheme(themeInput.value)));
  const createButton = find('[data-create]');
  const mode = find('[data-mode]');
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
  let savedOnDevice = false;
  const images = new Set();
  let recoveryUrl;
  let recoveryRequest = 0;

  find('[data-close-recovery]').addEventListener('click', () => recoveryDialog.close());
  recoveryDialog.addEventListener('close', () => {
    recoveryRequest++;
    if (recoveryUrl) URL.revokeObjectURL(recoveryUrl);
    recoveryUrl = undefined;
  });

  function setStatus(text) { status.textContent = text; }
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
  }
  function currentMarkdown() {
    const markdown = sourceMode ? source.value : serialize();
    return sourceMode && base?.markdown.includes('\r\n') ? markdown.replace(/\r?\n/g, '\r\n') : markdown;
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
    undo: chain => chain.undo(),
    redo: chain => chain.redo()
  };
  const { editor, load, serialize } = createNoteEditor(editorElement, onEdit, ({ editor: current }) => {
    for (const key of ['bold', 'italic', 'heading', 'list', 'task']) {
      const type = { list: 'bulletList', task: 'taskList' }[key] ?? key;
      find('[data-format=' + key + ']').setAttribute('aria-pressed', String(current.isActive(type)));
    }
  });

  function setMode(value) {
    sourceMode = value;
    mode.setAttribute('aria-pressed', String(value));
    mode.textContent = value ? 'Visual' : 'Markdown';
    source.hidden = !value;
    editorElement.hidden = value;
    for (const button of toolbar.querySelectorAll('[data-format]')) button.disabled = value;
    renderOutline();
  }

  mode.addEventListener('click', () => {
    if (sourceMode) load(source.value);
    else source.value = serialize();
    setMode(!sourceMode);
  });
  source.addEventListener('input', onEdit);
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

  function renderEditorSession() {
    const drafting = Boolean(creating);
    const editable = drafting || Boolean(handle && selected?.editable !== false);
    const visible = drafting || Boolean(handle);
    app.classList.toggle('creating-note', drafting);
    reader.classList.toggle('is-creating', drafting);
    reader.classList.toggle('has-formatting', editable);
    editor.setEditable(editable, false);
    source.readOnly = !editable;
    if (editable) {
      editor.view.dom.setAttribute('role', 'textbox');
      editor.view.dom.setAttribute('aria-label', 'Visual Markdown editor');
      editor.view.dom.setAttribute('aria-multiline', 'true');
    } else {
      editor.view.dom.removeAttribute('role');
      editor.view.dom.removeAttribute('aria-label');
      editor.view.dom.removeAttribute('aria-multiline');
    }
    find('[data-history]').hidden = drafting || !handle;
    find('[data-properties]').hidden = drafting || !handle || !editable;
    find('[data-share]').hidden = !user || drafting || !handle || !selected?.canShare;
    find('[data-file-input]').hidden = drafting || selected?.kind !== 'input';
    captureFields.hidden = closeDraftButton.hidden = createButton.hidden = !drafting;
    mode.hidden = !visible;
    toolbar.hidden = !editable;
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
    properties.set(id, noteProperties(opened.doc().content));
    opened.on('change', () => {
      contents.set(id, opened.doc().content);
      properties.set(id, noteProperties(opened.doc().content));
      renderList();
    });
  }

  async function flushNote() {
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
        const heads = mergeMarkdownEdit(currentHandle, editBase.heads, editBase.markdown, markdown);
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
    if (selectedView === 'raw' || selectedView === 'input') return record.kind === selectedView;
    if (record.kind !== 'knowledge') return false;
    if (selectedView === 'all') return noteFilters.matches(properties.get(record.id));
    const folder = selectedView.slice('folder:'.length);
    return record.folder === folder || record.folder?.startsWith(folder + '/');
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

  function renderList() {
    const onNotes = selectedView === 'all';
    const folderSelected = selectedView.startsWith('folder:');
    find('[data-delete-folder]').hidden = !user || !folderSelected;
    find('[data-add-data]').hidden = !user || selectedView !== 'input';
    find('[data-upload-source]').hidden = !user || selectedView !== 'raw';
    filtersPanel.hidden = !onNotes;
    if (onNotes) noteFilters.updateTags(properties.values());
    const preset = onNotes ? noteFilters.preset : '';
    const query = filter.value.toLocaleLowerCase().trim();
    const items = all().filter(record => inView(record) && (!query ||
      [record.title, record.folder, contents.get(record.id), properties.get(record.id)?.project]
        .some(value => value != null && String(value).toLocaleLowerCase().includes(query))));
    const sortControl = find('[data-sort]');
    sortControl.hidden = Boolean(preset);
    const sort = sortControl.value;
    items.sort((a, b) => propertyOrder(a, b, preset) || (sort === 'name' ? a.title.localeCompare(b.title) :
      ((a.createdAt ?? '').localeCompare(b.createdAt ?? '') * (sort === 'old' ? 1 : -1)) || a.title.localeCompare(b.title)));
    const list = find('[data-document-list]');
    list.replaceChildren();
    const incomplete = !navigator.onLine && (query || (onNotes && noteFilters.active)) &&
      (settings.notes ?? []).some(note => !contents.has(note.id));
    find('[data-result-count]').textContent = items.length + (items.length === 1 ? ' record' : ' records') +
      (incomplete ? ' · Offline copy incomplete' : '');
    if (!items.length) list.append(labelNode('li', 'no-results', query || (onNotes && noteFilters.active) ?
      'No matching records.' : 'Nothing in this view yet.'));
    for (const record of items) {
      const row = labelNode('li');
      const button = labelNode('button', 'record-row');
      button.type = 'button';
      if (record.id === selected?.id) button.setAttribute('aria-current', 'true');
      const top = labelNode('span', 'row-heading');
      top.append(labelNode('strong', '', record.title), labelNode('span', 'row-date', formatDate(record.createdAt)));
      const preview = excerpt(contents.get(record.id));
      const fields = properties.get(record.id) ?? {};
      const details = preset === 'awaiting' ? [fields.project, fields['follow-up'] || 'No follow-up date'] :
        preset === 'quotes' ? [fields.project, fields.currency, Number.isFinite(fields.price) ? fields.price : 'No price'] : [];
      details.push(fields.priority, ...(fields.tags ?? []));
      const meta = labelNode('span', 'row-meta', record.folder?.split('/').at(-1) ||
        ({ raw: 'Original', input: 'Input', knowledge: 'Knowledge' }[record.kind]));
      button.append(top);
      const metadata = details.filter(value => value != null && value !== '').join(' · ');
      if (metadata) button.append(labelNode('span', 'row-filter-meta', metadata));
      if (preview) button.append(labelNode('span', 'row-preview', preview));
      if (!preview || record.folder) button.append(meta);
      button.addEventListener('click', () => void select(record));
      row.append(button);
      list.append(row);
    }
  }

  function renderNavigation() {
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
      if (count !== undefined) button.append(labelNode('span', 'view-count', String(count)));
      if (selectedView === value) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', async () => {
        if (!await saveBeforeNavigation()) return;
        selectedView = value;
        find('[data-index-status]').textContent = '';
        filter.value = '';
        showPhoneReader(false);
        renderNavigation();
        renderList();
      });
      parent.append(button);
    }
    add(views, 'all', 'Notes', 'layers', all().filter(record => record.kind === 'knowledge').length);
    add(views, 'input', 'Data', 'inbox', all().filter(record => record.kind === 'input').length);
    add(views, 'raw', 'Source', 'files', all().filter(record => record.kind === 'raw').length);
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
      add(folders, 'folder:' + path, parts.at(-1), 'folder', count, parts.length - 1);
    }
    if (!counts.size) folders.append(labelNode('p', 'no-folders', 'No folders yet'));
    renderSavedViewLinks();
    find('[data-index-title]').textContent = labels[selectedView] ??
      selectedView.slice('folder:'.length).split('/').at(-1);
  }

  function renderSavedViewLinks() {
    const links = find('[data-saved-view-links]');
    const options = noteFilters.viewOptions();
    links.closest('section').hidden = !options.length;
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
          showPhoneReader(false);
          noteFilters.selectView(key);
          renderNavigation();
          if (phone.matches) filtersPanel.querySelector('summary').focus();
        });
        return button;
      }));
    }
    for (const button of links.children) {
      button.setAttribute('aria-pressed', String(selectedView === 'all' && noteFilters.selectedView === button.dataset.view));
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
    links.replaceChildren();
    const related = record.kind === 'raw' ? [record] : record.links.map(id => all().find(item => item.id === id)).filter(Boolean);
    const raw = related.filter(item => item.kind === 'raw');
    rawStatus.hidden = !raw.length;
    const recovery = settings.note?.id === record.id ? settings.recoveries ?? [] : [];
    find('[data-source-heading]').textContent = recovery.length ? 'Sources and recovery' : 'Sources';
    find('[data-sources]').hidden = !related.length && !recovery.length;
    find('[data-phone-sources]').disabled = find('[data-sources]').hidden;
    for (const item of related) {
      const row = labelNode('div', 'source-row');
      const icon = labelNode('span', 'source-icon');
      icon.innerHTML = symbols[item.kind === 'raw' ? 'files' : 'note'];
      row.append(icon);
      const label = labelNode('span', 'source-label');
      label.append(labelNode('strong', '', item.title), labelNode('small', '', labels[item.kind]));
      row.append(label);
      const open = labelNode('button', 'quiet', item.kind === 'raw' ? 'Open original' : 'Open');
      open.type = 'button';
      const display = labelNode('div', 'original-preview');
      open.addEventListener('click', async () => {
        if (item.kind !== 'raw') return void select(item);
        const bytes = await rawAdapter(item).read();
        if (!bytes) { rawStatus.textContent = 'Original unavailable on this device'; return; }
        const url = URL.createObjectURL(bytes);
        images.add(url);
        if (['image/png', 'image/jpeg'].includes(bytes.type)) {
          const image = document.createElement('img');
          image.alt = item.title;
          image.src = url;
          display.replaceChildren(image);
        } else {
          const download = labelNode('a', '', 'Download ' + item.title);
          download.href = url;
          download.download = item.title;
          display.replaceChildren(download);
        }
      });
      row.append(open);
      links.append(row, display);
    }
    if (record.kind === 'raw' && record.intake) {
      const intake = labelNode('div', 'source-intake');
      const { status: intakeStatus, dataId, error } = record.intake;
      intake.append(labelNode('p', '', intakeStatus === 'complete' ? 'Extraction complete' :
        intakeStatus === 'failed' ? 'Extraction failed. ' + (error ?? '') : 'Extraction queued'));
      const data = all().find(item => item.id === dataId);
      if (data) {
        const open = labelNode('button', 'quiet', 'Open extracted Data');
        open.type = 'button';
        open.addEventListener('click', () => void select(data));
        intake.append(open);
      }
      if (intakeStatus === 'failed' && record.editable) {
        const retry = labelNode('button', 'quiet', 'Retry extraction');
        retry.type = 'button';
        retry.addEventListener('click', async () => {
          retry.disabled = true;
          try { await api('/api/records/' + record.id + '/extract', 'POST'); await refresh(); }
          catch (error) { setStatus(error.message); retry.disabled = false; }
        });
        intake.append(retry);
      }
      links.append(intake);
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
    if (raw.length) Promise.all(raw.map(item => rawAdapter(item).sync())).then(() => {
      if (selected?.id === record.id) rawStatus.textContent = raw.length === 1 ? 'Original available offline' : 'Originals available offline';
    }).catch(() => {
      if (selected?.id === record.id) rawStatus.textContent = 'Some originals are unavailable on this device';
    });
  }

  async function select(record, { navigate = true, mobile = true } = {}) {
    if (!await saveBeforeNavigation()) return;
    const generation = ++renderId;
    unsubscribe?.();
    unsubscribe = undefined;
    selected = record;
    handle = undefined;
    savedOnDevice = false;
    renderEditorSession();
    find('[data-empty]').hidden = true;
    find('[data-note-panel]').hidden = true;
    if (mobile) showPhoneReader(true);
    app.classList.remove('show-menu');
    find('[data-back]').hidden = !mobile;
    find('[data-title]').textContent = record.title;
    find('[data-date]').textContent = formatDate(record.createdAt);
    find('[data-location]').textContent = record.folder ? record.folder.replaceAll('/', ' / ') :
      labels[record.kind];
    setStatus('Opening record');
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
        body.textContent = text;
        body.hidden = !text;
      }
      if (generation !== renderId) return;
      find('[data-note-panel]').hidden = false;
      showSources(record);
      if (!dirty) setStatus('');
      updateConnection();
      reader.scrollTop = 0;
    } catch {
      if (generation === renderId) setStatus('This record is unavailable on this device');
    }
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
      localStorage.setItem(accountKeyFor('workspace-config', user), JSON.stringify(settings));
      repo.updateRecords?.(settings.records.filter(record => record.url));
      if (user) noteFilters.updateViews(next.views ?? []);
      renderNavigation();
      renderList();
      if (currentId && selected?.id === currentId && !creating) {
        if (user && !nextRecord) {
          unsubscribe?.();
          selected = handle = undefined;
          renderEditorSession();
          find('[data-note-panel]').hidden = true;
          find('[data-empty]').hidden = false;
          setStatus('This record is unavailable');
          return;
        }
        selected = all().find(item => item.id === currentId) ?? selected;
        find('[data-location]').textContent = selected.folder ? selected.folder.replaceAll('/', ' / ') : labels[selected.kind];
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

  async function openCapture(fromInput = false, destination) {
    if (!await saveBeforeNavigation()) return;
    const inputRecord = fromInput && selected?.kind === 'input' ? selected : undefined;
    const draftKey = draftKeyFor(inputRecord ? newDraftKey + ':' + inputRecord.id :
      destination === 'input' ? newDraftKey + ':data' : newDraftKey);
    const draft = readDraft(draftKey);
    creating = { draftKey, requestId: draft?.requestId ?? crypto.randomUUID(), sourceId: inputRecord?.id,
      returnReader: app.classList.contains('show-note') };
    titleInput.value = draft?.title ?? inputRecord?.title ?? '';
    kindInput.value = destination ?? draft?.kind ?? (!user && !inputRecord && selectedView === 'input' ? 'input' : 'knowledge');
    kindInput.closest('label').hidden = Boolean(user);
    fillFolders(folderInput, draft?.folder ?? (selectedView.startsWith('folder:') ? selectedView.slice(7) : ''));
    find('[data-folder-field]').hidden = kindInput.value !== 'knowledge';
    base = undefined;
    source.value = draft?.markdown ?? (inputRecord ? handle?.doc().content ?? find('[data-record-body]').textContent : '');
    load(source.value, { resetUndo: true });
    find('[data-title]').textContent = inputRecord ? 'File as note' : destination === 'input' ? 'Add data' : 'New note';
    find('[data-date]').textContent = '';
    find('[data-location]').textContent = '';
    find('[data-record-body]').hidden = find('[data-empty]').hidden = find('[data-sources]').hidden = true;
    find('[data-note-panel]').hidden = false;
    showPhoneReader(true);
    renderEditorSession();
    setStatus(draft ? 'Draft saved on this device' : '');
    titleInput.focus();
    if (inputRecord) onEdit();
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
    const markdown = currentMarkdown();
    if (!title || !markdown.trim()) { setStatus('Enter a title and note content'); return; }
    if (!navigator.onLine) { setStatus('Draft saved on this device. Reconnect to create the note.'); return; }
    if (kind === 'knowledge' && folderInput.selectedOptions[0]?.disabled) {
      setStatus('Choose an existing folder');
      return;
    }
    createButton.disabled = closeDraftButton.disabled = find('[data-draft-folder]').disabled = true;
    titleInput.disabled = kindInput.disabled = folderInput.disabled = true;
    editor.setEditable(false, false);
    source.readOnly = true;
    try {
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
      source.readOnly = selected?.editable === false && !creating;
      if (creating) editor.setEditable(true, false);
    }
  }

  find('[data-open-capture]').addEventListener('click', () => void openCapture(false, user ? 'knowledge' : undefined));
  find('[data-mobile-new]').addEventListener('click', () => void openCapture(false, user ? 'knowledge' : undefined));
  find('[data-add-data]').addEventListener('click', () => void openCapture(false, 'input'));
  find('[data-file-input]').addEventListener('click', () => void openCapture(true));
  titleInput.addEventListener('input', onEdit);
  folderInput.addEventListener('change', onEdit);
  kindInput.addEventListener('change', () => {
    find('[data-folder-field]').hidden = kindInput.value !== 'knowledge';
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
  moveDialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    const { id, folder: from } = selected;
    const folder = moveFolder.value;
    button.disabled = true;
    try {
      const moved = await postRecord('/move', { id, from, folder });
      selectedView = moved.folder ? 'folder:' + moved.folder : 'all';
      await refresh();
      await select(moved);
      moveDialog.close();
      setStatus('Note moved');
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
    const fields = noteProperties(propertiesBase.markdown);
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
      const markdown = editProperties(propertiesBase.markdown, Object.fromEntries(new FormData(propertiesForm)));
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
      return new Option('Revision ' + (revisions.length - index) + ' · ' + date, encodeHeads([revision.hash])[0]);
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
    find('[data-menu]').setAttribute('aria-expanded', 'false');
    find('[data-back]').hidden = !value;
    find('[data-phone-library]').setAttribute('aria-pressed', String(!value));
    find('[data-phone-reader]').setAttribute('aria-pressed', String(value));
  }
  async function showLibrary() { if (await saveBeforeNavigation()) showPhoneReader(false); }
  find('[data-back]').addEventListener('click', showLibrary);
  find('[data-phone-library]').addEventListener('click', showLibrary);
  find('[data-phone-reader]').addEventListener('click', () => { if (selected) showPhoneReader(true); });
  find('[data-phone-sources]').addEventListener('click', () => {
    if (find('[data-sources]').hidden) return;
    showPhoneReader(true);
    find('[data-sources]').scrollIntoView({ block: 'start' });
  });
  filter.addEventListener('input', renderList);
  find('[data-sort]').addEventListener('change', renderList);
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
  if (user) {
    find('[data-account]').hidden = false;
    find('[data-new-folder]').hidden = find('[data-draft-folder]').hidden = false;
    mountHostedControls(container, { user, mcpEnabled: settings.mcpEnabled, api,
      listFolders: () => settings.folders,
      current: () => ({ record: selected, folder: selectedView.startsWith('folder:') ? selectedView.slice(7) : '',
        draftFolder: folderInput.value }),
      refresh, flush: saveBeforeNavigation,
      signOut: async () => { await api('/api/logout', 'POST'); setAccount(); location.reload(); },
      selectSource: async record => { selectedView = 'raw'; await refresh(); await select(record); },
      selectFolder: async folder => {
        selectedView = folder ? 'folder:' + folder : 'all';
        await refresh();
        showPhoneReader(false);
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
  const initial = requested ? all().find(record => record.id === requested) : settings.note;
  if (initial) {
    if (initial.kind !== 'knowledge') selectedView = initial.kind;
    await select(initial, { navigate: false, mobile: Boolean(requested) });
    renderNavigation();
  }
  void warmNotes();
  setInterval(() => void refresh(), 5000);
}
