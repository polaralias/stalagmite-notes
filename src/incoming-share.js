import { encodeFile } from './hosted-controls.js';

export async function openIncomingShare({ container, id, api, setStatus, openDraft, selectSource }) {
  function forgetUrl() {
    const url = new URL(location.href);
    url.searchParams.delete('incoming-share');
    history.replaceState(null, '', url);
    sessionStorage.removeItem('stalagmite-incoming-share');
  }
  if (!/^[a-f0-9-]{36}$/.test(id)) {
    setStatus('Could not receive the shared content. Try sharing again.');
    forgetUrl();
    return;
  }
  const cache = await caches.open('stalagmite-incoming-shares-v1');
  const path = '/incoming-share/' + id;
  const entry = await cache.match(path);
  if (!entry || Date.now() - Date.parse(entry.headers.get('date')) > 24 * 60 * 60 * 1000) {
    await cache.delete(path);
    forgetUrl();
    setStatus('The shared content has expired. Try sharing again.');
    return;
  }
  const data = await entry.formData();
  const files = data.getAll('files').filter(value => value instanceof File && value.size > 0);
  const field = (name, limit) => typeof data.get(name) === 'string' ? data.get(name).slice(0, limit).trim() : '';
  const title = field('title', 180) || 'Shared note';
  const safeUrl = field('url', 2500);
  const markdown = [field('text', 14_000), /^https?:\/\//i.test(safeUrl) ? safeUrl : ''].filter(Boolean).join('\n\n');
  const dialog = document.createElement('dialog');
  dialog.className = 'folio-dialog note-workflow-dialog';
  dialog.innerHTML = '<header><h2 id="incoming-share-title">Share to Stalagmite</h2></header>' +
    '<div data-command-body><p data-incoming-summary></p><button class="primary">Continue</button>' +
    '<button type="button" data-cancel>Cancel</button></div><p role="status"></p>';
  dialog.setAttribute('aria-labelledby', 'incoming-share-title');
  dialog.querySelector('[data-incoming-summary]').textContent = files.length
    ? 'Save to Sources for extraction? ' + files.map(file => file.name).join(', ')
    : title + (markdown ? '\n\n' + markdown.slice(0, 400) : '');
  const confirm = dialog.querySelector('.primary');
  const cancel = dialog.querySelector('[data-cancel]');
  confirm.textContent = files.length ? 'Upload to Sources' : 'Open draft';
  const clear = async () => {
    await cache.delete(path);
    forgetUrl();
    dialog.close();
    dialog.remove();
  };
  cancel.addEventListener('click', () => void clear());
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!cancel.disabled) void clear(); });
  confirm.addEventListener('click', async () => {
    confirm.disabled = cancel.disabled = true;
    try {
      if (files.length) {
        let record;
        for (const [index, file] of files.entries()) {
          record = await api('/api/sources', 'POST', { requestId: id + '-' + index,
            name: file.name.slice(0, 180), dataBase64: await encodeFile(file) });
        }
        await clear();
        await selectSource(record);
      } else {
        if (!await openDraft(title, markdown || title)) throw new Error('Finish or close the current draft first.');
        await clear();
      }
    } catch (error) {
      dialog.querySelector('[role=status]').textContent = error.message;
      confirm.disabled = cancel.disabled = false;
    }
  });
  container.append(dialog);
  dialog.showModal();
}
