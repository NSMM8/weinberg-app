/* ============================================================
   Weinberg.app — service worker
   Strategy:
   - On install: pre-cache the app shell (HTML, CSS, JS, icon, manifest).
   - On fetch:
       - For cards.json: network-first, fall back to cache (so edits show up
         when online, but the app still works offline with the last copy).
       - For everything else (app shell): cache-first, fall back to network.
   - Bump CACHE_VERSION when you change any cached file to force a refresh.
   ============================================================ */

const CACHE_VERSION = 'weinberg-v1';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  // Activate this SW as soon as it's installed, so updates apply on next reload.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Drop any older caches so storage doesn't grow forever.
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // cards.json — network-first
  if (url.pathname.endsWith('/cards.json') || url.pathname.endsWith('cards.json')) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          const copy = resp.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
          return resp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Everything else — cache-first
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((resp) => {
      // Only cache same-origin GETs that succeeded.
      if (resp.ok && url.origin === self.location.origin) {
        const copy = resp.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
      }
      return resp;
    }))
  );
});
