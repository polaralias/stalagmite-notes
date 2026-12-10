import { Repo, initSubduction } from '@automerge/automerge-repo';
import { WebSocketClientAdapter } from '@automerge/automerge-repo-network-websocket';
import { IndexedDBStorageAdapter } from '@automerge/automerge-repo-storage-indexeddb';
import { mountWorkspace } from './workspace.js';
import { mergeMarkdownEdit } from './markdown-edit.js';
import { mountLibrary } from './library.js';
import { accountFetch, accountKeyFor, hostedRepo, lastAccount, renderSignIn, setAccount } from './hosted-client.js';

document.body.style.margin = '0';
const container = document.querySelector('#app');
const configKey = 'workspace-config';
const rawCache = 'workspace-originals-v1';
const route = new URLSearchParams(location.search);
const incoming = route.get('incoming-share') ?? sessionStorage.getItem('stalagmite-incoming-share');
if (incoming) {
  route.set('incoming-share', incoming);
  sessionStorage.setItem('stalagmite-incoming-share', incoming);
}

async function loadSettings() {
  try {
    const id = route.get('id');
    const response = await fetch('/workspace.json' + (id ? '?id=' + encodeURIComponent(id) : ''));
    if (response.status === 401) {
      setAccount();
      const signIn = await response.json().catch(() => ({}));
      return { signIn: true, googleSignIn: signIn.googleSignIn };
    }
    if (response.status === 403 && (await response.json()).passwordChangeRequired) {
      setAccount();
      return { passwordChangeRequired: true };
    }
    if (!response.ok) throw new Error('Could not load the workspace');
    const settings = await response.json();
    setAccount(settings.user);
    localStorage.setItem(accountKeyFor(configKey, settings.user), JSON.stringify(settings));
    return settings;
  } catch (error) {
    const account = lastAccount();
    const cached = localStorage.getItem(accountKeyFor(configKey, account ? { id: account } : undefined));
    if (cached) return JSON.parse(cached);
    throw error;
  }
}

function rkeAdapter(record) {
  const key = 'rke-reader-draft';
  return {
    kind: 'rke',
    title: record.title,
    source: record.source,
    read() { return localStorage.getItem(key) ?? record.markdown; },
    async save(base, markdown) {
      if (this.read() !== base.markdown) throw new Error('Record changed before saving');
      localStorage.setItem(key, markdown);
    }
  };
}

function originalAdapter({ rawPath, rawDigest, title = 'Raw source fixture' }, user) {
  // The digest is part of the local cache key so an old file cannot be
  // displayed as a newer revision after a metadata refresh.
  const cacheKey = new URL(rawPath, location.origin);
  const cacheName = accountKeyFor(rawCache, user);
  cacheKey.searchParams.set('sha256', rawDigest);
  return {
    title,
    async read() {
      const response = await (await caches.open(cacheName)).match(cacheKey);
      return response?.blob();
    },
    async sync() {
      if (await this.read()) return;
      const response = await accountFetch(user, rawPath);
      if (!response.ok) throw new Error('Original transfer failed');
      const bytes = await response.clone().arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (hex !== rawDigest) throw new Error('Original digest mismatch');
      await (await caches.open(cacheName)).put(cacheKey, response);
    }
  };
}

async function browserRepo(settings) {
  await initSubduction();
  if (settings?.user) {
    const repo = new Repo({ storage: new IndexedDBStorageAdapter(accountKeyFor('workspace-vault', settings.user)) });
    return hostedRepo(repo, settings.user, settings.records.filter(record => record.url));
  }
  const network = new WebSocketClientAdapter(location.origin.replace(/^http/, 'ws') + '/repo', 400);
  return new Repo({
    storage: new IndexedDBStorageAdapter('workspace-vault'),
    network: [network]
  });
}

async function vaultAdapter(settings) {
  const repo = await browserRepo();
  const id = route.get('id');
  const note = id ? settings.notes?.find(candidate => candidate.id === id) : settings.note;
  let noteUrl = note?.url;
  if (!noteUrl && settings.rootUrl) {
    const directory = await repo.find(settings.rootUrl);
    noteUrl = directory.doc()['note.md'];
  }
  if (!noteUrl) {
    throw new Error(id ? 'That note is unavailable in this copy.' : 'No Knowledge notes yet. File a note through MCP, then reload.');
  }
  const handle = await repo.find(noteUrl);
  if (typeof handle.doc().content !== 'string') throw new Error('Unexpected Pushwork text format');
  await repo.flush();
  const sources = note?.links.map(link => settings.records.find(item => item.id === link)).filter(Boolean) ?? [];
  const originals = sources.filter(item => item.kind === 'raw')
    .map(item => originalAdapter({ rawPath: item.href, rawDigest: item.digest, title: item.title }));
  if (settings.rawPath) originals.push(originalAdapter(settings));
  return {
    kind: 'vault',
    title: note?.title || 'A filed record',
    source: note ? 'Linked records' : 'Raw original',
    notes: settings.notes,
    selectedId: note?.id,
    sources: sources.filter(item => item.kind !== 'raw'),
    originals,
    recoveries: note?.id === settings.note?.id ? settings.recoveries : undefined,
    notice: settings.scanError,
    read() { return handle.doc().content; },
    revision() { return handle.heads(); },
    subscribe(render) { handle.on('change', render); },
    async save(base, markdown) {
      if (markdown === base.markdown) return;
      mergeMarkdownEdit(handle, base.revision, base.markdown, markdown);
      await repo.flush();
    }
  };
}

try {
  const settings = await loadSettings();
  navigator.serviceWorker.register('/sw.js').catch(error => console.error(error));
  const kind = route.get('app');
  if (!settings || settings.signIn || settings.passwordChangeRequired) {
    renderSignIn(container, { passwordChangeRequired: settings?.passwordChangeRequired, googleSignIn: settings?.googleSignIn });
  } else if (kind === 'rke' && settings.rkeRecord) {
    mountWorkspace(container, rkeAdapter(settings.rkeRecord));
  } else if (settings.records) {
    await mountLibrary(container, { repo: await browserRepo(settings), settings,
      originalAdapter: options => originalAdapter(options, settings.user), route });
  } else {
    mountWorkspace(container, await vaultAdapter(settings));
  }
} catch (error) {
  container.textContent = error.message;
  console.error(error);
}
