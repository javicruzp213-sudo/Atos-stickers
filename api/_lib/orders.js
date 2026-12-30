// Apartado de piezas: se devuelve al cancelar, y los pedidos abandonados vencen solos
const { db, FieldValue } = require('./admin');

const HOUR = 3600000;
const LIMIT = { transfer: 48 * HOUR, pickup: 7 * 24 * HOUR }; // sin pago ni comprobante / efectivo que la tienda nunca empezó

// Cancela dentro de una transacción. Las lecturas van antes de las escrituras.
async function release(tx, ref, order, by) {
  // un paquete devuelve las piezas de cada sticker que incluía
  const back = order.stockDeducted ? (order.items || []).flatMap(i => i.parts ? i.parts.map(x => ({ ...x, qty: x.qty * i.qty })) : [i]).filter(i => i.id) : [];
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
    if (data.sizeStock && typeof data.sizeStock === 'object') {
      const ss = { ...data.sizeStock };
      mine.forEach(i => { if (i.size && i.size in ss) ss[i.size] = (Number(ss[i.size]) || 0) + Number(i.qty || 0); });
      upd.sizeStock = ss;
    }
    if (Object.keys(upd).length) tx.update(p.ref, upd);
  });
  tx.update(ref, { status: 'cancelado', cancelledBy: by, ...(order.stockDeducted && { stockDeducted: false }) });
  tx.set(db().collection('settings').doc('estado_' + ref.id), { status: 'cancelado' }, { merge: true });
}

const stale = (o, now) => {
  const at = o.createdAt?.toMillis?.() || 0;
  return o.status === 'pendiente' && !(Number(o.paid) > 0) && !o.shipmentId && !o.ready && at > 0 && now - at > (o.pickup ? LIMIT.pickup : LIMIT.transfer);
};

let last = 0;
async function expire(now = Date.now()) {
  if (now - last < HOUR / 2) return 0;
  last = now;
  const snap = await db().collection('orders').where('status', '==', 'pendiente').get();
  const done = [];
  for (const d of snap.docs.filter(x => stale(x.data(), now)).slice(0, 40)) {
    const order = await db().runTransaction(async tx => {
      const o = (await tx.get(d.ref)).data();
      if (!o || !stale(o, now) || (await tx.get(db().collection('receipts').doc(d.id))).exists) return null;
      await release(tx, d.ref, o, 'sistema');
      return o;
    });
    if (order) done.push(order);
  }
  if (done.length) {
    const push = require('./push');
    await push.toAdmins('⌛ Pedidos vencidos', `Se cancelaron sin pago: ${done.map(o => o.folio).join(', ')}. Sus piezas volvieron al stock.`).catch(e => console.warn('Push:', e.message));
    for (const o of done.filter(x => x.pickup)) await require('./notify').vendorCancel(o, 'cancelled').catch(e => console.warn('Aviso a vendedor:', e.message));
  }
  return done.length;
}

module.exports = { release, expire };
