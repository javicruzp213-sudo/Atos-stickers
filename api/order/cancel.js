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
        const pids = [...new Set(back.map(i => i.id))];
        const prods = await Promise.all(pids.map(id => tx.get(db().collection('products').doc(id))));
        const coupon = order.coupon?.code ? await tx.get(db().collection('coupons').doc(order.coupon.code)) : null;
        if (coupon?.exists) tx.update(coupon.ref, { uses: Math.max(0, Number(coupon.data().uses || 0) - 1) }); // el cupón vuelve a estar disponible
        prods.forEach((p, n) => {
          if (!p.exists) return;
          const mine = back.filter(i => i.id === pids[n]), data = p.data(), upd = {};
          if (typeof data.stock === 'number') upd.stock = data.stock + mine.reduce((s, i) => s + Number(i.qty || 0), 0);
          if (data.colorStock && typeof data.colorStock === 'object') {
            const cs = { ...data.colorStock };
            mine.forEach(i => { if (i.color && i.color in cs) cs[i.color] = (Number(cs[i.color]) || 0) + Number(i.qty || 0); });
            upd.colorStock = cs;
          }
          if (Object.keys(upd).length) tx.update(p.ref, upd);
        });
        tx.update(ref, { status: 'cancelado', cancelledBy: 'cliente', ...(order.stockDeducted && { stockDeducted: false }) });
        tx.set(db().collection('settings').doc('estado_' + orderId), { status: 'cancelado' }, { merge: true });
        return { result: 'cancelled', order };
      }
      if (order.cancelRequested) return { result: 'requested' };
      tx.update(ref, { cancelRequested: FieldValue.serverTimestamp() });
      return { result: 'requested', order };
    });
    if (order) {
      await push.toAdmins(result === 'cancelled' ? '❌ Pedido cancelado' : '⚠️ Solicitud de cancelación',
        result === 'cancelled' ? `${order.name} canceló el pedido ${order.folio}.` : `${order.name} quiere cancelar el pedido ${order.folio}.`)
        .catch(err => console.warn('Push:', err.message));
    }
    res.status(200).json({ result });
  } catch (err) {
    console.error('Cancelar:', err);
    res.status(502).json({ error: 'No se pudo cancelar' });
  }
};
