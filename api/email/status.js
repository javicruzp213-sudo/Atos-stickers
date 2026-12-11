// El panel avisa que un pedido cambió; el servidor decide si toca mandar correo
const { isAdmin } = require('../_lib/admin');
const notify = require('../_lib/notify');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    if (!(await isAdmin(req))) return res.status(403).json({ error: 'No autorizado' });
    const { orderId } = req.body || {};
    if (!/^[A-Za-z0-9]{5,40}$/.test(orderId || '')) return res.status(400).json({ error: 'Pedido no válido' });
    res.status(200).json({ sent: await notify(orderId) });
  } catch (err) {
    console.error('Aviso:', err);
    res.status(502).json({ error: 'No se pudo enviar el aviso' });
  }
};
