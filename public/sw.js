const shell = 'workspace-shell-v1';
const incomingShares = 'stalagmite-incoming-shares-v1';

async function acceptShare(request) {
  const limit = 32 * 1024 * 1024 + 128 * 1024;
  const reader = request.body?.getReader();
  if (!reader) return Response.redirect(new URL('/?incoming-share=invalid', self.location.origin), 303);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel();
        throw new Error('Shared content exceeds the upload limit');
      }
      chunks.push(value);
    }
    const contentType = request.headers.get('content-type');
    if (!contentType?.startsWith('multipart/form-data;')) throw new Error('Unsupported share');
    const cache = await caches.open(incomingShares);
    const id = crypto.randomUUID();
    const time = new Date().toISOString();
    for (const entry of await cache.keys()) {
      const staged = await cache.match(entry);
      if (Date.now() - Date.parse(staged.headers.get('date')) > 24 * 60 * 60 * 1000) await cache.delete(entry);
    }
    await cache.put('/incoming-share/' + id, new Response(new Blob(chunks), {
      headers: { 'content-type': contentType, date: time }
    }));
    return Response.redirect(new URL('/?incoming-share=' + id, self.location.origin), 303);
  } catch {
    return Response.redirect(new URL('/?incoming-share=invalid', self.location.origin), 303);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch('/offline-assets.json');
    const cache = await caches.open(shell);
    await cache.addAll(await response.json());
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && url.pathname === '/incoming-share' &&
      event.request.method === 'POST' && event.request.mode === 'navigate') {
    event.respondWith(acceptShare(event.request));
    return;
  }
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;

  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () => {
      return (await caches.open(shell)).match('/');
    }));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      return (await caches.open(shell)).match(event.request).then(hit => hit || fetch(event.request));
    })());
  }
});
