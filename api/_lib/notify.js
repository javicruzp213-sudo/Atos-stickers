// Envía el correo que corresponde al estado del pedido, una sola vez por etapa
const { db, FieldValue } = require('./admin');
const sendMail = require('./mail');
const push = require('./push');

function draft(o, stage, id) {
  const guide = o.trackingNumber ? `\nPaquetería: ${o.carrier || ''}\nGuía: ${o.trackingNumber}${o.trackingUrl ? `\nRastreo: ${o.trackingUrl}` : ''}` : '';
  const [subject, body] = {
    preparacion: ['Estamos preparando tu pedido', `Recibimos tu pago y ya estamos preparando tus stickers.${o.total - o.paid > 0.01 ? `\nSaldo pendiente: $${(o.total - o.paid).toFixed(2)}` : ''}`],
    enviado: ['Tu guía de envío está lista', `Ya registramos el envío de tus stickers.${guide}`],
    reparto: ['Tu pedido está en reparto', `La paquetería ya lo lleva a tu domicilio.${guide}`],
    entregado: ['Tu pedido fue entregado', 'La paquetería reporta que tu pedido ya fue entregado. ¡Que disfrutes tus stickers!\n\n¿Cómo te fue? Califica tu compra con estrellas en Mis compras, nos ayuda mucho:\nhttps://atosstickers.vercel.app/#compras']
  }[stage];
  return [`${subject} · ${o.folio}`, `Hola ${o.name},\n\n${body}\n\n${id ? `Ve el estado de tu pedido aquí (sin cuenta): https://atosstickers.vercel.app/?pedido=${id}\n\n` : ''}Gracias por comprar en ASTOZ.`];
}

function stageOf(o) {
  if (o.status === 'en preparación') return 'preparacion';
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

async function pushStage(orderId, ref, forced) {
  const c = await claim(ref, forced, 'push_', () => true);
  if (!c) return;
  const [subject, text] = draft(c.o, c.stage, orderId);
  await push.toCustomer(orderId, subject.split(' · ')[0], text.split('\n\n')[1].split('\n')[0]);
  if (c.stage === 'reparto' || c.stage === 'entregado') {
    await push.toAdmins(c.stage === 'reparto' ? '🚚 En reparto' : '✅ Entregado', `${c.o.name} · ${c.o.folio}`);
  }
}

module.exports = async function notify(orderId, forced) {
  const ref = db().collection('orders').doc(orderId);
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
