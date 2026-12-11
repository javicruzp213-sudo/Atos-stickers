// Correo personalizado escrito desde el panel
const { isAdmin } = require('../_lib/admin');
const sendMail = require('../_lib/mail');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    if (!(await isAdmin(req))) return res.status(403).json({ error: 'No autorizado' });
    const { to, subject, message } = req.body || {};
    const valid = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;
    if (!valid(to, 120) || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to) || !valid(subject, 150) || !valid(message, 3000)) {
      return res.status(400).json({ error: 'Revisa el correo, el asunto y el mensaje' });
    }
    await sendMail(to, subject, message);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Correo:', err);
    res.status(502).json({ error: 'No se pudo enviar el correo. Revisa la configuración en Vercel.' });
  }
};
