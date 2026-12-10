// api/skydropx/ship.js
const CORREOS_AUTORIZADOS = ["admin@astoz.mx"]; // Cambia por tu correo real

const REMITENTE = {
  province: process.env.ORIGIN_STATE || "Tabasco",
  city: process.env.ORIGIN_CITY || "Huimanguillo",
  name: process.env.ORIGIN_NAME || "ASTOZ Stickers",
  zip: String(process.env.ORIGIN_CP || "86400"),
  country: "MX",
  address1: process.env.ORIGIN_STREET || "Calle Principal 1",
  company: "ASTOZ",
  address2: process.env.ORIGIN_NEIGHBORHOOD || "Centro",
  phone: String(process.env.ORIGIN_PHONE || "9170000000"),
  email: process.env.ORIGIN_EMAIL || "admin@astoz.mx"
};

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  try {
    // 1. Verificar sesión de administrador en Firebase
    const idToken = (req.headers.authorization || "").replace("Bearer ", "").trim();
    if (!idToken) {
      return res.status(401).json({ error: "Token de autenticación requerido" });
    }

    const firebaseKey = process.env.FIREBASE_WEB_API_KEY;
    const authRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken })
      }
    );
    const authData = await authRes.json();
    const email = authData?.users?.[0]?.email;

    if (!email || !CORREOS_AUTORIZADOS.includes(email)) {
      return res.status(403).json({ error: `Correo no autorizado (${email || "desconocido"})` });
    }

    // 2. Preparar paquete y dirección del cliente desde los campos de admin.js
    const { order, box } = req.body;
    if (!order || !box) {
      return res.status(400).json({ error: "Faltan datos del pedido o del paquete" });
    }

    const rawAddress = String(order.address || "");
    const cpMatch = rawAddress.match(/\b(\d{5})\b/);
    const destZip = String(order.zip || order.cp || (cpMatch ? cpMatch[1] : ""));

    if (!destZip || destZip.length !== 5) {
      return res.status(400).json({
        error: "No se encontró un código postal de 5 dígitos en la dirección del pedido."
      });
    }

    const baseUrl = (process.env.SKYDROPX_BASE_URL || "https://api.skydropx.com/v1").replace(/\/$/, "");
    const skydropxHeaders = {
      "Content-Type": "application/json",
      "Authorization": `Token token=${process.env.SKYDROPX_API_KEY}`
    };

    const parcel = {
      weight: Number(box.weight || 0.2),
      distance_unit: "CM",
      mass_unit: "KG",
      height: Number(box.height || 2),
      width: Number(box.width || 15),
      length: Number(box.length || 20)
    };

    const addressTo = {
      province: order.state || "México",
      city: order.city || "Ciudad",
      name: order.name || order.customerName || "Cliente ASTOZ",
      zip: destZip,
      country: "MX",
      address1: (order.street || rawAddress).slice(0, 80),
      company: "Particular",
      address2: order.neighborhood || "Centro",
      phone: String(order.phone || "").replace(/\D/g, "").slice(-10) || "5500000000",
      email: order.email || "cliente@astoz.mx",
      reference: order.reference || "Sin referencias"
    };

    // 3. Cotizar si el pedido no trae rateId
    let rateId = order.rateId;
    if (!rateId) {
      const quoteRes = await fetch(`${baseUrl}/quotations`, {
        method: "POST",
        headers: skydropxHeaders,
        body: JSON.stringify({
          zip_from: REMITENTE.zip,
          zip_to: addressTo.zip,
          parcel
        })
      });
      const rates = await quoteRes.json();

      if (!Array.isArray(rates) || rates.length === 0) {
        return res.status(400).json({ error: `Sin cobertura de paquetería para el CP ${destZip}` });
      }

      // Intentar respetar la paquetería elegida por el cliente (ej. DHL, FedEx, Estafeta)
      const wanted = String(order.carrier || "").toLowerCase();
      const matching = wanted
        ? rates.filter(r => String(r.provider || "").toLowerCase().includes(wanted))
        : [];
      const pool = matching.length ? matching : rates;

      pool.sort((a, b) => Number(a.total_pricing) - Number(b.total_pricing));
      rateId = pool[0].id;
    }

    // 4. Comprar la guía en Skydropx
    const shipRes = await fetch(`${baseUrl}/shipments`, {
      method: "POST",
      headers: skydropxHeaders,
      body: JSON.stringify({
        address_from: REMITENTE,
        address_to: addressTo,
        parcels: [parcel],
        rate_id: rateId,
        consignment_note_class_code: "53131600",
        consignment_note_packaging_code: "4G"
      })
    });

    const shipment = await shipRes.json();
    if (!shipRes.ok) {
      return res.status(400).json({
        error: shipment?.message || "Skydropx rechazó la compra de la guía",
        details: shipment
      });
    }

    const attrs = shipment.data?.attributes || shipment;
    return res.status(200).json({
      shipmentId: shipment.data?.id || shipment.id,
      trackingNumber: attrs.tracking_number,
      labelUrl: attrs.label_url,
      trackingUrl: attrs.tracking_url_provider || "",
      carrier: attrs.provider || order.carrier || "",
      cost: attrs.amount_local || 0
    });

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
