/* Fixfly Admin Desktop PWA & Background Notification Service Worker */
const ADMIN_SHELL_CACHE = 'fixfly-admin-shell-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== ADMIN_SHELL_CACHE).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

// Lightweight network-first pass-through so Chrome/Edge Desktop PWA installability
// criteria are 100% satisfied while NEVER caching live /api/* requests.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate' && (url.pathname === '/admin' || url.pathname === '/admin.html' || url.pathname === '/admin-portal')) {
    event.respondWith(
      fetch(req).then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          caches.open(ADMIN_SHELL_CACHE).then((cache) => cache.put('/admin', copy)).catch(() => {});
        }
        return resp;
      }).catch(() => caches.match('/admin'))
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url) || '/admin';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if (client.url && client.url.includes('/admin') && 'focus' in client) {
          client.postMessage({ type: 'FIXFLY_STOP_RING_AND_OPEN', bookingId: event.notification.data && event.notification.data.bookingId });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return null;
    })
  );
});
