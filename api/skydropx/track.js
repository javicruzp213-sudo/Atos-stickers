const { skydropx } = require('./_client');

const STEPS = { created: 2, picked_up: 3, in_transit: 4, last_mile: 4, delivered: 5 };
const LABELS = {
  created: 'Guía creada',
  picked_up: 'Recolectado',
  in_transit: 'En camino',
  last_mile: 'En reparto',
  delivered: 'Entregado',
  exception: 'Con incidencia',
  canceled: 'Cancelado'
};

function normalizeCarrier(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s.includes('estafeta')) return 'estafeta';
  if (s.includes('fedex')) return 'fedex';
  if (s.includes('dhl')) return 'dhl';
  if (s.includes('redpack')) return 'redpack';
  if (s.includes('99')) return '99minutos';
  if (s.includes('paquetexpress')) return 'paquetexpress';
  if (s.includes('j&t') || s.includes('jt')) return 'jtexpress';
  if (s.includes('ups')) return 'ups';
  if (s.includes('ampm')) return 'ampm';
  return s.replace(/\s+/g, '_');
}

async function lookup(tracking_number, carrier) {
  const params = new URLSearchParams({
    tracking_number: tracking_number.trim(),
    carrier_name: normalizeCarrier(carrier)
  });
  // 404 = la paquetería aún no registra eventos (guía recién creada): no es un error
  const data = await skydropx(`/api/v1/shipments/tracking?${params}`).catch(err => { if (err.status === 404) return { data: [] }; throw err; });
  const events = (data.data || [])
    .map(e => e.attributes || e)
    .sort((a, b) => new Date(b.date || b.created_at || 0) - new Date(a.date || a.created_at || 0));

  const last = events[0];
  if (!last) return { step: 2, status_label: 'Guía creada', last_event: 'En espera de recolección por la paquetería' };

  return {
    status: last.status,
    step: STEPS[last.status] || 3,
    status_label: LABELS[last.status] || last.status,
    date: last.date || last.created_at || null,
    last_event: [last.event_description || last.description, last.location].filter(Boolean).join(' · ')
  };
}

module.exports = async (req, res) => {
  const { tracking_number, carrier } = req.query;
  if (!/^[A-Za-z0-9-]{5,40}$/.test(tracking_number || '') || !/^[A-Za-z0-9_& -]{2,40}$/.test(carrier || '')) {
    return res.status(400).json({ error: 'Guía no válida' });
  }
  try {
    const { status, ...state } = await lookup(tracking_number, carrier);
    res.status(200).json(state);
  } catch (err) {
    console.error(err);
    res.status(err.status === 404 ? 404 : 502).json({ error: 'No se pudo consultar la guía' });
  }
};
module.exports.lookup = lookup;
