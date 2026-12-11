// Skydropx llama aquí cuando se mueve un paquete. Dirección: /api/skydropx/webhook?key=SKYDROPX_WEBHOOK_KEY
// Del aviso solo se toma el número de guía: el estado se vuelve a consultar directo en Skydropx.
const crypto = require('crypto');
const { db, FieldValue } = require('../_lib/admin');
const notify = require('../_lib/notify');
const track = require('./track');

const hash = v => crypto.createHash('sha256').update(String(v)).digest();

function guides(value, found = new Set()) {
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/^(master_)?tracking_number$/.test(k) && typeof v === 'string' && /^[A-Za-z0-9-]{5,40}$/.test(v)) found.add(v);
      else guides(v, found);
    }
  }
  return found;
}

async function update(snap) {
  const o = snap.data();
  const state = await track.lookup(o.trackingNumber, o.carrier || 'Paquetería');
  if (state.step === 5) {
    await db().runTransaction(async tx => {
      const current = (await tx.get(snap.ref)).data();
      if (!['en preparación', 'enviado'].includes(current.status)) return;
      tx.update(snap.ref, { status: 'entregado' });
      tx.set(db().collection('settings').doc('estado_' + snap.id),
        { status: 'entregado', folio: current.folio, deliveredAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    await notify(snap.id);
  } else if (state.status === 'last_mile') {
    await notify(snap.id, 'reparto');
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const key = process.env.SKYDROPX_WEBHOOK_KEY;
  if (!key || !crypto.timingSafeEqual(hash(req.query.key || ''), hash(key))) return res.status(401).json({ error: 'No autorizado' });
  try {
    const numbers = [...guides(req.body)].slice(0, 5);
    if (!numbers.length) console.warn('Webhook sin número de guía. Campos:', Object.keys(req.body || {}));
    for (const number of numbers) {
      const found = await db().collection('orders').where('trackingNumber', '==', number).limit(1).get();
      if (!found.empty) await update(found.docs[0]);
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Webhook:', err);
    res.status(502).json({ error: 'No se pudo procesar' });
  }
};
