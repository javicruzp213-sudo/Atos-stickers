const { getRates } = require('./_rates');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const { zip_to, state, city, neighborhood, pieces } = req.body || {};
  const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 80;
  if (!/^\d{5}$/.test(zip_to) || ![state, city, neighborhood].every(text) || !(Number.isInteger(pieces) && pieces > 0)) {
    return res.status(400).json({ error: 'Datos de destino incompletos' });
  }
  try {
    res.status(200).json({ rates: await getRates({ zip_to, state, city, neighborhood, pieces }) });
  } catch (err) {
    console.error(err);
    if (err.code === 422) return res.status(422).json({ error: err.message });
    res.status(502).json({ error: 'No se pudo cotizar' });
  }
};
