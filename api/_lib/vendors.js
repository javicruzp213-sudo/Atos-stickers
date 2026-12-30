// Registro de vendedores: los datos sensibles (nombre, nacimiento, CURP, CLABE y fotos) se cifran aquí
// con AES-256-GCM antes de guardarse. La clave (VENDOR_KEY) vive solo en Vercel; sin ella no se guarda nada.
const { collected } = require('./money');
const crypto = require('crypto');
const { db, FieldValue, isAdmin, userFromToken, isAdminUser } = require('./admin');
const sendMail = require('./mail');
const access = require('./access');

const fail = (code, message) => Object.assign(new Error(message), { code });
const keyBuf = () => {
  const k = String(process.env.VENDOR_KEY || '').trim();
  const b = /^[0-9a-f]{64}$/i.test(k) ? Buffer.from(k, 'hex') : Buffer.from(k, 'base64');
  if (b.length === 32) return b;
  // Frase larga (24+ caracteres): se convierte en clave con scrypt, para poder escribirla a mano desde el celular
  return k.length >= 24 ? crypto.scryptSync(k, 'astoz-vendor-v1', 32) : null;
};
const encrypt = (plain, key) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
};
const decrypt = (s, key) => {
  const [v, iv, tag, ct] = String(s || '').split('.');
  if (v !== 'v1') throw new Error('Formato de cifrado desconocido');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
};

const CURP = /^[A-Z][AEIOUX][A-Z]{2}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const clabeOk = c => {
  if (!/^\d{18}$/.test(c)) return false;
  const w = [3, 7, 1];
  const sum = [...c.slice(0, 17)].reduce((n, d, i) => n + ((Number(d) * w[i % 3]) % 10), 0);
  return (10 - (sum % 10)) % 10 === Number(c[17]);
};
const isPhoto = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 400000;
const PHOTOS = ['selfie', 'ineFront', 'ineBack'];
// Fotos extra de la verificación facial guiada (giro a la derecha, izquierda, arriba y abajo); opcionales
const EXTRA = ['selfieR', 'selfieL', 'selfieU', 'selfieD'];
const ALL = [...PHOTOS, ...EXTRA];

const hits = new Map();
const limited = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 300) hits.clear();
  return list.length > 6;
};

async function submit(b, req) {
  const user = await userFromToken(b.idToken);
  if (!user) throw fail(401, 'Crea tu cuenta o entra para registrarte.');
  const key = keyBuf();
  if (!key) throw fail(503, 'El registro de vendedores todavía no está activo.');
  const t = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
  const storeName = String(b.storeName || '').trim(), fullName = String(b.fullName || '').trim();
  const curp = String(b.curp || '').trim().toUpperCase(), clabe = String(b.clabe || '').replace(/\s/g, ''), birth = String(b.birth || '');
  if (!t(storeName, 2, 60) || !t(fullName, 5, 100)) throw fail(400, 'Revisa el nombre de tu tienda y tu nombre completo.');
  const bd = /^\d{4}-\d{2}-\d{2}$/.test(birth) ? new Date(birth + 'T00:00:00Z') : null;
  const age = bd ? (Date.now() - bd.getTime()) / 31557600000 : 0;
  if (!bd || age < 18 || age > 100) throw fail(400, 'Debes ser mayor de edad (fecha de nacimiento inválida).');
  const m = CURP.exec(curp);
  if (!m || m[1] !== birth.slice(2, 4) || m[2] !== birth.slice(5, 7) || m[3] !== birth.slice(8, 10)) throw fail(400, 'La CURP no es válida o no coincide con tu fecha de nacimiento.');
  if (!clabeOk(clabe)) throw fail(400, 'La CLABE interbancaria no es válida (son 18 dígitos).');
  if (!PHOTOS.every(k => isPhoto(b[k]))) throw fail(400, 'Faltan fotos o son muy pesadas (selfie, INE frente y reverso).');
  if (!EXTRA.every(k => b[k] == null || b[k] === '' || isPhoto(b[k]))) throw fail(400, 'Alguna foto de la verificación facial es inválida o muy pesada.');
  if (b.consent !== true) throw fail(400, 'Debes aceptar el aviso de privacidad.');
  if (limited(req)) throw fail(429, 'Demasiados intentos. Espera un rato.');
  const nk = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (['astoz', 'atos'].includes(nk(storeName))) throw fail(409, 'Ese nombre de tienda no está disponible. Elige otro.');
  const others = await db().collection('vendors').get();
  if (others.docs.some(d => d.id !== user.uid && d.data().status !== 'rechazado' && nk(d.data().storeName) === nk(storeName))) throw fail(409, 'Ya existe una tienda con ese nombre. Elige otro.');
  const ref = db().doc(`vendors/${user.uid}`), old = await ref.get();
  if (old.exists && old.data().status !== 'rechazado') throw fail(409, 'Ya tienes un registro en revisión o aprobado.');
  const batch = db().batch();
  batch.set(ref, {
    storeName, email: user.email, status: 'revision', reason: '', clabeLast4: clabe.slice(-4),
    data: encrypt(JSON.stringify({ fullName, birth, curp, clabe }), key),
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
  });
  for (const k of ALL.filter(k => b[k])) batch.set(db().doc(`vendorDocs/${user.uid}_${k}`), { photo: encrypt(b[k], key), uid: user.uid });
  await batch.commit();
  return { status: 'revision' };
}

async function status(b) {
  const user = await userFromToken(b.idToken);
  if (!user) return { status: null };
  const s = (await ensureException(user)) || await db().doc(`vendors/${user.uid}`).get();
  return s.exists ? { status: s.data().status, storeName: s.data().storeName, reason: s.data().reason || '' } : { status: null };
}

// Finanzas: ventas, saldo por dispersar, dispersiones (egresos) y rentas cobradas (ingresos de ASTOZ)
const r2 = n => Math.round(n * 100) / 100;
async function finance(b, col) {
  const now = Date.now(), m30 = now - 30 * DAY, by = {};
  const tot = { vendors: 0, activas: 0, porVencer: 0, vencidas: 0, revision: 0, rechazados: 0, sales: 0, sales30: 0, orders: 0, pendingProducts: 0, products: 0, net: 0 };
  const vs = await col.get();
  vs.docs.forEach(d => { const v = d.data(); by[d.id] = { id: d.id, storeName: v.storeName, email: v.email, status: v.status, exception: !!v.exception, createdAt: v.createdAt?.toMillis?.() || 0, plan: v.status === 'aprobado' ? planOf(v).state : '', paidUntil: Number(v.plan?.paidUntil) || 0, products: 0, pending: 0, orders: 0, sales: 0, sales30: 0, net: 0, paid: 0, balance: 0 }; });
  Object.values(by).forEach(v => { if (v.status === 'revision') tot.revision++; if (v.status === 'rechazado') tot.rechazados++; if (v.status === 'aprobado') { tot.vendors++; if (v.plan === 'activa') tot.activas++; else if (v.plan === 'por_vencer') tot.porVencer++; else tot.vencidas++; } });
  const ps = await db().collection('products').get();
  ps.docs.forEach(d => { const p = d.data(); if (p.sellerId && by[p.sellerId]) { by[p.sellerId].products++; tot.products++; if (p.pending) { by[p.sellerId].pending++; tot.pendingProducts++; } } });
  const os = await db().collection('orders').get(), months = {};
  os.docs.forEach(d => {
    const o = d.data(); if (!PAID.includes(o.status) || (o.pickup && o.status !== 'entregado')) return; // en el local cuenta como venta al entregarse
    const t = o.createdAt?.toMillis?.() || 0, seen = new Set(), all = (o.items || []).reduce((n, i) => n + Number(i.price) * Number(i.qty), 0);
    const mine = {};
    (o.items || []).forEach(i => { if (by[i.sellerId]) mine[i.sellerId] = (mine[i.sellerId] || 0) + (Number(i.price) * Number(i.qty) || 0); });
    Object.entries(mine).forEach(([u, a]) => {
      const v = by[u], sh = o.vendorShip?.[u], guide = sh && !sh.buying ? Number(sh.cost) || 0 : 0, shipPaid = sh && !sh.buying && all > 0 ? Number(o.shipping || 0) * a / all : 0;
      v.sales += a; tot.sales += a; if (!o.pickup) { const due = (a + shipPaid) * collected(o) - guide; v.net += due; tot.net += due; } v.orders++; tot.orders++; // efectivo en el local: lo cobra el vendedor, no entra al saldo por depositar
      if (t >= m30) { v.sales30 += a; tot.sales30 += a; }
      if (t) { const k = new Date(t).toISOString().slice(0, 7); months[k] = months[k] || { sales: 0, fees: 0, payouts: 0 }; months[k].sales += a; }
    });
  });
  const docs = await db().collection('vendorDocs').get().catch(() => ({ docs: [] }));
  let fees = 0, fees30 = 0, payouts = 0, payouts30 = 0;
  const feeRows = [], payRows = [];
  docs.docs.forEach(d => {
    const x = d.data();
    if (x.kind === 'pay' && x.status === 'aprobado') {
      const a = Number(x.amount) || PLAN_FEE, t = x.decidedAt || 0; fees += a; if (t >= m30) fees30 += a;
      feeRows.push({ id: d.id, storeName: x.storeName, amount: a, at: t, manual: !!x.manual, reference: x.reference || '' });
      if (t) { const k = new Date(t).toISOString().slice(0, 7); months[k] = months[k] || { sales: 0, fees: 0, payouts: 0 }; months[k].fees += a; }
    }
    if (x.kind === 'payout' && x.status === 'registrado') {
      const a = Number(x.amount) || 0; payouts += a; if (x.createdAt >= m30) payouts30 += a;
      if (by[x.uid]) by[x.uid].paid += a;
      payRows.push({ id: d.id, storeName: x.storeName, uid: x.uid, amount: a, at: x.createdAt, reference: x.reference || '', note: x.note || '' });
      const k = new Date(x.createdAt).toISOString().slice(0, 7); months[k] = months[k] || { sales: 0, fees: 0, payouts: 0 }; months[k].payouts += a;
    }
  });
  Object.values(by).forEach(v => { v.sales = r2(v.sales); v.sales30 = r2(v.sales30); v.net = r2(v.net); v.paid = r2(v.paid); v.balance = r2(v.net - v.paid); });
  const pendingPayout = r2(Object.values(by).reduce((n, v) => n + Math.max(0, v.balance), 0));
  const out = {
    totals: { ...tot, sales: r2(tot.sales), sales30: r2(tot.sales30), net: r2(tot.net), expectedMonthly: (tot.activas + tot.porVencer) * PLAN_FEE, fees: r2(fees), fees30: r2(fees30), payouts: r2(payouts), payouts30: r2(payouts30), pendingPayout },
    vendors: Object.values(by).sort((a, z) => z.sales - a.sales),
    months: Object.entries(months).sort().slice(-12).map(([m, v]) => ({ month: m, sales: r2(v.sales), fees: r2(v.fees), payouts: r2(v.payouts) }))
  };
  if (b.action === 'export') {
    out.fees = feeRows.sort((a, z) => z.at - a.at); out.payoutRows = payRows.sort((a, z) => z.at - a.at);
    if (b.sensitive) {
      const key = keyBuf();
      if (!key) throw fail(503, 'Falta VENDOR_KEY en Vercel');
      out.sensitive = [];
      for (const d of vs.docs) { const v = d.data(); if (!v.data) continue; try { const x = JSON.parse(decrypt(v.data, key)); out.sensitive.push({ id: d.id, storeName: v.storeName, email: v.email, ...x }); } catch { /* registro ilegible */ } }
    }
  }
  return out;
}

async function admin(b, req) {
  if (!(await isAdmin(req))) throw fail(403, 'Solo el administrador');
  const col = db().collection('vendors');
  if (b.action === 'list') {
    const snap = await col.get();
    for (const d of snap.docs) { const v = d.data(); if (v.status === 'aprobado') await remind(d.ref, v).catch(() => {}); }
    const pays = await db().collection('vendorDocs').where('status', '==', 'pendiente').get().catch(() => ({ docs: [] }));
    return { depositRequests: pays.docs.filter(d => d.data().kind === 'depreq').length, pendingPayments: pays.docs.filter(d => d.data().kind === 'pay').length, vendors: snap.docs.map(d => { const v = d.data(), pl = planOf(v); return { id: d.id, storeName: v.storeName, email: v.email, status: v.status, clabeLast4: v.clabeLast4, exception: !!v.exception, cashPickup: !!v.cashPickup, hasLoc: !!v.pickup, plan: v.status === 'aprobado' ? { state: pl.state, paidUntil: pl.paidUntil, proofPending: pl.proofPending } : null, createdAt: v.createdAt?.toMillis?.() || 0 }; }).sort((a, z) => z.createdAt - a.createdAt) };
  }
  if (b.action === 'payments') {
    const snap = await db().collection('vendorDocs').where('status', '==', 'pendiente').get();
    return { payments: snap.docs.filter(d => d.data().kind === 'pay').map(d => ({ id: d.id, ...d.data(), createdAt: d.data().createdAt || 0 })).sort((a, z) => z.createdAt - a.createdAt) };
  }
  if (b.action === 'payDecide') {
    const pref = db().doc(`vendorDocs/${String(b.paymentId || '').replace(/[^A-Za-z0-9_-]/g, '')}`), ps = await pref.get();
    if (!ps.exists || ps.data().kind !== 'pay' || ps.data().status !== 'pendiente') throw fail(404, 'Pago no disponible');
    const pay = ps.data(), vref = col.doc(pay.uid), vs = await vref.get(), v = vs.data();
    if (b.decision === 'aprobado') {
      await pref.update({ status: 'aprobado', decidedAt: Date.now() });
      const until = await addMonth(vref, v);
      return { ok: true, until };
    }
    const reason = String(b.reason || '').trim().slice(0, 300);
    if (!reason) throw fail(400, 'Escribe el motivo del rechazo');
    await pref.update({ status: 'rechazado', reason, decidedAt: Date.now() });
    await vref.update({ 'plan.proofPending': false, 'plan.lastRejection': reason });
    await planMail(v, 'No pudimos validar tu comprobante', `Hola ${v.storeName},

No pudimos validar tu comprobante de pago.

Motivo: ${reason}

Puedes enviar otro desde tu panel:
https://astoz.online/vendedor-panel.html`);
    return { ok: true };
  }
  if (b.action === 'stats' || b.action === 'export') return finance(b, col);
  if (b.action === 'chatList') return { chats: await require('./chat').list() };
  if (b.action === 'deposits') {
    const snap = await db().collection('vendorDocs').where('status', '==', 'pendiente').get();
    return { deposits: snap.docs.map(d => d.data()).filter(d => d.kind === 'depreq').sort((a, z) => a.createdAt - z.createdAt) };
  }
  if (b.action === 'payouts') {
    const snap = await db().collection('vendorDocs').where('status', '==', 'registrado').get();
    let list = snap.docs.filter(d => d.data().kind === 'payout').map(d => ({ id: d.id, ...d.data() }));
    if (b.id) list = list.filter(p => p.uid === String(b.id));
    return { payouts: list.sort((a, z) => z.createdAt - a.createdAt).slice(0, 300) };
  }
  const id = String(b.id || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw fail(400, 'Vendedor inválido');
  const ref = col.doc(id), snap = await ref.get();
  if (!snap.exists) throw fail(404, 'No existe ese registro');
  if (b.action === 'chat') return require('./chat').open(id, 'a');
  if (b.action === 'chatSend') return require('./chat').send(id, 'a', b.text, snap.data().storeName);
  if (b.action === 'view') {
    const key = keyBuf();
    if (!key) throw fail(503, 'Falta VENDOR_KEY en Vercel');
    const v = snap.data(), data = v.data ? JSON.parse(decrypt(v.data, key)) : { fullName: '(acceso por excepción: aún sin registro completo)', birth: '', curp: '', clabe: '' }, photos = {};
    for (const k of ALL) { const p = await db().doc(`vendorDocs/${id}_${k}`).get(); photos[k] = p.exists ? decrypt(p.data().photo, key) : ''; }
    await ref.update({ lastViewedAt: FieldValue.serverTimestamp() });
    return { id, storeName: v.storeName, email: v.email, status: v.status, reason: v.reason || '', plan: planOf(v), ...data, photos };
  }
  if (b.action === 'decide') {
    const decision = b.decision === 'aprobado' ? 'aprobado' : b.decision === 'rechazado' ? 'rechazado' : null;
    if (!decision) throw fail(400, 'Decisión inválida');
    const reason = String(b.reason || '').trim().slice(0, 300);
    if (decision === 'rechazado' && !reason) throw fail(400, 'Escribe el motivo del rechazo');
    await ref.update({ status: decision, reason: decision === 'rechazado' ? reason : '', decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    const v = snap.data();
    publishPlans().catch(e => console.warn('Planes:', e.message));
    try {
      await sendMail(v.email, decision === 'aprobado' ? 'Tu registro como vendedor fue aprobado' : 'Tu registro como vendedor no fue aprobado',
        decision === 'aprobado' ? `Hola, ${v.storeName}:\n\nTu registro como vendedor en ASTOZ fue aprobado. Para activar tu tienda entra a tu panel, acepta la cuota mensual de $300 por usar la plataforma y envía tu comprobante de pago:\nhttps://astoz.online/vendedor-panel.html\n\nGracias por unirte a ASTOZ.`
          : `Hola, ${v.storeName}:\n\nTu registro como vendedor no pudo aprobarse.\n\nMotivo: ${reason}\n\nPuedes volver a enviar tu registro corrigiendo estos datos desde la tienda.`);
    } catch (err) { console.warn('Correo de vendedor:', err.message); }
    return { ok: true };
  }
  if (b.action === 'grant') {
    if (snap.data().status !== 'aprobado') throw fail(400, 'El vendedor no está aprobado');
    const until = await addMonth(ref, snap.data());
    await db().doc(`vendorDocs/fee_${id}_${Date.now()}`).set({ kind: 'pay', uid: id, storeName: snap.data().storeName, amount: PLAN_FEE, manual: true, status: 'aprobado', createdAt: Date.now(), decidedAt: Date.now() });
    return { ok: true, until };
  }
  if (b.action === 'bank') {
    const key = keyBuf();
    if (!key) throw fail(503, 'Falta VENDOR_KEY en Vercel');
    const v = snap.data();
    const d = v.data ? JSON.parse(decrypt(v.data, key)) : {};
    return { storeName: v.storeName, fullName: d.fullName || '', clabe: d.clabe || '' };
  }
  if (b.action === 'depositDismiss') {
    await db().doc(`vendorDocs/dep_${id}`).set({ status: 'descartada', decidedAt: Date.now() }, { merge: true });
    return { ok: true };
  }
  if (b.action === 'payout') {
    const amount = Math.round(Number(b.amount) * 100) / 100;
    if (!(amount > 0) || amount > 1000000) throw fail(400, 'Escribe un monto válido');
    const fin = await finance({ action: 'stats' }, col), me = fin.vendors.find(x => x.id === id);
    if (!me || amount > me.balance + 0.01) throw fail(400, `El monto supera lo pendiente por dispersar (${me ? me.balance.toFixed(2) : 0})`);
    const rec = { kind: 'payout', uid: id, storeName: snap.data().storeName, amount, reference: String(b.reference || '').trim().slice(0, 60), note: String(b.note || '').trim().slice(0, 200), status: 'registrado', createdAt: Date.now() };
    await db().doc(`vendorDocs/payout_${id}_${rec.createdAt}`).set(rec);
    const dref = db().doc(`vendorDocs/dep_${id}`);
    if ((await dref.get()).data()?.status === 'pendiente') await dref.set({ status: 'atendida', decidedAt: Date.now() }, { merge: true });
    await require('./push').toVendor(id, '💰 Depósito enviado', `ASTOZ te depositó $${amount.toFixed(2)}.${rec.reference ? ` Referencia: ${rec.reference}.` : ''}`).catch(e => console.warn('Push:', e.message));
    await planMail(snap.data(), 'Te depositamos tus ventas', `Hola ${snap.data().storeName},\n\nASTOZ registró un depósito a tu cuenta por $${amount.toFixed(2)} MXN${rec.reference ? ` (referencia ${rec.reference})` : ''}.\n\nPuedes ver el detalle en la sección Ganancias de tu panel:\nhttps://astoz.online/vendedor-panel.html`);
    return { ok: true, balance: Math.round((me.balance - amount) * 100) / 100 };
  }
  if (b.action === 'cash') {
    if (snap.data().status !== 'aprobado') throw fail(400, 'El vendedor no está aprobado');
    await ref.update({ cashPickup: b.on === true });
    await publishPlans();
    return { ok: true };
  }
  if (b.action === 'pause' || b.action === 'resume') {
    if (snap.data().status !== 'aprobado') throw fail(400, 'El vendedor no está aprobado');
    await ref.update({ 'plan.suspended': b.action === 'pause', 'plan.accepted': true });
    publishPlans().catch(e => console.warn('Planes:', e.message));
    return { ok: true };
  }
  if (b.action === 'purge') {
    const batch = db().batch();
    batch.delete(ref);
    for (const k of ALL) batch.delete(db().doc(`vendorDocs/${id}_${k}`));
    await batch.commit();
    // Sus stickers dejan de venderse (se ocultan; no se borran por los pedidos ya hechos)
    const prods = await db().collection('products').where('sellerId', '==', id).get();
    for (const p of prods.docs) await p.ref.update({ available: false });
    await publishPlans();
    return { ok: true };
  }
  throw fail(400, 'Acción inválida');
}


// ---- Panel del vendedor: solo ve y modifica lo suyo ----
const PAID = ['en preparación', 'enviado', 'entregado'];
const photoOk = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 400000;
const int = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));

// ---- Cuota mensual por usar la plataforma ----
const PLAN_FEE = 300, DAY = 86400000, WARN_DAYS = 3;
const fmtDate = ms => new Date(ms).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
function planOf(v) {
  const p = v.plan || {}, until = Number(p.paidUntil) || 0, now = Date.now();
  let state;
  if (p.suspended) state = 'suspendida';
  else if (!p.accepted) state = 'sin_aceptar';
  else if (until <= now) state = 'vencida';
  else state = until - now <= WARN_DAYS * DAY ? 'por_vencer' : 'activa';
  return { state, paidUntil: until, amount: PLAN_FEE, locked: !['activa', 'por_vencer'].includes(state), daysLeft: Math.max(0, Math.ceil((until - now) / DAY)), proofPending: !!p.proofPending, lastRejection: p.lastRejection || '' };
}
// Mapa público uid → hasta cuándo está al corriente (la tienda oculta los productos de quien no lo está)
async function publishPlans() {
  const snap = await db().collection('vendors').where('status', '==', 'aprobado').get(), map = {};
  const cash = [], loc = {};
  snap.docs.forEach(d => { const v = d.data(), pl = planOf(v); map[d.id] = pl.locked ? 0 : pl.paidUntil; if (v.cashPickup) { cash.push(d.id); if (v.pickup) loc[d.id] = { s: v.storeName, ...v.pickup }; } }); // cash: tiendas que aceptan efectivo; loc: su local
  await db().doc('settings/vendorPlans').set({ map, cash, loc, updatedAt: Date.now() });
}
// Cuentas con acceso de vendedor por excepción (sin registro completo). Requiere correo verificado, para que nadie se haga pasar por ellas.
const EXCEPTIONS = ['mxdinocruz@gmail.com'];
async function ensureException(user) {
  if (!user || !user.verified || !EXCEPTIONS.includes(user.email)) return null;
  const ref = db().doc(`vendors/${user.uid}`), s = await ref.get();
  if (s.exists) return s;
  await ref.set({ storeName: 'Tienda Dino', email: user.email, status: 'aprobado', exception: true, plan: { accepted: true, paidUntil: Date.now() + 30 * DAY }, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  await publishPlans().catch(e => console.warn('Planes:', e.message));
  return ref.get();
}
async function planMail(v, subject, text) { try { await sendMail(v.email, subject, text); } catch (err) { console.warn('Correo de cuota:', err.message); } }
// Avisos por correo: 3 días antes de vencer y cuando la cuenta se pausa (una vez por ciclo)
async function remind(ref, v) {
  const pl = planOf(v), p = v.plan || {};
  if (pl.state === 'por_vencer' && p.remindedFor !== pl.paidUntil) {
    await ref.update({ 'plan.remindedFor': pl.paidUntil });
    await planMail(v, 'Tu cuota mensual de ASTOZ vence pronto', `Hola ${v.storeName},\n\nTu cuota mensual de $${PLAN_FEE} por usar la plataforma vence el ${fmtDate(pl.paidUntil)} (faltan ${pl.daysLeft} día${pl.daysLeft === 1 ? '' : 's'}).\n\nPaga desde tu panel para que tu cuenta siga abierta:\nhttps://astoz.online/vendedor-panel.html\n\nSi no se paga, tu cuenta se cierra temporalmente y tus stickers se ocultan hasta que pagues.\n\nASTOZ`);
  } else if (pl.state === 'vencida' && p.expiredFor !== pl.paidUntil) {
    await ref.update({ 'plan.expiredFor': pl.paidUntil });
    await planMail(v, 'Tu cuenta de ASTOZ está en pausa', `Hola ${v.storeName},\n\nTu cuota mensual de $${PLAN_FEE} venció y tu cuenta está cerrada temporalmente. Tus stickers están ocultos.\n\nPaga desde tu panel para reabrirla:\nhttps://astoz.online/vendedor-panel.html\n\nASTOZ`);
  }
}
async function addMonth(ref, v) {
  const until = Math.max(Date.now(), Number(v.plan?.paidUntil) || 0) + 30 * DAY;
  await ref.update({ 'plan.accepted': true, 'plan.suspended': false, 'plan.paidUntil': until, 'plan.proofPending': false, 'plan.lastRejection': '', 'plan.lastPayment': Date.now() });
  await publishPlans().catch(e => console.warn('Planes:', e.message));
  await planMail(v, 'Recibimos tu pago · cuenta activa', `Hola ${v.storeName},\n\nRecibimos tu pago de $${PLAN_FEE}. Tu cuenta está activa hasta el ${fmtDate(until)}.\n\nGracias por vender en ASTOZ.`);
  return until;
}

// Cuando todos los vendedores del pedido ya tienen guía, el pedido pasa solo a "enviado" y el cliente recibe su correo
async function afterShip(orderId) {
  const ref = db().doc(`orders/${orderId}`), snap = await ref.get(), o = snap.data();
  if (!o || o.status !== 'en preparación') return;
  const ids = o.sellerIds || [], ships = ids.map(u => o.vendorShip?.[u]);
  if (!ids.length || !(o.items || []).every(i => i.sellerId) || !ships.every(x => x && !x.buying && x.tracking)) return; // si hay productos de ASTOZ, lo envía el admin
  const f = ships[0];
  await ref.update({ status: 'enviado', trackingNumber: f.tracking, trackingUrl: f.trackingUrl || '', carrier: f.carrier || '', shipmentId: f.shipmentId || '', labelUrl: f.labelUrl || '', shippedAt: FieldValue.serverTimestamp() });
  await db().doc(`settings/estado_${orderId}`).set({ status: 'enviado', folio: o.folio, trackingNumber: f.tracking, trackingUrl: f.trackingUrl || '', carrier: f.carrier || '' }, { merge: true });
  await require('./notify')(orderId).catch(err => console.warn('Aviso de envío:', err.message));
}

// Revisa en la paquetería los pedidos enviados de este vendedor y marca los entregados (sin depender del admin)
async function syncDelivered(docs) {
  const track = require('../skydropx/track');
  for (const d of docs.filter(x => x.status === 'enviado' && x.trackingNumber && (x.items || []).every(i => i.sellerId)).slice(0, 5)) {
    if (Date.now() - (d.trackCheckedAt || 0) < 600000) continue;
    try {
      await db().doc(`orders/${d.id}`).update({ trackCheckedAt: Date.now() });
      const state = await track.lookup(d.trackingNumber, d.carrier || 'Paquetería');
      if (state.step !== 5) continue;
      const ref = db().doc(`orders/${d.id}`);
      const done = await db().runTransaction(async tx => { const c = (await tx.get(ref)).data(); if (!c || !['en preparación', 'enviado'].includes(c.status)) return false; tx.update(ref, { status: 'entregado' }); return true; });
      if (done) {
        d.status = 'entregado';
        await db().doc(`settings/estado_${d.id}`).set({ status: 'entregado', folio: d.folio, deliveredAt: FieldValue.serverTimestamp() }, { merge: true });
        await require('./notify')(d.id).catch(() => {});
      }
    } catch (e) { console.warn('Rastreo vendedor:', e.message); }
  }
}

// Categorías que ya existen en la tienda (solo de stickers publicados)
async function categories() {
  const snap = await db().collection('products').select('category', 'pending').get();
  return [...new Set(snap.docs.map(d => d.data()).filter(p => !p.pending && !p.pack).map(p => String(p.category || '').trim()).filter(Boolean))].sort((a, z) => a.localeCompare(z, 'es'));
}

const ADMIN_VIEW = new Set(['me', 'products', 'orders', 'save', 'packSave', 'wholesale', 'cashstep']);
async function panel(b) {
  const user = await userFromToken(b.idToken);
  if (!user) throw fail(401, 'Entra con tu correo y contraseña.');
  // "Ver su panel": un administrador ayuda a un vendedor, solo con las acciones de esta lista
  const as = String(b.as || '');
  if (as) {
    if (!isAdminUser(user)) throw fail(403, 'Solo un administrador puede ver el panel de otro vendedor.');
    if (!/^[A-Za-z0-9]{10,40}$/.test(as)) throw fail(400, 'Vendedor inválido');
    if (!ADMIN_VIEW.has(b.action)) throw fail(403, 'Como administrador no puedes hacer esto en la cuenta de un vendedor. Lo hace el vendedor desde su sesión.');
  }
  const vref = db().doc(`vendors/${as || user.uid}`), vs = as ? await vref.get() : (await ensureException(user)) || await vref.get();
  if (!vs.exists || vs.data().status !== 'aprobado') throw fail(403, as ? 'Ese vendedor todavía no está aprobado.' : 'Tu registro todavía no está aprobado.');
  if (b.action === 'bioOptions') return { challenge: access.newChallenge() };
  if (b.action === 'bioSave') return access.saveKey(user.uid, b);
  if (b.action === 'bioOff') { await access.removeKeys(user.uid); return { ok: true }; }
  const vendor = vs.data(), uid = as || user.uid, commission = 0; // ASTOZ ya no cobra comisión: la renta mensual cubre el uso de la plataforma
  const col = db().collection('products');
  const mine = async id => {
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(String(id || ''))) throw fail(400, 'Producto inválido');
    const s = await col.doc(id).get();
    if (!s.exists || s.data().sellerId !== uid) throw fail(404, 'No es tu producto');
    return s;
  };
  const plan = planOf(vendor);
  if (b.action === 'chat') return require('./chat').open(uid, 'v');
  if (b.action === 'chatSend') return require('./chat').send(uid, 'v', b.text, vendor.storeName);
  if (b.action === 'chatUnread') return { unread: await require('./chat').unread(uid) };
  if (b.action === 'me') { if (!as) remind(vref, vendor).catch(() => {}); return { categories: await categories().catch(() => []), storeName: vendor.storeName, commission, plan: as ? { ...plan, locked: false } : plan, cash: !!vendor.cashPickup, hasLoc: !!vendor.pickup }; }
  if (b.action === 'plan') {
    const st = (await db().doc('settings/store').get()).data() || {};
    return { plan, bank: { beneficiary: st.beneficiary || '', bank: st.bank || '', clabe: st.clabe || '' }, concept: `CUOTA ${vendor.storeName}`.slice(0, 40) };
  }
  if (b.action === 'planAccept') { await vref.update({ 'plan.accepted': true, 'plan.suspended': false, 'plan.acceptedAt': Date.now() }); await publishPlans().catch(() => {}); return { ok: true }; }
  if (b.action === 'planReject') { await vref.update({ 'plan.suspended': true, 'plan.rejectedAt': Date.now() }); await publishPlans().catch(() => {}); return { ok: true }; }
  if (b.action === 'planProof') {
    if (vendor.plan?.proofPending) throw fail(409, 'Ya tienes un comprobante en revisión.');
    if (!isPhoto(b.image)) throw fail(400, 'La foto del comprobante es inválida o muy pesada.');
    const id = `pay_${uid}_${Date.now()}`;
    await db().doc(`vendorDocs/${id}`).set({ kind: 'pay', uid, storeName: vendor.storeName, amount: PLAN_FEE, reference: String(b.reference || '').trim().slice(0, 60), image: b.image, status: 'pendiente', createdAt: Date.now() });
    await vref.update({ 'plan.accepted': true, 'plan.suspended': false, 'plan.proofPending': true, 'plan.proofId': id });
    return { ok: true };
  }
  if (plan.locked && !as) throw fail(402, 'Tu cuenta está en pausa por la cuota mensual. Paga para reactivarla.');
  if (b.action === 'products') {
    const snap = await col.where('sellerId', '==', uid).get();
    const cfg = (await db().doc('settings/store').get()).data() || {};
    return { products: snap.docs.map(d => ({ id: d.id, ...d.data() })), wholesale: Number(vendor.wholesale) || 0, wholesaleMin: Number(cfg.wholesaleMin) || 10 };
  }
  if (b.action === 'wholesale') {
    // Un solo precio de mayoreo por tienda y la lista de stickers que entran (precio 0 = sin mayoreo)
    const price = Math.round((Number(b.price) || 0) * 100) / 100;
    if (price < 0 || price > 100000 || (price > 0 && price < 1)) throw fail(400, 'Precio de mayoreo inválido.');
    const picked = new Set(Array.isArray(b.ids) ? b.ids.map(String) : []);
    if (price && !picked.size) throw fail(400, 'Marca al menos un sticker para el mayoreo.');
    const snap = await col.where('sellerId', '==', uid).get();
    // si un sticker cuesta menos que el precio de mayoreo, se queda en su precio (pero sí cuenta para juntar)
    for (const d of snap.docs) if (!d.data().pack) await d.ref.update({ wholesalePrice: price && picked.has(d.id) ? Math.min(price, Number(d.data().price) || price) : 0 });
    await vref.update({ wholesale: price });
    return { ok: true };
  }
  if (b.action === 'save') {
    const name = String(b.name || '').trim(), price = Number(b.price), wholesale = Number(b.wholesalePrice) || 0;
    if (name.length < 2 || name.length > 80) throw fail(400, 'Escribe el nombre del sticker.');
    if (!(price >= 1 && price <= 100000)) throw fail(400, 'Precio inválido.');
    if (wholesale < 0 || wholesale > price) throw fail(400, 'El precio de mayoreo debe ser menor al normal.');
    const pal = await db().doc('settings/colors').get(), known = new Set((pal.exists ? pal.data().list || [] : []).map(c => c.name));
    const colors = Array.isArray(b.colors) ? [...new Set(b.colors.map(String))].filter(c => known.has(c)).slice(0, 24) : [];
    let colorStock = null, stock = int(b.stock, 100000);
    if (colors.length && b.colorStock && typeof b.colorStock === 'object') {
      colorStock = {}; colors.forEach(c => { colorStock[c] = int(b.colorStock[c], 100000); });
      stock = Object.values(colorStock).reduce((n, v) => n + v, 0);
    }
    // Panel nuevo: solo se marca si entra; el precio es el de la tienda
    const storeWs = Number(vendor.wholesale) || 0, marked = b.mayoreo !== undefined;
    const data = { name, details: String(b.details || '').trim().slice(0, 500), price, wholesalePrice: marked ? (b.mayoreo && storeWs ? Math.min(storeWs, price) : 0) : wholesale, stock, colorStock, colors, available: b.available !== false, category: String(b.category || '').trim().slice(0, 24), seller: vendor.storeName, sellerId: uid };
    // La IA aprueba lo apto, rechaza lo sexual y deja en revisión lo dudoso
    const review = async () => {
      const { verdict, category, why } = await require('./moderate')(data, await categories().catch(() => []));
      if (!data.category) data.category = category; // si el vendedor no puso categoría, la pone la IA
      if (verdict === 'adulto') {
        await require('./push').toAdmins('🚫 Sticker rechazado', `La revisión automática rechazó «${name}», de ${vendor.storeName}.`).catch(e => console.warn('Push:', e.message));
        throw fail(422, 'No se puede publicar: la imagen o el texto tienen contenido sexual (+18). Si crees que es un error, escríbenos por el chat.');
      }
      data.pending = verdict !== 'apto';
      data.aiNote = data.pending ? why || '' : '';
    };
    if (b.id) {
      const old = await mine(b.id), o = old.data();
      if (marked && !storeWs) data.wholesalePrice = Math.min(Number(o.wholesalePrice) || 0, price); // sin precio de tienda se conserva el que tenía
      if (photoOk(b.image)) data.image = b.image; else data.image = o.image || '';
      // cambiar nombre, descripción o foto vuelve a revisión
      // si el panel no manda categoría se conserva la que tenía
      if (b.category === undefined) data.category = o.category || '';
      const known = await categories();
      data.category = known.find(c => c.toLowerCase() === data.category.toLowerCase()) || data.category;
      const newCat = !!data.category && data.category !== (o.category || '') && !known.includes(data.category);
      data.pending = !!o.pending || newCat || name !== o.name || data.details !== (o.details || '') || data.image !== (o.image || '');
      if (data.pending) await review();
      await old.ref.set(data);
      const follows = require('./follows');
      await (!o.pending ? follows.seen(old.id) : data.pending ? null : follows.announce(old.id))?.catch(e => console.warn('Seguidores:', e.message));
      return { id: old.id, pending: data.pending };
    }
    if (!photoOk(b.image)) throw fail(400, 'Sube la foto del sticker.');
    if ((await col.where('sellerId', '==', uid).get()).size >= 200) throw fail(409, 'Llegaste al límite de productos.');
    data.image = b.image;
    data.category = (await categories()).find(c => c.toLowerCase() === data.category.toLowerCase()) || data.category;
    await review();
    const ref = col.doc(); await ref.set(data);
    if (!data.pending) await require('./follows').announce(ref.id).catch(e => console.warn('Seguidores:', e.message));
    return { id: ref.id, pending: data.pending };
  }
  if (b.action === 'packSave') {
    // Paquete armado: varios stickers propios a un precio. El stock sale de cada sticker.
    const name = String(b.name || '').trim(), price = Math.round(Number(b.price) * 100) / 100;
    if (name.length < 2 || name.length > 80) throw fail(400, 'Escribe el nombre del paquete.');
    if (!(price >= 1 && price <= 100000)) throw fail(400, 'Precio inválido.');
    const parts = [];
    for (const x of (Array.isArray(b.parts) ? b.parts : []).slice(0, 30)) {
      const p = (await mine(x.id)).data(), qty = int(x.qty, 50);
      if (p.pack || p.pending) throw fail(400, `"${p.name}" no se puede incluir en un paquete todavía.`);
      const color = (p.colors || []).includes(x.color) ? x.color : '';
      if ((p.colors || []).length && !color) throw fail(400, `Elige el color de "${p.name}".`);
      if (qty) parts.push({ id: String(x.id), color, qty, name: p.name });
    }
    const choose = int(b.choose, 50);
    if (choose) { if (choose < 2 || parts.length < 2) throw fail(400, 'Marca al menos 2 stickers y deja elegir 2 o más.'); parts.forEach(x => { x.qty = 1; }); }
    const pieces = choose || parts.reduce((n, x) => n + x.qty, 0);
    if (pieces < 2) throw fail(400, 'El paquete necesita al menos 2 stickers.');
    const old = b.id ? await mine(b.id) : null, o = old?.data();
    if (old && !o.pack) throw fail(400, 'Ese producto no es un paquete.');
    if (!old && (await col.where('sellerId', '==', uid).get()).size >= 200) throw fail(409, 'Llegaste al límite de productos.');
    const image = photoOk(b.image) ? b.image : o?.image || '';
    if (!image) throw fail(400, 'No se pudo crear la foto del paquete. Sube una.');
    const data = { name, price, image, available: b.available !== false, category: 'Paquetes', seller: vendor.storeName, sellerId: uid, wholesalePrice: 0, noWholesale: true, stock: null, colorStock: null, colors: [],
      pack: parts.map(({ id, color, qty }) => ({ id, color, qty })), pieces, ...(choose && { choose }), details: `${choose ? `Elige ${choose} stickers entre: ` : `Incluye ${pieces} stickers: `}${parts.map(x => `${choose ? '' : x.qty + '× '}${x.name}${x.color ? ' ' + x.color : ''}`).join(', ')}`.slice(0, 500) };
    data.pending = !o || !!o.pending || name !== o.name || image !== o.image;
    if (data.pending) {
      const { verdict, why } = await require('./moderate')(data, []);
      if (verdict === 'adulto') throw fail(422, 'No se puede publicar: la imagen o el texto tienen contenido sexual (+18). Si crees que es un error, escríbenos por el chat.');
      data.pending = verdict !== 'apto';
      data.aiNote = data.pending ? why || '' : '';
    }
    const ref = old ? old.ref : col.doc();
    await ref.set(data);
    if (!o && !data.pending) await require('./follows').announce(ref.id).catch(e => console.warn('Seguidores:', e.message));
    return { id: ref.id, pending: data.pending };
  }
  if (b.action === 'delete') { await (await mine(b.id)).ref.delete(); return { ok: true }; }
  if (b.action === 'orders') {
    const snap = await db().collection('orders').where('sellerIds', 'array-contains', uid).get(); // todos: el saldo por depositar suma cada pedido
    const cents = n => Math.round(n * 100) / 100;
    // los pedidos de efectivo se ven desde que se hacen: el vendedor los cobra y entrega en su local
    const docs = snap.docs.map(d => d.data() && { id: d.id, ...d.data() }).filter(o => PAID.includes(o.status) || (o.pickup && o.status === 'pendiente'));
    await syncDelivered(docs);
    const orders = docs.map(o => {
      const items = (o.items || []).filter(i => i.sellerId === uid).map(({ name, qty, price, color, pieces }) => ({ name, qty, price, color: color || '', ...(pieces && { pieces }) }));
      const amount = items.reduce((n, i) => n + i.price * i.qty, 0), all = (o.items || []).reduce((n, i) => n + i.price * i.qty, 0);
      const sh = o.vendorShip?.[uid] || null, guideCost = sh && !sh.buying ? Number(sh.cost) || 0 : 0;
      // El envío que pagó el cliente se reparte entre los vendedores según lo que vendió cada uno
      const share = all > 0 ? cents(Number(o.shipping || 0) * amount / all) : 0;
      // El envío cobrado es del vendedor solo si él envió (la guía comprada en su panel se le descuenta).
      // Sin guía todavía queda apartado; si la guía la puso ASTOZ, se queda en ASTOZ.
      const shipPaid = sh && !sh.buying ? share : 0, shipHold = !sh?.tracking && !o.pickup && o.status === 'en preparación' ? share - shipPaid : 0, fee = cents(amount * commission / 100);
      return {
        id: o.id, folio: o.folio, pickup: !!o.pickup, ready: !!o.ready, status: o.status, createdAt: o.createdAt?.toMillis?.() || 0, name: o.name, phone: o.phone, address: o.address, items, amount,
        fee, shipPaid, shipHold, guideCost, cash: !!o.pickup, uncollected: o.pickup ? 0 : cents((amount - fee + shipPaid) * (1 - collected(o))), net: o.pickup ? 0 : cents((amount - fee + shipPaid) * collected(o) - guideCost), // en efectivo el vendedor se queda el dinero: ASTOZ no le debe nada
        ship: sh && !sh.buying ? { carrier: sh.carrier, tracking: sh.tracking, trackingUrl: sh.trackingUrl || '', labelUrl: sh.labelUrl || '', auto: !!sh.auto, incomplete: !!(sh.shipmentId && (!sh.tracking || !sh.labelUrl)) } : null, buying: !!sh?.buying
      };
    }).sort((a, z) => z.createdAt - a.createdAt);
    const pd = await db().collection('vendorDocs').where('status', '==', 'registrado').get().catch(() => ({ docs: [] }));
    const payouts = pd.docs.filter(d => d.data().kind === 'payout' && d.data().uid === uid).map(d => ({ amount: d.data().amount, reference: d.data().reference || '', at: d.data().createdAt })).sort((a, z) => z.at - a.at);
    const boxes = await require('../skydropx/_boxes').getBoxes();
    const followers = await require('./follows').count(vendor.storeName).catch(() => null);
    const dep = (await db().doc(`vendorDocs/dep_${uid}`).get()).data();
    return { orders, commission, payouts, boxes, followers, deposit: dep?.status === 'pendiente' ? { amount: dep.amount, at: dep.createdAt } : null };
  }
  if (b.action === 'depositAsk') {
    // El monto lo calcula el servidor, no el navegador
    const me = (await finance({ action: 'stats' }, db().collection('vendors'))).vendors.find(x => x.id === uid);
    if (!me || me.balance < 0.01) throw fail(400, 'No tienes saldo pendiente por depositar.');
    const ref = db().doc(`vendorDocs/dep_${uid}`), old = (await ref.get()).data();
    const rec = { kind: 'depreq', uid, storeName: vendor.storeName, amount: me.balance, status: 'pendiente', createdAt: Date.now() };
    await ref.set(rec);
    if (old?.status !== 'pendiente' || old.amount !== rec.amount)
      await require('./push').toAdmins('💰 Solicitud de depósito', `${vendor.storeName} pide el depósito de $${rec.amount.toFixed(2)}.`, '/admin.html#depositos').catch(e => console.warn('Push:', e.message));
    return { deposit: { amount: rec.amount, at: rec.createdAt } };
  }
  if (b.action === 'cashstep') {
    // Seguimiento del pedido que se recoge en el local: en preparación y después listo para recoger
    const ref = db().doc(`orders/${String(b.orderId || '')}`), s = await ref.get();
    if (!s.exists || !(s.data().sellerIds || []).includes(uid) || s.data().pickup !== true) throw fail(404, 'Pedido no disponible');
    const ready = await db().runTransaction(async tx => {
      const c = (await tx.get(ref)).data();
      if (!c || !['pendiente', 'en preparación'].includes(c.status)) return null;
      const next = b.step === 'listo' || c.ready === true;
      tx.update(ref, { status: 'en preparación', ready: next });
      return next;
    });
    if (ready === null) throw fail(409, 'Este pedido ya no se puede cambiar.');
    await db().doc(`settings/estado_${ref.id}`).set({ status: 'en preparación', ready, folio: s.data().folio }, { merge: true });
    await require('./notify')(ref.id).catch(() => {});
    return { ok: true, ready };
  }
  if (b.action === 'cashdone') {
    // El cliente llega al local, dice su codigo y el vendedor cobra en efectivo y entrega
    const ref = db().doc(`orders/${String(b.orderId || '')}`), s = await ref.get();
    if (!s.exists || !(s.data().sellerIds || []).includes(uid) || s.data().pickup !== true) throw fail(404, 'Pedido no disponible');
    const typed = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), want = 'REF' + ref.id.slice(-6).toUpperCase();
    if (typed !== want && 'REF' + typed !== want) throw fail(400, 'El código no coincide. Pídele al cliente que lo revise en su pedido o en su correo.');
    const res = await db().runTransaction(async tx => {
      const c = (await tx.get(ref)).data();
      if (!c) return 'no';
      if (c.status === 'entregado') return 'ya';
      if (!['pendiente', 'en preparación'].includes(c.status)) return 'no';
      tx.update(ref, { status: 'entregado', paid: Number(c.total) || 0, cashBy: uid, cashAt: Date.now() });
      return 'ok';
    });
    if (res === 'no') throw fail(409, 'Este pedido ya no se puede cobrar.');
    if (res === 'ok') {
      await db().doc(`settings/estado_${ref.id}`).set({ status: 'entregado', folio: s.data().folio, deliveredAt: FieldValue.serverTimestamp() }, { merge: true });
      await require('./notify')(ref.id).catch(() => {});
    }
    return { ok: true, already: res === 'ya' };
  }
  if (b.action === 'ship') {
    const ref = db().doc(`orders/${String(b.orderId || '')}`), s = await ref.get();
    if (!s.exists || !(s.data().sellerIds || []).includes(uid) || !PAID.includes(s.data().status)) throw fail(404, 'Pedido no disponible');
    const carrier = String(b.carrier || '').trim().slice(0, 40), tracking = String(b.tracking || '').trim().slice(0, 40);
    if (!carrier || !tracking) throw fail(400, 'Escribe la paquetería y el número de guía.');
    await ref.update({ [`vendorShip.${uid}`]: { carrier, tracking, at: Date.now() } });
    await afterShip(ref.id);
    return { ok: true };
  }
  if (b.action === 'pushsub') {
    // Este dispositivo recibirá los avisos de pedidos de la tienda
    const push = require('./push');
    if (!push.validSubscription(b.subscription || {})) throw fail(400, 'Suscripción no válida');
    await push.subscribe(b.subscription, { vendor: uid, orderIds: [] });
    return { ok: true };
  }
  if (b.action === 'pushoff') { await require('./push').removeVendor(b.endpoint, uid); return { ok: true }; }
  if (b.action === 'pushtest') {
    // Aviso de prueba a todos los dispositivos de la tienda que activaron avisos
    return { sent: await require('./push').toVendor(uid, '🔔 Prueba de notificación', 'Listo: este dispositivo sí recibe los avisos de tu tienda.') };
  }
  if (b.action === 'pickup') {
    // Local donde los clientes recogen y pagan en efectivo (se publica para el mapa de la tienda)
    if (b.save) {
      const t = (v, n) => String(v || '').trim().slice(0, n), lat = Number(b.lat), lng = Number(b.lng);
      const o = { a: t(b.address, 150), h: t(b.hours, 80), w: t(b.whatsapp, 20).replace(/\D/g, '').slice(-10), lat, lng };
      if (o.a.length < 5) throw fail(400, 'Escribe la dirección de tu local.');
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) throw fail(400, 'Marca la ubicación de tu local: usa “Usar mi ubicación” o pega las coordenadas de Google Maps.');
      if (o.w && o.w.length !== 10) throw fail(400, 'El WhatsApp debe tener 10 dígitos.');
      await vref.update({ pickup: o });
      await publishPlans().catch(e => console.warn('Planes:', e.message));
      return { pickup: o };
    }
    return { pickup: vendor.pickup || null, cash: !!vendor.cashPickup };
  }
  if (b.action === 'profile') {
    if (b.save) {
      const t = (v, n) => String(v || '').trim().slice(0, n), o = { name: t(b.name, 60), phone: t(b.phone, 20).replace(/\D/g, '').slice(-10), zip: t(b.zip, 5), state: t(b.state, 60), city: t(b.city, 60), neighborhood: t(b.neighborhood, 60), street: t(b.street, 45) };
      if (!/^\d{5}$/.test(o.zip)) throw fail(400, 'El código postal debe tener 5 dígitos.');
      if (o.phone.length !== 10) throw fail(400, 'El teléfono debe tener 10 dígitos.');
      if (o.name.length < 2 || o.street.length < 3 || !o.state || !o.city || !o.neighborhood) throw fail(400, 'Completa nombre, calle, colonia, ciudad y estado.');
      await vref.update({ origin: o });
      return { origin: o };
    }
    return { origin: vendor.origin || null };
  }
  if (b.action === 'refresh') {
    const ref = db().doc(`orders/${String(b.orderId || '')}`), snap = await ref.get(), cur = snap.exists && (snap.data().sellerIds || []).includes(uid) ? snap.data().vendorShip?.[uid] : null;
    if (!cur || !cur.shipmentId) throw fail(404, 'Pedido sin guía');
    const { skydropx } = require('../skydropx/_client'), { extractShipmentInfo } = require('../skydropx/_buy');
    let raw;
    try { raw = await skydropx(`/api/v1/shipments/${encodeURIComponent(cur.shipmentId)}`); }
    catch (e) {
      if (e.status !== 404) throw e;
      // La guía ya no existe en Skydropx (p. ej. se creó en el entorno de pruebas): se libera para generar una real
      const o = snap.data(), upd = { [`vendorShip.${uid}`]: FieldValue.delete() };
      if (o.status === 'enviado' && !o.shipmentId) upd.status = 'en preparación';
      await ref.update(upd);
      if (upd.status) await db().doc(`settings/estado_${ref.id}`).set({ status: 'en preparación' }, { merge: true }).catch(() => {});
      return { ok: true, ready: false, reset: true };
    }
    const info = extractShipmentInfo(raw);
    const rec = { ...cur, tracking: info.trackingNumber || cur.tracking || '', labelUrl: info.labelUrl || cur.labelUrl || '', trackingUrl: info.trackingUrl || cur.trackingUrl || '' };
    await ref.update({ [`vendorShip.${uid}`]: rec });
    await afterShip(ref.id);
    return { ok: true, ready: !!(rec.tracking && rec.labelUrl) };
  }
  if (b.action === 'guide') {
    const ref = db().doc(`orders/${String(b.orderId || '')}`);
    if (!vendor.origin) throw fail(400, 'Primero captura tu dirección de envío (pestaña Mi envío).');
    const o = await db().runTransaction(async tx => {
      const s = await tx.get(ref), d = s.data();
      if (!s.exists || !(d.sellerIds || []).includes(uid) || !PAID.includes(d.status)) throw fail(404, 'Pedido no disponible');
      if (d.pickup) throw fail(409, 'Este pedido lo recoge el cliente en el local: no lleva guía.');
      const cur = d.vendorShip?.[uid];
      if (cur && (!cur.buying || Date.now() - (cur.at || 0) < 120000)) throw fail(409, cur.buying ? 'Ya se está generando la guía. Espera un momento.' : 'Este pedido ya tiene guía.');
      tx.update(ref, { [`vendorShip.${uid}`]: { buying: true, at: Date.now() } });
      return d;
    });
    const mineItems = (o.items || []).filter(i => i.sellerId === uid), qty = mineItems.reduce((n, i) => n + i.qty * (i.pieces || 1), 0), amount = mineItems.reduce((n, i) => n + i.price * i.qty, 0);
    try {
      // La caja sale de la misma lista con la que se cotizó al cliente; el vendedor puede elegir otra si empacó distinto
      const { getBoxes, boxFor } = require('../skydropx/_boxes'), boxes = await getBoxes();
      const box = boxes.find(x => x.name === b.box) || boxFor(boxes, qty) || boxes[boxes.length - 1];
      const r = await require('../skydropx/_buy').buyLabel({
        order: { name: o.name, phone: o.phone, address: o.address, email: o.email, carrier: o.carrier, total: amount },
        box,
        origin: vendor.origin
      });
      const rec = { carrier: r.carrier, tracking: r.trackingNumber, trackingUrl: r.trackingUrl, labelUrl: r.labelUrl, shipmentId: r.shipmentId, cost: r.cost, auto: true, at: Date.now() };
      await ref.update({ [`vendorShip.${uid}`]: rec });
      await afterShip(ref.id);
      return { ok: true, ship: { carrier: rec.carrier, tracking: rec.tracking, trackingUrl: rec.trackingUrl, labelUrl: rec.labelUrl, auto: true }, cost: r.cost };
    } catch (e) {
      await ref.update({ [`vendorShip.${uid}`]: FieldValue.delete() }).catch(() => {});
      throw fail(e.status && e.status < 600 ? e.status : 502, 'No se pudo generar la guía: ' + String(e.message || '').replace(/^Skydropx \d+: /, '').slice(0, 160));
    }
  }
  throw fail(400, 'Acción inválida');
}

async function handle(req, res, b) {
  try {
    if (b.kind === 'vendorSubmit') return res.status(200).json(await submit(b, req));
    if (b.kind === 'vendorLogin') return res.status(200).json(await access.open(b, req));
    if (b.kind === 'vendorStatus') return res.status(200).json(await status(b));
    if (b.kind === 'vendorPanel') return res.status(200).json(await panel(b));
    if (b.kind === 'vendorAdmin') return res.status(200).json(await admin(b, req));
    return res.status(400).json({ error: 'Solicitud inválida' });
  } catch (err) {
    if (err.code && err.code < 600) return res.status(err.code).json({ error: err.message });
    console.error('Vendedores:', err.message);
    return res.status(500).json({ error: 'No se pudo completar la solicitud' });
  }
}

module.exports = { handle, encrypt, decrypt, clabeOk, CURP, keyBuf };
