// Opens instantly from the saved copy, then refreshes that copy for next time.
const CACHE = 'project-log-v3';
const FILES = ['./', 'room.html', 'app.css', 'room.css', 'js/app.js', 'js/room.js', 'js/gh.js', 'js/store.js',
  'js/notes.js', 'js/ui.js', 'js/check.js', 'js/parts.js', 'js/pdf.js', 'manifest.webmanifest', 'assets/nunito.woff2', 'assets/nunito-ext.woff2', 'assets/streaks.svg', 'assets/icon-192.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('project-log-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // GitHub calls are never cached here
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit && /\/(spell|pdf)\//.test(u.pathname)) return hit; // large and unchanging
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  }));
});
