// Acceso al panel de vendedor: recuperar contraseña con código por correo y entrar con huella (passkey)
const crypto = require('crypto');
const { db, app, userFromToken } = require('./admin');
const sendMail = require('./mail');

const fail = (code, message) => Object.assign(new Error(message), { code });
const TTL = 10 * 60000, WAIT = 60000, HOUR = 3600000, MAX_TRIES = 5;
const sha = v => crypto.createHash('sha256').update(v).digest();
const account = () => JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

const hits = new Map();
function limit(req, max) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x', now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 600000); list.push(now); hits.set(ip, list);
  if (hits.size > 500) hits.clear();
  if (list.length > max) throw fail(429, 'Demasiados intentos. Espera unos minutos.');
}

// ---- Cuentas de Firebase (API REST con la clave de servicio; firebase-admin/auth no carga en Vercel) ----
async function authApi(action, body) {
  const { access_token } = await app().options.credential.getAccessToken();
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${account().project_id}/accounts:${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access_token}` }, body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { console.warn('Cuentas:', data.error?.message); throw fail(502, 'No se pudo completar. Intenta más tarde.'); }
  return data;
}
async function vendorByEmail(email) {
  const u = (await authApi('lookup', { email: [email] })).users?.[0];
  if (!u) return null;
  const v = await db().doc(`vendors/${u.localId}`).get();
  return v.exists ? { uid: u.localId, email } : null;
}

// ---- Recuperar contraseña ----
const resetRef = email => db().doc(`vendorDocs/reset_${sha(email).toString('hex')}`);
const codeHash = (email, code) => sha(`${email}:${code}`).toString('hex');
const cleanEmail = v => { const e = String(v || '').trim().toLowerCase(); if (!/^[^\s@]{1,64}@[^\s@]{1,80}\.[^\s@]{2,}$/.test(e)) throw fail(400, 'Escribe un correo válido.'); return e; };

async function resetSend(b) {
  const email = cleanEmail(b.email), now = Date.now();
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) throw fail(503, 'El envío de correos no está disponible.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const go = await db().runTransaction(async tx => {
    const s = await tx.get(resetRef(email)), d = s.exists ? s.data() : {};
    const sends = (d.sends || []).filter(t => now - t < 24 * HOUR), hour = sends.filter(t => now - t < HOUR);
    if (now - (sends.at(-1) || 0) < WAIT) return false;
    if (hour.length >= 5 || sends.length >= 10) throw fail(429, 'Pediste demasiados códigos. Intenta más tarde.');
    tx.set(resetRef(email), { kind: 'reset', hash: codeHash(email, code), exp: now + TTL, tries: 0, sends: [...sends, now] });
    return true;
  });
  // La respuesta es la misma exista o no la cuenta, para no revelar quién es vendedor
  if (go && await vendorByEmail(email)) await sendMail(email, `${code} es tu código de ASTOZ`, `Tu código para cambiar la contraseña de tu cuenta de vendedor es:\n\n${code}\n\nVence en 10 minutos. Nunca lo compartas con nadie.\n\nSi no lo pediste, ignora este correo.`);
  return { expiresAt: now + TTL };
}

async function resetConfirm(b) {
  const email = cleanEmail(b.email), password = String(b.password || '');
  if (password.length < 6 || password.length > 100) throw fail(400, 'La contraseña debe tener al menos 6 caracteres.');
  const error = await db().runTransaction(async tx => {
    const s = await tx.get(resetRef(email)), d = s.exists ? s.data() : {};
    if (!d.hash || d.exp < Date.now()) return 'El código venció. Pide uno nuevo.';
    if (d.tries >= MAX_TRIES) return 'Demasiados intentos. Pide un código nuevo.';
    if (d.hash !== codeHash(email, String(b.code || '').trim())) { tx.set(resetRef(email), { ...d, tries: d.tries + 1 }); return 'Código incorrecto.'; }
    tx.set(resetRef(email), { ...d, hash: '', exp: 0 });
    return '';
  });
  if (error) throw fail(400, error);
  const v = await vendorByEmail(email);
  if (!v) throw fail(400, 'El código venció. Pide uno nuevo.');
  // validSince cierra las sesiones abiertas; las huellas registradas también se borran
  await authApi('update', { localId: v.uid, password, emailVerified: true, validSince: String(Math.floor(Date.now() / 1000)) });
  await removeKeys(v.uid);
  return { ok: true };
}

// ---- Huella (WebAuthn) ----
const ORIGINS = () => (process.env.PASSKEY_ORIGINS || 'https://astoz.online,https://www.astoz.online').split(',');
const sign = v => crypto.createHmac('sha256', account().private_key).update(v).digest('base64url');
const newChallenge = () => { const v = `${Date.now() + 2 * 60000}.${crypto.randomBytes(16).toString('base64url')}`; return Buffer.from(`${v}.${sign(v)}`).toString('base64url'); };
function checkChallenge(c) {
  const [exp, rnd, mac] = Buffer.from(String(c), 'base64url').toString().split('.');
  if (!mac || mac !== sign(`${exp}.${rnd}`) || Number(exp) < Date.now()) throw fail(400, 'Se tardó demasiado. Intenta de nuevo.');
  return Number(exp);
}
const bytes = v => Buffer.from(String(v || ''), 'base64url');
function readClient(b, type) {
  let c; try { c = JSON.parse(bytes(b.clientData).toString()); } catch { throw fail(400, 'Datos no válidos.'); }
  if (c.type !== type || !ORIGINS().includes(c.origin)) throw fail(400, 'Datos no válidos.');
  const exp = checkChallenge(c.challenge), auth = bytes(b.authData), rp = new URL(c.origin).hostname.replace(/^www\./, '');
  // huella/rostro/PIN verificado por el dispositivo (banderas UP y UV) y para este sitio
  if (auth.length < 37 || !auth.subarray(0, 32).equals(sha(rp)) || (auth[32] & 5) !== 5) throw fail(400, 'El dispositivo no confirmó tu huella.');
  return { challenge: c.challenge, exp, auth };
}
const keyRef = id => db().doc(`vendorDocs/pk_${sha(String(id)).toString('hex')}`);
async function removeKeys(uid) {
  const snap = await db().collection('vendorDocs').where('uid', '==', uid).get();
  await Promise.all(snap.docs.filter(d => d.data().kind === 'passkey').map(d => d.ref.delete()));
}

async function saveKey(uid, b) {
  readClient(b, 'webauthn.create');
  const id = String(b.id || ''), publicKey = String(b.publicKey || '');
  if (!/^[A-Za-z0-9_-]{16,1400}$/.test(id)) throw fail(400, 'Datos no válidos.');
  try { crypto.createPublicKey({ key: bytes(publicKey), format: 'der', type: 'spki' }); } catch { throw fail(400, 'Este dispositivo no es compatible.'); }
  const old = await keyRef(id).get();
  if (old.exists && old.data().uid !== uid) throw fail(409, 'Esa huella ya está ligada a otra cuenta.');
  await keyRef(id).set({ kind: 'passkey', uid, publicKey, createdAt: Date.now(), used: [] });
  return { ok: true };
}

function customToken(uid) {
  const a = account(), now = Math.floor(Date.now() / 1000), enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: a.client_email, sub: a.client_email, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid })}`;
  return `${body}.${crypto.sign('sha256', Buffer.from(body), a.private_key).toString('base64url')}`;
}

async function bioLogin(b) {
  const { challenge, exp, auth } = readClient(b, 'webauthn.get');
  const ref = keyRef(b.id), s = await ref.get();
  if (!s.exists) throw fail(404, 'Esta huella ya no está activa. Entra con tu contraseña y actívala otra vez.');
  const k = s.data(), signed = Buffer.concat([auth, sha(bytes(b.clientData))]);
  if (!crypto.verify('sha256', signed, { key: bytes(k.publicKey), format: 'der', type: 'spki' }, bytes(b.signature))) throw fail(401, 'No pudimos validar tu huella.');
  await db().runTransaction(async tx => { // cada reto sirve una sola vez
    const cur = (await tx.get(ref)).data(), used = (cur?.used || []).filter(u => u.exp > Date.now());
    if (!cur || used.some(u => u.c === challenge)) throw fail(400, 'Intenta de nuevo.');
    tx.set(ref, { ...cur, used: [...used, { c: challenge, exp }] });
  });
  if (!(await db().doc(`vendors/${k.uid}`).get()).exists) throw fail(404, 'Esta cuenta ya no es de vendedor.');
  return { token: customToken(k.uid), uid: k.uid };
}

// Peticiones sin sesión (kind: vendorLogin)
async function open(b, req) {
  if (b.action === 'bioStart') { limit(req, 40); return { challenge: newChallenge() }; }
  if (b.action === 'bioLogin') { limit(req, 40); return bioLogin(b); }
  if (b.action === 'resetSend') { limit(req, 8); return resetSend(b); }
  if (b.action === 'resetConfirm') { limit(req, 20); return resetConfirm(b); }
  throw fail(400, 'Acción inválida');
}

module.exports = { open, saveKey, removeKeys, newChallenge };
