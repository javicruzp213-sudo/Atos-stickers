const { skydropx } = require('./_client');

const PARCELS = {
  sobre: { length: 23, width: 16, height: 2, weight: 0.3 },
  caja: { length: 25, width: 20, height: 10, weight: 1 }
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const { zip_to, state, city, neighborhood, package_type } = req.body || {};
  const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 80;
  if (!/^\d{5}$/.test(zip_to) || ![state, city, neighborhood].every(text)) {
    return res.status(400).json({ error: 'Datos de destino incompletos' });
  }
  const env = process.env;
  try {
    let quote = await skydropx('/api/v1/quotations', {
      method: 'POST',
      body: JSON.stringify({ quotation: {
        address_from: { country_code: 'MX', postal_code: env.ORIGIN_CP, area_level1: env.ORIGIN_STATE, area_level2: env.ORIGIN_CITY, area_level3: env.ORIGIN_NEIGHBORHOOD },
        address_to: { country_code: 'MX', postal_code: zip_to, area_level1: state, area_level2: city, area_level3: neighborhood },
        parcels: [PARCELS[package_type] || PARCELS.sobre]
      } })
    });
    // Las tarifas se calculan en segundo plano: se consulta hasta que terminen
    for (let i = 0; i < 7 && !quote.is_completed; i++) {
      await new Promise(r => setTimeout(r, 1000));
      quote = await skydropx(`/api/v1/quotations/${encodeURIComponent(quote.id)}`);
    }
    const rates = (quote.rates || [])
      .filter(r => r.success && Number(r.total) > 0)
      .map(r => ({ carrier: r.provider_display_name || r.provider_name, service: r.provider_service_name, price: Number(r.total), days: r.days }))
      .sort((a, b) => a.price - b.price);
    res.status(200).json({ rates });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: 'No se pudo cotizar' });
  }
};
