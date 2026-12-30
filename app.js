import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getFirestore, collection, doc, getDoc, getDocs, onSnapshot, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, defaults, WHATSAPP, money, esc } from './config.js';
import { withPacks, choosePack, pickedParts, pickStock } from './pack.js';
import { initCompras, startPayment } from './compras.js';
import { tellAdmin } from './push-client.js';
import { initAccount } from './account.js';
import { pickupCard, LOCS, locFor } from './pickup.js';

const fbApp = initializeApp(firebaseConfig);
const db = getFirestore(fbApp);
initAccount(fbApp, db);
const $ = id => document.getElementById(id);
let products = [];
// Catálogo ordenado: primero ASTOZ y luego cada tienda junta; dentro de ella por categoría y nombre
const tidy = list => {
  const key = p => [sellerName(p) === 'ASTOZ' ? '' : sellerName(p), (p.category || '').trim(), (p.name || '').trim()];
  return withPacks(list).sort((a, b) => { const x = key(a), y = key(b); return x.reduce((r, v, i) => r || v.localeCompare(y[i], 'es', { numeric: true, sensitivity: 'base' }), 0); });
};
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
function modal(html) { $('modal').classList.remove('cart-mode'); $('modalContent').innerHTML = html; window.prefill?.($('modalContent')); $('modal').classList.add('open'); }
// El carrito ocupa toda la pantalla debajo del encabezado
window.cartModal = html => cartModal(html);
function cartModal(html) { $('modalContent').innerHTML = html; window.prefill?.($('modalContent')); $('modal').classList.add('open', 'cart-mode'); $('modal').scrollTop = 0; }
window.closeModal = () => $('modal').classList.remove('open', 'cart-mode');
// Botón "atrás" del teléfono o del navegador: regresa un paso o cierra la ventana (en vez de salirse de la tienda)
{
  const bg = $('modal');
  let pushed = false, silent = false;
  new MutationObserver(() => {
    const open = bg.classList.contains('open');
    if (open && !pushed) { history.pushState({ m: 1 }, ''); pushed = true; }
    else if (!open && pushed) { pushed = false; if (history.state?.m) { silent = true; history.back(); } }
  }).observe(bg, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('popstate', () => {
    if (silent) { silent = false; return; }
    if (!bg.classList.contains('open')) return;
    pushed = false;
    if (bg.classList.contains('cart-mode') && (cartStep === 'ship' || cartStep === 'data') && bg.querySelector('.ck-back')) {
      history.pushState({ m: 1 }, ''); pushed = true; // se queda en la ventana: solo regresa un paso
      return window.openCart('cart');
    }
    window.closeModal();
  });
}
// Aviso corto al agregar al carrito (sin ventanas que estorben)
let toastTimer;
function toast(html) {
  let t = $('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.innerHTML = html;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4500);
}

const FEATURED = 10; // el inicio muestra 2 a la vista y unos 7 más al deslizar a la izquierda; el resto está en "Ver todo el catálogo"
const stockOf = p => (typeof p.stock === 'number' ? p.stock : Infinity);
const inStock = p => p.available && stockOf(p) > 0;
const maxQty = p => Math.min(1000, stockOf(p));
// Stock de un color (si el admin lo anotó por color); si no, el del sticker completo
const colorLeft = (p, color) => p.choose && String(color).startsWith('@') ? Math.min(stockOf(p), pickStock(p, color, products)) : p.colorStock && typeof p.colorStock === 'object' && color ? Math.min(stockOf(p), Number(p.colorStock[color]) || 0) : stockOf(p);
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
window.toggleFav = id => toggleFav(id);
function syncFavs() {
  document.querySelectorAll('[data-fav]').forEach(b => { const on = isFav(b.dataset.fav); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $('favBtn')?.classList.toggle('has', favs.length > 0);
}
syncFavs();
const card = p => `
    <article class="product" data-open="${esc(p.id)}">
      <span class="tag ${stockLevel(p).cls}">${stockLevel(p).text}</span>
      <div class="product-image" data-open="${esc(p.id)}">
      <button type="button" class="fav${isFav(p.id) ? ' on' : ''}" data-fav="${esc(p.id)}" aria-pressed="${isFav(p.id)}" aria-label="Guardar ${esc(p.name)} en favoritos"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.3C1.5 8 3.4 4.8 6.6 4.8c2 0 3.7 1.1 5.4 3.2 1.7-2.1 3.4-3.2 5.4-3.2 3.2 0 5.1 3.2 3.9 6.4-1.8 4.7-9.3 9.3-9.3 9.3z"/></svg></button>${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : '<div class="no-image">Sin imagen</div>'}</div>
      <h3 data-open="${esc(p.id)}">${esc(p.name)}</h3>
      <div class="price">${money(p.price)} <small>MXN</small></div>
      ${offers(p) ? `<p class="wprice">Mayoreo ${money(wsp(p))} c/u</p>` : ''}
      ${colorsOf(p).length ? `<div class="swatches" aria-label="Colores disponibles">${colorsOf(p).map(n => `<span class="swatch" title="${esc(n)}" style="background:${esc(colorHex(n))}"></span>`).join('')}</div>` : ''}
      <p class="ship-via"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h11v10H2zM13 9h4.5L21 12.5V16h-8"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>Envío vía Skydropx</p>
    </article>`;

// Categorías: las pone el admin en cada sticker; "Personalizados" abre el formulario y "Mayoreo" filtra por precio de mayoreo
let chip = 'Todos';
function renderChips() {
  const cats = [...new Set(products.map(p => (p.category || '').trim()).filter(Boolean))].sort((a, b) => (b === 'Paquetes') - (a === 'Paquetes'));
  const list = ['Todos', ...cats, 'Personalizados', ...(products.some(offers) ? ['Mayoreo'] : [])];
  $('chips').hidden = !cats.length;
  $('chips').innerHTML = list.map(c => `<button type="button" class="chip${c === chip ? ' on' : ''}" data-chip="${esc(c)}">${esc(c)}</button>`).join('');
}
$('chips').addEventListener('click', e => {
  const c = e.target.closest('[data-chip]')?.dataset.chip;
  if (!c) return;
  if (c === 'Personalizados') return window.openWholesale();
  chip = c;
  renderProducts();
});

// Mayoreo: escalas de precio y catálogo por volumen
function wholesaleHtml(list) {
  if (!list.length) return '';
  const min = settings.wholesaleMin || 10, low = Math.min(...list.map(wsp)), base = Math.min(...list.map(p => p.price));
  const save = base > low ? Math.round((1 - low / base) * 100) : 0;
  const thumb = p => String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : '';
  return `<div class="ws-wrap"><div class="ws-banner"><strong>MAYOREO · ${money(low)} MXN c/u</strong><span>A partir de ${min} stickers de la misma tienda (puedes combinar diseños) o paquete cotizado.</span></div>
    <div class="ws-scale"><div><small>1 a ${min - 1} pzas</small><strong>${money(base)} c/u</strong></div>
      <div class="rec"><em>RECOMENDADO</em><small>${min}+ pzas</small><strong>${money(low)} c/u</strong>${save ? `<small>Ahorras ${save}%</small>` : ''}</div>
      <div><small>Paquetes</small><strong>Cotizar</strong><small>Desde 100+ pzas</small></div></div>
    <h3 class="ws-title">Catálogo de Mayoreo <small>(Mínimo ${min} piezas combinando diseños de una tienda)</small></h3>
    <div class="ws-grid">${list.map(p => `<article class="wcard"><span class="ws-min">Desde ${min} pzas</span><div class="ws-img" data-open="${esc(p.id)}">${thumb(p)}</div>
      <h4 data-open="${esc(p.id)}">${esc(p.name)}</h4><div class="ws-price"><strong>${money(wsp(p))} c/u</strong> <s>${money(p.price)}</s></div>
      <button type="button" class="ws-add" data-addn="${esc(p.id)}" ${inStock(p) ? '' : 'disabled'}>+ Agregar ${min} pzas</button></article>`).join('')}</div></div>`;
}
document.addEventListener('click', e => {
  const id = e.target.closest('[data-addn]')?.dataset.addn;
  if (!id) return;
  const p = products.find(x => x.id === id);
  if (p) colorsOf(p).length ? chooseColor(p) : addMany(id, [{ color: '', qty: settings.wholesaleMin || 10 }]);
});
// Catálogo: cuadrícula simple con pestañas de categoría y orden
let catSel = 'Todos', catSort = 'recientes', catSeller = '';
let pendingStore = typeof window.__store === 'string' ? window.__store : null;
window.openStore = name => { pendingStore = name; if (typeof products !== 'undefined' && products.length) { catSeller = name; catSel = 'Todos'; pendingStore = null; renderCatalog(); } };
const sellerName = p => (p.seller || '').trim() || 'ASTOZ';
let MULTI = false;
const cashFor = p => !p.sellerId || (cashSet.has(p.sellerId) && !!LOCS[p.sellerId]); // ¿se puede pagar en efectivo en el local?
const miniCard = p => {
  const lv = stockLevel(p), out = lv.cls === 'soldout', own = sellerName(p) === 'ASTOZ';
  const img = String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy" decoding="async">` : '<div class="no-image">Sin imagen</div>';
  const tag = out ? '<span class="gtag">Agotado</span>' : lv.cls === 'low' ? '<span class="gtag low">¡Últimas piezas!</span>' : '';
  return `<article class="gcard${out ? ' out' : ''}" data-open="${esc(p.id)}"><div class="gimg" data-open="${esc(p.id)}">${img}${tag}<button type="button" class="fav${isFav(p.id) ? ' on' : ''}" data-fav="${esc(p.id)}" aria-pressed="${isFav(p.id)}" aria-label="Guardar ${esc(p.name)} en favoritos"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.3C1.5 8 3.4 4.8 6.6 4.8c2 0 3.7 1.1 5.4 3.2 1.7-2.1 3.4-3.2 5.4-3.2 3.2 0 5.1 3.2 3.9 6.4-1.8 4.7-9.3 9.3-9.3 9.3z"/></svg></button></div>
    <div class="gbody"><h3 data-open="${esc(p.id)}">${esc(p.name)}</h3><div class="gprice">${money(p.price)} <small>MXN</small></div>${p.pack ? `<div class="gmay">${p.choose ? 'Elige' : 'Incluye'} ${Number(p.pieces)} stickers</div>` : offers(p) ? `<div class="gmay">Mayoreo desde ${money(wsp(p))} c/u</div>` : ''}
    <div class="gship">Envío a todo México${cashFor(p) ? ' · <span class="gcash">Efectivo</span>' : ''}</div>
    <div class="gseller">${own ? 'Por <b>ASTOZ</b> · Tienda oficial' : `Por <button type="button" class="gsell" data-store="${esc(sellerName(p))}">${esc(sellerName(p))}</button> <span class="gok" title="Vendedor verificado">✔</span>`}</div></div></article>`;
};
// Fila de tiendas del inicio
function renderStores() {
  const box = $('tiendasRow'); if (!box) return;
  const map = new Map(); products.forEach(p => map.set(sellerName(p), (map.get(sellerName(p)) || 0) + 1));
  box.hidden = map.size < 2;
  const names = [...map.keys()].sort((x, y) => x === 'ASTOZ' ? -1 : y === 'ASTOZ' ? 1 : x.localeCompare(y, 'es'));
  $('storesList').innerHTML = names.map(n => `<a class="scard" href="#tienda/${encodeURIComponent(n)}"><span class="sav">${esc(n.trim()[0] || 'A').toUpperCase()}</span><div><b>${esc(n)}</b><small>${n === 'ASTOZ' ? 'Tienda oficial · ' : '✔ Verificado · '}${map.get(n)} sticker${map.get(n) === 1 ? '' : 's'}</small></div></a>`).join('');
}
function renderCatalog() {
  const catOf = p => (p.category || '').trim();
  const cats = [...new Set(products.map(catOf).filter(Boolean))].sort((a, b) => (b === 'Paquetes') - (a === 'Paquetes'));
  if (catSel !== 'Todos' && !cats.includes(catSel)) catSel = 'Todos';
  const tabs = $('catTabs');
  tabs.hidden = !cats.length;
  tabs.innerHTML = ['Todos', ...cats].map(c => `<button type="button" class="ctab${c === catSel ? ' on' : ''}" data-ctab="${esc(c)}">${esc(c)}</button>`).join('');
  const sellers = [...new Set(products.map(sellerName))].sort((x, y) => x === 'ASTOZ' ? -1 : y === 'ASTOZ' ? 1 : x.localeCompare(y, 'es'));
  MULTI = sellers.length > 1;
  if (pendingStore !== null) { catSeller = pendingStore; catSel = 'Todos'; pendingStore = null; }
  if (catSeller && !sellers.includes(catSeller)) catSeller = '';
  const ss = $('catSeller'); ss.hidden = !MULTI;
  ss.innerHTML = '<option value="">Todas las tiendas</option>' + sellers.map(s => `<option value="${esc(s)}"${s === catSeller ? ' selected' : ''}>${esc(s)}</option>`).join('');
  const head = $('storeHead'), n = products.filter(p => sellerName(p) === catSeller).length;
  head.hidden = !catSeller;
  const sid = products.find(p => sellerName(p) === catSeller)?.sellerId, lo = sid ? LOCS[sid] : null, cash = catSeller === 'ASTOZ' || (sid && cashSet.has(sid) && !!lo);
  head.innerHTML = catSeller ? `<span class="sh-ava">${esc(catSeller.trim()[0] || 'A').toUpperCase()}</span><div><strong>${esc(catSeller)}</strong><em class="sh-ok">${catSeller === 'ASTOZ' ? 'Tienda oficial' : '✔ Vendedor verificado'}</em><small>${n} sticker${n === 1 ? '' : 's'}${cash ? ' · 💵 Recoge y paga en efectivo' + (lo?.a ? ' · ' + esc(lo.a) : '') : ''}</small></div><button type="button" data-store="">Ver todas las tiendas</button>` : '';
  let list = (catSel === 'Todos' ? [...products] : products.filter(p => catOf(p) === catSel)).filter(p => !catSeller || sellerName(p) === catSeller);
  if (catSort === 'menor') list.sort((a, b) => a.price - b.price);
  else if (catSort === 'mayor') list.sort((a, b) => b.price - a.price);
  else list.sort((a, b) => inStock(b) - inStock(a));
  $('catCount').textContent = `${list.length} sticker${list.length === 1 ? '' : 's'}`;
  const rows = catSel === 'Todos' && !catSeller && catSort === 'recientes' && cats.length;
  // al actualizarse en vivo no se regresa la fila que el cliente ya había deslizado
  const at = new Map([...document.querySelectorAll('#products .crow')].map(r => [r.querySelector('h3').textContent, r.querySelector('.crow-s').scrollLeft]));
  $('products').classList.toggle('by-rows', !!rows);
  $('products').innerHTML = rows ? window.astozRows(list, miniCard) : list.map(miniCard).join('');
  document.querySelectorAll('#products .crow').forEach(r => { const x = at.get(r.querySelector('h3').textContent); if (x) r.querySelector('.crow-s').scrollLeft = x; });
}
$('catTabs')?.addEventListener('click', e => { const c = e.target.closest('[data-ctab]')?.dataset.ctab; if (c) { catSel = c; renderCatalog(); window.filterProducts?.(); } });
$('catSeller')?.addEventListener('change', e => { location.hash = e.target.value ? 'tienda/' + encodeURIComponent(e.target.value) : 'catalogo'; });
$('catSort')?.addEventListener('change', e => { catSort = e.target.value; renderCatalog(); window.filterProducts?.(); });

window.astozData = () => ({ products, settings });
// Stickers ordenados en filas por categoría que se deslizan hacia los lados
window.astozRows = (list, draw) => {
  const groups = new Map();
  list.forEach(p => { const c = (p.category || '').trim(); if (!groups.has(c)) groups.set(c, []); groups.get(c).push(p); });
  // primero las categorías con más stickers; los que no tienen categoría, al final
  return [...groups].sort(([a, x], [b, y]) => (b === 'Paquetes') - (a === 'Paquetes') || !a - !b || y.length - x.length || a.localeCompare(b, 'es')).map(([c, items]) => `<div class="crow">
    <div class="crow-h"><h3>${esc(c || (groups.size > 1 ? 'Más stickers' : 'Todos'))} <small>${items.length}</small></h3>${c ? `<a href="#catalogo" data-cat="${esc(c)}">Ver todos ›</a>` : ''}</div>
    <div class="crow-w"><button type="button" class="crow-b prev" data-slide="-1" aria-label="Anteriores">‹</button>
    <div class="crow-s">${[...items].sort((a, b) => inStock(b) - inStock(a)).map(draw).join('')}</div>
    <button type="button" class="crow-b next" data-slide="1" aria-label="Ver más">›</button></div></div>`).join('');
};
// las flechas (con ratón) solo salen si hay más stickers a los lados
document.addEventListener('pointerover', e => { const w = e.target.closest?.('.crow-w'); if (w) { const r = w.querySelector('.crow-s'); w.classList.toggle('more', r.scrollWidth > r.clientWidth + 2); } });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-slide]'); if (!b) return;
  const row = b.parentElement.querySelector('.crow-s');
  row.scrollBy({ left: Number(b.dataset.slide) * row.clientWidth * .85, behavior: 'smooth' });
});
// Vistos recientemente (se guardan en este dispositivo)
const RV_KEY = 'astoz_rv';
const rvIds = () => { try { return JSON.parse(localStorage.getItem(RV_KEY) || '[]').filter(x => typeof x === 'string'); } catch { return []; } };
function rvAdd(id) { try { localStorage.setItem(RV_KEY, JSON.stringify([id, ...rvIds().filter(x => x !== id)].slice(0, 12))); } catch {} }
function renderRecent() {
  const sec = $('recientes'); if (!sec) return;
  const list = rvIds().map(id => products.find(p => p.id === id)).filter(Boolean).slice(0, 5);
  sec.hidden = !list.length;
  if (list.length) $('recGrid').innerHTML = list.map(miniCard).join('');
}
$('rvClear')?.addEventListener('click', () => { try { localStorage.removeItem(RV_KEY); } catch {} renderRecent(); });
function renderProducts() {
  if (!products.length) return;
  renderRecent();
  if (chip !== 'Todos' && chip !== 'Mayoreo' && !products.some(p => (p.category || '').trim() === chip)) chip = 'Todos';
  renderChips();
  const wmin = Math.min(...products.filter(offers).map(wsp));
  if ($('heroMay')) $('heroMay').textContent = Number.isFinite(wmin) ? money(wmin).replace(/\.00$/, '') : '';
  $('heroMay')?.closest('.hc-may')?.toggleAttribute('hidden', !Number.isFinite(wmin));
  if ($('mHeroMay')) { $('mHeroMay').textContent = $('heroMay')?.textContent || ''; $('mHeroMay').closest('.hc-may').toggleAttribute('hidden', !Number.isFinite(wmin)); }
  renderCatalog(); renderStores();
  // Inicio: 4 de muestra; con una categoría elegida se ven todos los de esa categoría
  const sorted = [...products].sort((a, b) => inStock(b) - inStock(a));
  const shown = chip === 'Todos' ? sorted.slice(0, FEATURED) : sorted.filter(p => chip === 'Mayoreo' ? offers(p) : (p.category || '').trim() === chip);
  const rail = chip === 'Todos';
  $('featured').classList.remove('rail');
  $('featured').classList.add('ggrid');
  $('featured').innerHTML = shown.map(miniCard).join('');
  if (chip === 'Mayoreo') $('featured').innerHTML = wholesaleHtml(shown);
  $('featuredMore').hidden = chip !== 'Todos' || products.length <= FEATURED;
  $('featuredMore').textContent = `Ver todo el catálogo (${products.length}) →`;
  window.filterProducts?.();
  document.dispatchEvent(new Event('atos-data'));
}

const sameLine = (i, id, color) => i.id === id && (i.color || '') === (color || '');
const qtyOf = id => cart.filter(i => i.id === id).reduce((n, i) => n + i.qty, 0);
// Precio de mayoreo de un sticker: los de ASTOZ usan el precio general de los ajustes; cada vendedor pone el suyo
const wsp = p => !p.sellerId && p.noWholesale ? 0 : !p.sellerId && Number(settings.wholesaleGeneral) > 0 ? Math.min(Number(settings.wholesaleGeneral), Number(p.price)) : Number(p.wholesalePrice) || 0;
const offers = p => wsp(p) > 0 && wsp(p) < p.price;
// Mayoreo: se suman todos los diseños de una misma tienda que tengan precio de mayoreo ('' = ASTOZ)
const wsStore = p => p.sellerId || '';
const wsCount = (lines, store) => lines.reduce((n, l) => { const p = products.find(x => x.id === l.id); return p && wsp(p) > 0 && wsStore(p) === store ? n + l.qty : n; }, 0);

// Agrega al carrito respetando el stock de cada color y avisa con un mensaje corto
function addMany(id, picks, now) {
  const p = products.find(x => x.id === id);
  // Paquete a elegir: primero escoge sus stickers
  if (p?.choose && !String(picks[0]?.color).startsWith('@')) return choosePack({ pack: p, products, done: key => addMany(id, [{ color: key, qty: picks[0]?.qty || 1 }], now) });
  const done = [];
  picks.forEach(({ color, qty }) => {
    const have = cart.find(i => sameLine(i, id, color))?.qty || 0;
    const n = Math.max(0, Math.min(qty, p ? maxLine(p, color) - have : qty, p ? maxQty(p) - qtyOf(id) : qty));
    if (!n) return;
    if (have) cart.find(i => sameLine(i, id, color)).qty += n; else cart.push({ id, qty: n, ...(color && { color }) });
    done.push(`${n} × ${esc(p?.name || 'Sticker')}${color && !p?.choose ? ` · ${esc(color)}` : ''}`);
  });
  save();
  window.closeModal();
  if (now && qtyOf(id)) return window.openCart(); // "Comprar ahora": directo al carrito
  toast(done.length
    ? `<span class="t-ok" aria-hidden="true">✓</span><span class="t-txt"><strong>Agregado al carrito</strong><small>${done.join(' · ')}</small></span><button type="button" onclick="openCart()">Ver carrito</button>`
    : `<span class="t-txt"><strong>Ya tienes todas las piezas</strong><small>No hay más disponibles de ${esc(p?.name || 'este sticker')}.</small></span><button type="button" onclick="openCart()">Ver carrito</button>`);
}
const addToCart = (id, color) => addMany(id, [{ color: color || '', qty: 1 }]);

// Stickers con colores: 1) elegir un color (círculos)  2) escribir o ajustar la cantidad  3) agregar
function chooseColor(p) {
  const list = colorsOf(p);
  const room = Math.max(0, maxQty(p) - qtyOf(p.id)); // lo que todavía puede agregar de este sticker
  const img = String(p.image).startsWith('data:image/') ? `<img class="pick-img" src="${esc(p.image)}" alt="">` : '';
  modal(`<div class="pick-top">${img}<div><h2>${esc(p.name)}</h2><span class="muted">${money(p.price)} c/u${offers(p) ? ` · mayoreo ${money(wsp(p))} c/u` : ''}</span></div></div>
    <p class="pick-label"><b>1</b> Elige un color</p>
    <div class="dots" role="radiogroup" aria-label="Color" data-pid="${esc(p.id)}">${list.map(n => {
      const have = cart.find(i => sameLine(i, p.id, n))?.qty || 0;
      const left = Math.max(0, colorLeft(p, n) - have), max = Math.min(left, room), out = max <= 0;
      return `<button type="button" class="dot${out ? ' out' : ''}" role="radio" aria-checked="false" data-pick="${esc(n)}" data-max="${max === Infinity ? 100000 : max}" data-have="${have}" data-left="${colorLeft(p, n) === Infinity ? '' : colorLeft(p, n)}" ${out ? 'disabled' : ''} aria-label="${esc(n)}${out ? ' (agotado)' : ''}"><span style="background:${esc(colorHex(n))}"></span></button>`;
    }).join('')}</div>
    <p class="pick-name" id="pickName">Toca un color</p>
    <div id="qtyStep" hidden>
      <p class="pick-label"><b>2</b> ¿Cuántos quieres?</p>
      <div class="qty-row"><span class="stepper big"><button type="button" data-qstep="-1" aria-label="Quitar uno">−</button><input id="qtyInput" type="number" inputmode="numeric" min="1" value="1" aria-label="Cantidad"><button type="button" data-qstep="1" aria-label="Agregar uno">+</button></span><span class="qty-total" id="qtyTotal"></span></div>
      <p class="muted" id="qtyHint"></p>
    </div>
    <button type="button" class="action pick-add" id="pickAdd" data-confirm-color="${esc(p.id)}" disabled>Elige un color</button>
    <button type="button" class="pick-now" id="pickNow" data-confirm-color="${esc(p.id)}" data-now="1" disabled>Comprar ahora</button>`);
}
const unitFor = (p, qty) => offers(p) && wsCount(cart, wsStore(p)) + qty >= settings.wholesaleMin ? wsp(p) : p.price;
function syncQty() {
  const dot = document.querySelector('.dots .dot.on');
  if (!dot) return;
  const p = products.find(x => x.id === dot.closest('.dots').dataset.pid), max = Number(dot.dataset.max), inp = $('qtyInput');
  let q = Math.floor(Number(inp.value) || 1);
  const over = q > max;
  q = Math.min(Math.max(1, q), max);
  inp.value = q; inp.max = max;
  $('qtyTotal').innerHTML = `Total <strong>${money(unitFor(p, q) * q)}</strong>`;
  $('qtyHint').textContent = over ? `Solo hay ${max} disponibles en ${dot.dataset.pick}.` : max < 100000 ? `Disponibles: ${max}${Number(dot.dataset.have) ? ` (ya tienes ${dot.dataset.have} en el carrito)` : ''}` : '';
  $('pickAdd').textContent = `Agregar ${q} al carrito`;
  $('pickAdd').disabled = false; $('pickNow').disabled = false;
}
$('modalContent').addEventListener('click', e => {
  const dot = e.target.closest('.dot[data-pick]');
  if (dot && !dot.disabled) {
    document.querySelectorAll('.dots .dot').forEach(d => { d.classList.toggle('on', d === dot); d.setAttribute('aria-checked', d === dot); });
    $('pickName').innerHTML = `<strong>${esc(dot.dataset.pick)}</strong>${dot.dataset.left !== '' && Number(dot.dataset.left) <= 50 ? ` · quedan ${dot.dataset.left}` : ''}`;
    $('qtyStep').hidden = false;
    syncQty();
    return;
  }
  const st = e.target.closest('[data-qstep]');
  if (st) { $('qtyInput').value = (Math.floor(Number($('qtyInput').value) || 1)) + Number(st.dataset.qstep); syncQty(); return; }
  const ok = e.target.closest('[data-confirm-color]');
  if (ok) {
    const d = document.querySelector('.dots .dot.on');
    if (!d) return;
    syncQty();
    addMany(ok.dataset.confirmColor, [{ color: d.dataset.pick, qty: Math.floor(Number($('qtyInput').value)) || 1 }], !!ok.dataset.now);
  }
});
$('modalContent').addEventListener('change', e => { if (e.target.id === 'qtyInput') syncQty(); });
$('modalContent').addEventListener('input', e => { if (e.target.id === 'qtyInput' && e.target.value !== '') { const dot = document.querySelector('.dots .dot.on'); if (dot) $('qtyTotal').innerHTML = `Total <strong>${money(unitFor(products.find(x => x.id === dot.closest('.dots').dataset.pid), Math.max(1, Math.floor(Number(e.target.value) || 1))) * Math.max(1, Math.floor(Number(e.target.value) || 1)))}</strong>`; } });

// Detalle del sticker (estilo tienda en línea): decisión rápida, opciones, envío y botones fijos abajo
const sellerOf = p => (p.seller || '').trim() || 'ASTOZ';
window.openProduct = id => {
  const p = products.find(x => x.id === id);
  if (!p) return;
  rvAdd(id);
  const list = colorsOf(p), room = Math.max(0, maxQty(p) - qtyOf(p.id)), n = stockOf(p), lv = stockLevel(p);
  const img = String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : '<span class="pd-ph">Sin imagen</span>';
  const dot = (c, hidden) => { const have = cart.find(i => sameLine(i, p.id, c))?.qty || 0, left = Math.max(0, colorLeft(p, c) - have), max = Math.min(left, room);
    return `<button type="button" class="dot${max <= 0 ? ' out' : ''}${hidden ? ' on' : ''}" ${hidden ? 'hidden' : ''} role="radio" aria-checked="${!!hidden}" data-pick="${esc(c)}" data-max="${max === Infinity ? 100000 : max}" data-have="${have}" data-left="${colorLeft(p, c) === Infinity ? '' : colorLeft(p, c)}" ${max <= 0 ? 'disabled' : ''} aria-label="${esc(c || 'Único')}">${c ? `<span style="background:${esc(colorHex(c))}"></span>` : ''}</button>`; };
  const sn = sellerOf(p), official = sn === 'ASTOZ';
  const more = [...products.filter(x => x.id !== p.id && stockLevel(x).cls !== 'soldout')].sort((x, y) => (sellerOf(y) === sn) - (sellerOf(x) === sn)).slice(0, 4);
  cartModal(`<div class="ck pd">
    <button type="button" class="ck-back" onclick="closeModal()">← Volver</button>
    <div class="pd-grid">
    <div class="pd-gal"><div class="pd-img"><span class="tag ${lv.cls}">${lv.text}</span>${img}</div></div>
    <div class="pd-info">
    <p class="pd-by">Por <button type="button" class="pd-store" data-store="${esc(sn)}">${esc(sn)}</button> <span class="gok" title="${official ? 'Tienda oficial' : 'Vendedor verificado'}">✔</span></p>
    <div class="pd-namerow"><h2 class="pd-name">${esc(p.name)}</h2><button type="button" class="pd-share" data-share="${esc(p.id)}" aria-label="Compartir ${esc(p.name)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>Compartir</button></div>
    <div class="pd-price"><strong>${money(p.price)}</strong> <small>MXN</small></div>
    ${offers(p) ? `<span class="pd-chip">Mayoreo: ${money(wsp(p))} c/u (desde ${settings.wholesaleMin} pzas, combinables)</span>` : ''}
    ${p.details ? `<p class="pd-det">${esc(p.details)}</p>` : ''}
    <div class="pd-box"><h3>Opciones de compra</h3>
      ${list.length ? `<p class="pick-label"><b>1</b> Elige un color</p>` : ''}
      <div class="dots" role="radiogroup" aria-label="Color" data-pid="${esc(p.id)}">${list.length ? list.map(c => dot(c)).join('') : dot('', true)}</div>
      <p class="pick-name" id="pickName">${list.length ? 'Elige el color que más te guste' : ''}</p>
      <div id="qtyStep" ${list.length ? 'hidden' : ''}>
        <div class="qty-row"><span class="muted">Cantidad${n !== Infinity && n <= 50 ? ` (${n} disponibles)` : ''}</span><span class="stepper big"><button type="button" data-qstep="-1" aria-label="Quitar uno">−</button><input id="qtyInput" type="number" inputmode="numeric" min="1" value="1" aria-label="Cantidad"><button type="button" data-qstep="1" aria-label="Agregar uno">+</button></span></div>
        <div class="qty-total" id="qtyTotal"></div><p class="muted" id="qtyHint"></p>
      </div>
      <div class="pd-bar"><button type="button" class="action pick-add" id="pickNow" data-confirm-color="${esc(p.id)}" data-now="1" ${list.length ? 'disabled' : ''}>${p.choose ? 'Elegir y comprar' : 'Comprar ahora'}</button>
        <button type="button" class="pick-now" id="pickAdd" data-confirm-color="${esc(p.id)}" ${list.length ? 'disabled' : ''}>${list.length ? 'Elige un color' : p.choose ? 'Elegir mis stickers' : 'Agregar al carrito'}</button></div>
    </div>
    <div class="pd-ship"><span class="pd-sico">🚚</span><div><b>Envío a todo México</b><small>Gratis desde ${money(settings.freeShippingMin)} MXN. El costo exacto se calcula al finalizar tu compra.</small></div></div>
    <ul class="pd-trust"><li>🔒 ${p.sellerId && !(cashSet.has(p.sellerId) && LOCS[p.sellerId]) ? 'Pago por transferencia, con folio de tu pedido' : 'Pago por transferencia o en efectivo (recoges en el local)'}</li><li>📦 Rastreo de tu guía en Mis pedidos</li>${offers(p) ? `<li>🏷️ Precio de mayoreo desde ${settings.wholesaleMin} piezas, combinando diseños de la misma tienda</li>` : ''}<li>💧 Vinilo resistente al agua · ✂️ Corte a contorno</li></ul>
    <button type="button" class="pd-seller-card" data-store="${esc(sn)}"><span class="sav">${esc(sn.trim()[0] || 'A').toUpperCase()}</span><span><b>${esc(sn)}</b><small>${official ? 'Tienda oficial' : '✔ Vendedor verificado'} · ver todos sus stickers</small></span><i>›</i></button>
    </div></div>
    ${more.length ? `<section class="pd-more"><h3>También te pueden gustar</h3><div class="pd-mgrid">${more.map(miniCard).join('')}</div></section>` : ''}
  </div>`);
  if (!list.length) syncQty();
};
document.addEventListener('click', e => {
  const st = e.target.closest('[data-store]');
  if (st) { window.closeModal?.(); const n = st.dataset.store; location.hash = n ? 'tienda/' + encodeURIComponent(n) : 'catalogo'; return; }
  const o = e.target.closest('[data-open]');
  if (o && !e.target.closest('button')) return window.openProduct(o.dataset.open);
});
// Compartir un sticker (hoja nativa del celular o WhatsApp) y abrir enlaces directos #p/<id>
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-share]'); if (!b) return;
  const p = products.find(x => x.id === b.dataset.share); if (!p) return;
  const url = `${location.origin}/#p/${encodeURIComponent(p.id)}`, text = `Mira este sticker en ASTOZ: ${p.name} · ${money(p.price)} MXN`;
  if (navigator.share) { try { await navigator.share({ title: p.name, text, url }); } catch {} return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, '_blank', 'noopener');
});
function openDeepLink() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (!h.startsWith('p/') || !products.length) return;
  const id = h.slice(2);
  history.replaceState(null, '', location.pathname + location.search + '#inicio');
  if (products.some(p => p.id === id)) setTimeout(() => window.openProduct(id), 250);
}
addEventListener('hashchange', openDeepLink);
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
let pickup = false; // recoger y pagar en efectivo en el local
let cashSet = new Set(); // tiendas que aceptan efectivo en el local (las marca el admin)
const cashOK = () => { if (!cart.length) return false; const ss = new Set(cart.map(i => products.find(x => x.id === i.id)?.sellerId || '')); const [s] = [...ss]; return ss.size === 1 && (!s || (cashSet.has(s) && !!LOCS[s])); };
const cartLoc = () => locFor(products.find(x => x.id === cart[0]?.id)?.sellerId); // una sola tienda (o ASTOZ) por pedido en efectivo
function totals() {
  // Primero las piezas que sí se pueden vender; con ellas se decide el precio de mayoreo de cada tienda
  const picked = cart.map(i => {
    const p = products.find(x => x.id === i.id);
    if (!p || !inStock(p)) return null;
    const picks = p.choose ? pickedParts(p, i.color) : null;
    if (p.choose && !picks) return null; // cambió el paquete: hay que volver a elegir
    const color = p.choose ? i.color : i.color && colorsOf(p).includes(i.color) ? i.color : '';
    if (colorsOf(p).length && !color) return null; // el color ya no existe: hay que elegir otro
    if (color && colorLeft(p, color) <= 0) return null; // ese color se agotó
    return { id: p.id, p, color, qty: Math.min(i.qty, maxLine(p, color)) };
  }).filter(Boolean);
  const lines = picked.map(({ p, color, qty }) => {
    const wholesale = offers(p) && wsCount(picked, wsStore(p)) >= settings.wholesaleMin;
    const price = wholesale ? wsp(p) : p.price;
    return { id: p.id, name: p.name, color, qty, price, wholesale, amount: price * qty, ...(p.pack && { pack: true, pieces: p.pieces }), ...(p.choose && { contents: pickedParts(p, color).map(x => `${x.qty}× ${products.find(y => y.id === x.id)?.name || 'Sticker'}`).join(', ') }) };
  });
  // Cuánto falta en cada tienda para llegar al mayoreo
  const wsLeft = [...new Set(picked.filter(l => offers(l.p)).map(l => wsStore(l.p)))]
    .map(store => ({ store: sellerName(picked.find(l => wsStore(l.p) === store).p), left: settings.wholesaleMin - wsCount(picked, store) })).filter(x => x.left > 0);
  const pieces = lines.reduce((n, l) => n + l.qty * (l.pieces || 1), 0);
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const free = subtotal >= settings.freeShippingMin;
  // El cupón no se junta con el mayoreo: solo descuenta las piezas a precio normal
  const discount = coupon ? Math.round(lines.reduce((n, l) => n + (l.wholesale || l.pack ? 0 : l.amount), 0) * coupon.percent) / 100 : 0;
  const rate = quote && quote.pieces === pieces ? quote : null;
  const pk = pickup && cashOK();
  const shipping = pk ? 0 : free ? 0 : rate ? rate.price : null;
  return { lines, wsLeft, pieces, subtotal, discount, coupon, free, rate, shipping, pickup: pk, total: Math.round((subtotal - discount + (shipping || 0)) * 100) / 100, wholesale: lines.some(l => l.wholesale) };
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
    <div class="field"><label>Código postal</label><input name="zip_to" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required value="${esc((() => { try { return localStorage.getItem('atos_zip') || ''; } catch { return ''; } })())}"></div>
    <div class="field"><label>Estado</label><input name="state" required maxlength="80"></div>
    <div class="field"><label>Municipio o alcaldía</label><input name="city" required maxlength="80"></div>
    <div class="field"><label>Colonia</label><input name="neighborhood" required maxlength="80"></div>
    ${window.atosAuth?.user ? '<label class="check-row"><input type="checkbox" name="saveAddr"> Guardar como mi dirección de entrega</label>' : ''}
  </div>
  <button type="submit" class="action" style="width:100%">Ver total a pagar</button>
  <div id="shipError"></div>
</form>`; };

// Oculta productos de vendedores sin aprobar y los de vendedores cuya cuota mensual no está al corriente
async function visibleOnly(list) {
  let map = null;
  try { const s = await getDoc(doc(db, 'settings', 'vendorPlans')); if (s.exists()) { map = s.data().map || {}; cashSet = new Set(s.data().cash || []); Object.keys(LOCS).forEach(k => delete LOCS[k]); Object.assign(LOCS, s.data().loc || {}); } } catch {}
  return list.filter(p => !p.pending && (!map || !p.sellerId || Number(map[p.sellerId]) > Date.now()));
}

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
    window.openCart('data');
  } catch (err) {
    console.error('Envío:', err);
    button.disabled = false;
    button.textContent = 'Ver total a pagar';
    $('shipError').innerHTML = `<div class="notice error">No pudimos calcular tu envío. <a href="${wa(`Hola ASTOZ, quiero ${pieces} stickers con envío al CP ${address.zip_to}`)}" target="_blank" rel="noopener"><u>Pide tu total por WhatsApp</u></a>.</div>`;
  }
}

// Compra por pasos: 1) carrito  2) dirección de envío  3) datos y pedido
let cartStep = 'cart';
const sv = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  tag: sv('<path d="M3 12.5V4h8.5L21 13.5 13.5 21 3 12.5z"/><circle cx="7.5" cy="8.5" r="1.4" fill="currentColor"/>'),
  truck: sv('<path d="M2 6h11v10H2zM13 9h4.5L21 12.5V16h-8"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'),
  pin: sv('<path d="M12 21s-7-6.2-7-11.2A7 7 0 0119 9.8C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.6"/>'),
  trash: sv('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'),
  lock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
  chev: sv('<path d="M9 6l6 6-6 6"/>')
};
window.openCart = step => { cartStep = typeof step === 'string' ? step : 'cart'; renderCart(); };

const freeBar = t => {
  const min = Number(settings.freeShippingMin) || 0;
  if (!min || t.pickup) return '';
  const left = Math.max(0, min - t.subtotal), pct = Math.min(100, Math.round(t.subtotal / min * 100));
  return `<div class="fsb${left ? '' : ' done'}"><p>${left ? `Te faltan <b>${money(left)}</b> para <b>envío gratis</b>` : '🎉 ¡Ya tienes <b>envío gratis</b>!'}</p><div class="fsb-t" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div></div>`;
};
function renderCart() {
  const t = totals();
  if (!t.lines.length) return cartModal('<div class="ck"><div class="ck-head"><div><h2>Tu carrito</h2></div></div><p class="muted">Todavía no agregas stickers.</p><button type="button" class="ck-go" onclick="closeModal()">Ver stickers</button></div>');
  const logged = !!window.atosAuth?.user;
  if (cartStep === 'data' && t.shipping === null) cartStep = 'ship';
  if (cartStep === 'ship') return renderShipStep(t);
  if (cartStep === 'data') return renderDataStep(t);
  const thumb = id => { const img = products.find(x => x.id === id)?.image; return String(img).startsWith('data:image/') ? `<img src="${esc(img)}" alt="">` : ''; };
  const addr = quote?.zip_to ? `${quote.neighborhood}, ${quote.city}, ${quote.state} · CP ${quote.zip_to}` : (() => { const p = savedAddr(); return p ? `${p.street ? p.street + ', ' : ''}${p.neighborhood}, ${p.city}, ${p.state} · CP ${p.zip}` : ''; })();
  const shipText = t.free ? 'Envío gratis en tu compra' : t.rate ? `${money(t.shipping)}${Number(t.rate.days) > 0 ? ` · llega en ${Number(t.rate.days)} ${Number(t.rate.days) === 1 ? 'día' : 'días'}` : ''}` : 'Se calcula con tu dirección';
  cartModal(`<div class="ck">
    <button type="button" class="ck-back" onclick="closeModal()">← Volver</button>
    <div class="ck-head"><div><h2>Tu carrito</h2><span>${t.pieces} ${t.pieces === 1 ? 'producto' : 'productos'}</span></div>
      <button type="button" class="ck-clear" data-clear>${IC.trash}Vaciar carrito</button></div>
    ${freeBar(t)}
    ${t.wsLeft.map(w => `<div class="fsb"><p>Te ${w.left === 1 ? 'falta <b>1 pieza</b>' : `faltan <b>${w.left} piezas</b>`} de <b>${esc(w.store)}</b> para <b>precio de mayoreo</b>. Puedes combinar diseños.</p></div>`).join('')}
    <div class="ck-items">${t.lines.map(l => `<div class="ck-item">
      <div class="ck-img">${thumb(l.id)}</div>
      <div class="ck-info">
        <strong class="ck-name">${esc(l.name)}</strong>
        ${l.contents ? `<span class="ck-color">${esc(l.contents)}</span>` : l.color ? `<span class="ck-color"><i style="background:${esc(colorHex(l.color))}"></i>${esc(l.color)}</span>` : ''}
        <b class="ck-price">${money(l.amount)}</b>
        <small>${money(l.price)} c/u${l.wholesale ? ' · mayoreo' : ''}</small>
        <span class="stepper ck-step"><button type="button" data-step="-1" data-id="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Quitar uno">−</button><input type="number" inputmode="numeric" min="0" max="1000" value="${l.qty}" data-qty="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Cantidad"><button type="button" data-step="1" data-id="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Agregar uno">+</button></span>
      </div>
      <button type="button" class="ck-trash" data-step="-9999" data-id="${esc(l.id)}" data-color="${esc(l.color)}" aria-label="Quitar del carrito">${IC.trash}</button></div>`).join('')}</div>
    ${t.coupon
      ? `<div class="ck-coupon on"><span class="ck-ico">${IC.tag}</span><span class="ck-ctext">${t.coupon.mine ? 'Tu cupón' : 'Cupón'} <strong>${esc(t.coupon.code)}</strong> aplicado<small>${t.discount ? `<b>−${Number(t.coupon.percent)}%</b> en ${t.wholesale ? 'las piezas a precio normal (no se junta con mayoreo ni paquetes)' : 'tu compra'}` : 'No se junta con mayoreo ni paquetes'}</small></span><button type="button" data-coupon="remove">Eliminar</button></div>`
      : `<details class="ck-coupon"><summary><span class="ck-ico">${IC.tag}</span>¿Tienes un cupón?</summary><div class="coupon-form"><input id="couponInput" maxlength="24" autocapitalize="characters" autocomplete="off" placeholder="Escribe tu código"><button type="button" data-coupon="apply">Aplicar</button></div><p id="couponMsg" class="muted" role="alert"></p></details>`}
    <div class="ck-sum">
      <div><span>Subtotal</span><span>${money(t.subtotal)}</span></div>
      ${t.discount ? `<div class="disc"><span>Cupón ${esc(t.coupon.code)} (−${Number(t.coupon.percent)}%)</span><span>−${money(t.discount)}</span></div>` : ''}
      ${t.pickup ? '<div><span>Envío</span><span>Recoges en el local</span></div>' : t.shipping === null ? '' : `<div><span>Envío</span><span>${t.free ? 'Gratis' : money(t.shipping)}</span></div>`}
      <div class="grand"><span>Total</span><strong>${money(t.total)}</strong></div>
    </div>
    ${cashOK() ? `<div class="ck-mode" role="group" aria-label="Cómo quieres tu pedido">
      <button type="button" class="${t.pickup ? '' : 'on'}" data-mode="ship"><b>Envío a domicilio</b><small>Transferencia</small></button>
      <button type="button" class="${t.pickup ? 'on' : ''}" data-mode="pickup"><b>Recoger y pagar</b><small>Efectivo · Sin costo</small></button></div>` : ''}
    ${t.pickup ? pickupCard(cartLoc()) : `<div class="ck-rows">
      <button type="button" class="ck-row" data-go-ship><span class="ck-ico lg">${IC.pin}</span><span class="ck-rt"><strong>${addr ? 'Enviar a' : 'Agrega tu dirección'}</strong><small>${addr ? esc(addr) : 'Para calcular el costo de envío'}</small>${addr ? `<small>${shipText}</small>` : ''}</span>${IC.chev}</button>
    </div>`}
    <p class="guarantee">Compra protegida: si tu pedido no te llega, te devolvemos tu dinero.</p>
    ${logged ? `<button type="button" class="ck-go" data-go>${IC.lock}Finalizar compra · ${money(t.total)}</button>` : `<div class="ck-choice"><p>¿Cómo quieres comprar?</p>
      <button type="button" class="ck-go" data-go>${IC.lock}Seguir como invitado · ${money(t.total)}</button>
      <button type="button" class="ck-login-btn" data-login>Entrar con Google <small>(usa tus datos y cupones)</small></button></div>`}
    <button type="button" class="ck-more" onclick="closeModal()">← Seguir viendo más stickers</button>
  </div>`);
}

const stepsBar = n => `<ol class="az-steps">${['Envío', 'Datos', 'Confirmar'].map((t, i) => `<li data-n="${i + 1}" class="${i < n ? 'on' : ''}">${t}</li>`).join('')}</ol>`;
function renderShipStep(t) {
  cartModal(`<div class="ck">
    <button type="button" class="ck-back" data-back>← Tu carrito</button>
    <div class="ck-head"><div><h2>Finalizar compra</h2><span>¿A dónde lo enviamos?</span></div></div>
    ${stepsBar(1)}
    ${shippingForm()}
  </div>`);
  $('shipForm')?.addEventListener('submit', getShipping);
}

function renderDataStep(t) {
  cartModal(`<div class="ck">
    <button type="button" class="ck-back" data-back>← Tu carrito</button>
    <div class="ck-head"><div><h2>Finalizar compra</h2><span>Tus datos · último paso</span></div></div>
    ${stepsBar(2)}
    <div class="ck-mini"><span>${t.pieces} ${t.pieces === 1 ? 'producto' : 'productos'}${t.discount ? ` · cupón −${Number(t.coupon.percent)}%` : ''}${t.pickup ? ' · recoges en el local' : t.free ? ' · envío gratis' : t.rate ? ` · envío ${money(t.shipping)}` : ''}</span><strong>${money(t.total)}</strong></div>
    <form id="orderForm">
      <div class="field"><label>Nombre completo</label><input name="name" required maxlength="80" autocomplete="name"></div>
      <div class="field"><label>WhatsApp</label><input name="phone" type="tel" required pattern="[0-9 +]{10,16}" maxlength="16" autocomplete="tel"></div>
      <div class="field"><label>Correo (opcional, para avisos de tu pedido)</label><input name="email" type="email" maxlength="120" autocomplete="email"></div>
      ${t.pickup ? pickupCard(cartLoc()) : `<div class="field"><label>Calle, número y referencias</label><textarea name="address" required maxlength="150"></textarea></div>`}
      ${t.free && !t.pickup ? '<div class="field"><label>Colonia, municipio, estado y C.P.</label><input name="area" required maxlength="140"></div>' : ''}
      ${t.wholesale && !t.pickup ? `<div class="field"><label>¿Cuánto pagas ahora?</label><select name="plan"><option value="anticipo">Anticipo ${settings.depositPercent}%: ${money(t.total * settings.depositPercent / 100)}</option><option value="total">Total: ${money(t.total)}</option></select></div>` : ''}
      ${window.atosAuth?.user && !t.pickup ? '<label class="check-row"><input type="checkbox" name="saveAddr"> Guardar esta dirección en mi cuenta</label>' : ''}
      <button type="submit" class="ck-go">${IC.lock}${t.pickup ? 'Hacer pedido · pago en efectivo al recoger' : 'Hacer pedido y ver datos de transferencia'}</button>
      <p class="ck-legal">Al hacer tu pedido aceptas los <a href="/terminos.html" target="_blank" rel="noopener">Términos y condiciones</a> y el <a href="/privacidad.html" target="_blank" rel="noopener">Aviso de privacidad</a>.</p>
      <div id="orderError"></div>
    </form>
  </div>`);
  $('orderForm')?.addEventListener('submit', placeOrder);
  try { const g = JSON.parse(localStorage.getItem('atos_guest') || '{}'), fm = $('orderForm'); if (fm) for (const k of ['name', 'phone', 'email']) if (g[k] && !fm.elements[k].value) fm.elements[k].value = g[k]; } catch {}
  if (otherAddr) { const a = $('orderForm')?.elements.address; if (a) a.value = ''; }
}

// Botones del carrito por pasos
$('modalContent').addEventListener('click', e => {
  if (!$('modalContent').querySelector('.ck')) return;
  if (e.target.closest('[data-login]')) return window.openAccount?.();
  const mode = e.target.closest('[data-mode]'); if (mode) { pickup = mode.dataset.mode === 'pickup'; return window.openCart(); }
  if (e.target.closest('[data-clear]')) {
    if (confirm('¿Vaciar tu carrito?')) { cart = []; coupon = coupon?.mine ? coupon : null; quote = null; save(); window.closeModal(); }
    return;
  }
  if (e.target.closest('[data-back]')) return window.openCart('cart');
  if (e.target.closest('[data-go-ship]')) return window.openCart('ship');
  if (e.target.closest('[data-go]')) return window.openCart(totals().shipping === null ? 'ship' : 'data');
});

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
  if ($('modal').classList.contains('open') && $('modalContent').querySelector('.ck')) window.openCart(cartStep);
}
document.addEventListener('atos-auth', () => {
  loadMyCoupons();
  if (!$('modal').classList.contains('open') || !$('modalContent').querySelector('.ck')) return;
  window.openCart(cartStep);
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
        address: t.pickup ? 'Recoge en el local (pago en efectivo)' : f.get('address').trim(), area: f.get('area') || '', plan: f.get('plan') || 'total',
        ...(t.pickup && { pickup: true }),
        shipTo: t.rate && !t.free && !t.pickup ? { zip_to: t.rate.zip_to, state: t.rate.state, city: t.rate.city, neighborhood: t.rate.neighborhood } : undefined,
        coupon: coupon?.code || undefined,
        idToken: coupon ? await window.getIdToken?.() : undefined,
        expectedTotal: t.total
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 || res.status === 422) {
      // Cambió stock, precio o envío: se recarga el catálogo y el carrito muestra lo vigente
      try { const fresh = await getDocs(collection(db, 'products')); products = tidy(await visibleOnly(fresh.docs.map(d => ({ id: d.id, ...d.data() })))); renderProducts(); } catch {}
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
  try { localStorage.setItem('atos_guest', JSON.stringify({ name: f.get('name').trim(), phone: f.get('phone').trim(), email: String(f.get('email') || '').trim() })); } catch {}
  if (f.get('saveAddr')) window.saveAddress?.({ street: String(f.get('address') || '').trim().slice(0, 120), ...(t.rate && !t.free && { zip: t.rate.zip_to, state: t.rate.state, city: t.rate.city, neighborhood: t.rate.neighborhood }) }).catch(() => {});
  otherAddr = false;
  coupon = null;
  pickup = false;
  tellAdmin('new-order', order.id);
  cart = [];
  save();
  startPayment({ id: order.id, due: order.due, total: order.total, items: order.items, ...(t.pickup && { pickup: true }) });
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
  cartModal(`<div class="ck"><button type="button" class="ck-back" onclick="closeModal()">← Volver</button>
    <h2>Crea tu sticker personalizado</h2>
    <p class="muted">Diseña a tu gusto · Envío a todo México. Nos llega al panel y te respondemos por WhatsApp.</p>
    <form id="wsForm">
    <div class="field"><label>Foto o imagen</label><input name="file" type="file" accept="image/*" required></div>
    <img id="wsPreview" class="zoom-image" alt="" hidden style="max-height:160px;object-fit:contain;margin-bottom:10px">
    <div class="pd-box"><h3>Medidas y acabado</h3>
      <p class="pick-label">Tamaño</p>
      <div class="chp">${['5×5 cm', '8×8 cm', '10×10 cm', 'Otra medida'].map((t, i) => `<label><input type="radio" name="sz" value="${t}" ${i === 1 ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
      <input name="sizeOther" id="szOther" maxlength="30" placeholder="Ej. 7x12 cm" hidden>
      <p class="pick-label">Acabado</p>
      <div class="chp">${['Vinilo brillante', 'Vinilo mate', 'Vinilo holográfico'].map((t, i) => `<label><input type="radio" name="fin" value="${t}" ${i === 0 ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
      <p class="pick-label">Cantidad</p>
      <div class="qty-row"><span class="stepper big"><button type="button" data-wq="-1" aria-label="Quitar uno">−</button><input name="qty" id="wsQty" type="number" inputmode="numeric" min="1" max="10000" value="10"><button type="button" data-wq="1" aria-label="Agregar uno">+</button></span><span class="pd-chip" id="wsMay">Aplica precio mayoreo</span></div></div>
    <div class="field"><label>Detalles (opcional)</label><textarea name="notes" maxlength="400" placeholder="Colores, acabado, para qué lo quieres..."></textarea></div>
    <div class="field"><label>Tu nombre</label><input name="name" required maxlength="80" autocomplete="name"></div>
    <div class="field"><label>Tu WhatsApp</label><input name="phone" type="tel" required pattern="[0-9 +]{10,16}" inputmode="tel" autocomplete="tel"></div>
    <button class="action" style="width:100%">Enviar foto y cotizar →</button>
    <button type="button" class="pick-now" onclick="closeModal();toggleAI()"><img class="pulpo-mini" src="don-pulpo.jpg" alt="" width="22" height="22" style="vertical-align:middle;margin-right:6px">Cotizar con Don Pulpo</button>
    <div id="wsError"></div></form>
    <button type="button" class="cart-more" id="wsOnlyWa">Prefiero mandarlo solo por WhatsApp</button></div>`);
  const form = $('wsForm');
  const syncWs = () => { const q = Math.max(1, Math.floor(Number($('wsQty').value) || 1)); $('wsQty').value = q; $('wsMay').hidden = q < (settings.wholesaleMin || 10); $('szOther').hidden = form.elements.sz.value !== 'Otra medida'; $('szOther').required = !$('szOther').hidden; };
  form.addEventListener('click', e => { const w = e.target.closest('[data-wq]'); if (w) $('wsQty').value = (Math.floor(Number($('wsQty').value) || 1)) + Number(w.dataset.wq); syncWs(); });
  form.addEventListener('change', syncWs); syncWs();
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
        body: JSON.stringify({ kind: 'custom', image, size: `${f.get('sz') === 'Otra medida' ? String(f.get('sizeOther') || '').trim() : f.get('sz')} · ${f.get('fin')}`.slice(0, 40), notes: `Cantidad: ${Number(f.get('qty')) || 1} pzas. ${f.get('notes') || ''}`.trim().slice(0, 400), name: f.get('name').trim(), phone: f.get('phone').trim() })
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
// Carga rápida: se muestra lo último que vio el cliente mientras llega el catálogo actualizado
const CACHE_KEY = 'astoz_cat_v1';
try {
  const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  if (c && Date.now() - c.at < 864e5 && Array.isArray(c.products) && c.products.length) { settings = { ...defaults, ...c.settings }; colors = c.colors || []; products = tidy(c.products); renderProducts(); }
} catch {}
try {
  let started = false, ready, failed;
  const first = new Promise((ok, no) => { ready = ok; failed = no; });
  // El catálogo queda escuchando: precio, existencias o stickers nuevos se ven sin recargar
  onSnapshot(collection(db, 'products'), async snap => {
    if (!started) return ready(snap);
    try { products = tidy(await visibleOnly(snap.docs.map(d => ({ id: d.id, ...d.data() })))); renderProducts(); } catch (e) { console.warn('En vivo:', e.message); }
  }, e => failed(e));
  const [list, config, palette] = await Promise.all([first, getDoc(doc(db, 'settings', 'store')), getDoc(doc(db, 'settings', 'colors')).catch(() => null)]);
  colors = palette?.exists() ? (palette.data().list || []) : [];
  settings = { ...defaults, ...(config.exists() ? config.data() : {}) };
  products = tidy(await visibleOnly(list.docs.map(d => ({ id: d.id, ...d.data() })))); // se ocultan los de vendedores sin aprobar o sin cuota al corriente
  // quita del carrito lo que ya no existe o se agotó (si no, el contador no coincide con el carrito)
  const valid = totals().lines;
  const before = cart.length;
  cart = cart.filter(i => valid.some(l => l.id === i.id && l.color === (i.color || '')));
  if (cart.length !== before) save();
  badge();
  renderProducts();
  refreshFreeShip();
  openDeepLink();
  started = true;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), settings, colors, products })); } catch { try { localStorage.removeItem(CACHE_KEY); } catch {} }
} catch (err) {
  console.error('Catálogo:', err);
}


// Accesos rápidos del inicio
document.querySelectorAll('.quick, .subnav').forEach(box => box.addEventListener('click', e => {
  const q = e.target.closest('[data-q]')?.dataset.q;
  if (!q) return;
  if (q === 'personaliza') return window.openWholesale();
  if (q === 'pulpo') return window.toggleAI?.();
  chip = q === 'mayoreo' ? 'Mayoreo' : 'Todos';
  renderProducts();
  if (location.hash && location.hash !== '#inicio' && location.hash !== '#') location.hash = 'inicio';
  setTimeout(() => $('destacados')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}));
