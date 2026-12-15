// Registro de vendedores: los datos sensibles (nombre, nacimiento, CURP, CLABE y fotos) se cifran aquí
// con AES-256-GCM antes de guardarse. La clave (VENDOR_KEY) vive solo en Vercel; sin ella no se guarda nada.
const crypto = require('crypto');
const { db, FieldValue, isAdmin, userFromToken } = require('./admin');
const sendMail = require('./mail');

const fail = (code, message) => Object.assign(new Error(message), { code });
const keyBuf = () => {
  const k = String(process.env.VENDOR_KEY || '').trim();
  const b = /^[0-9a-f]{64}$/i.test(k) ? Buffer.from(k, 'hex') : Buffer.from(k, 'base64');
  return b.length === 32 ? b : null;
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
  if (!user || !user.verified) throw fail(401, 'Entra con tu cuenta de Google para registrarte.');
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
  if (b.consent !== true) throw fail(400, 'Debes aceptar el aviso de privacidad.');
  if (limited(req)) throw fail(429, 'Demasiados intentos. Espera un rato.');
  const ref = db().doc(`vendors/${user.uid}`), old = await ref.get();
  if (old.exists && old.data().status !== 'rechazado') throw fail(409, 'Ya tienes un registro en revisión o aprobado.');
  const batch = db().batch();
  batch.set(ref, {
    storeName, email: user.email, status: 'revision', reason: '', clabeLast4: clabe.slice(-4),
    data: encrypt(JSON.stringify({ fullName, birth, curp, clabe }), key),
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
  });
  for (const k of PHOTOS) batch.set(db().doc(`vendorDocs/${user.uid}_${k}`), { photo: encrypt(b[k], key), uid: user.uid });
  await batch.commit();
  return { status: 'revision' };
}

async function status(b) {
  const user = await userFromToken(b.idToken);
  if (!user || !user.verified) return { status: null };
  const s = await db().doc(`vendors/${user.uid}`).get();
  return s.exists ? { status: s.data().status, storeName: s.data().storeName, reason: s.data().reason || '' } : { status: null };
}

async function admin(b, req) {
  if (!(await isAdmin(req))) throw fail(403, 'Solo el administrador');
  const col = db().collection('vendors');
  if (b.action === 'list') {
    const snap = await col.get();
    return { vendors: snap.docs.map(d => { const v = d.data(); return { id: d.id, storeName: v.storeName, email: v.email, status: v.status, clabeLast4: v.clabeLast4, createdAt: v.createdAt?.toMillis?.() || 0 }; }).sort((a, z) => z.createdAt - a.createdAt) };
  }
  const id = String(b.id || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw fail(400, 'Vendedor inválido');
  const ref = col.doc(id), snap = await ref.get();
  if (!snap.exists) throw fail(404, 'No existe ese registro');
  if (b.action === 'view') {
    const key = keyBuf();
    if (!key) throw fail(503, 'Falta VENDOR_KEY en Vercel');
    const v = snap.data(), data = JSON.parse(decrypt(v.data, key)), photos = {};
    for (const k of PHOTOS) { const p = await db().doc(`vendorDocs/${id}_${k}`).get(); photos[k] = p.exists ? decrypt(p.data().photo, key) : ''; }
    await ref.update({ lastViewedAt: FieldValue.serverTimestamp() });
    return { id, storeName: v.storeName, email: v.email, status: v.status, reason: v.reason || '', ...data, photos };
  }
  if (b.action === 'decide') {
    const decision = b.decision === 'aprobado' ? 'aprobado' : b.decision === 'rechazado' ? 'rechazado' : null;
    if (!decision) throw fail(400, 'Decisión inválida');
    const reason = String(b.reason || '').trim().slice(0, 300);
    if (decision === 'rechazado' && !reason) throw fail(400, 'Escribe el motivo del rechazo');
    await ref.update({ status: decision, reason: decision === 'rechazado' ? reason : '', decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    const v = snap.data();
    try {
      await sendMail(v.email, decision === 'aprobado' ? 'Tu registro como vendedor fue aprobado' : 'Tu registro como vendedor no fue aprobado',
        decision === 'aprobado' ? `Hola, ${v.storeName}:\n\nTu registro como vendedor en ASTOZ fue aprobado. Pronto te contactaremos para activar tu tienda.\n\nGracias por unirte a ASTOZ.`
          : `Hola, ${v.storeName}:\n\nTu registro como vendedor no pudo aprobarse.\n\nMotivo: ${reason}\n\nPuedes volver a enviar tu registro corrigiendo estos datos desde la tienda.`);
    } catch (err) { console.warn('Correo de vendedor:', err.message); }
    return { ok: true };
  }
  if (b.action === 'purge') {
    const batch = db().batch();
    batch.delete(ref);
    for (const k of PHOTOS) batch.delete(db().doc(`vendorDocs/${id}_${k}`));
    await batch.commit();
    return { ok: true };
  }
  throw fail(400, 'Acción inválida');
}

async function handle(req, res, b) {
  try {
    if (b.kind === 'vendorSubmit') return res.status(200).json(await submit(b, req));
    if (b.kind === 'vendorStatus') return res.status(200).json(await status(b));
    if (b.kind === 'vendorAdmin') return res.status(200).json(await admin(b, req));
    return res.status(400).json({ error: 'Solicitud inválida' });
  } catch (err) {
    if (err.code && err.code < 600) return res.status(err.code).json({ error: err.message });
    console.error('Vendedores:', err.message);
    return res.status(500).json({ error: 'No se pudo completar la solicitud' });
  }
}

module.exports = { handle, encrypt, decrypt, clabeOk, CURP };
