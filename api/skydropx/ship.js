const { skydropx } = require('./_client');
const { buyLabel, extractShipmentInfo } = require('./_buy');
const { isAdmin } = require('../_lib/admin');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    // Solo administradores con correo verificado
    if (!(await isAdmin(req))) return res.status(403).json({ error: 'Entra con una cuenta de administrador verificada.' });

    const { order, box, shipmentId: existingShipmentId } = req.body || {};

    // Modo consulta: si ya se compró la guía, solo recupera el PDF sin volver a cobrar
    if (existingShipmentId) {
      const existing = await skydropx(`/api/v1/shipments/${encodeURIComponent(existingShipmentId)}`);
      const info = extractShipmentInfo(existing);
      return res.status(200).json({
        shipmentId: existingShipmentId,
        trackingNumber: info.trackingNumber,
        labelUrl: info.labelUrl,
        trackingUrl: info.trackingUrl,
        carrier: info.carrier,
        cost: info.cost
      });
    }

    return res.status(200).json(await buyLabel({ order, box }));
  } catch (err) {
    console.error('Error en /api/skydropx/ship:', err);
    return res.status(err.status || 500).json({
      error: err.message || 'No se pudo generar la guía en Skydropx'
    });
  }
};
