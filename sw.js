// Cache-first service worker: after one online visit the whole game runs offline.
const CACHE = 'tunnel-arena-v4';
const FILES = ['./', './game.js', './net.js', './ui.js',
  './vendor/qrcode.js', './vendor/jsQR.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).pathname.endsWith('/__pair')) return;   // live pairing relay: never cache
  // Pages (including links with a #c=… pairing code) always get the cached game page.
  if (e.request.mode === 'navigate') {
    e.respondWith(caches.match('./').then((hit) => hit || fetch(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
    if (res.ok && new URL(e.request.url).origin === location.origin) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  })));
});
