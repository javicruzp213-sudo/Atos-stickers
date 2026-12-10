import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, defaults, WHATSAPP, money, esc } from './config.js';

const db = getFirestore(initializeApp(firebaseConfig));
const $ = id => document.getElementById(id);
let products = [];
let settings = { ...defaults };
let cart = [];
try { cart = JSON.parse(localStorage.getItem('atos_cart')) || []; } catch { cart = []; }

const wa = text => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;
const save = () => { try { localStorage.setItem('atos_cart', JSON.stringify(cart)); } catch {} badge(); };
const badge = () => { $('cartCount').textContent = cart.reduce((n, i) => n + i.qty, 0); };
function modal(html) { $('modalContent').innerHTML = html; $('modal').classList.add('open'); }
window.closeModal = () => $('modal').classList.remove('open');

function renderProducts() {
  if (!products.length) return;
  $('products').innerHTML = products.map(p => `
    <article class="product">
      <span class="tag ${p.available ? 'available' : 'unavailable'}">${p.available ? 'Disponible' : 'Agotado'}</span>
      <div class="product-image">${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : '<div class="no-image">Sin imagen</div>'}</div>
      <h3>${esc(p.name)}</h3>
      <p>${esc(p.details)}</p>
      <div class="price">${money(p.price)}</div>
      ${p.wholesalePrice ? `<p>Mayoreo (${settings.wholesaleMin}+): ${money(p.wholesalePrice)} c/u</p>` : ''}
      <button type="button" class="action" data-add="${esc(p.id)}" ${p.available ? '' : 'disabled'}>Agregar al carrito</button>
    </article>`).join('');
  window.filterProducts?.();
}

$('products').addEventListener('click', e => {
  const img = e.target.closest('.product-image img');
  if (img) return modal(`<img class="zoom-image" src="${esc(img.src)}" alt="${esc(img.alt)}"><h2 style="margin-top:12px">${esc(img.alt)}</h2>`);
  const id = e.target.closest('[data-add]')?.dataset.add;
  if (!id) return;
  const item = cart.find(i => i.id === id);
  if (item) item.qty++; else cart.push({ id, qty: 1 });
  save();
  window.openCart();
});

// Envío calculado para la dirección y cantidad actuales
let quote = null;

// Calcula siempre con los precios actuales del catálogo
function totals() {
  const lines = cart.map(i => {
    const p = products.find(x => x.id === i.id);
    if (!p || !p.available) return null;
    const wholesale = i.qty >= settings.wholesaleMin && p.wholesalePrice > 0;
    const price = wholesale ? p.wholesalePrice : p.price;
    return { id: p.id, name: p.name, qty: i.qty, price, wholesale, amount: price * i.qty };
  }).filter(Boolean);
  const pieces = lines.reduce((n, l) => n + l.qty, 0);
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const free = subtotal >= settings.freeShippingMin;
  const rate = quote && quote.pieces === pieces ? quote : null;
  const shipping = free ? 0 : rate ? rate.price : null;
  return { lines, pieces, subtotal, free, rate, shipping, total: subtotal + (shipping || 0), wholesale: lines.some(l => l.wholesale) };
}

const shippingForm = () => `<form id="shipForm">
  <p class="muted">Escribe a dónde enviamos para ver tu total.</p>
  <div class="field"><label>Código postal</label><input name="zip_to" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required></div>
  <div class="field"><label>Estado</label><input name="state" required maxlength="80"></div>
  <div class="field"><label>Municipio o alcaldía</label><input name="city" required maxlength="80"></div>
  <div class="field"><label>Colonia</label><input name="neighborhood" required maxlength="80"></div>
  <button type="submit" class="action" style="width:100%">Ver total a pagar</button>
  <div id="shipError"></div>
</form>`;

async function getShipping(e) {
  e.preventDefault();
  const address = Object.fromEntries(new FormData(e.target));
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  button.textContent = 'Calculando...';
  const { pieces } = totals();
  try {
    const res = await fetch('/api/skydropx/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...address, pieces })
    });
    const data = await res.json();
    if (!res.ok || !data.rates?.length) throw new Error(data.error || 'Sin cobertura');
    quote = { ...data.rates[0], ...address, pieces }; // la tarifa más económica
    window.openCart();
  } catch (err) {
    console.error('Envío:', err);
    button.disabled = false;
    button.textContent = 'Ver total a pagar';
    $('shipError').innerHTML = `<div class="notice error">No pudimos calcular tu envío. <a href="${wa(`Hola ATOS, quiero ${pieces} stickers con envío al CP ${address.zip_to}`)}" target="_blank" rel="noopener"><u>Pide tu total por WhatsApp</u></a>.</div>`;
  }
}

window.openCart = () => {
  const t = totals();
  if (!t.lines.length) return modal('<h2>🛒 Tu carrito</h2><p class="muted">Todavía no agregas stickers.</p>');
  modal(`<h2>🛒 Tu carrito</h2>
    ${t.lines.map(l => `<div class="cart-line"><span>${esc(l.name)}<br><small class="muted">${money(l.price)} c/u${l.wholesale ? ' · mayoreo' : ''}</small></span>
      <span><input type="number" min="0" max="1000" value="${l.qty}" data-qty="${esc(l.id)}" aria-label="Cantidad" style="width:70px"> <strong>${money(l.amount)}</strong></span></div>`).join('')}
    <div class="cart-line"><span>Envío</span><span>${t.free ? 'Gratis' : t.rate ? money(t.shipping) : 'Según tu dirección'}</span></div>
    ${t.shipping === null ? '' : `<div class="cart-line"><strong>Total a pagar</strong><strong>${money(t.total)}</strong></div>`}
    ${t.shipping === null
      ? shippingForm()
      : `<form id="orderForm">
          <div class="field"><label>Nombre completo</label><input name="name" required maxlength="80"></div>
          <div class="field"><label>WhatsApp</label><input name="phone" type="tel" required pattern="[0-9 +]{10,16}" maxlength="16"></div>
          <div class="field"><label>Calle, número y referencias</label><textarea name="address" required maxlength="150"></textarea></div>
          ${t.free ? '<div class="field"><label>Colonia, municipio, estado y C.P.</label><input name="area" required maxlength="140"></div>' : ''}
          ${t.wholesale ? `<div class="field"><label>¿Cuánto pagas ahora?</label><select name="plan"><option value="anticipo">Anticipo ${settings.depositPercent}%: ${money(t.total * settings.depositPercent / 100)}</option><option value="total">Total: ${money(t.total)}</option></select></div>` : ''}
          <button type="submit" class="action" style="width:100%">Hacer pedido y ver datos de transferencia</button>
          <div id="orderError"></div>
        </form>`}`);
  $('orderForm')?.addEventListener('submit', placeOrder);
  $('shipForm')?.addEventListener('submit', getShipping);
};

$('modalContent').addEventListener('change', e => {
  const id = e.target.dataset.qty;
  if (!id) return;
  const qty = Math.min(1000, Math.max(0, Math.floor(Number(e.target.value) || 0)));
  cart = cart.map(i => i.id === id ? { ...i, qty } : i).filter(i => i.qty > 0);
  save();
  window.openCart();
});

async function placeOrder(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  const t = totals();
  const ref = doc(collection(db, 'orders'));
  const folio = 'ATOS' + ref.id.slice(0, 6).toUpperCase();
  const plan = f.get('plan') || 'total';
  const due = Math.round((plan === 'anticipo' ? t.total * settings.depositPercent / 100 : t.total) * 100) / 100;
  try {
    await setDoc(ref, {
      folio, plan, due, name: f.get('name').trim(), phone: f.get('phone').trim(), address: [f.get('address').trim(), t.rate ? `${t.rate.neighborhood}, ${t.rate.city}, ${t.rate.state}, CP ${t.rate.zip_to}` : f.get('area')].join(', ').slice(0, 300),
      items: t.lines.map(({ id, name, qty, price }) => ({ id, name, qty, price })),
      shipping: t.shipping, carrier: t.rate && !t.free ? `${t.rate.carrier} ${t.rate.service} · ${t.rate.package}` : 'Envío gratis',
      total: Math.round(t.total * 100) / 100, paid: 0, status: 'pendiente', createdAt: serverTimestamp()
    });
  } catch (err) {
    console.error(err);
    button.disabled = false;
    $('orderError').innerHTML = `<div class="notice error">No pudimos registrar tu pedido. <a href="${wa('Hola ATOS, no pude registrar mi pedido')}" target="_blank" rel="noopener"><u>Escríbenos por WhatsApp</u></a>.</div>`;
    return;
  }
  cart = [];
  save();
  try { localStorage.setItem('atos_order', JSON.stringify({ id: ref.id, folio })); } catch {}
  showOrderStatus();
  modal(`<h2>✅ Pedido ${folio}</h2>
    <p>Transfiere <strong>${money(due)}</strong> por SPEI:</p>
    <div class="notice">Beneficiario: <strong>${esc(settings.beneficiary)}</strong><br>Banco: <strong>${esc(settings.bank)}</strong><br>CLABE: <strong>${esc(settings.clabe)}</strong><br>Concepto: <strong>${folio}</strong></div>
    <button type="button" class="rate-select-btn" id="copyClabe" style="margin:10px 0">Copiar CLABE</button>
    <a class="action" style="width:100%" target="_blank" rel="noopener" href="${wa(`Hola ATOS, envío el comprobante del pedido ${folio} por ${money(due)}`)}">Enviar comprobante por WhatsApp</a>
    <p class="muted">Tu pedido se prepara cuando confirmemos la transferencia.${plan === 'anticipo' ? ' El saldo se liquida antes del envío.' : ''}</p>`);
  $('copyClabe').onclick = () => navigator.clipboard.writeText(settings.clabe).then(() => { $('copyClabe').textContent = 'Copiada ✓'; });
}

window.openWholesale = () => {
  modal(`<h2>🤝 Cotización de mayoreo</h2><form id="wsForm">
    <div class="field"><label>Medida en cm</label><input name="size" required placeholder="Ej. 7x7"></div>
    <div class="field"><label>Cantidad</label><input name="qty" type="number" min="${Number(settings.wholesaleMin)}" required></div>
    <div class="field"><label>Detalles del diseño</label><textarea name="notes"></textarea></div>
    <button class="action" style="width:100%">Enviar por WhatsApp</button></form>`);
  $('wsForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    window.open(wa(`Cotización mayoreo ATOS\nMedida: ${f.get('size')} cm\nCantidad: ${f.get('qty')}\nDetalles: ${f.get('notes')}`), '_blank');
  };
};

// El estado solo aparece cuando este cliente ya hizo un pedido
async function showOrderStatus() {
  let order = null;
  try { order = JSON.parse(localStorage.getItem('atos_order')); } catch {}
  if (!order) return;
  let status = 'pendiente';
  try {
    const snap = await getDoc(doc(db, 'settings', 'estado_' + order.id));
    if (snap.exists()) status = snap.data().status;
  } catch (err) { console.error('Estado:', err); }
  const info = {
    pendiente: [1, 'esperando confirmación de pago'],
    'en preparación': [2, 'pago confirmado, en preparación'],
    enviado: [3, 'enviado'],
    entregado: [5, 'entregado']
  }[status];
  $('orderStatus').hidden = !info;
  if (!info) return;
  $('orderStatusText').textContent = `Pedido ${order.folio}: ${info[1]}.`;
  document.querySelectorAll('#trackingSteps .step').forEach((el, i) => el.classList.toggle('done', i < info[0]));
}

badge();
showOrderStatus();
try {
  const [list, config] = await Promise.all([getDocs(collection(db, 'products')), getDoc(doc(db, 'settings', 'store'))]);
  settings = { ...defaults, ...(config.exists() ? config.data() : {}) };
  products = list.docs.map(d => ({ id: d.id, ...d.data() }));
  renderProducts();
} catch (err) {
  console.error('Catálogo:', err);
}

