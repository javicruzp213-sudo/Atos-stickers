// Envía el correo que corresponde al estado del pedido, una sola vez por etapa
const { db, FieldValue } = require('./admin');
const sendMail = require('./mail');
const push = require('./push');

function draft(o, stage, id) {
  const guide = o.trackingNumber ? `\nPaquetería: ${o.carrier || ''}\nGuía: ${o.trackingNumber}${o.trackingUrl ? `\nRastreo: ${o.trackingUrl}` : ''}` : '';
  const pk = o.pickup === true; // pedido en efectivo: se recoge en el local
  const code = id ? `\nTu código para recoger: REF${id.slice(-6).toUpperCase()} (dilo en el local)` : '';
  const review = `¿Cómo te fue? Califícanos de 1 a 5 estrellas y déjanos un comentario, así otros clientes conocen la tienda:\nhttps://astoz.online/${id ? '?pedido=' + id : '#compras'}`;
  const [subject, body] = {
    listo: ['Tu pedido está listo para recoger', `Ya puedes pasar por tus stickers a ${o.pickupLoc?.s || 'ASTOZ'} y pagar en efectivo.${o.pickupLoc?.a ? '\nDirección: ' + o.pickupLoc.a : ''}${o.pickupLoc?.h ? '\nHorario: ' + o.pickupLoc.h : ''}\nUbicación: https://www.google.com/maps/search/?api=1&query=${o.pickupLoc?.lat ?? 20.677945},${o.pickupLoc?.lng ?? -87.127097}${code}`],
    preparacion: pk ? ['Estamos preparando tu pedido', `Ya estamos preparando tus stickers. Te avisamos cuando estén listos para recoger; los pagas en efectivo en el local.${code}`] : ['Estamos preparando tu pedido', `Recibimos tu pago y ya estamos preparando tus stickers.${o.total - o.paid > 0.01 ? `\nSaldo pendiente: $${(o.total - o.paid).toFixed(2)}` : ''}`],
    enviado: ['Tu guía de envío está lista', `Ya registramos el envío de tus stickers.${guide}`],
    reparto: ['Tu pedido está en reparto', `La paquetería ya lo lleva a tu domicilio.${guide}`],
    entregado: pk ? ['Gracias por tu compra', `Entregamos tu pedido en el local. ¡Que disfrutes tus stickers!\n\n${review}`] : ['Tu pedido fue entregado', `La paquetería reporta que tu pedido ya fue entregado. ¡Que disfrutes tus stickers!\n\n${review}`]
  }[stage];
  return [`${subject} · ${o.folio}`, `Hola ${o.name},\n\n${body}\n\n${id ? `Ve el estado de tu pedido aquí (sin cuenta): https://astoz.online/?pedido=${id}\n\n` : ''}Gracias por comprar en ASTOZ.`];
}

function stageOf(o) {
  if (o.status === 'en preparación') return o.pickup === true && o.ready === true ? 'listo' : 'preparacion';
  if (o.status === 'enviado') return o.trackingNumber ? 'enviado' : null;
  return o.status === 'entregado' ? 'entregado' : null;
}

// Aparta la etapa antes de enviar para que no salgan avisos repetidos
function claim(ref, forced, prefix, usable) {
  return db().runTransaction(async tx => {
    const o = (await tx.get(ref)).data();
    const stage = o && (forced && o.status === 'enviado' ? forced : stageOf(o));
    if (!stage || !usable(o) || o.notified?.[prefix + stage]) return null;
    tx.update(ref, { [`notified.${prefix}${stage}`]: FieldValue.serverTimestamp() });
    return { o, stage };
  });
}

// Textos cortos para la notificación del cliente
function pushText(o, stage) {
  const f = o.folio, pk = o.pickup === true;
  return {
    listo: ['🛍️ Tu pedido está listo', `Ya puedes recoger el pedido ${f} en ${o.pickupLoc?.s || 'ASTOZ'} y pagar en efectivo.`],
    preparacion: pk ? ['📦 Estamos preparando tu pedido', `Te avisamos cuando el pedido ${f} esté listo para recoger.`]
      : ['📦 Estamos preparando tu pedido', `Recibimos tu pago. Ya preparamos los stickers del pedido ${f}.`],
    enviado: ['🏷️ Tu guía está lista', `Registramos el envío del pedido ${f}.${o.trackingNumber ? ` Guía: ${o.trackingNumber}.` : ''}`],
    reparto: ['🚚 Tu pedido va en camino', `La paquetería lleva el pedido ${f} a tu domicilio.`],
    entregado: pk ? ['💚 ¡Gracias por tu compra!', `Entregamos el pedido ${f}. Califícanos con estrellas y un comentario.`]
      : ['✅ Tu pedido fue entregado', `El pedido ${f} ya llegó. Califícanos con estrellas y un comentario.`]
  }[stage];
}

async function pushStage(orderId, ref, forced) {
  const c = await claim(ref, forced, 'push_', () => true);
  if (!c) return;
  const [subject, body] = pushText(c.o, c.stage);
  await push.toCustomer(orderId, subject, body);
  if (c.stage === 'reparto' || c.stage === 'entregado') {
    await push.toAdmins(c.stage === 'reparto' ? '🚚 Pedido en reparto' : '✅ Pedido entregado',
      c.stage === 'reparto' ? `El pedido ${c.o.folio} de ${c.o.name} va en camino.` : `${c.o.name} ya recibió el pedido ${c.o.folio}.`);
  }
}

// Avisa por correo a cada vendedor cuando su pedido ya está pagado (una sola vez)
async function vendorMail(orderId, ref) {
  const c = await claim(ref, undefined, 'vendor_', () => true);
  if (!c || c.stage !== 'preparacion' || c.o.pickup === true) return; // en el local no se genera guía
  try {
    for (const uid of c.o.sellerIds || []) {
      const v = (await db().doc(`vendors/${uid}`).get()).data();
      if (!v?.email) continue;
      const lines = (c.o.items || []).filter(i => i.sellerId === uid).map(i => `• ${i.qty} × ${i.name}${i.color ? ' (' + i.color + ')' : ''}`).join('\n');
      await sendMail(v.email, `Nuevo pedido pagado · ${c.o.folio}`, `Hola ${v.storeName},\n\nTienes un pedido con pago confirmado:\n\n${lines}\n\nEntra a tu panel para generar la guía de envío (se hace en un toque):\nhttps://astoz.online/vendedor-panel.html\n\nASTOZ`, 'vendedor');
    }
  } catch (err) {
    await ref.update({ 'notified.vendor_preparacion': FieldValue.delete() });
    throw err;
  }
  // aviso en el celular del vendedor (si activó las notificaciones)
  for (const uid of c.o.sellerIds || []) await push.toVendor(uid, '📦 Nuevo pedido por enviar', `El pedido ${c.o.folio} ya está pagado. Genera la guía en tu panel.`).catch(err => console.warn('Push a vendedor:', err.message));
}

// Pedido en efectivo: avisa al vendedor al momento, porque el cliente va a su local (una sola vez)
async function vendorCash(orderId) {
  const ref = db().collection('orders').doc(orderId);
  const o = await db().runTransaction(async tx => {
    const x = (await tx.get(ref)).data();
    if (!x || x.pickup !== true || x.notified?.vendor_cash || !(x.sellerIds || []).length) return null;
    tx.update(ref, { 'notified.vendor_cash': FieldValue.serverTimestamp() });
    return x;
  });
  if (!o) return;
  for (const uid of o.sellerIds) {
    await push.toVendor(uid, '💵 Nuevo pedido en efectivo', `${o.name} pasará a tu local. Pedido ${o.folio}.`).catch(err => console.warn('Push a vendedor:', err.message));
    const v = (await db().doc(`vendors/${uid}`).get()).data();
    if (!v?.email) continue;
    const lines = (o.items || []).filter(i => i.sellerId === uid).map(i => `• ${i.qty} × ${i.name}${i.color ? ' (' + i.color + ')' : ''}`).join('\n');
    await sendMail(v.email, `Pedido en efectivo · ${o.folio}`, `Hola ${v.storeName},\n\nUn cliente pidió y va a pagar en efectivo en tu local:\n\n${lines}\n\nTotal a cobrar: $${Number(o.total).toFixed(2)}\n\nCuando llegue, pídele su código de pedido (empieza con REF). Escríbelo en tu panel, en Pedidos, y toca "Cobrar y entregar".\n\nEntra a tu panel: https://astoz.online/panel\n\nASTOZ`).catch(err => console.warn('Correo a vendedor:', err.message));
  }
}

// Pedido en efectivo cancelado (o con solicitud de cancelación): el vendedor no debe seguir esperándolo
async function vendorCancel(o, result) {
  const done = result === 'cancelled';
  const what = done ? `El pedido ${o.folio} de ${o.name} se canceló. Ya no lo prepares; las piezas volvieron a tu stock.` : `${o.name} pidió cancelar el pedido ${o.folio}. Espera antes de prepararlo: ASTOZ lo está revisando.`;
  for (const uid of o.sellerIds || []) {
    await push.toVendor(uid, done ? '❌ Pedido cancelado' : '⚠️ Quieren cancelar un pedido', what).catch(err => console.warn('Push a vendedor:', err.message));
    const v = (await db().doc(`vendors/${uid}`).get()).data();
    if (v?.email) await sendMail(v.email, `${done ? 'Pedido cancelado' : 'Solicitud de cancelación'} · ${o.folio}`, `Hola ${v.storeName},\n\n${what}\n\nASTOZ`).catch(err => console.warn('Correo a vendedor:', err.message));
  }
}

module.exports = async function notify(orderId, forced) {
  const ref = db().collection('orders').doc(orderId);
  await vendorMail(orderId, ref).catch(err => console.warn('Correo a vendedor:', err.message));
  // una falla de la notificación push no debe detener el correo
  await pushStage(orderId, ref, forced).catch(err => console.warn('Push:', err.message));

  const c = await claim(ref, forced, '', o => !!o.email);
  if (!c) return false;
  try {
    await sendMail(c.o.email, ...draft(c.o, c.stage, orderId), c.stage);
    return true;
  } catch (err) {
    await ref.update({ [`notified.${c.stage}`]: FieldValue.delete() });
    throw err;
  }
};
module.exports.vendorCash = vendorCash;
module.exports.vendorCancel = vendorCancel;
