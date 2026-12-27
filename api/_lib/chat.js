// Chat de ayuda entre cada vendedor y el administrador. Solo se lee y escribe desde el servidor.
const { db } = require('./admin');
const push = require('./push');

const ref = uid => db().collection('vendorChats').doc(uid);
const fail = (code, message) => Object.assign(new Error(message), { code });

// Las conversaciones se borran 30 minutos después del último mensaje ya leído.
// Con mensajes sin leer no se borra nada, para que nadie pierda una respuesta.
const TTL = 30 * 60000;
const expired = d => !!d && !d.unreadA && !d.unreadV && Date.now() - Math.max(d.updatedAt || 0, d.readAt || 0) >= TTL;
// Lee la conversación y, si ya venció, la elimina (dentro de una transacción para no pisar un mensaje nuevo)
const fresh = r => db().runTransaction(async tx => {
  const d = (await tx.get(r)).data();
  if (!expired(d)) return d;
  tx.delete(r);
});

// Devuelve la conversación y la marca como leída para quien la abre ('v' vendedor, 'a' administrador)
async function open(uid, side) {
  const r = ref(uid), d = await fresh(r);
  if (!d) return { messages: [] };
  const key = side === 'a' ? 'unreadA' : 'unreadV';
  if (d[key]) await r.update({ [key]: 0, readAt: Date.now() });
  return { messages: d.messages || [] };
}

async function send(uid, from, text, storeName) {
  const t = String(text || '').trim().slice(0, 1000);
  if (!t) throw fail(400, 'Escribe tu mensaje.');
  const r = ref(uid);
  const messages = await db().runTransaction(async tx => {
    const old = (await tx.get(r)).data(), d = !old || expired(old) ? {} : old, list = d.messages || [], now = Date.now();
    if (list.filter(m => m.from === from && now - m.at < 20000).length >= 8) throw fail(429, 'Estás enviando muy rápido. Espera unos segundos.');
    const next = [...list, { from, text: t, at: now }].slice(-200);
    tx.set(r, { storeName, messages: next, updatedAt: now, unreadA: from === 'v' ? (d.unreadA || 0) + 1 : 0, unreadV: from === 'a' ? (d.unreadV || 0) + 1 : 0 });
    return next;
  });
  const preview = t.length > 120 ? t.slice(0, 117) + '…' : t;
  await (from === 'v' ? push.toAdmins(`💬 Mensaje de ${storeName}`, preview, '/admin.html#chat') : push.toVendor(uid, '💬 Mensaje del desarrollador', preview, '/vendedor-panel.html#chat'))
    .catch(e => console.warn('Push de chat:', e.message));
  return { messages };
}

const unread = async uid => (await fresh(ref(uid)))?.unreadV || 0;

async function list() {
  const snap = await db().collection('vendorChats').get();
  const gone = snap.docs.filter(d => expired(d.data()));
  await Promise.all(gone.map(d => fresh(ref(d.id))));
  return snap.docs.filter(d => !gone.includes(d)).map(d => { const v = d.data(), last = (v.messages || []).at(-1); return { id: d.id, storeName: v.storeName, unread: v.unreadA || 0, last: last ? (last.from === 'a' ? 'Tú: ' : '') + last.text.slice(0, 80) : '', at: v.updatedAt || 0 }; }).sort((a, z) => z.at - a.at);
}

module.exports = { open, send, unread, list };
