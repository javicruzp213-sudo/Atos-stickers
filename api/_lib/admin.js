// Acceso del servidor a Firebase (clave de servicio guardada solo en Vercel)
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
// No se usa firebase-admin/auth: hace fallar las funciones en Vercel (ERR_REQUIRE_ESM)

const CORREOS_AUTORIZADOS = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com'];

function app() {
  if (getApps().length) return getApps()[0];
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error('Falta FIREBASE_SERVICE_ACCOUNT en Vercel');
  return initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
}

async function isAdmin(req) {
  const idToken = (req.headers.authorization || '').replace('Bearer ', '').trim();
  if (!idToken) return false;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_WEB_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  const user = (await res.json())?.users?.[0];
  return !!user?.emailVerified && CORREOS_AUTORIZADOS.includes(String(user.email).toLowerCase());
}

// Cuenta de Google/correo del cliente a partir de su token (para cupones ligados a una cuenta)
async function userFromToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 4000) return null;
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_WEB_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken })
    });
    const u = (await res.json())?.users?.[0];
    return u && u.email ? { uid: u.localId, email: String(u.email).toLowerCase(), verified: !!u.emailVerified } : null;
  } catch { return null; }
}

const isAdminUser = u => !!u?.verified && CORREOS_AUTORIZADOS.includes(u.email);

module.exports = { isAdminUser, app, db: () => getFirestore(app()), FieldValue, isAdmin, userFromToken };
