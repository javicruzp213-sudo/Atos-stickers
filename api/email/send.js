const nodemailer = require('nodemailer');

const CORREOS_AUTORIZADOS = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const { GMAIL_USER, GMAIL_APP_PASSWORD, FIREBASE_WEB_API_KEY } = process.env;
  try {
    // Solo un administrador con sesión puede enviar correos
    const idToken = (req.headers.authorization || '').replace('Bearer ', '').trim();
    if (!idToken) return res.status(401).json({ error: 'Inicia sesión de nuevo' });
    const auth = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
    const user = (await auth.json())?.users?.[0];
    if (!user?.emailVerified || !CORREOS_AUTORIZADOS.includes(String(user.email).toLowerCase())) {
      return res.status(403).json({ error: 'Correo no autorizado' });
    }

    const { to, subject, message } = req.body || {};
    const valid = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;
    if (!valid(to, 120) || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to) || !valid(subject, 150) || !valid(message, 3000)) {
      return res.status(400).json({ error: 'Revisa el correo, el asunto y el mensaje' });
    }
    if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
      return res.status(500).json({ error: 'Falta configurar GMAIL_USER y GMAIL_APP_PASSWORD en Vercel' });
    }

    const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD } });
    await transport.sendMail({ from: { name: 'ASTOZ Stickers', address: GMAIL_USER }, to, subject, text: message });
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Correo:', err);
    res.status(502).json({ error: 'Gmail no pudo enviar el correo' });
  }
};
