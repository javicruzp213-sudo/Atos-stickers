const { skydropx } = require('./_client');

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

async function buyLabel({ order, box, origin }) {
  // 2. Validar pedido, paquete y CP de destino
  if (!order || !box) {
    throw Object.assign(new Error('Faltan datos del pedido o del paquete'), { status: 400 });
  }

  const rawAddress = String(order.address || '').trim();
  const cpMatch = String(order.zip || order.cp || rawAddress).match(/\b(\d{5})\b/);
  const destZip = cpMatch ? cpMatch[1] : '';

  if (!/^\d{5}$/.test(destZip)) {
    throw Object.assign(new Error('Código postal de destino inválido o faltante'), { status: 400 });
  }

  const env = process.env, o = origin || {};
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
          postal_code: String(o.zip || env.ORIGIN_CP || '86400'),
          area_level1: o.state || env.ORIGIN_STATE || 'Tabasco',
          area_level2: o.city || env.ORIGIN_CITY || 'Huimanguillo',
          area_level3: o.neighborhood || env.ORIGIN_NEIGHBORHOOD || 'Centro'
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
    throw Object.assign(new Error(`Sin tarifas disponibles para el CP ${destZip}`), { status: 400 });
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
          postal_code: String(o.zip || env.ORIGIN_CP || '86400'),
          area_level1: o.state || env.ORIGIN_STATE || 'Tabasco',
          area_level2: o.city || env.ORIGIN_CITY || 'Huimanguillo',
          area_level3: o.neighborhood || env.ORIGIN_NEIGHBORHOOD || 'Centro',
          street1: (o.street || env.ORIGIN_STREET || 'Calle Principal 1').slice(0, 45),
          name: o.name || env.ORIGIN_NAME || 'ASTOZ Stickers',
          company: 'ASTOZ',
          phone: String(o.phone || env.ORIGIN_PHONE || '9170000000').replace(/\D/g, '').slice(-10),
          email: env.ORIGIN_EMAIL || 'cruzpablojavier552@gmail.com',
          reference: o.name ? 'Vendedor ASTOZ' : 'Tienda ASTOZ'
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
  // La guía ya está pagada: si esta consulta falla no se pierde (si no, se podría comprar otra)
  try {
    for (let i = 0; i < 8 && shipmentId && (!info.labelUrl || !info.trackingNumber); i++) {
      await new Promise(r => setTimeout(r, 1200));
      shipment = await skydropx(`/api/v1/shipments/${encodeURIComponent(shipmentId)}`);
      info = extractShipmentInfo(shipment);
    }
  } catch (err) {
    console.warn('Guía creada; el PDF se recupera después:', err.message);
  }

  return {
    shipmentId,
    trackingNumber: info.trackingNumber,
    labelUrl: info.labelUrl,
    trackingUrl: info.trackingUrl,
    carrier: chosen.provider_display_name || chosen.provider_name || info.carrier || order.carrier || '',
    cost: Number(chosen.total || info.cost || 0)
  };
}

module.exports = { buyLabel, extractShipmentInfo };
