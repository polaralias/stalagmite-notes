import { encodeHeads, parseAutomergeUrl } from '@automerge/automerge-repo';
import { getHeads, load, merge, save } from '@automerge/automerge';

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
    if (!navigator.onLine || !records.has(entry.url) || entry.pending) return;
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
    updateRecords(next) {
      records = new Map(next.map(record => [record.url, record]));
      for (const url of tracked.keys()) if (!records.has(url)) tracked.delete(url);
    }
  };
}

export function renderSignIn(element) {
  element.innerHTML = `<main class="signin"><h1>Sign in</h1><form>
    <label>Username<input name="username" autocomplete="username" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button>Sign in</button><p role="status"></p>
    </form></main>`;
  const form = element.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    const status = form.querySelector('[role=status]');
    button.disabled = true;
    try {
      const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setAccount(result);
      location.reload();
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
}
