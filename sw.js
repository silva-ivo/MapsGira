/* MapsGira service worker: makes the page installable and opens it fast (and offline) from a cache.
   App files are served from the cache and refreshed in the background, so a new version shows up
   on the next launch. Routing, search and map tiles always go to the network and are never cached. */
const CACHE = 'mapsgira-v1';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'data/stations.js', 'data/profile.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-64.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css',
  'https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js',
  'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.0.22/leaflet-maplibre-gl.js',
];

self.addEventListener('install', (e) => {
  // Cache each file on its own: one that fails (e.g. a CDN hiccup) must not block the install
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isLib = url.hostname === 'unpkg.com';
  if (!sameOrigin && !isLib) return; // BRouter, Photon, tiles: straight to the network
  const key = sameOrigin && url.pathname.endsWith('/') ? new Request(new URL('./', self.location).href) : req;
  // Stale-while-revalidate: answer from the cache at once, refresh it in the background
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(key, { ignoreSearch: sameOrigin });
      const fresh = fetch(req).then((res) => {
        if (res && res.ok) cache.put(key, res.clone());
        return res;
      }).catch(() => cached);
      return cached || fresh;
    }),
  );
});
