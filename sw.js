self.addEventListener('push', event => {
  const data = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(data.title || 'ASTOZ', {
    body: data.body || '', icon: '/logo-astoz.png', data: { url: data.url || '/' }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data.url));
});

// Panel de vendedor instalable: si no hay internet se muestra la última pantalla guardada
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(clients.claim()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.mode !== 'navigate' || !new URL(req.url).pathname.startsWith('/vendedor-panel')) return;
  event.respondWith(fetch(req).then(res => {
    const copy = res.clone();
    caches.open('astoz-vendedor-v1').then(c => c.put('/vendedor-panel.html', copy)).catch(() => {});
    return res;
  }).catch(() => caches.match('/vendedor-panel.html').then(r => r || new Response('Sin conexión. Conéctate a internet y vuelve a abrir la app.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
