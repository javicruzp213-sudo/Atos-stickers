// Envía el correo que corresponde al estado del pedido, una sola vez por etapa
const { db, FieldValue } = require('./admin');
const sendMail = require('./mail');

function draft(o, stage) {
  const guide = o.trackingNumber ? `\nPaquetería: ${o.carrier || ''}\nGuía: ${o.trackingNumber}${o.trackingUrl ? `\nRastreo: ${o.trackingUrl}` : ''}` : '';
  const [subject, body] = {
    preparacion: ['Estamos preparando tu pedido', 'Recibimos tu pago y ya estamos preparando tus stickers.'],
    enviado: ['Tu guía de envío está lista', `Ya registramos el envío de tus stickers.${guide}`],
    reparto: ['Tu pedido está en reparto', `La paquetería ya lo lleva a tu domicilio.${guide}`],
    entregado: ['Tu pedido fue entregado', 'La paquetería reporta que tu pedido ya fue entregado. ¡Que disfrutes tus stickers!']
  }[stage];
  return [`${subject} · ${o.folio}`, `Hola ${o.name},\n\n${body}\n\nGracias por comprar en ASTOZ.`];
}

function stageOf(o) {
  if (o.status === 'en preparación') return 'preparacion';
  if (o.status === 'enviado') return o.trackingNumber ? 'enviado' : null;
  return o.status === 'entregado' ? 'entregado' : null;
}

module.exports = async function notify(orderId, forced) {
  const ref = db().collection('orders').doc(orderId);
  // Se aparta la etapa antes de enviar para que no salgan correos repetidos
  const claim = await db().runTransaction(async tx => {
    const o = (await tx.get(ref)).data();
    const stage = o && (forced && o.status === 'enviado' ? forced : stageOf(o));
    if (!stage || !o.email || o.notified?.[stage]) return null;
    tx.update(ref, { [`notified.${stage}`]: FieldValue.serverTimestamp() });
    return { o, stage };
  });
  if (!claim) return false;
  try {
    await sendMail(claim.o.email, ...draft(claim.o, claim.stage), claim.stage);
    return true;
  } catch (err) {
    await ref.update({ [`notified.${claim.stage}`]: FieldValue.delete() });
    throw err;
  }
};
