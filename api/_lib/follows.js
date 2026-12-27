// Seguidores de tiendas: se cuentan por dispositivo y, si activaron avisos, se les notifica cada sticker nuevo
const crypto = require('crypto');
const { db, FieldValue } = require('./admin');
const push = require('./push');

const hash = v => crypto.createHash('sha256').update(v).digest('hex');
const HOUR = 3600000; // máximo un aviso por tienda cada hora, para no cansar a los seguidores

async function follow({ store, device, on, subscription }) {
  const ref = db().collection('follows').doc(hash(`${device}|${store}`));
  if (on) await ref.set({ store, createdAt: Date.now() }, { merge: true });
  else await ref.delete();
  if (subscription && push.validSubscription(subscription)) {
    await db().collection('pushSubs').doc(hash(subscription.endpoint)).set({
      sub: { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } },
      follows: on ? FieldValue.arrayUnion(store) : FieldValue.arrayRemove(store)
    }, { merge: true });
  }
}

const count = async store => (await db().collection('follows').where('store', '==', store).count().get()).data().count;

// Marca un sticker como ya conocido: editarlo después no vuelve a avisar
const seen = id => db().collection('announced').doc(id).set({ at: Date.now() }, { merge: true });

async function announce(id) {
  const snap = await db().collection('products').doc(id).get(), p = snap.data();
  if (!p || p.pending || p.available === false || p.stock === 0) return 0;
  const store = String(p.seller || '').trim() || 'ASTOZ';
  const mark = db().collection('announced').doc(id), limit = db().collection('private').doc('follow_' + hash(store));
  const go = await db().runTransaction(async tx => {
    const [a, l] = [await tx.get(mark), await tx.get(limit)];
    if (a.exists) return false;
    tx.set(mark, { at: Date.now() });
    if (Date.now() - (Number(l.data()?.at) || 0) < HOUR) return false;
    tx.set(limit, { at: Date.now() });
    return true;
  });
  return go ? push.toFollowers(store, '✨ Sticker nuevo', `${store} acaba de publicar «${p.name}».`) : 0;
}

module.exports = { follow, count, seen, announce };
