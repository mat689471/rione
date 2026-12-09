// Service worker: shell dell'app in cache (offline), tile/font della mappa con cache a rotazione.
const VER = 'rione-v3-1';
const SHELL = ['./', './index.html', './css/fonts.css', './fonts/Inter-latin.woff2', './fonts/BarlowCondensed-latin-500.woff2', './fonts/BarlowCondensed-latin-600.woff2', './fonts/BarlowCondensed-latin-700.woff2', './fonts/BarlowCondensed-latin-800.woff2', './css/base.css', './css/game.css', './js/app.js', './js/store.js', './js/places.js', './js/style.js',
  './js/icons.js', './js/sfx.js', './js/codec.js', './js/config.js', './js/mp.js', './vendor/maplibre-gl.js', './vendor/maplibre-gl.css',
  './manifest.webmanifest', './privacy.html', './icons/icon-192.png', './icons/favicon-48.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './js/supabase.js', './vendor/supabase.js',
  './js/live.js', './js/rest.js', './js/account.js', './js/qr.js', './vendor/qrcode.mjs', './css/pages.css', './css/rione.css'];
const TILE_CACHE = 'rione-tiles-1', TILE_MAX = 800;
self.addEventListener('install', e => { e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER && k !== TILE_CACHE && /^(rione|missioni)-/.test(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > TILE_MAX) for (const k of keys.slice(0, keys.length - TILE_MAX)) await cache.delete(k);
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // tile, font e stile OpenFreeMap: prima la cache, poi la rete (aggiorna in background)
  if (u.hostname === 'tiles.openfreemap.org' || u.hostname === 'fonts.gstatic.com' || u.hostname === 'fonts.googleapis.com') {
    e.respondWith(caches.open(TILE_CACHE).then(async c => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then(r => { if (r.ok) { c.put(e.request, r.clone()); trim(c); } return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // stesso sito: shell in cache, rete come riserva; la navigazione prova prima la rete
  if (u.origin === location.origin) {
    if (e.request.mode === 'navigate') {
      const isApp = /\/(index\.html)?$/.test(u.pathname);   // solo la home aggiorna la copia offline (non privacy.html ecc.)
      e.respondWith(fetch(e.request).then(r => { if (isApp && r.ok) { const c2 = r.clone(); caches.open(VER).then(c => c.put('./index.html', c2)); } return r; }).catch(() => caches.match(isApp ? './index.html' : e.request).then(h => h || caches.match('./index.html'))));
      return;
    }
    e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => hit || fetch(e.request)));
  }
  // Nominatim / Overpass: sempre rete (niente cache, rispetto delle loro regole d'uso)
});
