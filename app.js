import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, defaults, WHATSAPP, money, esc } from './config.js';
import { initCompras, startPayment } from './compras.js';
import { tellAdmin } from './push-client.js';
import { initAccount } from './account.js';

const fbApp = initializeApp(firebaseConfig);
const db = getFirestore(fbApp);
initAccount(fbApp, db);
const $ = id => document.getElementById(id);
let products = [];
let settings = { ...defaults };
let cart = [];
try { cart = JSON.parse(localStorage.getItem('atos_cart')) || []; } catch { cart = []; }

const wa = text => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;
const save = () => { try { localStorage.setItem('atos_cart', JSON.stringify(cart)); } catch {} badge(); };
const badge = () => { $('cartCount').textContent = cart.reduce((n, i) => n + i.qty, 0); };
function modal(html) { $('modalContent').innerHTML = html; window.prefill?.($('modalContent')); $('modal').classList.add('open'); }
window.closeModal = () => $('modal').classList.remove('open');

const FEATURED = 4; // el inicio solo muestra una muestra; el resto está en "Ver todo el catálogo"
const stockOf = p => (typeof p.stock === 'number' ? p.stock : Infinity);
const inStock = p => p.available && stockOf(p) > 0;
const maxQty = p => Math.min(1000, stockOf(p));
// Etiqueta de stock: verde (+50), naranja "Por agotarse" (11 a 50), rojo "Últimas piezas" (1 a 10), gris agotado
function stockLevel(p) {
  const n = stockOf(p);
  if (!inStock(p)) return { cls: 'soldout', text: 'Agotado' };
  if (n <= 10) return { cls: 'low', text: n === 1 ? '¡Última pieza!' : `¡Últimas ${n} piezas!` };
  if (n <= 50) return { cls: 'few', text: `Por agotarse · ${n}` };
  return { cls: 'available', text: 'Disponible' };
}
const card = p => `
    <article class="product">
      <span class="tag ${stockLevel(p).cls}">${stockLevel(p).text}</span>
      <div class="product-image">${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : '<div class="no-image">Sin imagen</div>'}</div>
      <h3>${esc(p.name)}</h3>
      <p>${esc(p.details)}</p>
      <div class="price">${money(p.price)}</div>
      ${p.wholesalePrice ? `<p>Mayoreo (${settings.wholesaleMin}+): ${money(p.wholesalePrice)} c/u</p>` : ''}
      <button type="button" class="action" data-add="${esc(p.id)}" ${inStock(p) ? '' : 'disabled'}>Agregar al carrito</button>
    </article>`;

function renderProducts() {
  if (!products.length) return;
  $('products').innerHTML = products.map(card).join('');
  // Inicio: solo 6 de muestra; el resto se ve en "Ver todos"
  $('featured').innerHTML = [...products].sort((a, b) => inStock(b) - inStock(a)).slice(0, FEATURED).map(card).join('');
  $('featuredAll').hidden = $('featuredMore').hidden = products.length <= FEATURED;
  $('featuredMore').textContent = `Ver todo el catálogo (${products.length}) →`;
  window.filterProducts?.();
}

const onGrid = e => {
  const img = e.target.closest('.product-image img');
  if (img) return modal(`<img class="zoom-image" src="${esc(img.src)}" alt="${esc(img.alt)}"><h2 style="margin-top:12px">${esc(img.alt)}</h2>`);
  const id = e.target.closest('[data-add]')?.dataset.add;
  if (!id) return;
  const p = products.find(x => x.id === id);
  const item = cart.find(i => i.id === id);
  const limit = p ? maxQty(p) : 1000;
  const limited = (item?.qty || 0) >= limit;
  if (!limited) { if (item) item.qty++; else cart.push({ id, qty: 1 }); save(); }
  const qty = cart.find(i => i.id === id)?.qty || 0;
  modal(`<h2>${limited ? 'Ya tienes todas las piezas' : 'Agregado al carrito'}</h2>
    <p><strong>${esc(p?.name || 'Sticker')}</strong> × ${qty}</p>
    ${limited ? `<p class="muted">Solo hay ${limit} disponibles de este sticker.</p>` : ''}
    <button type="button" class="action" style="width:100%" onclick="openCart()">Continuar con el pago</button>
    <button type="button" class="action ghost" style="width:100%;margin-top:10px" onclick="closeModal()">Seguir viendo</button>`);
};
$('products').addEventListener('click', onGrid);
$('featured').addEventListener('click', onGrid);

// Envío calculado para la dirección y cantidad actuales
let quote = null;

// Calcula siempre con los precios actuales del catálogo
function totals() {
  const lines = cart.map(i => {
    const p = products.find(x => x.id === i.id);
    if (!p || !inStock(p)) return null;
    i = { ...i, qty: Math.min(i.qty, maxQty(p)) };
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

let otherAddr = false; // el cliente eligió una dirección distinta a la guardada
const savedAddr = () => { const p = window.atosProfile; return !otherAddr && p && p.zip && p.state && p.city && p.neighborhood ? p : null; };
const gate = `<div class="gate" data-gate>
  <p><strong>Entra con Google para continuar</strong></p>
  <p class="muted">Así guardamos tu dirección de entrega y comprar es más rápido.</p>
  <button type="button" class="action" style="width:100%" onclick="openAccount()">Continuar con Google</button>
</div>`;
const shippingForm = () => { const p = savedAddr(); return `<form id="shipForm">
  <p class="muted">${p ? 'Confirma a dónde enviamos para ver tu total.' : 'Escribe a dónde enviamos para ver tu total.'}</p>
  ${p ? `<div class="addr-card"><small>Enviar a</small><strong>${esc(p.street || 'Mi dirección guardada')}</strong>
    <span>${esc(p.neighborhood)}, ${esc(p.city)}, ${esc(p.state)} · CP ${esc(p.zip)}</span>
    <button type="button" class="addr-change" data-addr="change">Usar otra dirección</button></div>` : ''}
  <div id="shipFields" ${p ? 'hidden' : ''}>
    <div class="field"><label>Código postal</label><input name="zip_to" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required></div>
    <div class="field"><label>Estado</label><input name="state" required maxlength="80"></div>
    <div class="field"><label>Municipio o alcaldía</label><input name="city" required maxlength="80"></div>
    <div class="field"><label>Colonia</label><input name="neighborhood" required maxlength="80"></div>
    <label class="check-row"><input type="checkbox" name="saveAddr"> Guardar como mi dirección de entrega</label>
  </div>
  <button type="submit" class="action" style="width:100%">Ver total a pagar</button>
  <div id="shipError"></div>
</form>`; };

async function getShipping(e) {
  e.preventDefault();
  const address = Object.fromEntries(new FormData(e.target));
  if (address.saveAddr) window.saveAddress?.({ zip: address.zip_to, state: address.state, city: address.city, neighborhood: address.neighborhood }).catch(() => {});
  delete address.saveAddr;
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
    $('shipError').innerHTML = `<div class="notice error">No pudimos calcular tu envío. <a href="${wa(`Hola ASTOZ, quiero ${pieces} stickers con envío al CP ${address.zip_to}`)}" target="_blank" rel="noopener"><u>Pide tu total por WhatsApp</u></a>.</div>`;
  }
}

window.openCart = () => {
  const t = totals();
  if (!t.lines.length) return modal('<div class="cart-head"><h2>Tu carrito</h2></div><p class="muted">Todavía no agregas stickers.</p><button type="button" class="action" style="width:100%;margin-top:14px" onclick="closeModal()">Ver stickers</button>');
  const thumb = id => { const img = products.find(x => x.id === id)?.image; return String(img).startsWith('data:image/') ? `<img src="${esc(img)}" alt="">` : ''; };
  modal(`<div class="cart-head"><h2>Tu carrito</h2><span>${t.pieces} ${t.pieces === 1 ? 'pieza' : 'piezas'}</span></div>
    <div class="cart-items">${t.lines.map(l => `<div class="ci">
      <div class="ci-img">${thumb(l.id)}</div>
      <div class="ci-info">
        <strong>${esc(l.name)}</strong>
        <small>${money(l.price)} c/u${l.wholesale ? ' · precio de mayoreo' : ''}</small>
        <div class="ci-ctrl"><span class="stepper"><button type="button" data-step="-1" data-id="${esc(l.id)}" aria-label="Quitar uno">−</button><input type="number" min="0" max="1000" value="${l.qty}" data-qty="${esc(l.id)}" aria-label="Cantidad"><button type="button" data-step="1" data-id="${esc(l.id)}" aria-label="Agregar uno">+</button></span>
        <button type="button" class="ci-del" data-step="-9999" data-id="${esc(l.id)}">Quitar</button></div>
      </div>
      <strong class="ci-total">${money(l.amount)}</strong></div>`).join('')}</div>
    <div class="cart-summary">
      <div><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
      <div><span>Envío</span><span>${t.free ? 'Gratis' : t.rate ? money(t.shipping) : 'Se calcula con tu dirección'}</span></div>
      ${t.rate && Number(t.rate.days) > 0 ? `<div><span>Tiempo estimado de entrega</span><span>${Number(t.rate.days)} ${Number(t.rate.days) === 1 ? 'día' : 'días'}</span></div>` : ''}
      ${t.shipping === null ? '' : `<div class="grand"><span>Total a pagar</span><strong>${money(t.total)}</strong></div>`}
    </div>
    <p class="guarantee">Compra protegida: si tu pedido no te llega, te devolvemos tu dinero.</p>
    <button type="button" class="cart-more" onclick="closeModal()">← Seguir viendo más stickers</button>
    ${!window.atosAuth?.user ? gate : t.shipping === null
      ? shippingForm()
      : `<form id="orderForm">
          <div class="field"><label>Nombre completo</label><input name="name" required maxlength="80"></div>
          <div class="field"><label>WhatsApp</label><input name="phone" type="tel" required pattern="[0-9 +]{10,16}" maxlength="16"></div>
          <div class="field"><label>Correo (opcional, para avisos de tu pedido)</label><input name="email" type="email" maxlength="120"></div>
          <div class="field"><label>Calle, número y referencias</label><textarea name="address" required maxlength="150"></textarea></div>
          ${t.free ? '<div class="field"><label>Colonia, municipio, estado y C.P.</label><input name="area" required maxlength="140"></div>' : ''}
          ${t.wholesale ? `<div class="field"><label>¿Cuánto pagas ahora?</label><select name="plan"><option value="anticipo">Anticipo ${settings.depositPercent}%: ${money(t.total * settings.depositPercent / 100)}</option><option value="total">Total: ${money(t.total)}</option></select></div>` : ''}
          <label class="check-row"><input type="checkbox" name="saveAddr"> Guardar esta dirección en mi cuenta</label>
          <button type="submit" class="action" style="width:100%">Hacer pedido y ver datos de transferencia</button>
          <div id="orderError"></div>
        </form>`}`);
  $('orderForm')?.addEventListener('submit', placeOrder);
  $('shipForm')?.addEventListener('submit', getShipping);
  if (otherAddr) { const a = $('orderForm')?.elements.address; if (a) a.value = ''; }
};

// Cambiar a otra dirección de entrega
$('modalContent').addEventListener('click', e => {
  if (!e.target.closest('[data-addr="change"]')) return;
  otherAddr = true;
  $('shipFields').hidden = false;
  e.target.closest('.addr-card').hidden = true;
  $('shipFields').querySelectorAll('input:not([type=checkbox])').forEach(i => { i.value = ''; });
  $('shipFields').querySelector('input').focus();
});

// Al iniciar o cerrar sesión, el carrito se actualiza solo
document.addEventListener('atos-auth', () => {
  if ($('modal').classList.contains('open') && $('modalContent').querySelector('[data-gate],#shipForm,#orderForm')) window.openCart();
});

function setQty(id, qty) {
  const p = products.find(x => x.id === id);
  qty = Math.min(p ? maxQty(p) : 1000, Math.max(0, Math.floor(Number(qty) || 0)));
  cart = cart.map(i => i.id === id ? { ...i, qty } : i).filter(i => i.qty > 0);
  save();
  window.openCart();
}
$('modalContent').addEventListener('change', e => { if (e.target.dataset.qty) setQty(e.target.dataset.qty, e.target.value); });
$('modalContent').addEventListener('click', e => {
  const b = e.target.closest('[data-step]');
  if (b) setQty(b.dataset.id, (cart.find(i => i.id === b.dataset.id)?.qty || 0) + Number(b.dataset.step));
});

async function placeOrder(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  const t = totals();
  const shown = msg => { $('orderError').innerHTML = `<div class="notice error">${msg}</div>`; };
  let order;
  try {
    // El servidor calcula el total y aparta el stock; aquí solo se mandan los datos del cliente
    const res = await fetch('/api/order/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: t.lines.map(({ id, qty }) => ({ id, qty })),
        name: f.get('name').trim(), phone: f.get('phone').trim(), email: String(f.get('email') || '').trim(),
        address: f.get('address').trim(), area: f.get('area') || '', plan: f.get('plan') || 'total',
        shipTo: t.rate && !t.free ? { zip_to: t.rate.zip_to, state: t.rate.state, city: t.rate.city, neighborhood: t.rate.neighborhood } : undefined,
        expectedTotal: t.total
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 || res.status === 422) {
      // Cambió stock, precio o envío: se recarga el catálogo y el carrito muestra lo vigente
      try { const fresh = await getDocs(collection(db, 'products')); products = fresh.docs.map(d => ({ id: d.id, ...d.data() })); renderProducts(); } catch {}
      quote = null;
      window.openCart();
      $('modalContent').insertAdjacentHTML('afterbegin', `<div class="notice error">${esc(data.error || 'Tu carrito cambió. Revísalo antes de pagar.')}</div>`);
      return;
    }
    if (!res.ok) throw new Error(data.error || res.status);
    order = data;
  } catch (err) {
    console.error(err);
    button.disabled = false;
    shown(`No pudimos registrar tu pedido. <a href="${wa('Hola ASTOZ, no pude registrar mi pedido')}" target="_blank" rel="noopener"><u>Escríbenos por WhatsApp</u></a>.`);
    return;
  }
  if (f.get('saveAddr')) window.saveAddress?.({ street: String(f.get('address') || '').trim().slice(0, 120), ...(t.rate && !t.free && { zip: t.rate.zip_to, state: t.rate.state, city: t.rate.city, neighborhood: t.rate.neighborhood }) }).catch(() => {});
  otherAddr = false;
  tellAdmin('new-order', order.id);
  cart = [];
  save();
  startPayment({ id: order.id, due: order.due, total: order.total, items: order.items });
}

window.openWholesale = () => {
  modal(`<h2>Cotización de mayoreo</h2><form id="wsForm">
    <div class="field"><label>Medida en cm</label><input name="size" required placeholder="Ej. 7x7"></div>
    <div class="field"><label>Cantidad</label><input name="qty" type="number" min="${Number(settings.wholesaleMin)}" required></div>
    <div class="field"><label>Detalles del diseño</label><textarea name="notes"></textarea></div>
    <button class="action" style="width:100%">Enviar por WhatsApp</button></form>`);
  $('wsForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    window.open(wa(`Cotización mayoreo ASTOZ\nMedida: ${f.get('size')} cm\nCantidad: ${f.get('qty')}\nDetalles: ${f.get('notes')}`), '_blank');
  };
};

// Reseñas reales: en el inicio solo una línea con el promedio; el detalle está en su propia sección
fetch('/api/reviews').then(r => r.json()).then(({ count, average, recent }) => {
  if (!count) return;
  const stars = n => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
  const label = `${count} ${count === 1 ? 'calificación' : 'calificaciones'}`;
  $('revAvg').textContent = $('revAvg2').textContent = average.toFixed(1);
  $('revStars').textContent = $('revStars2').textContent = stars(average);
  $('revCount').textContent = $('revCount2').textContent = label;
  if ((recent || []).length) $('revList').innerHTML = recent.map(r => `<div class="review"><span class="rev-stars">${stars(r.stars)}</span><p>“${esc(r.comment)}”</p><small>Cliente verificado</small></div>`).join('');
  $('resenasResumen').hidden = false;
}).catch(() => {});

badge();
initCompras(db, () => settings);
try {
  const [list, config] = await Promise.all([getDocs(collection(db, 'products')), getDoc(doc(db, 'settings', 'store'))]);
  settings = { ...defaults, ...(config.exists() ? config.data() : {}) };
  products = list.docs.map(d => ({ id: d.id, ...d.data() }));
  renderProducts();
} catch (err) {
  console.error('Catálogo:', err);
}

