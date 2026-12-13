const { skydropx } = require('./_client');

// Los mismos paquetes iniciales de config.js, por si aún no se guardan en el panel
const DEFAULTS = [
  { name: 'Sobre', maxPieces: 20, length: 23, width: 16, height: 2, weight: 0.3 },
  { name: 'Caja chica', maxPieces: 100, length: 25, width: 20, height: 10, weight: 1 }
];
const STORE = 'https://firestore.googleapis.com/v1/projects/atos-sticker/databases/(default)/documents/settings/store';

async function getPackages() {
  const res = await fetch(STORE);
  if (res.status === 404) return DEFAULTS;
  if (!res.ok) throw new Error('No se pudo leer la configuración: ' + res.status);
  const values = (await res.json()).fields?.packages?.arrayValue?.values;
  if (!values) return DEFAULTS;
  const num = v => Number(v.integerValue ?? v.doubleValue);
  return values.map(({ mapValue: { fields: f } }) => ({
    name: f.name.stringValue, maxPieces: num(f.maxPieces),
    length: num(f.length), width: num(f.width), height: num(f.height), weight: num(f.weight)
  }));
}


// Cotiza el envío más barato para un destino y número de piezas (la usan la cotización y la creación del pedido)
async function getRates({ zip_to, state, city, neighborhood, pieces }) {
  const env = process.env;
  const box = (await getPackages()).sort((a, b) => a.maxPieces - b.maxPieces).find(b => pieces <= b.maxPieces);
  if (!box) throw Object.assign(new Error('Pedido demasiado grande'), { code: 422 });
  const { length, width, height, weight } = box;
  let quote = await skydropx('/api/v1/quotations', {
    method: 'POST',
    body: JSON.stringify({ quotation: {
      address_from: { country_code: 'MX', postal_code: env.ORIGIN_CP, area_level1: env.ORIGIN_STATE, area_level2: env.ORIGIN_CITY, area_level3: env.ORIGIN_NEIGHBORHOOD },
      address_to: { country_code: 'MX', postal_code: zip_to, area_level1: state, area_level2: city, area_level3: neighborhood },
      parcels: [{ length, width, height, weight }]
    } })
  });
  // Las tarifas se calculan en segundo plano: se consulta hasta que terminen
  for (let i = 0; i < 7 && !quote.is_completed; i++) {
    await new Promise(r => setTimeout(r, 1000));
    quote = await skydropx(`/api/v1/quotations/${encodeURIComponent(quote.id)}`);
  }
  return (quote.rates || [])
    .filter(r => r.success && Number(r.total) > 0)
    .map(r => ({ carrier: r.provider_display_name || r.provider_name, service: r.provider_service_name, price: Number(r.total), days: r.days, package: box.name }))
    .sort((a, b) => a.price - b.price);
}

module.exports = { getRates };
