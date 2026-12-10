/* Xpense Trak service worker: the app opens and works without signal.
   App files: network first (so updates arrive), saved copy when offline.
   Libraries and fonts: cached after first use.
   Your data and receipts always go to Supabase (the app keeps its own offline copy in IndexedDB).
   Bump VERSION on every change so phones pick up the new files. */
const VERSION = 'xpense-v24';
const CORE = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './js/errors.js',
  './js/money.js',
  './js/store.js',
  './js/files.js',
  './js/core.js',
  './js/starter.js',
  './js/safety.js',
  './js/pickers.js',
  './js/vat.js',
  './js/reading.js',
  './js/expenserecord.js',
  './js/expenseactions.js',
  './js/crop.js',
  './js/expense.js',
  './js/logs.js',
  './js/csv.js',
  './js/exports.js',
  './js/analytics.js',
  './js/settings.js',
  './js/more.js',
  './js/receipts.js',
  './js/assistant.js',
  './js/gestures.js',
  './js/main.js',
  './manifest.webmanifest',
  './apple-touch-icon-ring.png',
  './icon-ring-192.png',
  './icon-ring-512.png'
];
const STATIC = /cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com/;

self.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then(c => c.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('xpense-') && k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    e.respondWith(
      fetch(req)
        .then(r => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(VERSION).then(c => c.put(req, copy));
          }
          return r;
        })
        .catch(() =>
          caches
            .match(req, {ignoreSearch: true})
            .then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
        )
    );
    return;
  }
  if (STATIC.test(u.hostname)) {
    e.respondWith(
      caches.match(req).then(
        hit =>
          hit ||
          fetch(req).then(r => {
            if (r.ok || r.type === 'opaque') {
              const copy = r.clone();
              caches.open(VERSION).then(c => c.put(req, copy));
            }
            return r;
          })
      )
    );
  }
});
