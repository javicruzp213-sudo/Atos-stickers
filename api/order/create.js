// Crea el pedido en el servidor: el total y el envío se calculan aquí (no se confía en el navegador)
// y el stock se aparta en la misma operación, así nadie puede pedir lo que ya se apartó.
const { db, FieldValue } = require('../_lib/admin');
const { getRates } = require('../skydropx/_rates');

const DEFAULTS = { depositPercent: 50, wholesaleMin: 10, freeShippingMin: 799 };
const hits = new Map();
const limited = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 500) hits.clear();
  return list.length > 8;
};
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const cents = n => Math.round(n * 100) / 100;
const fail = (code, error) => Object.assign(new Error(error), { code });

function price(p, qty, wholesaleMin) {
  return qty >= wholesaleMin && Number(p.wholesalePrice) > 0 ? { price: Number(p.wholesalePrice), wholesale: true } : { price: Number(p.price), wholesale: false };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (limited(req)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) throw fail(400, 'Carrito no válido');
    const items = b.items.map(i => ({ id: String(i.id || ''), qty: Math.floor(Number(i.qty)) }));
    if (items.some(i => !/^[A-Za-z0-9_-]{1,60}$/.test(i.id) || !(i.qty >= 1 && i.qty <= 1000)) || new Set(items.map(i => i.id)).size !== items.length) throw fail(400, 'Carrito no válido');
    if (!text(b.name, 80) || !/^[0-9 +]{10,16}$/.test(b.phone || '') || !text(b.address, 150)) throw fail(400, 'Faltan datos del pedido');
    const email = typeof b.email === 'string' ? b.email.trim() : '';
    if (email && (email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) throw fail(400, 'Correo no válido');

    const d = db();
    const sSnap = await d.doc('settings/store').get();
    const cfg = { ...DEFAULTS, ...(sSnap.exists ? sSnap.data() : {}) };
    const refs = items.map(i => d.doc(`products/${i.id}`));
    const build = snaps => items.map((i, n) => {
      const p = snaps[n].exists ? snaps[n].data() : null;
      if (!p || !p.available) throw fail(409, 'Un sticker de tu carrito ya no está disponible.');
      if (typeof p.stock === 'number' && p.stock < i.qty) throw fail(409, p.stock > 0 ? `De "${p.name}" solo quedan ${p.stock}.` : `"${p.name}" se agotó.`);
      const { price: unit, wholesale } = price(p, i.qty, Number(cfg.wholesaleMin));
      return { id: snaps[n].id, name: String(p.name), qty: i.qty, price: unit, wholesale, amount: cents(unit * i.qty), tracked: typeof p.stock === 'number', stock: p.stock };
    });
    const pre = build(await d.getAll(...refs));
    const pieces = pre.reduce((n, l) => n + l.qty, 0);
    const subtotal = cents(pre.reduce((n, l) => n + l.amount, 0));
    const free = subtotal >= Number(cfg.freeShippingMin);

    let shipping = 0, carrier = 'Envío gratis', place;
    if (!free) {
      const s = b.shipTo || {};
      if (!/^\d{5}$/.test(s.zip_to) || ![s.state, s.city, s.neighborhood].every(v => text(v, 80))) throw fail(400, 'Falta la dirección de envío');
      const rate = (await getRates({ zip_to: s.zip_to, state: s.state, city: s.city, neighborhood: s.neighborhood, pieces }))[0];
      if (!rate) throw fail(422, 'No hay envío disponible para esa dirección');
      shipping = cents(rate.price);
      carrier = `${rate.carrier} ${rate.service} · ${rate.package}`;
      place = `${s.neighborhood}, ${s.city}, ${s.state}, CP ${s.zip_to}`;
    } else if (!text(b.area, 140)) throw fail(400, 'Falta colonia, municipio, estado y C.P.');
    const total = cents(subtotal + shipping);
    if (Number.isFinite(Number(b.expectedTotal)) && Math.abs(Number(b.expectedTotal) - total) > 1) {
      throw Object.assign(fail(409, 'El total cambió. Revisa el carrito antes de pagar.'), { total });
    }
    const wholesale = pre.some(l => l.wholesale);
    const plan = wholesale && b.plan === 'anticipo' ? 'anticipo' : 'total';
    const due = cents(plan === 'anticipo' ? total * Number(cfg.depositPercent) / 100 : total);

    const ref = d.collection('orders').doc();
    const folio = 'ASTOZ' + ref.id.slice(0, 5).toUpperCase();
    const order = {
      ...(email && { email }), folio, plan, due, name: b.name.trim(), phone: b.phone.trim(),
      address: [b.address.trim(), place || String(b.area).trim()].join(', ').slice(0, 300),
      items: pre.map(({ id, name, qty, price }) => ({ id, name, qty, price })),
      shipping, carrier, total, paid: 0, status: 'pendiente', stockDeducted: true, createdAt: FieldValue.serverTimestamp()
    };
    // Aparta el stock y crea el pedido en una sola operación; si alguien se adelantó, falla
    await d.runTransaction(async tx => {
      const now = build(await tx.getAll(...refs));
      if (cents(now.reduce((n, l) => n + l.amount, 0)) !== subtotal) throw fail(409, 'Cambió un precio. Revisa el carrito antes de pagar.');
      now.forEach((l, n) => { if (l.tracked) tx.update(refs[n], { stock: l.stock - l.qty }); });
      tx.set(ref, order);
    });
    res.status(200).json({ id: ref.id, folio, due, total, items: order.items.map(({ name, qty }) => ({ name, qty })) });
  } catch (err) {
    if (!err.code || err.code === 502) console.error('Crear pedido:', err);
    const code = [400, 409, 422, 429].includes(err.code) ? err.code : 502;
    res.status(code).json({ error: code === 502 ? 'No se pudo registrar el pedido' : err.message, ...(err.total && { total: err.total }) });
  }
};
