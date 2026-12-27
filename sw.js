self.addEventListener('push', event => {
  const data = event.data?.json() || {};
  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'ASTOZ', {
      body: data.body || '', icon: data.icon || '/logo-astoz.png', data: { url: data.url || '/' }
    }),
    // si la página está abierta, se actualiza al instante
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ type: 'aviso' })))
  ]));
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
  if (req.mode !== 'navigate') return;
  const path = new URL(req.url).pathname;
  const page = path.startsWith('/vendedor-panel') ? '/vendedor-panel.html' : path.startsWith('/admin.html') ? '/admin.html' : null;
  if (!page) return;
  event.respondWith(fetch(req).then(res => {
    const copy = res.clone();
    caches.open('astoz-vendedor-v1').then(c => c.put(page, copy)).catch(() => {});
    return res;
  }).catch(() => caches.match(page).then(r => r || new Response('Sin conexión. Conéctate a internet y vuelve a abrir la app.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
