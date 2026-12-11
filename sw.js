// Network-first service worker with an offline copy: after one online visit the
// whole game runs offline, and online phones always get the newest version.
const CACHE = 'tunnel-arena-v6';
const FILES = ['./', './game.js', './net.js', './mesh.js', './ui.js',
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
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.includes('/__') || url.pathname.endsWith('.apk')) return;   // live relay/hub, app download: never cache
  // Online: fetch the latest (so fixes reach phones at once) and refresh the cache.
  // Offline, or no answer within 3 s (hotspot without internet): the cached copy.
  // Pages (including links with a #c=… pairing code) map to the cached game page.
  const nav = e.request.mode === 'navigate';
  const key = nav ? './' : e.request;
  e.respondWith((async () => {
    const cached = await caches.match(key, { ignoreSearch: true });
    try {
      const res = await Promise.race([fetch(nav ? './' : e.request, { cache: 'no-cache' }),
        new Promise((_, no) => setTimeout(no, cached ? 3000 : 20000))]);
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
      return res.ok || !cached ? res : cached;
    } catch { if (cached) return cached; throw new Error('offline'); }
  })());
});
