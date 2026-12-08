// Service worker for the installed, offline app. Built from this template by
// vite.config.js, which fills in the cache name and the list of the app's files.
// It stores the app's own files and serves them; it does not touch documents,
// and it makes no request to any other server.
const CACHE = __CACHE__;
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('agentpoison-') && k !== CACHE).map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (c) => {
      // ignoreSearch: the app's file URLs carry no query strings.
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const page = await c.match('./');
        if (page) return page;
      }
      return fetch(req);
    }),
  );
});
