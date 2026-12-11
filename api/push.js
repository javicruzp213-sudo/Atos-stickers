const { db, FieldValue, isAdmin } = require('./_lib/admin');
const push = require('./_lib/push');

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
  await push.toAdmins(event === 'receipt' ? '🧾 Comprobante recibido' : '🛒 Pedido nuevo', `${order.name} · $${order.total}`);
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') return res.status(200).json({ publicKey: (await push.keys()).publicKey });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
    const { subscription, orderIds, event, orderId, title, body } = req.body || {};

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
