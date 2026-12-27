// El cliente pide reembolso cuando su pedido ya salió y no le llega. El dueño decide y anota la devolución.
const { db, FieldValue } = require('../_lib/admin');
const push = require('../_lib/push');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body || '{}'); } catch { return {}; } })() : (req.body || {});
    const orderId = body.orderId, reason = String(body.reason || '').trim().slice(0, 300);
    if (!/^[A-Za-z0-9]{15,40}$/.test(orderId || '')) return res.status(400).json({ error: 'Pedido no válido' });
    const ref = db().collection('orders').doc(orderId);
    const { result, order } = await db().runTransaction(async tx => {
      const order = (await tx.get(ref)).data();
      if (!order) return { result: 'missing' };
      if (order.refundRequested) return { result: 'requested' };
      if (order.status !== 'enviado') return { result: 'not_shipped' };
      tx.update(ref, { refundRequested: FieldValue.serverTimestamp(), refundReason: reason });
      return { result: 'requested', order };
    });
    if (order) await push.toAdmins('💸 Solicitud de reembolso', `${order.name} pide el reembolso del pedido ${order.folio}.`).catch(err => console.warn('Push:', err.message));
    res.status(200).json({ result });
  } catch (err) {
    console.error('Reembolso:', err);
    res.status(502).json({ error: 'No se pudo enviar la solicitud' });
  }
};
