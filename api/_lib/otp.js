// Código de 6 dígitos por correo para entrar al panel de vendedor.
// Cada inicio de sesión (auth_time del token) se confirma una sola vez.
const crypto = require('crypto');
const { db } = require('./admin');
const sendMail = require('./mail');

const fail = (code, message) => Object.assign(new Error(message), { code });
const TTL = 5 * 60000, WAIT = 60000, HOUR = 3600000, MAX_SENDS = 5, MAX_TRIES = 5;
const ref = uid => db().doc(`vendorDocs/otp_${uid}`);
const hash = (uid, code) => crypto.createHash('sha256').update(`${uid}:${code}`).digest('hex');
// Sin correo configurado no se exige el código (nadie podría recibirlo)
const enabled = () => !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
// El token ya se validó con Google antes de llamar aquí; solo se lee la hora en que se inició la sesión
function session(idToken) {
  try { return String(JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString()).auth_time || ''); } catch { return ''; }
}

async function verified(uid, idToken) {
  if (!enabled()) return true;
  const s = await ref(uid).get(), at = session(idToken);
  return !!at && s.exists && (s.data().ok || []).includes(at);
}

async function send(user) {
  const now = Date.now(), code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const prev = await db().runTransaction(async tx => {
    const s = await tx.get(ref(user.uid)), d = s.exists ? s.data() : {};
    const sends = (d.sends || []).filter(t => now - t < HOUR);
    if (d.hash && d.exp > now && now - (sends.at(-1) || 0) < WAIT) return { d, wait: true };
    if (sends.length >= MAX_SENDS) throw fail(429, 'Pediste demasiados códigos. Espera una hora.');
    tx.set(ref(user.uid), { ...d, kind: 'otp', uid: user.uid, hash: hash(user.uid, code), exp: now + TTL, tries: 0, sends: [...sends, now] });
    return { d };
  });
  if (prev.wait) return { expiresAt: prev.d.exp };
  try {
    await sendMail(user.email, `${code} es tu código de ASTOZ`, `Tu código para entrar al panel de vendedor es:\n\n${code}\n\nVence en 5 minutos. Nunca lo compartas con nadie.\n\nSi no fuiste tú, cambia tu contraseña.`);
  } catch (e) {
    console.warn('Código:', e.message);
    await ref(user.uid).set({ hash: '', exp: 0 }, { merge: true }).catch(() => {});
    throw fail(502, 'No pudimos enviar el código a tu correo. Intenta de nuevo en un momento.');
  }
  return { expiresAt: now + TTL };
}

async function check(uid, idToken, code) {
  const at = session(idToken);
  if (!at) throw fail(401, 'Entra de nuevo.');
  const error = await db().runTransaction(async tx => {
    const s = await tx.get(ref(uid)), d = s.exists ? s.data() : {};
    if (!d.hash || d.exp < Date.now()) return 'El código venció. Pide uno nuevo.';
    if (d.tries >= MAX_TRIES) return 'Demasiados intentos. Pide un código nuevo.';
    if (d.hash !== hash(uid, String(code || '').trim())) { tx.set(ref(uid), { ...d, tries: (d.tries || 0) + 1 }); return 'Código incorrecto.'; }
    tx.set(ref(uid), { ...d, hash: '', exp: 0, tries: 0, ok: [...(d.ok || []).filter(x => x !== at), at].slice(-10) });
    return '';
  });
  if (error) throw fail(400, error);
  return { ok: true };
}

module.exports = { enabled, verified, send, check };
