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
let colors = []; // colores que decide el admin
const colorHex = n => colors.find(c => c.name === n)?.hex || '#999';
const colorsOf = p => (p.colors || []).filter(n => colors.some(c => c.name === n));
let cart = [];
try { cart = JSON.parse(localStorage.getItem('atos_cart')) || []; } catch { cart = []; }

// Texto del envío gratis (el monto lo define el admin)
function refreshFreeShip() { document.querySelectorAll('[data-free-min]').forEach(el => { el.textContent = money(settings.freeShippingMin).replace(/\.00$/, ''); }); }
const wa = text => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;
const save = () => { try { localStorage.setItem('atos_cart', JSON.stringify(cart)); } catch {} badge(); };
const badge = () => {
  // con el catálogo cargado solo cuenta lo que de verdad se puede comprar
  const n = products.length ? totals().pieces : cart.reduce((sum, i) => sum + i.qty, 0);
  $('cartCount').textContent = n;
  $('cartCount2').textContent = n;
  $('cartCount2').hidden = !n;
};
function modal(html) { $('modalContent').innerHTML = html; window.prefill?.($('modalContent')); $('modal').classList.add('open'); }
window.closeModal = () => $('modal').classList.remove('open');

const FEATURED = 2; // el inicio solo muestra una muestra; el resto está en "Ver todo el catálogo"
const stockOf = p => (typeof p.stock === 'number' ? p.stock : Infinity);
const inStock = p => p.available && stockOf(p) > 0;
const maxQty = p => Math.min(1000, stockOf(p));
// Stock de un color (si el admin lo anotó por color); si no, el del sticker completo
const colorLeft = (p, color) => p.colorStock && typeof p.colorStock === 'object' && color ? Math.min(stockOf(p), Number(p.colorStock[color]) || 0) : stockOf(p);
const maxLine = (p, color) => Math.min(1000, colorLeft(p, color));
// Etiqueta de stock: verde (+50), naranja "Por agotarse" (11 a 50), rojo "Últimas piezas" (1 a 10), gris agotado
function stockLevel(p) {
  const n = stockOf(p);
  if (!inStock(p)) return { cls: 'soldout', text: 'Agotado' };
  if (n <= 10) return { cls: 'low', text: n === 1 ? '¡Última pieza!' : `¡Últimas ${n} piezas!` };
  if (n <= 50) return { cls: 'few', text: `Por agotarse · ${n}` };
  return { cls: 'available', text: 'Disponible' };
}
// Favoritos: se guardan en este dispositivo
let favs = [];
try { favs = JSON.parse(localStorage.getItem('atos_fav') || '[]').filter(x => typeof x === 'string'); } catch {}
const isFav = id => favs.includes(id);
function toggleFav(id) {
  favs = isFav(id) ? favs.filter(x => x !== id) : [...favs, id];
  try { localStorage.setItem('atos_fav', JSON.stringify(favs)); } catch {}
  syncFavs();
}
function syncFavs() {
  document.querySelectorAll('[data-fav]').forEach(b => { const on = isFav(b.dataset.fav); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $('favBtn')?.classList.toggle('has', favs.length > 0);
}
syncFavs();
const card = p => `
    <article class="product">
      <span class="tag ${stockLevel(p).cls}">${stockLevel(p).text}</span>
      <div class="product-image">
      <button type="button" class="fav${isFav(p.id) ? ' on' : ''}" data-fav="${esc(p.id)}" aria-pressed="${isFav(p.id)}" aria-label="Guardar ${esc(p.name)} en favoritos"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.3C1.5 8 3.4 4.8 6.6 4.8c2 0 3.7 1.1 5.4 3.2 1.7-2.1 3.4-3.2 5.4-3.2 3.2 0 5.1 3.2 3.9 6.4-1.8 4.7-9.3 9.3-9.3 9.3z"/></svg></button>${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : '<div class="no-image">Sin imagen</div>'}</div>
      <h3>${esc(p.name)}</h3>
      <div class="price">${money(p.price)} <small>MXN</small></div>
      ${p.wholesalePrice ? `<p class="wprice">Mayoreo: ${money(p.wholesalePrice)} c/u</p>` : ''}
      ${colorsOf(p).length ? `<div class="swatches" aria-label="Colores disponibles">${colorsOf(p).map(n => `<span class="swatch" title="${esc(n)}" style="background:${esc(colorHex(n))}"></span>`).join('')}</div>` : ''}
      <button type="button" class="action" data-add="${esc(p.id)}" ${inStock(p) ? '' : 'disabled'}><svg class="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>Agregar al carrito</button>
    </article>`;

// Categorías: las pone el admin en cada sticker; "Personalizados" abre el formulario y "Mayoreo" filtra por precio de mayoreo
let chip = 'Todos';
function renderChips() {
  const cats = [...new Set(products.map(p => (p.category || '').trim()).filter(Boolean))];
  const list = ['Todos', ...cats, 'Personalizados', ...(products.some(p => p.wholesalePrice > 0) ? ['Mayoreo'] : [])];
  $('chips').innerHTML = list.map(c => `<button type="button" class="chip${c === chip ? ' on' : ''}" data-chip="${esc(c)}">${esc(c)}</button>`).join('');
}
$('chips').addEventListener('click', e => {
  const c = e.target.closest('[data-chip]')?.dataset.chip;
  if (!c) return;
  if (c === 'Personalizados') return window.openWholesale();
  chip = c;
  renderProducts();
});

function renderProducts() {
  if (!products.length) return;
  if (chip !== 'Todos' && chip !== 'Mayoreo' && !products.some(p => (p.category || '').trim() === chip)) chip = 'Todos';
  renderChips();
  $('products').innerHTML = products.map(card).join('');
  // Inicio: 4 de muestra; con una categoría elegida se ven todos los de esa categoría
  const sorted = [...products].sort((a, b) => inStock(b) - inStock(a));
  const shown = chip === 'Todos' ? sorted.slice(0, FEATURED) : sorted.filter(p => chip === 'Mayoreo' ? p.wholesalePrice > 0 : (p.category || '').trim() === chip);
  $('featured').innerHTML = shown.map(card).join('');
  $('featuredMore').hidden = chip !== 'Todos' || products.length <= FEATURED;
  $('featuredMore').textContent = `Ver todo el catálogo (${products.length}) →`;
  window.filterProducts?.();
}

const sameLine = (i, id, color) => i.id === id && (i.color || '') === (color || '');
const qtyOf = id => cart.filter(i => i.id === id).reduce((n, i) => n + i.qty, 0);

function addToCart(id, color) {
  const p = products.find(x => x.id === id);
  const limited = p ? qtyOf(id) >= maxQty(p) || (cart.find(i => sameLine(i, id, color))?.qty || 0) >= maxLine(p, color) : false;
  const limit = p ? maxLine(p, color) : 1000;
  if (!limited) {
    const item = cart.find(i => sameLine(i, id, color));
    if (item) item.qty++; else cart.push({ id, qty: 1, ...(color && { color }) });
    save();
  }
  const qty = cart.find(i => sameLine(i, id, color))?.qty || 0;
  modal(`<h2>${limited ? 'Ya tienes todas las piezas' : 'Agregado al carrito'}</h2>
    <p><strong>${esc(p?.name || 'Sticker')}</strong>${color ? ` · ${esc(color)}` : ''} × ${qty}</p>
    ${limited ? `<p class="muted">Solo hay ${limit} disponibles${color ? ` en ${esc(color)}` : ' de este sticker'}.</p>` : ''}
    <button type="button" class="action" style="width:100%" onclick="openCart()">Continuar con el pago</button>
    <button type="button" class="action ghost" style="width:100%;margin-top:10px" onclick="closeModal()">Seguir viendo</button>`);
}

// Si el sticker tiene colores, se elige cuántas piezas de cada uno (uno o varios colores a la vez)
function chooseColor(p) {
  const list = colorsOf(p);
  const firstOk = list.find(n => colorLeft(p, n) > 0);
  const room = Math.max(0, maxQty(p) - qtyOf(p.id)); // lo que todavía puede agregar de este sticker
  modal(`<h2>Elige tus colores</h2><p><strong>${esc(p.name)}</strong><br><span class="muted">Pon cuántas piezas quieres de cada color.</span></p>
    <div class="color-rows" data-room="${room === Infinity ? 100000 : room}">${list.map(n => {
      const have = cart.find(i => sameLine(i, p.id, n))?.qty || 0;
      const left = Math.max(0, colorLeft(p, n) - have), out = left <= 0;
      return `<div class="crow${out ? ' out' : ''}" data-color="${esc(n)}" data-max="${left === Infinity ? 100000 : left}">
        <span class="swatch big" style="background:${esc(colorHex(n))}"></span>
        <div class="cname"><strong>${esc(n)}</strong><small>${out ? (have ? 'Ya tienes todas' : 'Agotado') : colorLeft(p, n) <= 50 && colorLeft(p, n) !== Infinity ? `Quedan ${colorLeft(p, n)}` : 'Disponible'}</small></div>
        <span class="step"><button type="button" data-cstep="-1" aria-label="Quitar uno de ${esc(n)}" ${out ? 'disabled' : ''}>−</button><output>${n === firstOk && room > 0 && !out ? 1 : 0}</output><button type="button" data-cstep="1" aria-label="Agregar uno de ${esc(n)}" ${out ? 'disabled' : ''}>+</button></span></div>`;
    }).join('')}</div>
    <p class="muted" id="pickMsg" role="alert"></p>
    <button type="button" class="action" style="width:100%" data-confirm-color="${esc(p.id)}">Agregar al carrito</button>`);
}
// Agrega varios colores de un mismo sticker respetando el stock de cada color
function addMany(id, picks) {
  const p = products.find(x => x.id === id);
  const done = [];
  picks.forEach(({ color, qty }) => {
    const have = cart.find(i => sameLine(i, id, color))?.qty || 0;
    const n = Math.max(0, Math.min(qty, p ? maxLine(p, color) - have : qty, p ? maxQty(p) - qtyOf(id) : qty));
    if (!n) return;
    if (have) cart.find(i => sameLine(i, id, color)).qty += n; else cart.push({ id, qty: n, ...(color && { color }) });
    done.push(`${esc(color)} × ${n}`);
  });
  save();
  modal(`<h2>${done.length ? 'Agregado al carrito' : 'Ya tienes todas las piezas'}</h2>
    <p><strong>${esc(p?.name || 'Sticker')}</strong>${done.length ? `<br>${done.join(' · ')}` : ''}</p>
    ${done.length ? '' : '<p class="muted">No hay más piezas disponibles de esos colores.</p>'}
    <button type="button" class="action" style="width:100%" onclick="openCart()">Continuar con el pago</button>
    <button type="button" class="action ghost" style="width:100%;margin-top:10px" onclick="closeModal()">Seguir viendo</button>`);
}
$('modalContent').addEventListener('click', e => {
  const st = e.target.closest('[data-cstep]');
  if (st) {
    const rows = st.closest('.color-rows'), row = st.closest('.crow'), out = row.querySelector('output');
    const total = [...rows.querySelectorAll('output')].reduce((n, o) => n + Number(o.textContent), 0);
    const cur = Number(out.textContent), want = cur + Number(st.dataset.cstep);
    if (want < 0 || want > Number(row.dataset.max)) return;
    if (want > cur && total >= Number(rows.dataset.room)) { $('pickMsg').textContent = 'Es el máximo de piezas disponibles de este sticker.'; return; }
    $('pickMsg').textContent = '';
    out.textContent = want;
    return;
  }
  const ok = e.target.closest('[data-confirm-color]');
  if (ok) {
    const picks = [...ok.parentElement.querySelectorAll('.crow')].map(r => ({ color: r.dataset.color, qty: Number(r.querySelector('output').textContent) })).filter(x => x.qty > 0);
    if (!picks.length) { $('pickMsg').textContent = 'Elige al menos una pieza.'; return; }
    addMany(ok.dataset.confirmColor, picks);
  }
});

// Lista de favoritos (modal)
window.openFavs = () => {
  const list = favs.map(id => products.find(p => p.id === id)).filter(Boolean);
  modal(`<h2>Mis favoritos</h2>
    ${list.length ? `<div class="fav-list">${list.map(p => `<div class="fav-row">
      ${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="">` : '<span class="fav-ph"></span>'}
      <div class="fav-info"><strong>${esc(p.name)}</strong><span>${money(p.price)} MXN</span></div>
      <button type="button" class="action" data-favadd="${esc(p.id)}" ${inStock(p) ? '' : 'disabled'}>${inStock(p) ? 'Agregar' : 'Agotado'}</button>
      <button type="button" class="fav-x" data-favdel="${esc(p.id)}" aria-label="Quitar de favoritos">×</button></div>`).join('')}</div>`
      : '<p class="muted">Todavía no tienes favoritos. Toca el corazón de un sticker para guardarlo aquí.</p>'}`);
};
$('modalContent').addEventListener('click', e => {
  const add = e.target.closest('[data-favadd]')?.dataset.favadd;
  if (add) { const p = products.find(x => x.id === add); return p && colorsOf(p).length ? chooseColor(p) : addToCart(add, ''); }
  const del = e.target.closest('[data-favdel]')?.dataset.favdel;
  if (del) { toggleFav(del); window.openFavs(); }
});
const onGrid = e => {
  const fav = e.target.closest('[data-fav]');
  if (fav) return toggleFav(fav.dataset.fav);
  const img = e.target.closest('.product-image img');
  if (img) return modal(`<img class="zoom-image" src="${esc(img.src)}" alt="${esc(img.alt)}"><h2 style="margin-top:12px">${esc(img.alt)}</h2>`);
  const id = e.target.closest('[data-add]')?.dataset.add;
  if (!id) return;
  const p = products.find(x => x.id === id);
  if (p && colorsOf(p).length) return chooseColor(p);
  addToCart(id, '');
};
$('products').addEventListener('click', onGrid);
$('featured').addEventListener('click', onGrid);

// Envío calculado para la dirección y cantidad actuales
let quote = null;
let coupon = null; // cupón aplicado: { code, percent }

// Calcula siempre con los precios actuales del catálogo
function totals() {
  // El precio de mayoreo depende de cuántas piezas lleva de ese sticker (sumando sus colores)
  const perProduct = {};
  cart.forEach(i => { perProduct[i.id] = (perProduct[i.id] || 0) + i.qty; });
  const lines = cart.map(i => {
    const p = products.find(x => x.id === i.id);
    if (!p || !inStock(p)) return null;
    const color = i.color && colorsOf(p).includes(i.color) ? i.color : '';
    if (colorsOf(p).length && !color) return null; // el color ya no existe: hay que elegir otro
    if (color && colorLeft(p, color) <= 0) return null; // ese color se agotó
    const qty = Math.min(i.qty, maxLine(p, color));
    const wholesale = Math.min(perProduct[i.id], maxQty(p)) >= settings.wholesaleMin && p.wholesalePrice > 0;
    const price = wholesale ? p.wholesalePrice : p.price;
    return { id: p.id, name: p.name, color, qty, price, wholesale, amount: price * qty };
  }).filter(Boolean);
  const pieces = lines.reduce((n, l) => n + l.qty, 0);
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const free = subtotal >= settings.freeShippingMin;
  const discount = coupon ? Math.round(subtotal * coupon.percent) / 100 : 0;
  const rate = quote && quote.pieces === pieces ? quote : null;
  const shipping = free ? 0 : rate ? rate.price : null;
  return { lines, pieces, subtotal, discount, coupon, free, rate, shipping, total: Math.round((subtotal - discount + (shipping || 0)) * 100) / 100, wholesale: lines.some(l => l.wholesale) };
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
        ${l.color ? `<small class="ci-color"><span class="swatch" style="background:${esc(colorHex(l.color))}"></span>${esc(l.color)}</small>` : ''}
        <small>${money(l.price)} c/u${l.wholesale ? ' · precio de mayoreo' : ''}</small>
        <div class="ci-ctrl"><span class="stepper"><button type="button" data-step="-1" data-id="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Quitar uno">−</button><input type="number" min="0" max="1000" value="${l.qty}" data-qty="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Cantidad"><button type="button" data-step="1" data-id="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Agregar uno">+</button></span>
        <button type="button" class="ci-del" data-step="-9999" data-id="${esc(l.id)}" data-color="${esc(l.color)}">Quitar</button></div>
      </div>
      <strong class="ci-total">${money(l.amount)}</strong></div>`).join('')}</div>
    <div class="coupon-box">${t.coupon
      ? `<div class="coupon-on"><span>${t.coupon.mine ? 'Tu cupón' : 'Cupón'} <strong>${esc(t.coupon.code)}</strong> aplicado · −${Number(t.coupon.percent)}%</span><button type="button" data-coupon="remove">Quitar</button></div>`
      : `<details class="coupon-in"><summary>¿Tienes un cupón?</summary><div class="coupon-form"><input id="couponInput" maxlength="24" autocapitalize="characters" autocomplete="off" placeholder="Escribe tu código"><button type="button" data-coupon="apply">Aplicar</button></div><p id="couponMsg" class="muted" role="alert"></p></details>`}</div>
    <div class="cart-summary">
      <div><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
      ${t.discount ? `<div class="disc"><span>Cupón ${esc(t.coupon.code)} (−${Number(t.coupon.percent)}%)</span><span>−${money(t.discount)}</span></div>` : ''}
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

// Cupón de descuento (lo genera el admin; el servidor lo valida)
$('modalContent').addEventListener('click', async e => {
  const b = e.target.closest('[data-coupon]');
  if (!b) return;
  if (b.dataset.coupon === 'remove') { coupon = null; return window.openCart(); }
  const code = $('couponInput').value.trim().toUpperCase();
  const msg = $('couponMsg');
  if (!code) { msg.textContent = 'Escribe tu código.'; return; }
  b.disabled = true; msg.textContent = 'Revisando…';
  try {
    const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'coupon', code, idToken: await window.getIdToken?.() }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo revisar el cupón.');
    coupon = { code: data.code, percent: data.percent };
    window.openCart();
  } catch (err) { msg.textContent = err.message; b.disabled = false; }
});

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
// Cupón asignado a esta cuenta: se busca al entrar y se aplica solo
let myCouponsFor = null;
async function loadMyCoupons() {
  const uid = window.atosAuth?.uid || null;
  if (uid === myCouponsFor) return;
  myCouponsFor = uid;
  window.myCoupons = [];
  if (coupon?.mine) coupon = null;
  if (uid) {
    try {
      const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'mine', idToken: await window.getIdToken() }) });
      const data = await res.json().catch(() => ({}));
      window.myCoupons = Array.isArray(data.coupons) ? data.coupons : [];
    } catch {}
    if (!coupon && window.myCoupons[0]) coupon = { ...window.myCoupons[0], mine: true };
  }
  document.dispatchEvent(new Event('atos-coupons'));
  if ($('modal').classList.contains('open') && $('modalContent').querySelector('.cart-summary')) window.openCart();
}
document.addEventListener('atos-auth', () => {
  loadMyCoupons();
  if ($('modal').classList.contains('open') && $('modalContent').querySelector('[data-gate],#shipForm,#orderForm')) window.openCart();
});

function setQty(id, color, qty) {
  const p = products.find(x => x.id === id);
  const others = cart.filter(i => i.id === id && !sameLine(i, id, color)).reduce((n, i) => n + i.qty, 0);
  qty = Math.min(Math.max(0, (p ? Math.min(maxQty(p) - others, maxLine(p, color)) : 1000)), Math.max(0, Math.floor(Number(qty) || 0)));
  cart = cart.map(i => sameLine(i, id, color) ? { ...i, qty } : i).filter(i => i.qty > 0);
  save();
  window.openCart();
}
$('modalContent').addEventListener('change', e => { if (e.target.dataset.qty) setQty(e.target.dataset.qty, e.target.dataset.color, e.target.value); });
$('modalContent').addEventListener('click', e => {
  const b = e.target.closest('[data-step]');
  if (b) setQty(b.dataset.id, b.dataset.color, (cart.find(i => sameLine(i, b.dataset.id, b.dataset.color))?.qty || 0) + Number(b.dataset.step));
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
        items: t.lines.map(({ id, qty, color }) => ({ id, qty, color })),
        name: f.get('name').trim(), phone: f.get('phone').trim(), email: String(f.get('email') || '').trim(),
        address: f.get('address').trim(), area: f.get('area') || '', plan: f.get('plan') || 'total',
        shipTo: t.rate && !t.free ? { zip_to: t.rate.zip_to, state: t.rate.state, city: t.rate.city, neighborhood: t.rate.neighborhood } : undefined,
        coupon: coupon?.code || undefined,
        idToken: coupon ? await window.getIdToken?.() : undefined,
        expectedTotal: t.total
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 || res.status === 422) {
      // Cambió stock, precio o envío: se recarga el catálogo y el carrito muestra lo vigente
      try { const fresh = await getDocs(collection(db, 'products')); products = fresh.docs.map(d => ({ id: d.id, ...d.data() })); renderProducts(); } catch {}
      quote = null;
      if (/cup[oó]n/i.test(data.error || '')) coupon = null;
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
  coupon = null;
  tellAdmin('new-order', order.id);
  cart = [];
  save();
  startPayment({ id: order.id, due: order.due, total: order.total, items: order.items });
}

async function compressImage(file) {
  const img = await createImageBitmap(file);
  for (let size = 1400; size >= 600; size -= 250) {
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.8);
    if (data.length < 900000) return data;
  }
  throw new Error('La imagen es demasiado pesada');
}

// Sticker personalizado: foto o imagen + medidas. Llega al panel y, si quiere, también por WhatsApp
window.openWholesale = () => {
  modal(`<h2>Sticker personalizado</h2>
    <p class="muted">Sube tu foto o imagen y dinos las medidas. Nos llega al panel y te respondemos por WhatsApp.</p>
    <form id="wsForm">
    <div class="field"><label>Foto o imagen</label><input name="file" type="file" accept="image/*" required></div>
    <img id="wsPreview" class="zoom-image" alt="" hidden style="max-height:160px;object-fit:contain;margin-bottom:10px">
    <div class="field"><label>Medidas (cm)</label><input name="size" required maxlength="40" placeholder="Ej. 7x7"></div>
    <div class="field"><label>Detalles (opcional)</label><textarea name="notes" maxlength="400" placeholder="Colores, acabado, para qué lo quieres..."></textarea></div>
    <div class="field"><label>Tu nombre</label><input name="name" required maxlength="80" autocomplete="name"></div>
    <div class="field"><label>Tu WhatsApp</label><input name="phone" type="tel" required pattern="[0-9 +]{10,16}" inputmode="tel" autocomplete="tel"></div>
    <button class="action" style="width:100%">Enviar mi solicitud</button>
    <div id="wsError"></div></form>
    <button type="button" class="cart-more" id="wsOnlyWa">Prefiero mandarlo solo por WhatsApp</button>`);
  const form = $('wsForm');
  form.elements.file.onchange = async e => {
    const f = e.target.files[0];
    $('wsPreview').hidden = !f;
    if (f) $('wsPreview').src = URL.createObjectURL(f);
  };
  $('wsOnlyWa').onclick = () => window.open(wa('Hola ASTOZ, quiero un sticker personalizado. Te mando mi foto o imagen y las medidas en este chat.'), '_blank');
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(form);
    const button = form.querySelector('button.action');
    button.disabled = true;
    button.textContent = 'Enviando...';
    try {
      const image = await compressImage(f.get('file'));
      const res = await fetch('/api/order/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'custom', image, size: f.get('size').trim(), notes: f.get('notes'), name: f.get('name').trim(), phone: f.get('phone').trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.status);
      modal(`<h2>¡Recibimos tu solicitud!</h2>
        <p>Tu folio es <strong>${esc(data.folio)}</strong>. Te escribiremos por WhatsApp con tu cotización.</p>
        <a class="action" style="display:block;text-align:center;text-decoration:none" target="_blank" rel="noopener" href="${wa(`Hola ASTOZ, acabo de enviar mi sticker personalizado desde la página. Folio ${data.folio}.`)}">Avisar también por WhatsApp</a>
        <button type="button" class="action ghost" style="width:100%;margin-top:10px" onclick="closeModal()">Cerrar</button>`);
    } catch (err) {
      console.error('Personalizado:', err);
      button.disabled = false;
      button.textContent = 'Enviar mi solicitud';
      $('wsError').innerHTML = `<div class="notice error">${esc(String(err.message || '').length < 120 ? err.message : 'No se pudo enviar')}. Puedes mandarlo <a href="${wa('Hola ASTOZ, quiero un sticker personalizado. Te mando mi foto o imagen y las medidas en este chat.')}" target="_blank" rel="noopener"><u>por WhatsApp</u></a>.</div>`;
    }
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
  const [list, config, palette] = await Promise.all([getDocs(collection(db, 'products')), getDoc(doc(db, 'settings', 'store')), getDoc(doc(db, 'settings', 'colors')).catch(() => null)]);
  colors = palette?.exists() ? (palette.data().list || []) : [];
  settings = { ...defaults, ...(config.exists() ? config.data() : {}) };
  products = list.docs.map(d => ({ id: d.id, ...d.data() }));
  // quita del carrito lo que ya no existe o se agotó (si no, el contador no coincide con el carrito)
  const valid = totals().lines;
  const before = cart.length;
  cart = cart.filter(i => valid.some(l => l.id === i.id && l.color === (i.color || '')));
  if (cart.length !== before) save();
  badge();
  renderProducts();
  refreshFreeShip();
} catch (err) {
  console.error('Catálogo:', err);
}

