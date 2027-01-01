// Hält nur die Programmdateien vor. Dokumente und Microsoft-Antworten werden nie zwischengespeichert.
const CACHE = 'bilan-10';
const FILES = ['./', 'style.css?v=10', 'config.js?v=10', 'icons.js?v=10', 'onedrive.js?v=10', 'scan.js?v=10', 'zip.js?v=10', 'app.js?v=10', 'lib/msal-browser.min.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bilan-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  }).catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? caches.match('./') : Response.error())));
});
