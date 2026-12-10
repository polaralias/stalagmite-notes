const maxSource = 32 * 1024 * 1024;

export async function encodeFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
  }
  return btoa(binary);
}

export function mountHostedControls(container, { user, mcpEnabled, googleSignIn, googleAdminsManaged, api, listFolders, current,
  refresh, selectSource, selectFolder, selectDraftFolder, flush, signOut }) {
  const controls = document.createElement('div');
  controls.innerHTML = `
    <dialog class="folio-dialog" data-account-dialog aria-labelledby="account-title">
      <header><h2 id="account-title">Account</h2><button type="button" data-close>Close</button></header>
      <p data-username></p>
      <button type="button" data-token>Generate API token</button>
      <label data-token-result hidden>API token<input readonly></label>
      <form data-user-create hidden>
        <h3>Create account</h3>
        <label>Username<input name="username" maxlength="64" required></label>
        ${googleSignIn ? '<label>Google email<input name="googleEmail" type="email" maxlength="254" required></label>' :
          '<label>Initial password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>'}
        ${googleAdminsManaged ? '' : '<label class="inline-field"><input name="admin" type="checkbox"> Administrator</label>'}
        <button>Create account</button>
      </form>
      <p role="status" data-status></p>
      <button type="button" data-sign-out>Sign out</button>
    </dialog>
    <dialog class="folio-dialog" data-share-dialog aria-labelledby="share-title">
      <header><h2 id="share-title">Share note</h2><button type="button" data-close>Close</button></header>
      <form>
        <label class="inline-field"><input type="checkbox" name="everyone"> Share with all</label>
        <fieldset><legend>Share with specific users</legend><div data-recipients></div></fieldset>
        <p role="status" data-status></p><button class="primary">Save sharing</button>
      </form>
    </dialog>
    <dialog class="folio-dialog" data-source-upload aria-labelledby="upload-title">
      <header><h2 id="upload-title">Upload source</h2><button type="button" data-close>Close</button></header>
      <form>
        <label>Source file<input type="file" name="source" required></label>
        <p role="status" data-status></p><button class="primary">${user ? 'Upload and extract' : 'Upload source'}</button>
      </form>
    </dialog>
    <dialog class="folio-dialog" data-folder-create aria-labelledby="folder-title">
      <header><h2 id="folder-title">New folder</h2><button type="button" data-close>Close</button></header>
      <form>
        <label>Name<input name="name" maxlength="80" required></label>
        <label>Parent folder<select name="parent"></select></label>
        <p role="status" data-status></p><button class="primary">Create folder</button>
      </form>
    </dialog>`;
  container.append(controls);
  const find = selector => container.querySelector(selector);
  const dialog = key => find('[data-' + key + ']');
  const status = panel => panel.querySelector('[data-status]');
  const account = dialog('account-dialog');
  const share = dialog('share-dialog');
  const upload = dialog('source-upload');
  const folder = dialog('folder-create');
  const uploadForm = upload.querySelector('form');
  const userForm = account.querySelector('[data-user-create]');
  let sharing;
  let uploadId;
  let folderFromDraft = false;
  for (const panel of [account, share, upload, folder]) {
    panel.querySelector('[data-close]').addEventListener('click', () => panel.close());
  }

  function submit(form, panel, action) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.submitter;
      button.disabled = true;
      status(panel).textContent = '';
      try { await action(form); }
      catch (error) { status(panel).textContent = error.message; }
      finally { button.disabled = false; }
    });
  }

  if (user) {
    account.querySelector('[data-username]').textContent = user.googleEmail ?? user.username;
    userForm.hidden = !user.admin;
    find('[data-account]').addEventListener('click', () => account.showModal());
    account.addEventListener('close', () => {
      account.querySelector('[data-token-result]').hidden = true;
      account.querySelector('[data-token-result] input').value = '';
    });
    account.querySelector('[data-token]').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await api('/api/token', 'POST');
        const output = account.querySelector('[data-token-result]');
        output.hidden = false;
        output.querySelector('input').value = result.token;
        status(account).textContent = mcpEnabled ? 'This token works with the API and MCP clients that accept a bearer token.' :
          'API token created.';
      } catch (error) { status(account).textContent = error.message; }
      finally { button.disabled = false; }
    });
    account.querySelector('[data-sign-out]').addEventListener('click', async () => {
      try { if (await flush()) await signOut(); }
      catch (error) { status(account).textContent = error.message; }
    });
    submit(userForm, account, async form => {
      const input = Object.fromEntries(new FormData(form));
      await api('/api/users', 'POST', { ...input, admin: Boolean(input.admin) });
      form.reset();
      status(account).textContent = 'Account created.';
    });

    find('[data-share]').addEventListener('click', async () => {
      if (!await flush()) return;
      const record = current().record;
      const form = share.querySelector('form');
      status(share).textContent = 'Loading accounts…';
      form.elements.everyone.checked = Boolean(record.sharedWithAll);
      form.querySelector('fieldset').disabled = form.elements.everyone.checked;
      form.querySelector('button[type=submit], button.primary').disabled = true;
      const holder = share.querySelector('[data-recipients]');
      holder.replaceChildren();
      sharing = record.id;
      share.showModal();
      try {
        const { users } = await api('/api/users', 'GET');
        for (const member of users.filter(member => member.id !== user.id)) {
          const label = document.createElement('label');
          label.className = 'inline-field';
          const check = document.createElement('input');
          check.type = 'checkbox';
          check.name = 'userIds';
          check.value = member.id;
          check.checked = record.sharedWith?.includes(member.id) ?? false;
          label.append(check, member.username);
          holder.append(label);
        }
        status(share).textContent = '';
        form.querySelector('button.primary').disabled = false;
      } catch (error) { status(share).textContent = error.message; }
    });
    const shareForm = share.querySelector('form');
    shareForm.elements.everyone.addEventListener('change', () => {
      shareForm.querySelector('fieldset').disabled = shareForm.elements.everyone.checked;
    });
    submit(shareForm, share, async form => {
      const userIds = [...form.querySelectorAll('[name=userIds]:checked')].map(check => check.value);
      await api('/api/records/' + sharing + '/share', 'PUT', { everyone: form.elements.everyone.checked, userIds });
      await refresh();
      share.close();
    });
  }

  find('[data-upload-source]').addEventListener('click', () => upload.showModal());
  uploadForm.elements.source.addEventListener('change', () => { uploadId = crypto.randomUUID(); });
  submit(uploadForm, upload, async form => {
    const file = form.elements.source.files[0];
    if (!file?.size || file.size > maxSource) throw new Error('Choose a file up to 32 MiB.');
    status(upload).textContent = 'Uploading…';
    const record = await api('/api/sources', 'POST', {
      requestId: uploadId ??= crypto.randomUUID(), name: file.name, dataBase64: await encodeFile(file)
    });
    uploadId = undefined;
    form.reset();
    upload.close();
    await selectSource(record);
  });

  function openFolder(fromDraft) {
    folderFromDraft = fromDraft;
    const parent = folder.querySelector('select');
    parent.replaceChildren(...listFolders().map(path => new Option(path ? path.replaceAll('/', ' / ') : 'Library root', path)));
    parent.value = (fromDraft ? current().draftFolder : current().folder) ?? '';
    if (parent.selectedIndex < 0) parent.value = '';
    status(folder).textContent = '';
    folder.showModal();
  }
  find('[data-new-folder]').addEventListener('click', () => openFolder(false));
  find('[data-draft-folder]').addEventListener('click', () => openFolder(true));
  submit(folder.querySelector('form'), folder, async form => {
    const fromDraft = folderFromDraft;
    const name = form.elements.name.value.trim();
    if (!name || /[\\/]/.test(name)) throw new Error('Enter a folder name without slashes.');
    const value = [form.elements.parent.value, name].filter(Boolean).join('/');
    await api('/api/folders', 'POST', { folder: value });
    if (fromDraft) await selectDraftFolder(value);
    else await selectFolder(value);
    form.reset();
    folder.close();
  });
  find('[data-delete-folder]').addEventListener('click', async () => {
    const folder = current().folder;
    if (folder && window.confirm('Delete the empty folder “' + folder + '”?')) {
      try {
        await api('/api/folders', 'DELETE', { folder });
        await selectFolder('');
      } catch (error) { find('[data-index-status]').textContent = error.message; }
    }
  });
}
