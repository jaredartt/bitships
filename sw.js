// Network first, so updates show up right away; the cache is only for playing offline.
const CACHE = 'bitships-v8';
const SHELL = [
  './', 'index.html', 'admin.html', 'css/style.css', 'css/admin.css', 'data/gamedata.json', 'manifest.webmanifest',
  'js/main.js', 'js/data.js', 'js/save.js', 'js/ship.js', 'js/pixels.js', 'js/weapons.js', 'js/regen.js', 'js/levels.js', 'js/nozoom.js', 'js/sprites.js', 'js/world.js', 'js/bots.js', 'js/render.js',
  'js/input.js', 'js/audio.js', 'js/garage.js', 'js/ui.js', 'js/admin.js', 'js/color.js', 'js/colorpicker.js', 'js/publish.js',
  'fonts/lexend.woff2', 'fonts/pressstart.woff2', 'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bitships-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()),
  );
});
