// Acceso del servidor a Firebase (clave de servicio guardada solo en Vercel)
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

const CORREOS_AUTORIZADOS = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com'];

function app() {
  if (getApps().length) return getApps()[0];
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error('Falta FIREBASE_SERVICE_ACCOUNT en Vercel');
  return initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
}

async function isAdmin(req) {
  const token = (req.headers.authorization || '').replace('Bearer ', '').trim();
  if (!token) return false;
  try {
    const user = await getAuth(app()).verifyIdToken(token);
    return !!user.email_verified && CORREOS_AUTORIZADOS.includes(String(user.email).toLowerCase());
  } catch { return false; }
}

module.exports = { db: () => getFirestore(app()), FieldValue, isAdmin };
