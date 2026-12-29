// Cancelación pedida por el cliente. Sin pago se cancela sola; con pago o comprobante la decide el dueño.
const { db, FieldValue } = require('../_lib/admin');
const push = require('../_lib/push');
const { release } = require('../_lib/orders');
const { vendorCancel } = require('../_lib/notify');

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
        await release(tx, ref, order, 'cliente'); // devuelve el stock apartado y el cupón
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
      if (order.pickup) await vendorCancel(order, result).catch(err => console.warn('Aviso a vendedor:', err.message));
    }
    res.status(200).json({ result });
  } catch (err) {
    console.error('Cancelar:', err);
    res.status(502).json({ error: 'No se pudo cancelar' });
  }
};
