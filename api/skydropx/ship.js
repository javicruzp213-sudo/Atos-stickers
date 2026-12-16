const { skydropx } = require('./_client');
const { buyLabel, extractShipmentInfo } = require('./_buy');

const CORREOS_AUTORIZADOS = [
  'cruzpablojavier552@gmail.com',
  'mxdinocruz@gmail.com'
];

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    // 1. Verificar sesión de administrador en Firebase
    const idToken = (req.headers.authorization || '').replace('Bearer ', '').trim();
    if (!idToken) {
      return res.status(401).json({ error: 'Token de autenticación requerido' });
    }

    const firebaseKey = process.env.FIREBASE_WEB_API_KEY;
    if (!firebaseKey) {
      return res.status(500).json({ error: 'Falta FIREBASE_WEB_API_KEY en Vercel' });
    }

    const authRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      }
    );
    const authData = await authRes.json();
    const email = (authData?.users?.[0]?.email || '').toLowerCase();

    if (!email || !CORREOS_AUTORIZADOS.includes(email)) {
      return res.status(403).json({ error: `Correo no autorizado (${email || 'desconocido'})` });
    }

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
