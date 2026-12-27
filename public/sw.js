// Minimal Service Worker so Android Chrome shows native "Cài đặt ứng dụng" (Install PWA)
const CACHE_NAME = 'livepos-k80-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Network-first strategy so comments/API are always live & fresh
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.url.includes('/api/') || event.request.url.includes('/auth/')) return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
