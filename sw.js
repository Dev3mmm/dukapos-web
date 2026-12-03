// Offline cache: the whole till is static files, so cache them all and serve cache-first.
const VER = 'dukapos-v57';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/theme.js', 'js/crop.js', 'js/views/quotes.js', 'js/views/labels.js', 'js/views/insights.js', 'js/views/variants.js', 'js/core.js', 'js/sync.js', 'js/i18n.js', 'js/escpos.js', 'js/db.js', 'js/util.js', 'js/ui.js', 'js/scan.js', 'js/lookup.js', 'js/update.js', 'js/catalog.js',
  'js/views/sell.js', 'js/views/custpick.js', 'js/views/stock.js', 'js/views/people.js', 'js/views/money.js', 'js/views/more.js', 'js/views/suppliers.js', 'js/views/team.js', 'js/views/paymethods.js', 'js/report.js', 'js/alerts.js', 'js/photo.js', 'js/views/online.js',
  'vendor/zxing.min.js', 'icons/icon-192.png', 'icons/icon-512.png',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VER).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => {
    if (r.ok && new URL(e.request.url).origin === location.origin) { const copy = r.clone(); caches.open(VER).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match('index.html'))));
});
