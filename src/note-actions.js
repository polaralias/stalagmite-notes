import { encodeFile } from './hosted-controls.js';
import { imagePath, renderNote } from './render-note.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, className = 'b') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function mountNoteActions({ container, actions, libraryActions, noticeAnchor, api, request, flush, current, notes, refresh,
  onDeleted, onRestored, onRename, insertImage, setStatus }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'folio-dialog note-workflow-dialog';
  dialog.innerHTML = '<header><h2 id="note-command-title"></h2><button type="button">Close</button></header>' +
    '<div data-command-body></div><p role="status"></p>';
  dialog.setAttribute('aria-labelledby', 'note-command-title');
  dialog.querySelector('header button').addEventListener('click', () => dialog.close());
  container.append(dialog);
  const body = dialog.querySelector('[data-command-body]');
  const status = dialog.querySelector('[role=status]');
  const reviewStatus = element('p', '', 'review-status');
  reviewStatus.hidden = true;
  actions.prepend(reviewStatus);
  let reviewGeneration = 0;
  let reviewId;
  let objectUrl;
  let dialogGeneration = 0;
  dialog.addEventListener('close', () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  });

  function show(title) {
    const generation = ++dialogGeneration;
    dialog.querySelector('h2').textContent = title;
    status.textContent = '';
    body.replaceChildren();
    if (!dialog.open) dialog.showModal();
    return generation;
  }

  function endpoint(record, action) { return `/api/records/${record.id}/${action}`; }

  function run(node, action) {
    node.disabled = true;
    status.textContent = '';
    return Promise.resolve().then(action).catch(error => { status.textContent = error.message; })
      .finally(() => { node.disabled = false; });
  }

  async function savedRecord() {
    const record = current().record;
    if (!record || !await flush() || current().record?.id !== record.id) throw new Error('Save the current note and try again.');
    return record;
  }

  function renderReview(value) {
    reviewStatus.textContent = value?.enabled ? (value.needsReview ? 'Needs review' : 'Reviewed') +
      ' · ' + value.reviewerName + ' · ' + new Date(value.reviewedAt).toLocaleString() : '';
    reviewStatus.hidden = !value?.enabled;
    reviewNotice.hidden = !value?.needsReview;
  }

  async function updateReview(record) {
    if (reviewId !== record?.id) renderReview();
    reviewId = record?.id;
    const generation = ++reviewGeneration;
    if (record?.kind !== 'knowledge' || !navigator.onLine) return;
    try {
      const value = await api(endpoint(record, 'review'), 'GET');
      if (generation === reviewGeneration) renderReview(value);
    } catch { /* The review dialog reports errors on request. */ }
  }

  const review = button('Review', async () => {
    const { record } = current();
    const generation = show('Review note');
    try {
      const value = await api(endpoint(record, 'review'), 'GET');
      if (!dialog.open || generation !== dialogGeneration) return;
      renderReview(value);
      if (value.enabled) {
        body.append(element('p', reviewStatus.textContent));
        if (value.self.changed) body.append(element('p', 'This note changed' + (value.self.changedBy ? ' · ' + value.self.changedBy : '')));
        const list = element('ul', '');
        for (const note of value.linked) list.append(element('li', note.title + (note.changed ? ' · Updated' : ' · Unchanged') +
          (note.changedBy ? ' by ' + note.changedBy : '')));
        if (value.unavailable) list.append(element('li', value.unavailable + ' monitored note(s) unavailable'));
        if (list.childElementCount) body.append(list);
      } else body.append(element('p', 'Marking this note as reviewed starts shared review tracking.'));
      const fieldset = document.createElement('fieldset');
      fieldset.append(element('legend', 'Review when these notes change'));
      const checked = new Set(value.linked.map(note => note.id));
      let selectionChanged = false;
      fieldset.addEventListener('change', () => { selectionChanged = true; });
      for (const note of notes().filter(note => note.id !== record.id)) {
        const label = element('label', '', 'inline-field');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = note.id;
        checkbox.checked = checked.has(note.id);
        label.append(checkbox, document.createTextNode(note.title));
        fieldset.append(label);
      }
      if (fieldset.childElementCount === 1) fieldset.append(element('p', 'Create another note to monitor changes to it.'));
      body.append(fieldset);
      const mark = button('Mark reviewed', () => void run(mark, async () => {
        if ((await savedRecord()).id !== record.id) throw new Error('The selected note changed.');
        const linkedNoteIds = Array.from(fieldset.querySelectorAll('input:checked'), input => input.value);
        const result = await api(endpoint(record, 'review'), 'POST', selectionChanged ? { linkedNoteIds } : {});
        reviewGeneration++;
        renderReview(result);
        dialog.close();
        setStatus('Marked reviewed');
      }), 'primary');
      body.append(mark);
    } catch (error) { status.textContent = error.message; }
  });
  const reviewNotice = button('Needs review', () => review.click(), 'b review-notice');
  reviewNotice.hidden = true;
  noticeAnchor.append(reviewNotice);

  const rename = button('Rename file', () => {
    const { record } = current();
    show('Rename note file');
    const form = document.createElement('form');
    const label = element('label', 'Markdown filename');
    const field = document.createElement('input');
    field.value = record.fileName;
    field.required = true;
    field.maxLength = 83;
    label.append(field);
    const submit = element('button', 'Rename file', 'primary');
    form.append(label, submit);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void run(submit, async () => {
        if ((await savedRecord()).id !== record.id) throw new Error('The selected note changed.');
        const value = field.value.trim();
        const name = /\.md$/i.test(value) ? value.slice(0, -3) + '.md' : value + '.md';
        const renamed = await api(endpoint(record, 'rename'), 'POST', { from: record.fileName, name });
        dialog.close();
        await onRename(renamed);
      });
    });
    body.append(form);
    field.focus();
    field.setSelectionRange(0, field.value.length - 3);
  });
  const remove = button('Delete', () => {
    const { record } = current();
    show('Delete note?');
    body.append(element('p', '“' + record.title + '” will move to Deleted and can be restored for 30 days.'));
    const confirm = button('Delete note', () => void run(confirm, async () => {
      if ((await savedRecord()).id !== record.id) throw new Error('The selected note changed.');
      await api(endpoint(record, 'delete'), 'POST');
      dialog.close();
      await onDeleted();
    }), 'primary');
    body.append(confirm, button('Cancel', () => dialog.close()));
  });
  const deleted = button('Deleted', async () => {
    const generation = show('Deleted notes');
    try {
      const { notes } = await api('/api/deleted', 'GET');
      if (!dialog.open || generation !== dialogGeneration) return;
      if (!notes.length) body.append(element('p', 'No recently deleted notes.'));
      for (const record of notes) {
        const row = element('div', '', 'deleted-note-row');
        row.append(element('strong', record.title), element('small', 'Deleted ' + new Date(record.deletedAt).toLocaleDateString()));
        const restore = button('Restore', () => void run(restore, async () => {
          if (!await flush()) throw new Error('Save the current note and try again.');
          const restored = await api(endpoint(record, 'restore-deleted'), 'POST');
          dialog.close();
          await onRestored(restored);
        }));
        row.append(restore);
        body.append(row);
      }
    } catch (error) { status.textContent = error.message; }
  });

  const image = button('Insert image', () => {
    const { record } = current();
    show('Insert image');
    const form = document.createElement('form');
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp,image/tiff';
    picker.setAttribute('aria-label', 'Image file');
    picker.required = true;
    let uploadId;
    picker.addEventListener('change', () => { uploadId = crypto.randomUUID(); });
    const submit = element('button', 'Upload and insert', 'primary');
    form.append(picker, submit);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void run(submit, async () => {
        const [file] = picker.files;
        if (!file?.size || file.size > 32 * 1024 * 1024) throw new Error('Choose an image up to 32 MiB.');
        const source = await api('/api/sources', 'POST', { requestId: uploadId ??= crypto.randomUUID(),
          name: file.name, dataBase64: await encodeFile(file), image: true });
        if (current().record?.id !== record.id) throw new Error('The selected note changed.');
        dialog.close();
        insertImage(`/api/records/${source.id}/images/1`, file.name);
        await refresh();
      });
    });
    body.append(form);
  });

  const share = button('Share or export', () => {
    const { record, markdown } = current();
    const generation = show('Share or export');
    const text = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
    if (navigator.share) {
      const native = button('Share note text', () => navigator.share({ title: record.title, text })
        .catch(error => { if (error.name !== 'AbortError') status.textContent = error.message; }));
      body.append(native);
    }
    const copy = button('Copy note text', () => void run(copy, async () => {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied note text';
    }));
    body.append(copy);
    for (const [format, label] of [['docx', 'Word'], ['pdf', 'PDF']]) {
      const download = button('Prepare ' + label, () => void run(download, async () => {
        if ((await savedRecord()).id !== record.id) throw new Error('The selected note changed.');
        const response = await request(endpoint(record, 'export/' + format));
        if (!response.ok) throw new Error((await response.json()).error || 'Export failed.');
        const blob = await response.blob();
        if (!dialog.open || generation !== dialogGeneration) return;
        const file = new File([blob], record.title.replace(/[\\/:*?"<>|]/g, '_') + '.' + format, { type: blob.type });
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(file);
        body.querySelector('[data-export-result]')?.remove();
        const result = element('div', '', 'export-result');
        result.dataset.exportResult = '';
        const link = element('a', 'Download ' + label, 'b');
        link.href = objectUrl;
        link.download = file.name;
        result.append(link);
        if (navigator.canShare?.({ files: [file] })) result.append(button('Share ' + label, () =>
          navigator.share({ files: [file], title: record.title }).catch(error => {
            if (error.name !== 'AbortError') status.textContent = error.message;
          })));
        body.append(result);
      }));
      body.append(download);
    }
  });
  const print = button('Print', async () => {
    const { record, markdown } = current();
    const article = element('article', '', 'print-note');
    article.append(element('h1', record.title));
    article.insertAdjacentHTML('beforeend', await renderNote(markdown, href =>
      imagePath.test(href) ? href + '?note=' + encodeURIComponent(record.id) : undefined));
    document.body.append(article);
    await Promise.all(Array.from(article.querySelectorAll('img'), image => image.decode().catch(() => {})));
    window.addEventListener('afterprint', () => article.remove(), { once: true });
    window.print();
  });
  actions.append(review, image, share, print, rename, remove);
  const libraryRow = element('div', '', 'deleted-library-action');
  libraryRow.append(deleted);
  libraryActions.append(libraryRow);
  return {
    update(record, creating, onNotes) {
      const isNote = record?.kind === 'knowledge' && !creating;
      if (!isNote) reviewNotice.hidden = true;
      for (const action of [review, share, print]) action.hidden = !isNote;
      image.hidden = !isNote || record?.editable === false;
      rename.hidden = remove.hidden = !isNote || !record?.canManage || Boolean(record?.fileStatus);
      libraryRow.hidden = !onNotes;
    },
    updateReview
  };
}
