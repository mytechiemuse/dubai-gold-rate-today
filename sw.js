/* World Gold Rate Today — service worker (gold-v32)
   Rates must never get stuck stale: the document is NETWORK-FIRST
   (the fresh page with the latest board rates wins whenever online;
   the cache is only an offline fallback showing the last-seen rates).
   Same-origin static assets (icons, manifest) are cache-first.
   Everything else (videos, APIs, analytics) goes straight to the
   network and is never intercepted. */
'use strict';

var CACHE = 'gold-v32';
var CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './logo.svg',
  './icon-192.svg',
  './icon.svg',
  './icon-maskable.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(CORE);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE ? null : caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var isDoc = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  var isCore = CORE.some(function (p) { return url.pathname.endsWith(p.replace('./', '/')); });
  if (isDoc) {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req, { ignoreSearch: true });
      })
    );
  } else if (isCore) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || fetch(req);
      })
    );
  }
});
