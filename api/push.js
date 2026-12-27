const { db, FieldValue, isAdmin } = require('./_lib/admin');
const push = require('./_lib/push');

const follows = require('./_lib/follows');
const hits = new Map();
const limited = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x', now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 500) hits.clear();
  return list.length > 60;
};

const validId = v => /^[A-Za-z0-9]{5,40}$/.test(v || '');

// Aviso al dueño por un pedido o comprobante nuevo (una sola vez cada uno)
async function storeEvent(event, orderId) {
  const ref = db().collection('orders').doc(orderId);
  if (event === 'receipt' && !(await db().collection('receipts').doc(orderId).get()).exists) return;
  const order = await db().runTransaction(async tx => {
    const o = (await tx.get(ref)).data();
    if (!o || o.status !== 'pendiente' || o.notified?.['admin_' + event]) return null;
    tx.update(ref, { [`notified.admin_${event}`]: FieldValue.serverTimestamp() });
    return o;
  });
  if (!order) return;
  await push.toAdmins(event === 'receipt' ? '🧾 Comprobante recibido' : '🛒 Nuevo pedido', event === 'receipt'
    ? `${order.name} envió su comprobante de pago por $${order.total}. Revísalo.`
    : `${order.name} hizo un pedido por $${order.total}.`);
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') return res.status(200).json({ publicKey: (await push.keys()).publicKey });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
    const { subscription, orderIds, event, orderId, title, body, follow, announce } = req.body || {};

    if (follow) {
      const store = String(follow.store || '').trim();
      if (!store || store.length > 60 || !/^[A-Za-z0-9-]{16,40}$/.test(follow.device || '')) return res.status(400).json({ error: 'Datos no válidos' });
      if (limited(req)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      await follows.follow({ store, device: follow.device, on: follow.on === true, subscription: follow.subscription });
      return res.status(200).json({ ok: true });
    }
    // El admin publicó o aprobó un sticker: se avisa a los seguidores de esa tienda
    if (announce) {
      if (!(await isAdmin(req))) return res.status(403).json({ error: 'No autorizado' });
      if (!validId(announce)) return res.status(400).json({ error: 'Sticker no válido' });
      return res.status(200).json({ sent: await follows.announce(announce) });
    }

    if (subscription) {
      if (!push.validSubscription(subscription)) return res.status(400).json({ error: 'Suscripción no válida' });
      const admin = !!req.headers.authorization && await isAdmin(req);
      await push.subscribe(subscription, { admin, orderIds: (Array.isArray(orderIds) ? orderIds : []).filter(validId).slice(0, 20) });
      return res.status(200).json({ ok: true, admin });
    }
    if (!validId(orderId)) return res.status(400).json({ error: 'Pedido no válido' });
    if (event === 'new-order' || event === 'receipt') {
      await storeEvent(event, orderId);
      return res.status(200).json({ ok: true });
    }
    // Mensaje personalizado desde el panel
    if (!(await isAdmin(req))) return res.status(403).json({ error: 'No autorizado' });
    if (!title || !body) return res.status(400).json({ error: 'Falta el mensaje' });
    res.status(200).json({ sent: await push.toCustomer(orderId, String(title).slice(0, 100), String(body).slice(0, 300)) });
  } catch (err) {
    console.error('Push:', err);
    res.status(502).json({ error: 'No se pudo completar la notificación' });
  }
};
