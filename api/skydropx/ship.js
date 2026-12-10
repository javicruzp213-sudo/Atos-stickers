const { skydropx } = require('./_client');

const CORREOS_AUTORIZADOS = [
  'cruzpablojavier552@gmail.com',
  'mxdinocruz@gmail.com'
];

// Extrae guía, rastreo y PDF desde cualquier estructura de Skydropx Pro (JSON:API o plana)
function extractShipmentInfo(s) {
  const attrs = s?.data?.attributes || s || {};
  const included = Array.isArray(s?.included) ? s.included : [];

  const pkgItem = included.find(
    x => x?.type === 'package' || x?.type === 'packages' || x?.attributes?.label_url || x?.attributes?.tracking_number
  );
  const labelItem = included.find(x => x?.type === 'label' || x?.attributes?.url);

  const incAttrs = pkgItem?.attributes || {};
  const lblAttrs = labelItem?.attributes || {};
  const flatPkg = (attrs.packages && attrs.packages[0]) || (s?.packages && s.packages[0]) || {};

  return {
    status: attrs.workflow_status || attrs.status || '',
    trackingNumber:
      incAttrs.tracking_number ||
      flatPkg.tracking_number ||
      attrs.master_tracking_number ||
      attrs.tracking_number ||
      '',
    labelUrl:
      incAttrs.label_url ||
      lblAttrs.label_url ||
      lblAttrs.url ||
      flatPkg.label_url ||
      attrs.label_url ||
      '',
    trackingUrl:
      incAttrs.tracking_url_provider ||
      flatPkg.tracking_url_provider ||
      attrs.tracking_url_provider ||
      '',
    carrier:
      attrs.carrier_name ||
      attrs.provider_display_name ||
      attrs.provider ||
      '',
    cost: Number(attrs.total || attrs.amount_local || 0)
  };
}

// Completa estado y colonia automáticamente desde el CP si el pedido no los trae separados
async function lookupZipMX(zip) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`https://api.zippopotam.us/mx/${zip}`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const place = data?.places?.[0];
    if (!place) return null;
    return {
      state: place.state || '',
      city: place['place name'] || '',
      neighborhood: place['place name'] || ''
    };
  } catch {
    return null;
  }
}

// Skydropx admite máximo 45 caracteres en la calle: lo que sobra pasa a la referencia
function splitStreet(address) {
  // quita "colonia, municipio, estado, CP 00000" que agrega la tienda al final
  const street = String(address || '')
    .replace(/(,[^,]*){3},\s*CP\s*\d{5}\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (street.length <= 45) return { street1: street, rest: '' };
  const space = street.lastIndexOf(' ', 45);
  const cut = space > 20 ? space : 45;
  return { street1: street.slice(0, cut).trim(), rest: street.slice(cut).trim() };
}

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

    // 2. Validar pedido, paquete y CP de destino
    if (!order || !box) {
      return res.status(400).json({ error: 'Faltan datos del pedido o del paquete' });
    }

    const rawAddress = String(order.address || '').trim();
    const cpMatch = String(order.zip || order.cp || rawAddress).match(/\b(\d{5})\b/);
    const destZip = cpMatch ? cpMatch[1] : '';

    if (!/^\d{5}$/.test(destZip)) {
      return res.status(400).json({ error: 'Código postal de destino inválido o faltante' });
    }

    const env = process.env;
    const zipInfo = (!order.state || !order.city) ? await lookupZipMX(destZip) : null;

    const destState = (order.state || zipInfo?.state || 'Tabasco').slice(0, 60);
    const destCity = (order.city || zipInfo?.city || 'Centro').slice(0, 60);
    const destNeighborhood = (order.neighborhood || zipInfo?.neighborhood || 'Centro').slice(0, 60);
    const { street1: destStreet, rest: destReference } = splitStreet(order.street || rawAddress || 'Domicilio conocido');
    const destPhone = String(order.phone || '').replace(/\D/g, '').slice(-10) || '9990000000';

    const parcel = {
      length: Number(box.length || 23),
      width: Number(box.width || 16),
      height: Number(box.height || 2),
      weight: Number(box.weight || 0.3)
    };

    // 3. Cotizar tarifas en Skydropx Pro
    let quote = await skydropx('/api/v1/quotations', {
      method: 'POST',
      body: JSON.stringify({
        quotation: {
          address_from: {
            country_code: 'MX',
            postal_code: String(env.ORIGIN_CP || '86400'),
            area_level1: env.ORIGIN_STATE || 'Tabasco',
            area_level2: env.ORIGIN_CITY || 'Huimanguillo',
            area_level3: env.ORIGIN_NEIGHBORHOOD || 'Centro'
          },
          address_to: {
            country_code: 'MX',
            postal_code: destZip,
            area_level1: destState,
            area_level2: destCity,
            area_level3: destNeighborhood
          },
          parcels: [parcel]
        }
      })
    });

    for (let i = 0; i < 7 && !quote.is_completed; i++) {
      await new Promise(r => setTimeout(r, 1000));
      quote = await skydropx(`/api/v1/quotations/${encodeURIComponent(quote.id)}`);
    }

    const validRates = (quote.rates || []).filter(r => r.success && Number(r.total) > 0);
    if (!validRates.length) {
      return res.status(400).json({ error: `Sin tarifas disponibles para el CP ${destZip}` });
    }

    const wanted = String(order.carrier || '').toLowerCase();
    const ignoreFilter = !wanted || wanted.includes('gratis') || wanted.includes('económica');
    const matching = ignoreFilter
      ? []
      : validRates.filter(r =>
          String(r.provider_display_name || r.provider_name || '').toLowerCase().includes(wanted)
        );

    const pool = matching.length ? matching : validRates;
    pool.sort((a, b) => Number(a.total) - Number(b.total));
    const chosen = pool[0];

    // 4. Comprar la guía en Skydropx Pro
    let shipment = await skydropx('/api/v1/shipments', {
      method: 'POST',
      body: JSON.stringify({
        shipment: {
          rate_id: chosen.id,
          printing_format: 'standard',
          address_from: {
            country_code: 'MX',
            postal_code: String(env.ORIGIN_CP || '86400'),
            area_level1: env.ORIGIN_STATE || 'Tabasco',
            area_level2: env.ORIGIN_CITY || 'Huimanguillo',
            area_level3: env.ORIGIN_NEIGHBORHOOD || 'Centro',
            street1: (env.ORIGIN_STREET || 'Calle Principal 1').slice(0, 45),
            name: env.ORIGIN_NAME || 'ASTOZ Stickers',
            company: 'ASTOZ',
            phone: String(env.ORIGIN_PHONE || '9170000000').replace(/\D/g, '').slice(-10),
            email: env.ORIGIN_EMAIL || 'cruzpablojavier552@gmail.com',
            reference: 'Tienda ASTOZ'
          },
          address_to: {
            country_code: 'MX',
            postal_code: destZip,
            area_level1: destState,
            area_level2: destCity,
            area_level3: destNeighborhood,
            street1: destStreet,
            name: (order.name || 'Cliente ASTOZ').slice(0, 60),
            company: 'Particular',
            phone: destPhone,
            email: order.email || 'cliente@astoz.mx',
            reference: destReference.slice(0, 30) || 'Entrega domicilio'
          },
          packages: [
            {
              package_number: '1',
              package_protected: false,
              declared_value: Math.max(10, Math.round(Number(order.total || 100))),
              consignment_note: '53131600',
              package_type: '4G'
            }
          ]
        }
      })
    });

    const shipmentId = shipment.id || shipment.data?.id;
    let info = extractShipmentInfo(shipment);

    // Esperar hasta que Skydropx Pro termine de generar el PDF en included
    for (let i = 0; i < 8 && shipmentId && (!info.labelUrl || !info.trackingNumber); i++) {
      await new Promise(r => setTimeout(r, 1200));
      shipment = await skydropx(`/api/v1/shipments/${encodeURIComponent(shipmentId)}`);
      info = extractShipmentInfo(shipment);
    }

    return res.status(200).json({
      shipmentId,
      trackingNumber: info.trackingNumber,
      labelUrl: info.labelUrl,
      trackingUrl: info.trackingUrl,
      carrier: chosen.provider_display_name || chosen.provider_name || info.carrier || order.carrier || '',
      cost: Number(chosen.total || info.cost || 0)
    });
  } catch (err) {
    console.error('Error en /api/skydropx/ship:', err);
    return res.status(err.status || 500).json({
      error: err.message || 'No se pudo generar la guía en Skydropx'
    });
  }
};
