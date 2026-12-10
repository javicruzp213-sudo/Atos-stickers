const { skydropx } = require('./_client');

const STEPS = { created: 2, picked_up: 3, in_transit: 4, last_mile: 4, delivered: 5 };
const LABELS = { created: 'Guía creada', picked_up: 'Recolectado', in_transit: 'En camino', last_mile: 'En reparto', delivered: 'Entregado', exception: 'Con incidencia', canceled: 'Cancelado' };

module.exports = async (req, res) => {
  const { tracking_number, carrier } = req.query;
  if (!/^[A-Za-z0-9-]{5,40}$/.test(tracking_number || '') || !/^[A-Za-z0-9_ ]{2,30}$/.test(carrier || '')) {
    return res.status(400).json({ error: 'Guía no válida' });
  }
  try {
    const params = new URLSearchParams({ tracking_number, carrier_name: carrier.toLowerCase() });
    const data = await skydropx(`/api/v1/shipments/tracking?${params}`);
    const last = (data.data || []).map(e => e.attributes).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    if (!last) return res.status(404).json({ error: 'Sin movimientos' });
    res.status(200).json({
      step: STEPS[last.status] || 3,
      status_label: LABELS[last.status] || last.status,
      last_event: [last.event_description || last.description, last.location].filter(Boolean).join(' · ')
    });
  } catch (err) {
    console.error(err);
    res.status(err.status === 404 ? 404 : 502).json({ error: 'No se pudo consultar la guía' });
  }
};
