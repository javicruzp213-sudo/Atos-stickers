// Crea el pedido en el servidor: el total y el envío se calculan aquí (no se confía en el navegador)
// y el stock se aparta en la misma operación, así nadie puede pedir lo que ya se apartó.
const { db, FieldValue, userFromToken } = require('../_lib/admin');
const { getRates } = require('../skydropx/_rates');
const push = require('../_lib/push');

const DEFAULTS = { depositPercent: 50, wholesaleMin: 10, wholesaleGeneral: 23, freeShippingMin: 799 };
const hits = new Map();
const limited = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 500) hits.clear();
  return list.length > 8;
};
// Los cupones los genera el admin (colección "coupons", el código es el id del documento)
const couponHits = new Map();
const couponLimited = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  const now = Date.now(), list = (couponHits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  list.push(now); couponHits.set(ip, list);
  if (couponHits.size > 500) couponHits.clear();
  return list.length > 20;
};
const couponCode = v => String(v || '').trim().toUpperCase();
// Un cupón ligado a una cuenta (campo "email") solo lo puede usar esa cuenta ya verificada
const couponForUser = (c, user) => !c.email || (!!user && user.verified && user.email === String(c.email).toLowerCase());
const couponOk = c => !!c && c.active !== false && Number(c.percent) > 0 && Number(c.percent) <= 100 && (!Number(c.maxUses) || Number(c.uses || 0) < Number(c.maxUses));
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const cents = n => Math.round(n * 100) / 100;
const fail = (code, error) => Object.assign(new Error(error), { code });

// qty = piezas con precio de mayoreo que lleva de esa tienda, sumando diseños y colores
// Los stickers de ASTOZ usan el precio general de los ajustes (nunca más caro que el normal); cada vendedor pone el suyo
const wsp = (p, general) => !p.sellerId && p.noWholesale ? 0 : !p.sellerId && Number(general) > 0 ? Math.min(Number(general), Number(p.price)) : Number(p.wholesalePrice) || 0;
function price(p, qty, wholesaleMin, general) {
  const unit = wsp(p, general);
  return qty >= wholesaleMin && unit > 0 && unit < Number(p.price) ? { price: unit, wholesale: true } : { price: Number(p.price), wholesale: false };
}

// Solicitud de sticker personalizado: foto o imagen + medidas, queda en el panel
async function createCustom(b, res) {
  const image = String(b.image || '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 950000) throw fail(400, 'La imagen no es válida o es muy pesada');
  if (!text(b.size, 40) || !text(b.name, 80) || !/^[0-9 +]{10,16}$/.test(b.phone || '')) throw fail(400, 'Faltan datos de tu solicitud');
  const ref = db().collection('custom').doc();
  const folio = 'PERS' + ref.id.slice(0, 5).toUpperCase();
  await ref.set({ folio, name: b.name.trim(), phone: b.phone.trim(), size: b.size.trim(), notes: String(b.notes || '').trim().slice(0, 400), image, status: 'nuevo', createdAt: FieldValue.serverTimestamp() });
  push.toAdmins('🎨 Sticker personalizado', `${b.name.trim()} envió una solicitud. Folio ${folio}.`).catch(err => console.warn('Push:', err.message));
  return res.status(200).json({ id: ref.id, folio });
}

const sweep = () => require('../_lib/orders').expire().catch(err => { console.warn('Vencidos:', err.message); return 0; });

module.exports = async (req, res) => {
  if (req.method === 'GET') return res.status(200).json({ expired: await sweep() }); // revisión diaria (vercel.json)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const peek = req.body && typeof req.body === 'object' ? req.body : {};
  if (peek.kind === 'pagos') return require('../_lib/pagos').handle(req, res, peek); // control de pagos (solo administradores)
  if (String(peek.kind || '').startsWith('vendor')) return require('../_lib/vendors').handle(req, res, peek); // registro y revisión de vendedores
  if (limited(req)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
  try {
    const b = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body || '{}'); } catch { return {}; } })() : (req.body || {});
    if (b.kind === 'custom') return await createCustom(b, res);
    if (b.kind === 'mine') {
      // cupones asignados a la cuenta que inició sesión
      const user = await userFromToken(b.idToken);
      if (!user || !user.verified) return res.status(200).json({ coupons: [] });
      if (couponLimited(req)) throw fail(429, 'Demasiados intentos. Espera unos minutos.');
      const snap = await db().collection('coupons').where('email', '==', user.email).get();
      const list = snap.docs.filter(d => couponOk(d.data())).map(d => ({ code: d.id, percent: Number(d.data().percent) })).sort((a, z) => z.percent - a.percent);
      return res.status(200).json({ coupons: list });
    }
    if (b.kind === 'coupon') {
      if (couponLimited(req)) throw fail(429, 'Demasiados intentos. Espera unos minutos.');
      const code = couponCode(b.code);
      const c = /^[A-Z0-9-]{3,24}$/.test(code) ? (await db().doc(`coupons/${code}`).get()) : null;
      if (!c || !c.exists || !couponOk(c.data())) throw fail(409, 'Ese cupón no es válido.');
      if (!couponForUser(c.data(), await userFromToken(b.idToken))) throw fail(409, 'Ese cupón es de otra cuenta. Entra con tu cuenta para usarlo.');
      return res.status(200).json({ code, percent: Number(c.data().percent) });
    }
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) throw fail(400, 'Carrito no válido');
    const items = b.items.map(i => ({ id: String(i.id || ''), qty: Math.floor(Number(i.qty)), color: String(i.color || '').slice(0, String(i.color || '').startsWith('@') ? 700 : 24), size: String(i.size || '').trim().slice(0, 12) }));
    if (items.some(i => !/^[A-Za-z0-9_-]{1,60}$/.test(i.id) || !(i.qty >= 1 && i.qty <= 1000)) || new Set(items.map(i => i.id + '|' + i.color + '|' + i.size)).size !== items.length) throw fail(400, 'Carrito no válido');
    if (!text(b.name, 80) || !/^[0-9 +]{10,16}$/.test(b.phone || '') || !text(b.address, 150)) throw fail(400, 'Faltan datos del pedido');
    const email = typeof b.email === 'string' ? b.email.trim() : '';
    if (email && (email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) throw fail(400, 'Correo no válido');

    await sweep(); // libera lo apartado por pedidos abandonados antes de revisar el stock
    const d = db();
    // Un paquete sin su lista de stickers (pack: true) se cobra como producto normal
    const doc = sn => { const p = sn.data(); if (!p.pack || Array.isArray(p.pack)) return p; const { pack, choose, ...rest } = p; return rest; };
    const sizesOf = p => Array.isArray(p.sizes) ? p.sizes.map(s => String(s).trim()).filter(Boolean) : [];
    const perSize = p => p.sizeStock && typeof p.sizeStock === 'object' && Object.keys(p.sizeStock).length > 0 && sizesOf(p).length > 0;
    const sSnap = await d.doc('settings/store').get();
    const cfg = { ...DEFAULTS, ...(sSnap.exists ? sSnap.data() : {}) };
    const ids = [...new Set(items.map(i => i.id))];
    // Los paquetes apartan las piezas de cada sticker que incluyen: también hay que leer esos
    const first = await d.getAll(...ids.map(id => d.doc(`products/${id}`)));
    const all = [...new Set([...ids, ...first.flatMap(sn => (sn.exists && doc(sn).pack || []).map(x => String(x.id)))])];
    const refs = all.map(id => d.doc(`products/${id}`));
    // El stock se cuenta por sticker (sumando colores); el mayoreo, por tienda (sumando sus diseños con precio de mayoreo)
    let planMap = null;
    // Paquete a elegir: la elección del cliente llega como "@id*cantidad,…" y debe sumar exactamente lo que dice
    const partsOf = (p, key) => {
      if (!p.choose) return p.pack;
      const list = String(key).startsWith('@') ? key.slice(1).split(',').map(x => { const [id, q] = x.split('*'); return { qty: Number(q), part: p.pack.find(y => y.id === id) }; }) : [];
      if (!list.length || list.some(x => !x.part || !Number.isInteger(x.qty) || x.qty < 1) || list.reduce((n, x) => n + x.qty, 0) !== p.choose) throw fail(409, `Vuelve a elegir los stickers de "${p.name}".`);
      return list.map(x => ({ id: x.part.id, color: x.part.color || '', qty: x.qty }));
    };
    const build = snaps => {
      const byId = Object.fromEntries(snaps.map(sn => [sn.id, sn]));
      const get = id => byId[id]?.exists ? doc(byId[id]) : null;
      const total = {}, byColor = {}, bySize = {};
      // piezas que se apartan de cada sticker: las sueltas más las que van dentro de paquetes
      const need = (id, color, qty) => { total[id] = (total[id] || 0) + qty; if (color) byColor[`${id}|${color}`] = (byColor[`${id}|${color}`] || 0) + qty; };
      items.forEach(i => {
        const p = get(i.id);
        if (!p || !p.available) throw fail(409, 'Un sticker de tu carrito ya no está disponible.');
        if (!p.pack) {
          if (i.size) bySize[`${i.id}|${i.size}`] = (bySize[`${i.id}|${i.size}`] || 0) + i.qty;
          return need(i.id, i.color, i.qty);
        }
        partsOf(p, i.color).forEach(x => {
          const c = get(x.id);
          if (!c || !c.available || c.pending || c.pack || String(c.sellerId || '') !== String(p.sellerId || '')) throw fail(409, `"${p.name}" no está disponible por ahora.`);
          need(x.id, x.color || '', x.qty * i.qty);
        });
      });
      for (const id of Object.keys(total)) {
        const p = get(id);
        if (typeof p.stock === 'number' && p.stock < total[id]) throw fail(409, p.stock > 0 ? `De "${p.name}" solo quedan ${p.stock}.` : `"${p.name}" se agotó.`);
      }
      const perColor = p => p.colorStock && typeof p.colorStock === 'object' && Array.isArray(p.colors) && p.colors.length;
      for (const [key, qty] of Object.entries(byColor)) {
        const [id, color] = key.split('|'), p = get(id), left = Number(p.colorStock?.[color]) || 0;
        if (perColor(p) && left < qty) throw fail(409, left > 0 ? `De "${p.name}" en ${color} solo quedan ${left}.` : `"${p.name}" en ${color} se agotó.`);
      }
      for (const [key, qty] of Object.entries(bySize)) {
        const [id, ...rest] = key.split('|'), size = rest.join('|'), p = get(id), left = Number(p.sizeStock?.[size]) || 0;
        if (perSize(p) && left < qty) throw fail(409, left > 0 ? `De "${p.name}" en talla ${size} solo quedan ${left}.` : `"${p.name}" en talla ${size} se agotó.`);
      }
      const byStore = {};
      items.forEach(i => { const p = doc(byId[i.id]); if (!p.pack && wsp(p, cfg.wholesaleGeneral) > 0) byStore[String(p.sellerId || '')] = (byStore[String(p.sellerId || '')] || 0) + i.qty; });
      const lines = items.map(i => {
        const p = doc(byId[i.id]);
        const hasColors = Array.isArray(p.colors) && p.colors.length > 0;
        if (p.pending) throw fail(409, `"${p.name}" todavía no está disponible.`);
        if (planMap && p.sellerId && !(Number(planMap[p.sellerId]) > Date.now())) throw fail(409, `"${p.name}" no está disponible por ahora.`);
        if (hasColors && !p.colors.includes(i.color)) throw fail(409, `Elige un color disponible para "${p.name}".`);
        const size = !p.pack && sizesOf(p).length ? i.size : '';
        if (!p.pack && sizesOf(p).length && !sizesOf(p).includes(size)) throw fail(409, `Elige una talla disponible para "${p.name}".`);
        const { price: unit, wholesale } = p.pack ? { price: Number(p.price), wholesale: false } : price(p, byStore[String(p.sellerId || '')] || 0, Number(cfg.wholesaleMin), cfg.wholesaleGeneral);
        const inside = p.pack ? partsOf(p, i.color) : [];
        const pieces = p.pack ? inside.reduce((n, x) => n + x.qty, 0) : 1;
        return { id: i.id, name: [String(p.name), hasColors && i.color, size && `Talla ${size}`].filter(Boolean).join(' · '), size, color: hasColors ? i.color : '', qty: i.qty, price: unit, wholesale, amount: cents(unit * i.qty), sellerId: String(p.sellerId || ''), pieces,
          ...(p.pack && { parts: inside.map(x => ({ id: x.id, color: x.color || '', qty: x.qty })), contents: inside.map(x => `${x.qty}× ${get(x.id).name}${x.color ? ' ' + x.color : ''}`).join(', ') }) };
      });
      // Qué se actualiza en cada sticker: el total y, si lleva stock por color, el de cada color
      const updates = all.map(id => {
        const p = get(id), upd = {};
        if (!p || !total[id]) return upd;
        if (typeof p.stock === 'number') upd.stock = p.stock - total[id];
        if (perColor(p)) {
          const cs = { ...p.colorStock };
          Object.entries(byColor).forEach(([key, qty]) => { const [pid, color] = key.split('|'); if (pid === id) cs[color] = (Number(cs[color]) || 0) - qty; });
          upd.colorStock = cs;
        }
        if (perSize(p)) {
          const ss = { ...p.sizeStock };
          Object.entries(bySize).forEach(([key, qty]) => { const [pid, ...rest] = key.split('|'), size = rest.join('|'); if (pid === id && size in ss) ss[size] = (Number(ss[size]) || 0) - qty; });
          upd.sizeStock = ss;
        }
        return upd;
      });
      return { lines, updates };
    };
    const planDoc = await d.doc('settings/vendorPlans').get().catch(() => null);
    planMap = planDoc && planDoc.exists ? planDoc.data().map || {} : null; // cuota mensual de vendedores
    const pre = build(await d.getAll(...refs)).lines;
    const pieces = pre.reduce((n, l) => n + l.qty * l.pieces, 0);
    const subtotal = cents(pre.reduce((n, l) => n + l.amount, 0));
    const pickup = b.pickup === true; // recoge y paga en efectivo en el local
    const cashIds = new Set(planDoc && planDoc.exists ? planDoc.data().cash || [] : []); // tiendas que aceptan efectivo en el local
    if (pickup && (new Set(pre.map(l => l.sellerId || '')).size > 1 || pre.some(l => l.sellerId && !cashIds.has(l.sellerId)))) throw fail(409, 'El pago en efectivo solo aplica a stickers de una misma tienda que lo acepte. Separa tus stickers o paga con envío.');
    // Local donde se recoge: el de la tienda del vendedor (lo configura en su panel) o el de ASTOZ
    let pickupLoc = null;
    if (pickup) {
      const sid = pre[0]?.sellerId || '', l = sid && planDoc && planDoc.exists ? (planDoc.data().loc || {})[sid] : null;
      if (sid && !l) throw fail(409, 'Esta tienda todavía no configura su local para pagos en efectivo. Paga con envío.');
      const t = (v, n) => String(v || '').slice(0, n);
      pickupLoc = sid ? { s: t(l.s, 60), a: t(l.a, 150), h: t(l.h, 80), w: t(l.w, 10), lat: Number(l.lat), lng: Number(l.lng) } : { s: 'ASTOZ', a: '', h: '', w: '', lat: 20.677945, lng: -87.127097 };
    }
    const free = subtotal >= Number(cfg.freeShippingMin);
    // Cupón (opcional): descuenta un % del subtotal de los stickers, no del envío
    const code = couponCode(b.coupon);
    const couponRef = code ? d.doc(`coupons/${/^[A-Z0-9-]{3,24}$/.test(code) ? code : 'x'}`) : null;
    let coupon = null;
    if (couponRef) {
      const c = await couponRef.get();
      if (!c.exists || !couponOk(c.data())) throw fail(409, 'Ese cupón ya no es válido. Quítalo para continuar.');
      if (!couponForUser(c.data(), await userFromToken(b.idToken))) throw fail(409, 'Ese cupón es de otra cuenta. Quítalo para continuar.');
      coupon = { code, percent: Number(c.data().percent) };
    }
    // El cupón no se junta con el mayoreo; si no hay nada a precio normal no se gasta su uso
    const fullPrice = cents(pre.reduce((n, l) => n + (l.wholesale || l.parts ? 0 : l.amount), 0));
    if (!fullPrice) coupon = null;
    const discount = coupon ? cents(fullPrice * coupon.percent / 100) : 0;

    let shipping = 0, carrier = pickup ? 'Recoge en el local · pago en efectivo' : 'Envío gratis', place;
    if (pickup) place = 'Recoge en el local';
    else if (!free) {
      const s = b.shipTo || {};
      if (!/^\d{5}$/.test(s.zip_to) || ![s.state, s.city, s.neighborhood].every(v => text(v, 80))) throw fail(400, 'Falta la dirección de envío');
      const rate = (await getRates({ zip_to: s.zip_to, state: s.state, city: s.city, neighborhood: s.neighborhood, pieces }))[0];
      if (!rate) throw fail(422, 'No hay envío disponible para esa dirección');
      shipping = cents(rate.price);
      carrier = `${rate.carrier} ${rate.service} · ${rate.package}`;
      place = `${s.neighborhood}, ${s.city}, ${s.state}, CP ${s.zip_to}`;
    } else if (!text(b.area, 140)) throw fail(400, 'Falta colonia, municipio, estado y C.P.');
    const total = cents(subtotal - discount + shipping);
    if (Number.isFinite(Number(b.expectedTotal)) && Math.abs(Number(b.expectedTotal) - total) > 1) {
      throw Object.assign(fail(409, 'El total cambió. Revisa el carrito antes de pagar.'), { total });
    }
    const wholesale = pre.some(l => l.wholesale);
    const plan = !pickup && wholesale && b.plan === 'anticipo' ? 'anticipo' : 'total';
    const due = cents(plan === 'anticipo' ? total * Number(cfg.depositPercent) / 100 : total);

    const ref = d.collection('orders').doc();
    const folio = 'ASTOZ' + ref.id.slice(0, 5).toUpperCase();
    const order = {
      ...(email && { email }), folio, plan, due, name: b.name.trim(), phone: b.phone.trim(),
      address: (pickup ? 'Recoge en el local (pago en efectivo)' : [b.address.trim(), place || String(b.area).trim()].join(', ')).slice(0, 300),
      items: pre.map(({ id, name, qty, price, color, size, sellerId, pieces, parts, contents }) => ({ id, name: parts ? `${name} (${contents})`.slice(0, 300) : name, qty, price, ...(color && { color }), ...(size && { size }), ...(sellerId && { sellerId }), ...(parts && { pieces, parts }) })),
      sellerIds: [...new Set(pre.map(l => l.sellerId).filter(Boolean))],
      ...(coupon && { coupon: { ...coupon, discount } }),
      ...(pickup && { pickup: true, payMethod: 'efectivo', pickupLoc }),
      shipping, carrier, total, paid: 0, status: 'pendiente', stockDeducted: true, createdAt: FieldValue.serverTimestamp()
    };
    // Aparta el stock y crea el pedido en una sola operación; si alguien se adelantó, falla
    await d.runTransaction(async tx => {
      const now = build(await tx.getAll(...refs));
      if (coupon) {
        const c = await tx.get(couponRef);
        if (!c.exists || !couponOk(c.data()) || Number(c.data().percent) !== coupon.percent) throw fail(409, 'Ese cupón ya no es válido. Quítalo para continuar.');
        tx.update(couponRef, { uses: Number(c.data().uses || 0) + 1 });
      }
      if (cents(now.lines.reduce((n, l) => n + l.amount, 0)) !== subtotal) throw fail(409, 'Cambió un precio. Revisa el carrito antes de pagar.');
      now.updates.forEach((upd, n) => { if (Object.keys(upd).length) tx.update(refs[n], upd); });
      tx.set(ref, order);
      tx.set(d.doc(`settings/estado_${ref.id}`), { status: 'pendiente', folio, ...(pickup && { pickup: true, pickupLoc }) }); // estado público: lo usa el enlace del pedido
    });
    if (pickup && order.sellerIds?.length) { try { await require('../_lib/notify').vendorCash(ref.id); } catch (err) { console.warn('Aviso a vendedor:', err.message); } } // el aviso nunca debe tumbar el pedido
    res.status(200).json({ id: ref.id, folio, due, total, items: order.items.map(({ name, qty }) => ({ name, qty })) });
  } catch (err) {
    if (!err.code || err.code === 502) console.error('Crear pedido:', err);
    const code = [400, 409, 422, 429].includes(err.code) ? err.code : 502;
    res.status(code).json({ error: code === 502 ? 'No se pudo registrar el pedido' : err.message, ...(err.total && { total: err.total }) });
  }
};
