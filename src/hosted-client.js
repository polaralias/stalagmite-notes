import { encodeHeads, parseAutomergeUrl } from '@automerge/automerge-repo';
import { getHeads, load, merge, save } from '@automerge/automerge';
import { installSplitTheme } from './split-theme.js';
import './split-signin.css';

const accountKey = 'workspace-current-account';
export const lastAccount = () => localStorage.getItem(accountKey) ?? '';
export function setAccount(user) {
  if (user) localStorage.setItem(accountKey, user.id);
  else localStorage.removeItem(accountKey);
}
export const accountKeyFor = (key, user) => user ? key + ':' + user.id : key;
export function accountFetch(user, url, options) {
  if (!user) return fetch(url, options);
  const headers = new Headers(options?.headers);
  headers.set('X-Workspace-User', user.id);
  return fetch(url, { ...options, headers });
}

const headsKey = values => [...values].sort().join(':');
export function hostedRepo(repo, user, initial, request = (url, options) => accountFetch(user, url, options)) {
  let records = new Map(initial.map(record => [record.url, record]));
  const tracked = new Map();
  const opening = new Map();
  const key = url => accountKeyFor('workspace-revision:' + url, user);

  async function fetchSnapshot(record, options) {
    const response = await request('/api/records/' + record.id + '/snapshot', {
      ...options, cache: 'no-store', signal: AbortSignal.timeout(8000)
    });
    if (response.status === 304) return undefined;
    if (!response.ok) throw new Error('The current vault copy is unavailable');
    return { bytes: new Uint8Array(await response.arrayBuffer()), etag: response.headers.get('etag') };
  }

  function remember(url, document, etag) {
    const known = { heads: headsKey(encodeHeads(getHeads(document))), etag };
    localStorage.setItem(key(url), JSON.stringify(known));
    return known;
  }

  function knownRevision(url) {
    try { return JSON.parse(localStorage.getItem(key(url))); } catch { return undefined; }
  }

  async function synchronize(entry) {
    if (!navigator.onLine || !records.has(entry.url)) return;
    if (entry.pending) return entry.pending;
    const record = records.get(entry.url);
    const handle = entry.handle;
    const publish = record.editable && headsKey(handle.heads()) !== entry.known?.heads;
    entry.pending = (async () => {
      const result = await fetchSnapshot(record, publish ? {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: save(handle.doc())
      } : { headers: entry.known?.etag ? { 'If-None-Match': entry.known.etag } : {} });
      if (!result || !records.has(entry.url)) return;
      const current = load(result.bytes);
      handle.update(local => merge(local, current));
      await repo.flush();
      entry.known = remember(entry.url, current, result.etag);
    })().catch(() => {
      // The local history remains available and will be sent when the server is reachable.
    }).finally(() => { entry.pending = undefined; });
    return entry.pending;
  }

  async function open(url) {
    const record = records.get(url);
    if (!record) throw new Error('This note is unavailable');
    const local = await repo.find(url, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    let handle = local;
    let known = knownRevision(url);
    if (!local) {
      if (!navigator.onLine) throw new Error('This note has not been cached on this device');
      const result = await fetchSnapshot(record);
      handle = repo.import(result.bytes, { docId: parseAutomergeUrl(url).documentId });
      known = remember(url, handle.doc(), result.etag);
      await repo.flush();
    }
    const entry = { url, handle, known };
    tracked.set(url, entry);
    if (local) void synchronize(entry);
    return handle;
  }

  let scanning = false;
  async function tick() {
    if (scanning || !navigator.onLine) return;
    scanning = true;
    try {
      for (const entry of tracked.values()) await synchronize(entry);
    } finally { scanning = false; }
  }
  setInterval(() => void tick(), 3500);
  window.addEventListener('online', () => void tick());
  return {
    find(url) {
      if (!records.has(url)) return Promise.reject(new Error('This note is unavailable'));
      if (tracked.has(url)) return Promise.resolve(tracked.get(url).handle);
      if (!opening.has(url)) opening.set(url, open(url).finally(() => opening.delete(url)));
      return opening.get(url);
    },
    async flush() {
      await repo.flush();
      void tick();
    },
    async syncRecord(url) {
      const entry = tracked.get(url);
      if (!entry || !navigator.onLine) throw new Error('Connect to the vault to continue.');
      await entry.pending;
      await synchronize(entry);
      if (headsKey(entry.handle.heads()) !== entry.known?.heads) throw new Error('The latest changes have not reached the vault.');
    },
    updateRecords(next) {
      records = new Map(next.map(record => [record.url, record]));
      for (const url of tracked.keys()) if (!records.has(url)) tracked.delete(url);
    }
  };
}

export function renderSignIn(element, { passwordChangeRequired = false, googleSignIn = false } = {}) {
  document.title = 'Stalagmite · ' + (passwordChangeRequired ? 'Set a password' : 'Sign in');
  element.classList.add('split-auth');
  element.innerHTML = `
    <header class="bar">
      <strong>Stalagmite</strong><span class="local-label">Vault workspace</span>
      <label class="theme">Theme
        <select id="theme" aria-label="Theme">
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </label>
    </header>
    <main>
      <section aria-labelledby="signin-title">
        <h1 id="signin-title">${passwordChangeRequired ? 'Set a new password' : 'Sign in'}</h1>
        ${passwordChangeRequired ? '<p class="auth-help">Replace the default password to unlock your vault.</p>' : ''}
        ${googleSignIn ? '<form method="post"><button class="b auth-submit">Sign in with Google</button></form>' : `<form>
          ${passwordChangeRequired ?
            '<label>New password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="256" aria-describedby="password-help" required></label>' +
            '<p class="auth-help" id="password-help">Use at least 12 characters.</p>' +
            '<label>Confirm new password<input name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>' :
            '<label>Username<input name="username" autocomplete="username" maxlength="64" required></label>' +
            '<label>Password<input name="password" type="password" autocomplete="current-password" maxlength="256" required></label>'}
          <p class="auth-status" role="status"></p>
          <button class="b auth-submit">${passwordChangeRequired ? 'Save password' : 'Sign in'}</button>
        </form>`}
        ${passwordChangeRequired ? '<button type="button" class="b auth-back">Back to sign in</button>' : ''}
      </section>
    </main>`;
  installSplitTheme(element.querySelector('#theme'));
  const form = element.querySelector('form');
  if (googleSignIn) {
    form.action = '/auth/google/start?' + new URLSearchParams({ return: location.pathname + location.search });
    return;
  }
  const status = form.querySelector('[role=status]');
  const request = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  element.querySelector('.auth-back')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await request('/api/logout');
      if (!response.ok && response.status !== 401) throw new Error('Could not sign out. Try again.');
      setAccount();
      location.reload();
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    const { username, password, confirmation } = Object.fromEntries(new FormData(form));
    if (passwordChangeRequired && password !== confirmation) {
      status.textContent = 'The passwords do not match.';
      form.elements.confirmation.focus();
      return;
    }
    status.textContent = '';
    button.disabled = true;
    try {
      const response = passwordChangeRequired ? await request('/api/password', { password }) :
        await request('/api/login', { username, password });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setAccount(result.mustChangePassword ? undefined : result);
      location.reload();
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
}
