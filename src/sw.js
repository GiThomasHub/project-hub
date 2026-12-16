// Service Worker: App-Shell offline verfügbar. Netzwerk zuerst (immer aktueller Code), Cache als Rückfall.
// Anfragen an andere Origins (Supabase) werden nie zwischengespeichert.
const CACHE = 'project-hub-shell-v1';

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE)); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-cache' }); // revalidieren: neuer Code sofort, ohne Neuladen-Tricks
      if (res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()); }
      return res;
    } catch {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') { const idx = await caches.match(new URL('./', self.location).href); if (idx) return idx; }
      return new Response('Offline', { status: 503 });
    }
  })());
});
