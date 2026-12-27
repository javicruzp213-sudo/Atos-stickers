// Notificaciones push. Las claves se crean solas y se guardan donde solo el servidor puede leer.
const crypto = require('crypto');
const webpush = require('web-push');
const { db, FieldValue } = require('./admin');

async function keys() {
  const ref = db().collection('private').doc('vapid');
  return db().runTransaction(async tx => {
    const saved = (await tx.get(ref)).data();
    if (saved) return saved;
    const fresh = webpush.generateVAPIDKeys();
    tx.set(ref, fresh);
    return fresh;
  });
}

// Solo se aceptan los servidores de notificaciones de los navegadores
function validSubscription(s) {
  try {
    const url = new URL(s.endpoint);
    return url.protocol === 'https:' && s.endpoint.length < 600
      && /(^fcm\.googleapis\.com|\.push\.services\.mozilla\.com|\.push\.apple\.com|\.notify\.windows\.com)$/.test(url.hostname)
      && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string'
      && s.keys.p256dh.length < 200 && s.keys.auth.length < 100;
  } catch { return false; }
}

async function subscribe(s, { admin, orderIds, vendor }) {
  const id = crypto.createHash('sha256').update(s.endpoint).digest('hex');
  await db().collection('pushSubs').doc(id).set({
    sub: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
    ...(admin && { admin: true }),
    ...(vendor && { vendor }),
    ...(orderIds.length && { orders: FieldValue.arrayUnion(...orderIds) })
  }, { merge: true });
}

async function send(query, message) {
  const found = await query(db().collection('pushSubs')).get();
  if (found.empty) return 0;
  const { publicKey, privateKey } = await keys();
  const options = { vapidDetails: { subject: `mailto:${process.env.GMAIL_USER || 'hola@example.com'}`, publicKey, privateKey }, TTL: 86400, urgency: 'high' }; // alta: el celular no la retrasa para ahorrar batería
  const results = await Promise.all(found.docs.map(async d => {
    try {
      await webpush.sendNotification(d.data().sub, JSON.stringify(message), options);
      return 1;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await d.ref.delete(); // el usuario la desactivó
      else console.warn('Push:', err.statusCode || err.message);
      return 0;
    }
  }));
  return results.reduce((a, b) => a + b, 0);
}

module.exports = {
  keys, validSubscription, subscribe,
  // Cada aviso dice para quién es y trae su propio icono: un mismo celular puede recibir los tres tipos
  toVendor: (uid, title, body, url = '/vendedor-panel.html') => send(c => c.where('vendor', '==', uid), { title: `Mi tienda · ${title}`, body, url, icon: '/icon-vendedor-192.png' }),
  toAdmins: (title, body, url = '/admin.html') => send(c => c.where('admin', '==', true), { title: `Admin · ${title}`, body, url, icon: '/icon-admin-192.png' }),
  toCustomer: (orderId, title, body) => send(c => c.where('orders', 'array-contains', orderId), { title: `Tu compra · ${title}`, body, url: '/#compras' }),
  toFollowers: (store, title, body) => send(c => c.where('follows', 'array-contains', store), { title: `Tiendas que sigues · ${title}`, body, url: `/#tienda/${encodeURIComponent(store)}`, icon: '/logo-astoz.png' }),
  // Al cerrar sesión en el panel, ese dispositivo deja de recibir los avisos de la tienda
  async removeVendor(endpoint, uid) {
    const ref = db().collection('pushSubs').doc(crypto.createHash('sha256').update(String(endpoint || '')).digest('hex'));
    if ((await ref.get()).data()?.vendor === uid) await ref.update({ vendor: FieldValue.delete() });
  }
};
