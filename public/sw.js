const shell = 'workspace-shell-v1';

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
