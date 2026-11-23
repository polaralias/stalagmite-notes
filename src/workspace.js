import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { mountReaderShell } from '../packages/workspace-ui/index.js';

export function mountWorkspace(container, adapter) {
  const find = mountReaderShell(container, {
    title: adapter.title,
    source: adapter.source,
    current: adapter.kind,
    navigation: [
      { id: 'vault', label: 'Markdown workspace', href: '/?app=vault' },
      { id: 'rke', label: 'RKE Reader', href: '/?app=rke' }
    ]
  });
  const status = find('[data-save-status]');
  const bold = find('[data-format=bold]');
  const italic = find('[data-format=italic]');
  const mode = find('[data-source-mode]');
  const sourceField = find('[data-markdown]');
  const visual = find('[data-editor]');
  const before = find('[data-before]');
  const after = find('[data-after]');
  let sourceMode = false;

  function recordLink(href, label) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    return link;
  }
  const noteList = find('[data-notes]');
  for (const note of adapter.notes ?? []) {
    const link = recordLink(note.href, note.title);
    if (note.id === adapter.selectedId) link.setAttribute('aria-current', 'page');
    noteList.append(link);
  }
  noteList.hidden = !noteList.childElementCount;
  const linkList = find('[data-links]');
  for (const source of adapter.sources ?? []) {
    const item = document.createElement('li');
    item.append(recordLink(source.href, source.title));
    linkList.append(item);
  }
  for (const recovery of adapter.recoveries ?? []) {
    const item = document.createElement('li');
    item.append(recordLink(recovery.href, 'Recover competing file save'));
    linkList.append(item);
  }
  linkList.hidden = !linkList.childElementCount;

  // The spike edits one prose block visually. The other bytes stay outside
  // the editor's parser and serializer, including frontmatter and syntax it
  // may not represent. The adapters decide how the resulting patch is saved.
  let saved;
  let dirty = false;
  const editor = new Editor({
    element: visual,
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Markdown],
    contentType: 'markdown',
    editorProps: { attributes: { 'aria-label': 'Markdown paragraph', role: 'textbox' } },
    onUpdate: () => { dirty = true; status.textContent = 'Unsaved changes'; },
    onTransaction: ({ editor }) => {
      bold.setAttribute('aria-pressed', String(editor.isActive('bold')));
      italic.setAttribute('aria-pressed', String(editor.isActive('italic')));
    }
  });

  function setMode(value) {
    sourceMode = value;
    sourceField.hidden = !sourceMode;
    visual.hidden = before.hidden = after.hidden = sourceMode;
    bold.disabled = italic.disabled = find('[data-format=undo]').disabled = sourceMode;
    mode.setAttribute('aria-pressed', String(sourceMode));
    mode.textContent = sourceMode ? 'Visual' : 'Markdown';
  }

  function show(markdown) {
    if (dirty) return;
    sourceField.value = markdown;
    const revision = adapter.revision?.();
    const heading = /^# .+\r?\n\r?\n/m.exec(markdown);
    if (!heading) {
      saved = { markdown, revision };
      setMode(true);
      mode.disabled = true;
      status.textContent = adapter.notice || 'Ready';
      return;
    }
    const start = heading.index + heading[0].length;
    const separator = /\r?\n\r?\n/.exec(markdown.slice(start));
    const end = separator ? start + separator.index : markdown.length;
    saved = { markdown, revision, start, end, original: markdown.slice(start, end) };
    before.textContent = markdown.slice(0, start).trimEnd();
    after.textContent = markdown.slice(end).trim();
    editor.commands.setContent(saved.original, { contentType: 'markdown', emitUpdate: false });
    mode.disabled = false;
    status.textContent = adapter.notice || 'Ready';
  }

  function format(button, command) {
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', command);
  }
  format(bold, () => editor.chain().focus().toggleBold().run());
  format(italic, () => editor.chain().focus().toggleItalic().run());
  format(find('[data-format=undo]'), () => editor.chain().focus().undo().run());
  mode.addEventListener('click', () => {
    if (dirty) {
      status.textContent = 'Save changes before switching editor modes';
      return;
    }
    setMode(!sourceMode);
  });
  sourceField.addEventListener('input', () => {
    dirty = true;
    status.textContent = 'Unsaved changes';
  });
  find('[data-format=save]').addEventListener('click', async event => {
    if (!dirty) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const next = sourceMode ? sourceField.value : saved.markdown.slice(0, saved.start) +
        editor.getMarkdown().trimEnd() + saved.markdown.slice(saved.end);
      await adapter.save(saved, next);
      dirty = false;
      show(adapter.read());
      status.textContent = 'Saved on this device';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  const originals = adapter.originals ?? [];
  if (originals.length) {
    const original = find('[data-open-source]');
    const originalStatus = find('[data-raw-status]');
    const picker = find('[data-original-picker]');
    picker.hidden = originals.length < 2;
    for (const [index, item] of originals.entries()) picker.add(new Option(item.title, String(index)));
    const selected = () => originals[Number(picker.value)];
    original.hidden = false;
    let transfer;
    function syncOriginal() {
      if (transfer) return transfer;
      originalStatus.textContent = 'Syncing original';
      transfer = Promise.all(originals.map(item => item.sync())).then(() => {
        originalStatus.textContent = 'Original available offline';
      }).catch(() => {
        originalStatus.textContent = navigator.onLine
          ? 'Original pending transfer'
          : 'Original unavailable on this device';
      }).finally(() => { transfer = undefined; });
      return transfer;
    }
    syncOriginal();
    window.addEventListener('online', syncOriginal);
    let sourceUrl;
    original.addEventListener('click', async () => {
      const current = selected();
      const bytes = await current.read();
      if (!bytes) {
        originalStatus.textContent = 'Original unavailable on this device';
        return;
      }
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      sourceUrl = URL.createObjectURL(bytes);
      if (bytes.type === 'image/png' || bytes.type === 'image/jpeg') {
        const image = document.createElement('img');
        image.src = sourceUrl;
        image.alt = current.title;
        find('[data-original]').replaceChildren(image);
      } else {
        const download = recordLink(sourceUrl, 'Download ' + current.title);
        download.download = current.title;
        find('[data-original]').replaceChildren(download);
      }
    });
  }

  show(adapter.read());
  adapter.subscribe?.(() => show(adapter.read()));
}
