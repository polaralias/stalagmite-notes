import '@fontsource-variable/dm-sans';
import '@fontsource-variable/newsreader';
import './icons.css';
import { createNoteEditor } from './note-editor.js';
import { mergeMarkdownEdit } from './markdown-edit.js';
import './library.css';

const catalogKey = 'workspace-config';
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
  container.innerHTML = `
    <div class="folio">
      <header class="folio-mobilebar">
        <button class="icon-button" data-menu aria-label="Open folders"><i class="ph ph-list" aria-hidden="true"></i></button>
        <span>Margin</span>
        <button class="icon-button" data-back aria-label="Back to notes" hidden><i class="ph ph-list-bullets" aria-hidden="true"></i></button>
        <button class="icon-button" data-mobile-new aria-label="New note"><i class="ph ph-plus" aria-hidden="true"></i></button>
      </header>
      <aside class="folio-sidebar">
        <div class="folio-brand"><span class="brand-mark"><i class="ph ph-book-open" aria-hidden="true"></i></span><strong>Margin</strong></div>
        <button class="primary capture" data-open-capture><i class="ph ph-plus" aria-hidden="true"></i> New note</button>
        <nav aria-label="Library">
          <h2>Workspace</h2>
          <div data-views></div>
          <h2>Folders</h2>
          <div data-folders></div>
        </nav>
        <div class="folio-connection"><i class="ph ph-cloud-check" aria-hidden="true"></i><span data-connection>Online</span></div>
      </aside>
      <main class="folio-content">
        <section class="folio-index" aria-label="Documents">
          <header class="index-top">
            <h2 data-index-title>All notes</h2>
            <label class="search-field"><i class="ph ph-magnifying-glass" aria-hidden="true"></i>
              <input type="search" placeholder="Search notes" aria-label="Search notes">
            </label>
            <div class="index-controls">
              <span data-result-count></span>
              <select data-sort aria-label="Sort order"><option value="new">Newest first</option><option value="name">Title A-Z</option><option value="old">Oldest first</option></select>
            </div>
          </header>
          <ol data-document-list></ol>
        </section>
        <section class="folio-reader" aria-label="Reader">
          <div class="reader-bar">
            <span data-location></span>
            <span role="status" data-save-status></span>
          </div>
          <div class="reader-inner" data-note-panel hidden>
            <h1 data-title></h1>
            <p class="document-date" data-date></p>
            <div class="editor-toolbar" role="toolbar" aria-label="Markdown formatting">
              <button type="button" class="icon-button" data-format="bold" aria-label="Bold" title="Bold"><i class="ph ph-text-b" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="italic" aria-label="Italic" title="Italic"><i class="ph ph-text-italic" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="heading" aria-label="Heading" title="Heading"><i class="ph ph-text-h-two" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="list" aria-label="Bullet list" title="Bullet list"><i class="ph ph-list-bullets" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="task" aria-label="Checklist" title="Checklist"><i class="ph ph-check-square" aria-hidden="true"></i></button>
              <button type="button" class="icon-button" data-format="undo" aria-label="Undo" title="Undo"><i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i></button>
              <button type="button" class="quiet" data-mode aria-pressed="false">Markdown</button>
              <button type="button" class="primary save" data-save>Save</button>
            </div>
            <div data-editor></div>
            <textarea data-markdown aria-label="Full Markdown source" spellcheck="false" hidden></textarea>
            <pre class="read-only" data-record-body hidden></pre>
            <section class="folio-sources" data-sources hidden>
              <h2 data-source-heading>Sources</h2>
              <div data-related></div>
              <p data-raw-status role="status" hidden></p>
            </section>
          </div>
          <div class="folio-empty" data-empty><i class="ph ph-file-text" aria-hidden="true"></i><p>Choose a record to open it.</p></div>
        </section>
      </main>
    </div>
    <dialog class="folio-dialog">
      <form>
        <header><h2>New note</h2><button type="button" class="icon-button" data-cancel aria-label="Close"><i class="ph ph-x" aria-hidden="true"></i></button></header>
        <label>Title<input name="title" required maxlength="180" autofocus></label>
        <label>Destination<select name="kind"><option value="input">Input inbox</option><option value="knowledge">Knowledge</option></select></label>
        <label data-folder-field hidden>Folder<input name="folder" maxlength="240" placeholder="e.g. Projects/Garden room"></label>
        <label>Markdown<textarea name="markdown" required rows="5" maxlength="65536"></textarea></label>
        <p role="status" data-capture-status></p>
        <button type="submit" class="primary">Create note</button>
      </form>
    </dialog>
    <dialog class="folio-dialog recovery-dialog" aria-labelledby="recovery-title">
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
  const app = find('.folio');
  const filter = find('input[type=search]');
  const status = find('[data-save-status]');
  const source = find('[data-markdown]');
  const editorElement = find('[data-editor]');
  const toolbar = find('.editor-toolbar');
  const reader = find('.folio-reader');
  const modal = find('dialog:not(.recovery-dialog)');
  const recoveryDialog = find('.recovery-dialog');
  const form = modal.querySelector('form');
  const captureStatus = find('[data-capture-status]');
  const saveButton = find('[data-save]');
  const mode = find('[data-mode]');
  const all = () => settings.records ?? [];
  const contents = new Map();
  const handles = new Map();
  const originalCache = new Map();
  let selectedView = route.get('view') === 'input' ? 'input' : 'all';
  let selected;
  let renderId = 0;
  let handle;
  let unsubscribe;
  let base;
  let dirty = false;
  let saving = false;
  let sourceMode = false;
  let requestId;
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
  function onEdit() { dirty = true; setStatus('Unsaved changes'); }
  const commands = {
    bold: chain => chain.toggleBold(),
    italic: chain => chain.toggleItalic(),
    heading: chain => chain.toggleHeading({ level: 2 }),
    list: chain => chain.toggleBulletList(),
    task: chain => chain.toggleTaskList(),
    undo: chain => chain.undo()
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

  function loadEditor() {
    const markdown = handle.doc().content;
    base = { markdown, heads: handle.heads() };
    contents.set(selected.id, markdown);
    source.value = markdown;
    load(markdown);
  }

  function trackNote(id, opened) {
    if (handles.has(id)) return;
    handles.set(id, opened);
    contents.set(id, opened.doc().content);
    opened.on('change', () => {
      contents.set(id, opened.doc().content);
      renderList();
    });
  }

  saveButton.addEventListener('click', async () => {
    if (!dirty || saving || !handle) return;
    saving = true;
    saveButton.disabled = true;
    try {
      let markdown = sourceMode ? source.value : serialize();
      if (sourceMode && base.markdown.includes('\r\n')) markdown = markdown.replace(/\r?\n/g, '\r\n');
      if (new TextEncoder().encode(markdown).length > 64 * 1024) throw new Error('Keep this note under 64 KiB');
      if (markdown !== base.markdown) mergeMarkdownEdit(handle, base.heads, base.markdown, markdown);
      await repo.flush();
      dirty = false;
      loadEditor();
      renderList();
      setStatus('Saved on this device');
    } catch (error) {
      setStatus(error.message);
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  });

  function inView(record) {
    if (selectedView === 'raw' || selectedView === 'input') return record.kind === selectedView;
    const folder = selectedView.slice('folder:'.length);
    return record.kind === 'knowledge' && (selectedView === 'all' ||
      record.folder === folder || record.folder?.startsWith(folder + '/'));
  }

  function renderList() {
    const query = filter.value.toLocaleLowerCase().trim();
    const items = all().filter(record => inView(record) && (!query ||
      [record.title, record.folder, contents.get(record.id)].some(value => value?.toLocaleLowerCase().includes(query))));
    const sort = find('[data-sort]').value;
    items.sort((a, b) => sort === 'name' ? a.title.localeCompare(b.title) :
      ((a.createdAt ?? '').localeCompare(b.createdAt ?? '') * (sort === 'old' ? 1 : -1)) || a.title.localeCompare(b.title));
    const list = find('[data-document-list]');
    list.replaceChildren();
    find('[data-result-count]').textContent = items.length + (items.length === 1 ? ' record' : ' records');
    if (!items.length) list.append(labelNode('li', 'no-results', query ? 'No matching records.' : 'Nothing in this view yet.'));
    for (const record of items) {
      const row = labelNode('li');
      const button = labelNode('button', 'record-row');
      button.type = 'button';
      if (record.id === selected?.id) button.setAttribute('aria-current', 'true');
      const top = labelNode('span', 'row-heading');
      top.append(labelNode('strong', '', record.title), labelNode('span', 'row-date', formatDate(record.createdAt)));
      const preview = excerpt(contents.get(record.id));
      const meta = labelNode('span', 'row-meta', record.folder?.split('/').at(-1) ||
        ({ raw: 'Original', input: 'Input', knowledge: 'Knowledge' }[record.kind]));
      button.append(top);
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
      button.append(labelNode('span', 'view-label', text), labelNode('span', 'view-count', String(count)));
      if (selectedView === value) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => {
        if (dirty) return setStatus('Save changes before switching views');
        selectedView = value;
        filter.value = '';
        app.classList.remove('show-note', 'show-menu');
        find('[data-back]').hidden = true;
        renderNavigation();
        renderList();
      });
      parent.append(button);
    }
    add(views, 'all', 'All notes', 'layers', all().filter(record => record.kind === 'knowledge').length);
    add(views, 'input', 'Input inbox', 'inbox', all().filter(record => record.kind === 'input').length);
    add(views, 'raw', 'Raw originals', 'files', all().filter(record => record.kind === 'raw').length);
    const counts = new Map();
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
    find('[data-index-title]').textContent = ({ all: 'All notes', input: 'Input inbox', raw: 'Raw originals' })[selectedView] ??
      selectedView.slice('folder:'.length).split('/').at(-1);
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
    for (const item of related) {
      const row = labelNode('div', 'source-row');
      const icon = labelNode('span', 'source-icon');
      icon.innerHTML = symbols[item.kind === 'raw' ? 'files' : 'note'];
      row.append(icon);
      const label = labelNode('span', 'source-label');
      label.append(labelNode('strong', '', item.title), labelNode('small', '', { raw: 'Raw original', input: 'Staged Markdown', knowledge: 'Knowledge' }[item.kind]));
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
    for (const item of recovery) {
      const open = labelNode('button', 'quiet recovery-link', 'Recover competing file save');
      open.type = 'button';
      open.addEventListener('click', async () => {
        const request = ++recoveryRequest;
        const recoveryStatus = find('[data-recovery-status]');
        const versions = find('.recovery-versions');
        const download = find('[data-recovery-download]');
        recoveryStatus.textContent = 'Loading saved file';
        versions.hidden = download.hidden = true;
        recoveryDialog.showModal();
        try {
          const response = await fetch(item.href);
          if (!response.ok) throw new Error();
          const blob = await response.blob();
          const original = await blob.text();
          if (!recoveryDialog.open || request !== recoveryRequest) return;
          find('[data-current-version]').textContent = handle?.doc().content ?? '';
          find('[data-recovered-version]').textContent = original;
          recoveryUrl = URL.createObjectURL(blob);
          download.href = recoveryUrl;
          recoveryStatus.textContent = '';
          versions.hidden = download.hidden = false;
        } catch {
          if (request === recoveryRequest) recoveryStatus.textContent = 'Reconnect to retrieve the recovered save.';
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
    if (dirty || saving) { setStatus('Save changes before opening another record'); return; }
    const generation = ++renderId;
    unsubscribe?.();
    unsubscribe = undefined;
    selected = record;
    handle = undefined;
    find('[data-empty]').hidden = true;
    find('[data-note-panel]').hidden = true;
    if (mobile) app.classList.add('show-note');
    app.classList.remove('show-menu');
    find('[data-back]').hidden = !mobile;
    find('[data-title]').textContent = record.title;
    find('[data-date]').textContent = formatDate(record.createdAt);
    find('[data-location]').textContent = record.folder ? record.folder.replaceAll('/', ' / ') :
      ({ knowledge: 'Knowledge', input: 'Input inbox', raw: 'Raw originals' }[record.kind]);
    setStatus('Opening record');
    renderList();
    if (navigate) {
      const url = new URL(location.href);
      url.searchParams.set('app', 'vault');
      url.searchParams.set('id', record.id);
      history.replaceState(null, '', url);
    }
    try {
      if (record.kind === 'knowledge') {
        const opened = handles.get(record.id) ?? await repo.find(record.url);
        if (generation !== renderId) return;
        handle = opened;
        trackNote(record.id, handle);
        toolbar.hidden = false;
        find('[data-record-body]').hidden = true;
        setMode(false);
        loadEditor();
        const watch = () => {
          if (!dirty && !saving) loadEditor();
        };
        handle.on('change', watch);
        unsubscribe = () => opened.off('change', watch);
      } else {
        toolbar.hidden = editorElement.hidden = source.hidden = true;
        const body = find('[data-record-body]');
        let text = '';
        if (record.kind === 'input') {
          const response = await fetch(record.href);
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
      setStatus(settings.scanError || (navigator.onLine ? 'Ready' : 'Offline'));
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
      const response = await fetch('/workspace.json' + (currentId ? '?id=' + encodeURIComponent(currentId) : ''));
      if (!response.ok) return;
      const next = await response.json();
      const sourcesChanged = JSON.stringify(settings.recoveries) !== JSON.stringify(next.recoveries) ||
        JSON.stringify(selected?.links) !== JSON.stringify(next.records.find(item => item.id === selected?.id)?.links);
      settings = next;
      localStorage.setItem(catalogKey, JSON.stringify(settings));
      renderNavigation();
      renderList();
      if (currentId && selected?.id === currentId) {
        selected = all().find(item => item.id === currentId) ?? selected;
        if (selected.folder) find('[data-location]').textContent = selected.folder.replaceAll('/', ' / ');
        if (sourcesChanged) showSources(selected);
      }
      if ((settings.notes ?? []).some(note => !handles.has(note.id))) void warmNotes();
    })().catch(() => {}).finally(() => { updating = undefined; });
    return updating;
  }

  function openCapture() {
    if (dirty) { setStatus('Save changes before creating another record'); return; }
    form.reset();
    requestId = crypto.randomUUID();
    if (selectedView.startsWith('folder:')) {
      form.elements.kind.value = 'knowledge';
      form.elements.folder.value = selectedView.slice('folder:'.length);
    }
    find('[data-folder-field]').hidden = form.elements.kind.value !== 'knowledge';
    captureStatus.textContent = '';
    modal.showModal();
  }
  find('[data-open-capture]').addEventListener('click', openCapture);
  find('[data-mobile-new]').addEventListener('click', openCapture);
  find('[data-cancel]').addEventListener('click', () => modal.close());
  form.elements.kind.addEventListener('change', () => {
    find('[data-folder-field]').hidden = form.elements.kind.value !== 'knowledge';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      if (!navigator.onLine) throw new Error('Reconnect to create a record. This draft is still here.');
      const data = Object.fromEntries(new FormData(form));
      if (data.kind === 'input') delete data.folder;
      const response = await fetch('/capture', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, ...data })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the note');
      modal.close();
      selectedView = result.kind === 'input' ? 'input' : result.folder ? 'folder:' + result.folder : 'all';
      await refresh();
      await select(result);
    } catch (error) {
      captureStatus.textContent = error.message || 'Could not reach the workspace';
    } finally {
      button.disabled = false;
    }
  });

  find('[data-menu]').addEventListener('click', () => {
    find('[data-menu]').setAttribute('aria-expanded', String(app.classList.toggle('show-menu')));
  });
  find('[data-back]').addEventListener('click', () => {
    app.classList.remove('show-note');
    find('[data-back]').hidden = true;
  });
  filter.addEventListener('input', renderList);
  find('[data-sort]').addEventListener('change', renderList);
  function connection() {
    find('[data-connection]').textContent = navigator.onLine ? 'Online' : 'Offline';
    if (navigator.onLine) {
      void refresh();
      if (selected) showSources(selected);
    }
  }
  window.addEventListener('online', connection);
  window.addEventListener('offline', connection);
  find('[data-connection]').textContent = navigator.onLine ? 'Online' : 'Offline';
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
