// Cancelación pedida por el cliente. Sin pago se cancela sola; con pago o comprobante la decide el dueño.
const { db, FieldValue } = require('../_lib/admin');
const push = require('../_lib/push');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const { orderId } = req.body || {};
    if (!/^[A-Za-z0-9]{15,40}$/.test(orderId || '')) return res.status(400).json({ error: 'Pedido no válido' });
    const ref = db().collection('orders').doc(orderId);
    const receipt = db().collection('receipts').doc(orderId);
    const { result, order } = await db().runTransaction(async tx => {
      const order = (await tx.get(ref)).data();
      const hasReceipt = (await tx.get(receipt)).exists;
      if (!order) return { result: 'missing' };
      if (order.status === 'cancelado') return { result: 'cancelled' };
      if (!['pendiente', 'en preparación'].includes(order.status) || order.shipmentId) return { result: 'late' };
      if (order.status === 'pendiente' && !order.paid && !hasReceipt) {
        // Devuelve el stock apartado (las lecturas van antes de las escrituras)
        const back = order.stockDeducted ? (order.items || []).filter(i => i.id) : [];
        const prods = await Promise.all(back.map(i => tx.get(db().collection('products').doc(i.id))));
        prods.forEach((p, n) => { if (p.exists && typeof p.data().stock === 'number') tx.update(p.ref, { stock: p.data().stock + Number(back[n].qty || 0) }); });
        tx.update(ref, { status: 'cancelado', cancelledBy: 'cliente', ...(order.stockDeducted && { stockDeducted: false }) });
        tx.set(db().collection('settings').doc('estado_' + orderId), { status: 'cancelado' }, { merge: true });
        return { result: 'cancelled', order };
      }
      if (order.cancelRequested) return { result: 'requested' };
      tx.update(ref, { cancelRequested: FieldValue.serverTimestamp() });
      return { result: 'requested', order };
    });
    if (order) {
      await push.toAdmins(result === 'cancelled' ? '❌ Pedido cancelado' : '⚠️ Piden cancelar un pedido', `${order.name} · ${order.folio}`)
        .catch(err => console.warn('Push:', err.message));
    }
    res.status(200).json({ result });
  } catch (err) {
    console.error('Cancelar:', err);
    res.status(502).json({ error: 'No se pudo cancelar' });
  }
};
