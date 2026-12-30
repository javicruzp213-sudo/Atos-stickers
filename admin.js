import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, defaults, money, esc } from './config.js';
import { reference } from './compras.js';
import { activatePush, pushGranted, syncPush } from './push-client.js';
import { mountChat } from './chat-ui.js';
import { openPack, withPacks } from './pack.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const CORREOS_AUTORIZADOS = [
  'cruzpablojavier552@gmail.com',
  'mxdinocruz@gmail.com',
  'contactodesarrollotecnologico@gmail.com'
];

const $ = id => document.getElementById(id);
let products = [], orders = [], moves = [], boxes = [], ratings = {}, settings = { ...defaults };

const ERRORS = {
  'permission-denied': 'Esta cuenta no tiene permiso de administrador en las reglas de Firestore.',
  'auth/email-already-in-use': 'Ese correo ya tiene cuenta. Toca "Entrar".',
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/popup-closed-by-user': 'Cerraste la ventana de Google antes de terminar.',
  'auth/popup-blocked': 'El navegador bloqueó la ventana de Google. Permite los pop-ups.',
  'auth/network-request-failed': 'Sin conexión. Revisa tu internet.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.',
  'auth/unauthorized-domain': 'Falta agregar este dominio en Firebase Console > Authentication > Dominios autorizados.',
  'auth/account-exists-with-different-credential': 'Este correo ya está registrado con contraseña. Entra con correo y clave.'
};
const fail = err => {
  console.error(err);
  $('msg').textContent = ERRORS[err.code] || 'No se pudo completar: ' + (err.code || err.message);
};

async function applyPersistence() {
  const keep = $('login')?.elements?.remember?.checked ?? true;
  await setPersistence(auth, keep ? browserLocalPersistence : browserSessionPersistence);
}

$('login').onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements;
  $('msg').textContent = '';
  try {
    await applyPersistence();
    await signInWithEmailAndPassword(auth, f.email.value, f.password.value);
  } catch (err) {
    fail(err);
  }
};

if ($('googleLogin')) {
  $('googleLogin').onclick = async () => {
    const btn = $('googleLogin');
    $('msg').textContent = '';
    btn.disabled = true;
    try {
      await applyPersistence();
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      // en el celular el navegador suele bloquear la ventana: se entra redirigiendo a Google
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported'].includes(err.code)) {
        try { return await signInWithRedirect(auth, googleProvider); } catch (e2) { fail(e2); }
      } else if (!['auth/cancelled-popup-request', 'auth/popup-closed-by-user'].includes(err.code)) fail(err);
      else $('msg').textContent = ERRORS['auth/popup-closed-by-user'];
    } finally {
      btn.disabled = false;
    }
  };
}

$('logout').onclick = () => { if (confirm('¿Salir del panel?')) signOut(auth); };

$('signup').onclick = () => {
  const f = $('login').elements;
  $('msg').textContent = '';
  if (!f.email.checkValidity() || !f.email.value || f.password.value.length < 8) {
    $('msg').textContent = 'Escribe tu correo y una contraseña de al menos 8 caracteres, y vuelve a tocar "Crear mi cuenta".';
    return;
  }
  createUserWithEmailAndPassword(auth, f.email.value, f.password.value).catch(fail);
};

$('reset').onclick = () => {
  const email = $('login').elements.email.value;
  if (!email) { $('msg').textContent = 'Escribe tu correo primero.'; return; }
  sendPasswordResetEmail(auth, email)
    .then(() => { $('msg').textContent = 'Revisa tu correo para cambiar la contraseña.'; })
    .catch(fail);
};

getRedirectResult(auth).catch(fail);

onAuthStateChanged(auth, async user => {
  $('panel').hidden = true;
  $('login').hidden = !!user;
  $('logout').hidden = !user;
  $('helpBtn').hidden = !user;
  $('chatBtn').hidden = !user;
  if (user) {
    const name = user.displayName || user.email || 'A';
    $('logout').innerHTML = user.photoURL ? `<img src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">` : esc(name.trim()[0].toUpperCase());
  }
  if (!user) return;
  try {
    const userEmail = (user.email || '').toLowerCase();
    if (!CORREOS_AUTORIZADOS.includes(userEmail)) {
      // Sin signOut: la sesión es compartida con la tienda y el registro de vendedor en otras pestañas
      $('login').hidden = false; $('logout').hidden = true; $('helpBtn').hidden = true; $('chatBtn').hidden = true;
      $('msg').textContent = `Acceso denegado: ${user.email} no está autorizado en ASTOZ.`;
      return;
    }
    if (!user.emailVerified) {
      await sendEmailVerification(user);
      await signOut(auth);
      $('msg').textContent = 'Te enviamos un correo de confirmación (revisa también spam). Abre el enlace y después toca "Entrar".';
      return;
    }
    await load();
    $('panel').hidden = false; setTimeout(() => { if (typeof loadVendors === 'function') loadVendors(); }, 1500);
    showPushBar();
    loadChats(); if (location.hash === '#chat') $('chatBtn').click();
    if (location.hash === '#depositos') setTimeout(() => { vTab = 'depositos'; document.querySelector('[data-tab="vendors"]')?.click(); }, 1800);
  } catch (err) {
    fail(err);
  }
});

let customs = []; // solicitudes de stickers personalizados
let colors = []; // colores que existen en la tienda (los define el admin)
const dot = hex => `<span class="dot" style="background:${esc(hex)}"></span>`;
const PRESETS = [['Rojo', '#e11d48'], ['Naranja', '#f97316'], ['Amarillo', '#facc15'], ['Verde', '#16a34a'], ['Azul', '#2563eb'], ['Morado', '#7c3aed'], ['Rosa', '#ec4899'], ['Negro', '#111827'], ['Blanco', '#ffffff'], ['Gris', '#9ca3af'], ['Dorado', '#d4af37'], ['Plata', '#c0c0c0']].map(([name, hex]) => ({ name, hex }));
// Colores que se pueden elegir al editar un sticker: los de siempre + los que el admin haya creado
const allColors = () => [...PRESETS, ...colors.filter(c => !PRESETS.some(p => p.name === c.name))];
const selectedColors = () => [...$('colorChecks').querySelectorAll('input:checked')].map(i => i.value);
const colorHex = n => allColors().find(c => c.name === n)?.hex || '#9ca3af';
// Piezas por color dentro del formulario del sticker
function renderColorStock(vals) {
  const cur = {};
  $('colorStockList').querySelectorAll('input').forEach(i => { cur[i.dataset.cs] = i.value; });
  const src = vals || cur, sel = selectedColors();
  $('colorStockBox').hidden = !sel.length;
  $('colorStockList').innerHTML = sel.map(n => `<label>${dot(colorHex(n))} ${esc(n)}<input type="number" inputmode="numeric" min="0" step="1" placeholder="0" data-cs="${esc(n)}" value="${src[n] ?? ''}" aria-label="Piezas ${esc(n)}"></label>`).join('');
  syncStockField();
}
function syncStockField() {
  const ins = [...$('colorStockList').querySelectorAll('input')];
  const any = ins.some(i => i.value !== '');
  const f = $('productForm').elements.stock;
  f.readOnly = any;
  if (any) f.value = ins.reduce((n, i) => n + Math.max(0, Math.floor(Number(i.value) || 0)), 0);
  $('csSum').textContent = any ? `Total: ${f.value} piezas (se calcula solo)` : 'Anota cuántas piezas hay de cada color y el total se calcula solo.';
}
$('colorChecks').addEventListener('change', () => renderColorStock());
$('colorStockList').addEventListener('input', syncStockField);
function renderColors(selected = selectedColors()) {
  $('colorChecks').innerHTML = allColors().map(c => `<label class="chip">${dot(c.hex)} ${esc(c.name)} <input type="checkbox" value="${esc(c.name)}" ${selected.includes(c.name) ? 'checked' : ''}></label>`).join('');
  $('colorList').innerHTML = colors.length ? colors.map(c => `<div class="color-row">${dot(c.hex)}<span>${esc(c.name)}</span><button type="button" class="danger" data-delcolor="${esc(c.name)}">Quitar</button></div>`).join('') : '<p class="muted">Todavía no has usado ningún color.</p>';
  renderColorStock();
}
// Guarda en la tienda los colores elegidos que aún no existían
async function ensureColors(names) {
  const missing = names.filter(n => !colors.some(c => c.name === n));
  if (!missing.length) return;
  colors = [...colors, ...missing.map(n => allColors().find(c => c.name === n)).filter(Boolean)];
  await setDoc(doc(db, 'settings', 'colors'), { list: colors });
}

let coupons = []; // cupones de descuento (null = faltan las reglas de Firestore)
const COUPON_URL = 'https://astoz.online';
function renderCoupons() {
  if (coupons === null) { $('couponList').innerHTML = '<p class="warn">Falta publicar la regla de Firestore para los cupones.</p>'; return; }
  $('couponList').innerHTML = coupons.map(c => {
    const used = Number(c.uses || 0), max = Number(c.maxUses || 0), spent = max && used >= max;
    const text = c.email
      ? `Hola, te di un cupón de ${Number(c.percent)}% de descuento en ASTOZ. Entra con tu cuenta de Google (${c.email}) y se aplica solo en tu carrito: ${COUPON_URL}`
      : `Hola, este es tu cupón de ASTOZ: ${c.id} (${Number(c.percent)}% de descuento). Escríbelo en tu carrito antes de pagar: ${COUPON_URL}`;
    return `<div class="coupon-row ${c.active === false || spent ? 'off' : ''}">
      <span class="code">${esc(c.id)}</span><strong>−${Number(c.percent)}%</strong>
      <div class="meta">Usos: ${used}${max ? ` de ${max}` : ' (sin límite)'}${spent ? ' · agotado' : c.active === false ? ' · en pausa' : ' · activo'}${c.email ? ` · 👤 ${esc(c.email)}` : ''}${c.note ? ` · ${esc(c.note)}` : ''}</div>
      <button type="button" class="alt" data-cpcopy="${esc(c.id)}">Copiar</button>
      <a class="btn alt" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">WhatsApp</a>
      <button type="button" class="alt" data-cptoggle="${esc(c.id)}">${c.active === false ? 'Activar' : 'Pausar'}</button>
      <button type="button" class="danger" data-cpdel="${esc(c.id)}">Eliminar</button></div>`;
  }).join('') || '<p class="muted">Todavía no has creado cupones.</p>';
}
$('couponForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements;
  const percent = Math.floor(Number(f.percent.value)), maxUses = Math.max(0, Math.floor(Number(f.maxUses.value) || 0));
  if (!(percent >= 1 && percent <= 100)) return alert('El descuento debe ser de 1 a 100 %.');
  if (coupons === null) return alert('Primero publica la regla de Firestore para los cupones.');
  let code = f.code.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
  if (!code) { const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; do { code = 'ASTOZ' + Array.from({ length: 4 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); } while (coupons.some(c => c.id === code)); }
  if (code.length < 3) return alert('El código debe tener al menos 3 letras o números.');
  if (coupons.some(c => c.id === code)) return alert('Ya existe un cupón con ese código.');
  try {
    await setDoc(doc(db, 'coupons', code), { percent, maxUses, uses: 0, active: true, note: f.note.value.trim(), ...(f.email.value.trim() && { email: f.email.value.trim().toLowerCase() }), createdAt: serverTimestamp() });
    e.target.reset();
    await load();
    $('couponBox').open = true;
  } catch (err) { fail(err); }
};
let customsOpen = false;
function renderCustoms() {
  const box = $('customBox'), banner = $('customBanner');
  if (customs === null) { banner.hidden = true; box.hidden = false; $('customList').innerHTML = '<p class="warn">Falta publicar la regla de Firestore para ver las solicitudes personalizadas.</p>'; return; }
  const news = customs.filter(c => c.status === 'nuevo').length;
  banner.hidden = !customs.length;
  box.hidden = !customs.length || !customsOpen;
  $('customSummary').textContent = `✨ Personalizados · ${news ? `${news} nuevo${news === 1 ? '' : 's'} por revisar` : `${customs.length} atendido${customs.length === 1 ? '' : 's'}`}`;
  $('customNew').hidden = !news;
  $('customReview').textContent = customsOpen ? 'Cerrar ‹' : 'Revisar ›';
  const img = (customs.find(c => c.status === 'nuevo') || customs[0])?.image;
  $('customThumb').hidden = !String(img).startsWith('data:image/');
  if (!$('customThumb').hidden) $('customThumb').src = img;
  $('customList').innerHTML = customs.map(c => {
    const phone = String(c.phone || '').replace(/\D/g, '');
    const wa = `https://wa.me/${phone.length === 10 ? '52' + phone : phone}?text=${encodeURIComponent(`Hola ${c.name}, soy de ASTOZ. Vi tu solicitud de sticker personalizado ${c.folio}.`)}`;
    return `<div class="card"><div class="product">
      ${String(c.image).startsWith('data:image/') ? `<img class="thumb zoomable" src="${esc(c.image)}" alt="Imagen del cliente" data-zoom role="button" tabindex="0">` : ''}
      <div><strong>${esc(c.folio)}</strong> · ${c.status === 'nuevo' ? 'Nuevo' : 'Atendido'}<br>${esc(c.name)} · ${esc(c.phone)}</div></div>
      <p>${esc(c.size)} cm${c.qty ? ` · ${Number(c.qty)} pzas` : ''}${c.notes ? `<br>${esc(c.notes)}` : ''}</p>
      <div class="actions two"><a class="btn" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>${c.status === 'nuevo' ? `<button type="button" class="alt" data-cdone="${c.id}">Marcar atendido</button>` : `<button type="button" class="danger" data-cdel="${c.id}">Eliminar</button>`}</div></div>`;
  }).join('');
}
// Ver la foto del cliente en grande (los navegadores no abren imágenes data: en otra pestaña)
document.addEventListener('click', e => {
  const img = e.target.closest('[data-zoom]');
  if (!img) return;
  $('zoomImg').src = img.src;
  $('imgDialog').showModal();
});
$('imgDialog').addEventListener('click', e => { if (e.target.id !== 'zoomImg') $('imgDialog').close(); });
$('customReview').onclick = () => { customsOpen = !customsOpen; renderCustoms(); if (customsOpen) $('customBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); };

async function load() {
  const [p, o, m, b, s, c] = await Promise.all([
    getDocs(collection(db, 'products')),
    getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'))),
    getDocs(query(collection(db, 'movements'), orderBy('date', 'desc'))),
    getDocs(collection(db, 'boxes')),
    getDoc(doc(db, 'settings', 'store')),
    getDoc(doc(db, 'settings', 'colors'))
  ]);
  products = p.docs.map(d => ({ id: d.id, ...d.data() }));
  orders = o.docs.map(d => ({ id: d.id, ...d.data() }));
  moves = m.docs.map(d => ({ id: d.id, ...d.data() }));
  boxes = b.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, z) => a.maxPieces - z.maxPieces);
  settings = { ...defaults, ...(s.exists() ? s.data() : {}) };
  colors = c.exists() ? (c.data().list || []) : [];
  try {
    ratings = Object.fromEntries((await getDocs(collection(db, 'ratings'))).docs.map(d => [d.id, d.data()]));
  } catch (err) { console.warn('Calificaciones (revisa las reglas):', err); }
  try {
    customs = (await getDocs(query(collection(db, 'custom'), orderBy('createdAt', 'desc')))).docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (err) { console.warn('Personalizados (faltan las reglas de Firestore):', err); customs = null; }
  render();
  renderColors();
  $('catList').innerHTML = [...new Set(products.map(p => (p.category || '').trim()).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('');
  try { coupons = (await getDocs(collection(db, 'coupons'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, z) => (z.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)); }
  catch (err) { console.warn('Cupones (faltan las reglas de Firestore):', err); coupons = null; }
  renderCoupons();
  renderCustoms();
  syncShipments().catch(fail);
  watchLive();
}
// Pedidos y productos en vivo; si estás escribiendo, se repinta al terminar
let live = false, pendingDraw = false;
const writing = () => document.activeElement?.matches('input:not([type=checkbox]):not([type=radio]), textarea, select');
const liveDraw = () => { pendingDraw = writing(); if (!pendingDraw) render(); };
document.addEventListener('focusout', () => setTimeout(() => { if (pendingDraw) liveDraw(); }, 200));
function watchLive() {
  if (live) return; live = true;
  onSnapshot(collection(db, 'products'), s => { products = s.docs.map(d => ({ id: d.id, ...d.data() })); liveDraw(); }, e => console.warn('En vivo:', e.message));
  onSnapshot(query(collection(db, 'orders'), orderBy('createdAt', 'desc')), s => { orders = s.docs.map(d => ({ id: d.id, ...d.data() })); liveDraw(); }, e => console.warn('En vivo:', e.message));
}

const date = t => t?.toDate ? t.toDate().toLocaleString('es-MX') : '';

function pickBox(totalPieces) {
  if (!boxes.length) return null;
  return boxes.find(b => Number(b.maxPieces) >= totalPieces) || boxes[boxes.length - 1];
}

function suspicious(o) {
  const list = o.items.map(i => ({ ...i, p: products.find(x => x.id === i.id) }));
  if (list.some(i => !i.p)) return true;
  // Total con mayoreo según cómo se agrupen las piezas: por sticker (pedidos anteriores) o por tienda
  const own = p => Number(p.wholesalePrice) || 0;
  const general = p => !p.sellerId && !p.noWholesale && settings.wholesaleGeneral > 0 ? Math.min(settings.wholesaleGeneral, p.price) : own(p);
  const sumBy = (key, unit = own) => {
    const count = {};
    list.forEach(i => { if (unit(i.p) > 0) count[key(i)] = (count[key(i)] || 0) + i.qty; });
    return list.reduce((n, i) => n + (unit(i.p) > 0 && count[key(i)] >= settings.wholesaleMin ? unit(i.p) : i.p.price) * i.qty, 0);
  };
  const ok = sum => !(!o.shipping && sum < settings.freeShippingMin) && Math.abs(sum - Number(o.coupon?.discount || 0) + o.shipping - o.total) <= 0.01;
  return !ok(sumBy(i => i.p.sellerId || '', general)) && !ok(sumBy(i => i.p.sellerId || '')) && !ok(sumBy(i => i.id));
}

const GROUPS = [
  ['pendiente', 'Por cobrar', '<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2"/></svg>'], ['en preparación', 'Por enviar', '<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.5L12 12.5l8.7-5M12 12.5V21"/></svg>'], ['enviado', 'En camino', '<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h11v10H2zM13 10h4l3 3v3h-7"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/></svg>'], ['terminados', 'Terminados', '<svg class="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/></svg>']
];
const inGroup = (o, key) => key === 'terminados' ? ['entregado', 'cancelado'].includes(o.status) : o.status === key;
let search = '';
const GROUP_INFO = { 'pendiente': ['Pedidos por cobrar', '#d97706'], 'en preparación': ['Pedidos por enviar', '#1d4ed8'], 'enviado': ['Pedidos en camino', '#6d28d9'], 'terminados': ['Pedidos terminados', '#0f766e'] };
const OPEN_CARDS = new Set(); // pedidos con el detalle abierto
let sortDir = 'new';
const CHIPS = {
  'pendiente': ['Por cobrar', 'wait'], 'en preparación': ['Por enviar', 'go'], 'enviado': ['En camino', 'go'],
  'entregado': ['Entregado', 'ok'], 'cancelado': ['Cancelado', 'bad']
};
let filter = null;
const tracking = {}; // último movimiento reportado por la paquetería

// "quedan N" del color (o del sticker) que pidió el cliente
function leftText(i) {
  const p = products.find(x => x.id === i.id);
  if (!p) return '';
  const color = itemColor(i, p);
  const n = color && p.colorStock ? Number(p.colorStock[color]) || 0 : typeof p.stock === 'number' ? p.stock : null;
  return n === null ? '' : ` <small class="${n <= 3 ? 'warn' : 'muted'}">(quedan ${n}${color && p.colorStock ? ' en ' + esc(color) : ''})</small>`;
}
function orderCard(o, isOpen) {
  // En el local: 0 pedido realizado, 1 en preparación, 2 listo para recoger, 3 entregado
  const ps = o.status === 'entregado' ? 3 : o.status !== 'en preparación' ? 0 : o.ready ? 2 : 1;
  const [text, tone] = o.pickup && ps < 3 && o.status !== 'cancelado' ? [['Pedido nuevo', 'wait'], ['En preparación', 'go'], ['Listo para recoger', 'go']][ps] : CHIPS[o.status] || [o.status, ''];
  const trail = o.pickup && o.status !== 'cancelado' ? `<ol class="pks">${['Pedido realizado', 'En preparación', 'Listo para recoger', 'Entregado'].map((t, i) => `<li class="${i < ps || ps === 3 ? 'done' : i === ps ? 'now' : ''}">${t}</li>`).join('')}</ol>` : '';
  const rest = o.total - o.paid;
  const btn = (attr, label, cls = '') => `<button type="button" class="${cls}" data-${attr}="${o.id}">${label}</button>`;
  const label = cls => o.labelUrl
    ? `<a class="btn ${cls}" href="${esc(o.labelUrl)}" target="_blank" rel="noopener">Descargar etiqueta</a>`
    : o.shipmentId ? btn('fetch-label', 'Descargar etiqueta', cls)
    : btn('ship', 'Generar y comprar guía', cls);

  // Cada pedido dice qué hacer y muestra solo los botones de ese paso
  let step = '', main = [], extra = [btn('wa', 'WhatsApp al cliente', 'alt'), btn('mail', 'Enviar mensaje', 'alt')];
  if (o.pickup && o.items.some(i => i.sellerId) && !['entregado', 'cancelado'].includes(o.status)) {
    step = 'Recoge en la tienda del vendedor: él avisa cada paso y entrega con el código del cliente desde su panel. Aquí se actualiza solo.';
  } else if (o.pickup && ps === 0 && o.status === 'pendiente') {
    step = 'Pedido nuevo para recoger. Al empezar a prepararlo se le avisa al cliente.';
    main = [btn('prepare', 'Empezar a preparar'), btn('pay', 'Anotar pago parcial', 'alt')];
  } else if (o.pickup && ps === 1) {
    step = 'Cuando esté empacado, márcalo como listo: se le avisa al cliente con su código.';
    main = [btn('ready', 'Ya está listo para recoger')];
  } else if (o.pickup && ps === 2) {
    step = `Cuando el cliente llegue, pídele su código del pedido, escríbelo y cóbrale en efectivo.<input data-code="${o.id}" placeholder="Código del cliente (REF…)" autocomplete="off" autocapitalize="characters" maxlength="14" style="display:block;width:100%;margin-top:8px;text-transform:uppercase">`;
    main = [btn('cashdone', 'Verificar código y entregar')];
  } else if (o.status === 'pendiente') {
    step = o.paid > 0 ? `Ya dio ${money(o.paid)}. Si aceptas ese anticipo, pásalo a envío.` : 'Mira el comprobante, revisa tu banco y anota cuánto llegó.';
    main = [btn('receipt', '1. Ver comprobante', 'alt'), btn('pay', '2. Anotar pago')];
    if (o.paid > 0) main.push(btn('advance', 'Aceptar anticipo y preparar'));
  } else if (o.status === 'en preparación') {
    step = 'Empaca los stickers y genera la guía.';
    main = [label('')];
    extra.unshift(btn('receipt', 'Ver comprobante', 'alt'));
  } else if (o.status === 'enviado') {
    step = 'Nada que hacer: cambia a entregado solo.';
    extra.unshift(label('alt'));
  } else if (o.shipmentId) {
    extra.unshift(label('alt'));
  }
  if (rest > 0.01 && !['pendiente', 'cancelado'].includes(o.status)) main.push(btn('pay', `Anotar resto (${money(rest)})`, 'alt'));
  else if (o.status !== 'pendiente') extra.push(btn('pay', 'Anotar pago o reembolso', 'alt'));
  if (['entregado', 'cancelado'].includes(o.status)) extra.push(btn('remove', 'Eliminar pedido', 'danger'));
  else extra.push(btn('cancel', 'Cancelar pedido', 'danger'), btn('remove', 'Eliminar pedido', 'danger'));

  const stars = ratings[o.id];
  const pieces = o.items.reduce((n, i) => n + Number(i.qty) * (i.pieces || 1), 0);
  const pic = o.items.map(i => products.find(x => x.id === i.id)?.image).find(im => String(im).startsWith('data:image/'));
  const tag = o.status === 'cancelado' ? '' : o.plan === 'anticipo' ? 'Anticipo' : rest <= 0.01 ? 'Pagado' : '';
  const open = OPEN_CARDS.has(o.id);
  return `<article class="card ocard${open ? ' open' : ''}" data-order="${o.id}">
    <div class="ohead" data-toggle="${o.id}" role="button" tabindex="0" aria-expanded="${open}">
      <div class="top">
        <div><div class="name">${esc(o.name)}</div><div class="muted">${esc(o.folio)} · ${o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : ''}</div></div>
        <span class="chip ${tone}">${esc(text)}</span>
      </div>
      <div class="osum">
        ${pic ? `<img class="othumb" src="${esc(pic)}" alt="">` : '<span class="othumb ph"></span>'}
        <div><div class="otxt"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.5L12 12.5l8.7-5M12 12.5V21"/></svg> ${pieces} sticker${pieces === 1 ? '' : 's'} · ${money(o.total)}</div>${tag ? `<span class="otag">${tag}</span>` : ''}</div>
        <svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </div>
    </div>
    <div class="obody">
    <p>${o.items.map(i => `${Number(i.qty)} × ${esc(i.name)}${['pendiente', 'en preparación'].includes(o.status) ? leftText(i) : ''}`).join('<br>')}</p>
    <div class="money"><span>Total ${money(o.total)}</span>${rest > 0.01 ? `<span>Resta ${money(rest)}</span>` : '<span class="paid">Pagado ✓</span>'}</div>
    ${o.coupon ? `<p class="muted">Cupón <strong>${esc(o.coupon.code)}</strong> · −${Number(o.coupon.percent)}% (${money(o.coupon.discount)})</p>` : ''}
    ${o.status === 'pendiente' && !o.pickup ? `<p class="muted">Concepto: <strong>${reference(o.id)}</strong> · Debe transferir ${money(o.due)}</p>` : ''}
    ${tracking[o.id]?.text ? `<p class="muted">${esc(tracking[o.id].text)}</p>` : ''}
    ${suspicious(o) ? '<p class="warn">El total no coincide con tus precios actuales. Revisa antes de aceptar.</p>' : ''}
    ${stars ? `<p>${'★'.repeat(Number(stars.stars))} ${esc(stars.comment)}</p>` : ''}
    ${o.refundRequested && o.status !== 'cancelado' ? `<p class="warn">El cliente pide reembolso${o.refundReason ? ': “' + esc(o.refundReason) + '”' : '.'} Revisa la guía antes de decidir.</p><div class="actions two">${btn('refund', 'Anotar reembolso', 'danger')}${btn('norefund', 'Rechazar', 'alt')}</div>` : ''}
    ${o.cancelRequested && !['entregado', 'cancelado'].includes(o.status) ? `<p class="warn">El cliente pide cancelar.</p><div class="actions two">${btn('cancel', 'Sí, cancelar', 'danger')}${btn('keep', 'No cancelar', 'alt')}</div>` : ''}
    ${trail}${step ? `<p class="next">${step}</p>` : ''}
    <div class="actions">${main.join('')}</div>
    <details ${isOpen ? 'open' : ''}>
      <summary>Más opciones y datos</summary>
      <p>Tel. ${esc(o.phone)}</p>
      ${o.email ? `<p>Correo: ${esc(o.email)}</p>` : ''}
      <p>Dirección: ${esc(o.address)}</p>
      <p>${o.items.map(i => `${Number(i.qty)} × ${esc(i.name)} (${money(i.price)})`).join('<br>')}</p>
      <p>${o.pickup ? '💵 Pago en efectivo · recoge en el local' : `Envío ${money(o.shipping)} · ${esc(o.carrier)}`}</p>
      <p>Pagado ${money(o.paid)} · ${o.plan === 'anticipo' ? 'eligió anticipo de ' : 'eligió pagar '}${money(o.due)}</p>
      ${o.trackingNumber ? `<p>Guía: ${esc(o.trackingNumber)}${o.trackingUrl ? ` · <a class="inline" href="${esc(o.trackingUrl)}" target="_blank" rel="noopener">Rastrear</a>` : ''}</p>` : ''}
      <label>Cambiar estatus a mano</label>
      <select data-status="${o.id}">${['pendiente', 'en preparación', 'enviado', 'entregado', 'cancelado'].map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <div class="actions">${extra.join('')}</div>
    </details>
    </div>
  </article>`;
}

const TINT = { 'pendiente': '#fff6df', 'en preparación': '#eef4ff', 'enviado': '#f4efff', 'terminados': '#ecfdf3' };
const TILE = {
  'pendiente': n => `<strong>${n} <small>pedido${n === 1 ? '' : 's'}</small></strong><span class="sub">${n ? `<em class="pill"><i></i>${n} pendiente${n === 1 ? '' : 's'} de cobro</em>` : 'Todo cobrado'}</span>`,
  'en preparación': n => `<strong>${n}</strong><span class="sub">Listo</span>`,
  'enviado': n => `<strong>${n}</strong><span class="sub">En ruta</span>`,
  'terminados': n => `<strong>${n}</strong><span class="sub">Entregados</span>`
};
function renderOrders() {
  const count = key => orders.filter(o => inGroup(o, key)).length;
  filter ||= GROUPS.map(g => g[0]).find(count) || 'pendiente';
  $('filters').innerHTML = GROUPS.map(([key, name, icon]) =>
    `<button type="button" class="${key === filter ? 'on' : ''}" data-filter="${key}" style="--c:${GROUP_INFO[key][1]};--t:${TINT[key]}"><span class="lab">${icon}${name}</span>${TILE[key](count(key))}</button>`).join('');
  const waiting = count('pendiente') + count('en preparación');
  $('orderBadge').textContent = waiting || '';
  $('clearCancelled').hidden = filter !== 'terminados' || !orders.some(o => o.status === 'cancelado');

  // conservar los detalles abiertos y el comprobante visible al actualizar solo
  const opened = new Set([...document.querySelectorAll('#orderList details[open]')].map(d => d.closest('.card').dataset.order));
  const images = [...document.querySelectorAll('#orderList .receipt')].map(img => [img.closest('.card').dataset.order, img]);
  const found = o => `${o.name} ${o.folio} ${o.phone}`.toLowerCase().includes(search);
  // al buscar se revisan todos los pedidos
  const shown = orders.filter(o => search ? found(o) : inGroup(o, filter));
  if (sortDir === 'old') shown.reverse();
  $('listTitle').textContent = search ? 'Resultados' : GROUP_INFO[filter][0];
  $('listCount').textContent = shown.length;
  $('listCount').style.setProperty('--c', GROUP_INFO[filter][1]);
  $('orderList').innerHTML = shown.map(o => orderCard(o, opened.has(o.id))).join('') || '<p class="empty">No hay pedidos aquí.</p>';
  for (const [id, img] of images) document.querySelector(`#orderList [data-order="${id}"]`)?.appendChild(img);
}
$('sortOrders').onchange = e => { sortDir = e.target.value; renderOrders(); };
const toggleCard = el => {
  const card = el.closest('.card'), id = card.dataset.order;
  const open = !card.classList.contains('open');
  card.classList.toggle('open', open);
  el.setAttribute('aria-expanded', open);
  open ? OPEN_CARDS.add(id) : OPEN_CARDS.delete(id);
};
document.addEventListener('click', e => { const h = e.target.closest('[data-toggle]'); if (h) toggleCard(h); });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-toggle]')) { e.preventDefault(); toggleCard(e.target); } });
$('searchAll').onclick = () => { $('tools').hidden = !$('tools').hidden; };
$('helpBtn').onclick = () => { const h = $('help'); h.hidden = !h.hidden; if (!h.hidden) { h.open = true; scrollTo({ top: 0, behavior: 'smooth' }); } };
const setOnline = () => { $('online').textContent = navigator.onLine ? 'En línea' : 'Sin conexión'; $('online').classList.toggle('off', !navigator.onLine); };
addEventListener('online', setOnline); addEventListener('offline', setOnline); setOnline();

// ---------- Avisos automáticos por correo ----------
async function autoMail(orderId) {
  try {
    const res = await fetch('/api/email/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
      body: JSON.stringify({ orderId })
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
  } catch (err) {
    console.warn('Aviso por correo:', err);
    $('msg').textContent = 'El cambio se guardó, pero no se pudo enviar el correo automático.';
  }
}

// ---------- Automatización: revisa las guías y marca los pedidos entregados ----------
const EVERY = 5 * 60 * 1000;
let syncing = false;

async function markDelivered(o) {
  const changed = await runTransaction(db, async tx => {
    const ref = doc(db, 'orders', o.id);
    const current = (await tx.get(ref)).data();
    if (current?.status !== 'enviado') return false; // no pisar un cambio hecho a mano
    tx.update(ref, { status: 'entregado' });
    tx.set(doc(db, 'settings', 'estado_' + o.id), { status: 'entregado', folio: current.folio, deliveredAt: serverTimestamp() }, { merge: true });
    return true;
  });
  if (changed) { o.status = 'entregado'; await autoMail(o.id); }
}

// Si la guía todavía no tenía número al comprarla, se pide de nuevo (no vuelve a cobrar)
async function recoverTracking(o) {
  const res = await fetch('/api/skydropx/ship', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify({ shipmentId: o.shipmentId })
  });
  const data = await res.json();
  if (!res.ok || !data.trackingNumber) return;
  const found = { trackingNumber: data.trackingNumber, trackingUrl: data.trackingUrl || o.trackingUrl || '' };
  await updateDoc(doc(db, 'orders', o.id), found);
  await setDoc(doc(db, 'settings', 'estado_' + o.id), { ...found, carrier: o.carrier || '' }, { merge: true });
  Object.assign(o, found);
  await autoMail(o.id);
}

async function syncShipments(force = false) {
  if (syncing || !auth.currentUser) return;
  syncing = true;
  let failed = 0, checked = 0;
  try {
    for (const o of orders.filter(x => x.status === 'enviado' && (x.trackingNumber || x.shipmentId))) {
      if (!force && Date.now() - (tracking[o.id]?.at || 0) < EVERY) continue;
      tracking[o.id] = { ...tracking[o.id], at: Date.now() };
      checked++;
      try {
        if (!o.trackingNumber) await recoverTracking(o);
        if (!o.trackingNumber) continue;
        const res = await fetch(`/api/skydropx/track?tracking_number=${encodeURIComponent(o.trackingNumber)}&carrier=${encodeURIComponent(o.carrier || 'Paquetería')}`);
        if (!res.ok) throw new Error('Rastreo ' + res.status);
        const data = await res.json();
        tracking[o.id].text = [data.status_label, data.last_event].filter(Boolean).join(' · ');
        if (Number(data.step) === 5) await markDelivered(o);
      } catch (err) { failed++; console.warn('Rastreo', o.folio, err); }
    }
    if (checked) {
      renderOrders();
      $('syncInfo').textContent = `Envíos revisados a las ${new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`
        + (failed ? ` · ${failed} sin respuesta` : '');
    } else if (force) {
      $('syncInfo').textContent = 'No hay envíos en camino por revisar.';
    }
  } finally { syncing = false; }
}
setInterval(() => { if (!document.hidden) syncShipments(); }, EVERY);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncShipments(); });
$('syncNow').onclick = () => syncShipments(true).catch(fail);

// Paquetes: los propios, o los de un vendedor cuando se edita el suyo
function editPack(pack) {
  openPack({ stickers: products.filter(p => !p.pack && !p.pending && (p.sellerId || '') === (pack?.sellerId || '')), pack, save: async ({ id, parts, ...x }) => {
    const old = products.find(p => p.id === id), ref = old ? doc(db, 'products', old.id) : doc(collection(db, 'products'));
    await setDoc(ref, { name: x.name, price: x.price, details: x.details, image: x.image, available: x.available, pieces: x.pieces, ...(x.choose && { choose: x.choose }), pack: parts, category: 'Paquetes', wholesalePrice: 0, noWholesale: true, stock: null, colorStock: null, colors: [],
      seller: old?.seller || '', ...(old?.sellerId && { sellerId: old.sellerId }), ...(old?.pending && { pending: true }) });
    if (!old) announce(ref.id);
    await load();
  } });
}
$('newPack').onclick = () => editPack();

function render() {
  $('productList').innerHTML = withPacks(products).map(p => `<div class="card"><div class="product">
    ${String(p.image).startsWith('data:image/') ? `<img class="thumb" src="${esc(p.image)}" alt="">` : ''}
    <div><strong>${esc(p.name)}</strong><br>${money(p.price)} · ${!p.available ? 'Oculto' : p.stock === 0 ? 'Agotado' : 'Disponible'}</div></div>
    ${p.pack ? `<p class="muted">${esc(p.details)}</p>` : p.colorStock && (p.colors || []).length ? `<div class="cstock">${p.colors.map(n => `<label class="${Number(p.colorStock[n]) > 0 ? '' : 'out'}">${dot(colorHex(n))} ${esc(n)}<input type="number" inputmode="numeric" min="0" step="1" data-cstock="${p.id}" data-color="${esc(n)}" value="${Number(p.colorStock[n]) || 0}" aria-label="Piezas ${esc(n)}"></label>`).join('')}</div>
      <div class="stockrow"><small>Total: <strong>${p.stock}</strong> piezas</small></div>`
    : `<div class="stockrow"><label for="st_${p.id}">Stock</label><input id="st_${p.id}" type="number" inputmode="numeric" min="0" step="1" placeholder="∞" data-stock="${p.id}" value="${typeof p.stock === 'number' ? p.stock : ''}">
      <small class="${typeof p.stock === 'number' && p.stock <= 3 ? 'low' : ''}">${typeof p.stock !== 'number' ? 'sin límite' : p.stock === 0 ? 'agotado' : p.stock <= 3 ? 'quedan pocos' : 'piezas'}</small></div>`}
    ${p.pending ? `<p class="notice" style="margin:8px 0">Pendiente de aprobar · vendedor: ${esc(p.seller || '')}${p.aiNote ? `<br><small>Motivo: ${esc(p.aiNote)}</small>` : ''}</p><button type="button" class="alt" style="width:100%;margin-bottom:8px" data-recheck="${p.id}">Revisar con IA</button><button type="button" class="btn" style="width:100%;margin-bottom:8px" data-approve="${p.id}">Aprobar y publicar</button>` : ''}
    <div class="actions two"><button class="alt" data-edit="${p.id}">Editar</button><button class="danger" data-del="${p.id}">Eliminar</button></div></div>`).join('') || '<p class="empty">Sin stickers todavía.</p>';

  renderOrders();

  const month = new Date().toISOString().slice(0, 7);
  const paidMonth = moves.filter(m => m.date?.toDate?.().toISOString().startsWith(month)).reduce((n, m) => n + m.amount, 0);
  const open = orders.filter(o => o.status !== 'cancelado');
  $('stats').innerHTML = `<div class="card">Balance del mes<strong>${money(paidMonth)}</strong></div>
    <div class="card">Por cobrar<strong>${money(open.reduce((n, o) => n + Math.max(0, o.total - o.paid), 0))}</strong></div>
    <div class="card">Pedidos sin pago<strong>${open.filter(o => !o.paid).length}</strong></div>`;
  $('moveList').innerHTML = moves.map(m => `<div class="card">${date(m.date)}<br><strong>${money(m.amount)}</strong> · ${m.concept ? esc(m.concept) : 'pedido ' + esc(m.folio)}<div class="actions"><button type="button" class="danger" data-del-move="${m.id}">Borrar</button></div></div>`).join('') || '<p class="empty">Sin movimientos.</p>';

  if ($('boxList')) {
    $('boxList').innerHTML = boxes.map(b => `<div class="card">
      <strong>${esc(b.name)}</strong> · Hasta ${Number(b.maxPieces)} stickers<br>
      ${Number(b.length)} × ${Number(b.width)} × ${Number(b.height)} cm · ${Number(b.weight)} kg
      <div class="actions"><button class="danger" data-del-box="${b.id}">Eliminar</button></div>
    </div>`).join('') || '<p>Sin paquetes registrados. Agrega al menos uno para generar guías.</p>';
  }

  for (const k of ['beneficiary', 'bank', 'clabe', 'depositPercent', 'wholesaleMin', 'wholesaleGeneral', 'freeShippingMin']) {
    $('payForm').elements[k].value = settings[k];
  }
}

async function compress(file) {
  const img = await createImageBitmap(file);
  for (let size = 720; size >= 200; size -= 130) {
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/webp', 0.78);
    if (data.length < 160000) return data;
  }
  throw new Error('La imagen es demasiado pesada');
}

// Aviso a los seguidores de la tienda (no detiene el guardado si falla)
const announce = async id => {
  try { await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` }, body: JSON.stringify({ announce: id }) }); } catch (e) { console.warn('Seguidores:', e); }
};
// Categorías con IA: avanza por tandas hasta terminar
let sorting = false;
async function aiCategories(show) {
  if (sorting) return;
  sorting = true; $('aiCats').disabled = true;
  const say = t => { if (show) $('aiCatsOut').textContent = t; };
  try {
    say('La IA está revisando los stickers…');
    let total = 0, r;
    do { r = await ai({ mode: 'categorize' }); total += r.done; if (r.left) say(`Listos ${total}, faltan ${r.left}…`); } while (r.done && r.left);
    say(r.left ? `Se ordenaron ${total}. Quedaron ${r.left} sin categoría${r.error ? `: ${r.error}` : '.'}` : total ? `Listo: ${total} sticker${total === 1 ? '' : 's'} con categoría.` : 'Todos ya tienen categoría.');
  } catch (err) { say(err.message); }
  sorting = false; $('aiCats').disabled = false;
}
$('aiCats').onclick = () => aiCategories(true);
$('productForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements;
  const button = e.target.querySelector('button');
  button.disabled = true;
  $('msg').textContent = '';
  try {
    await ensureColors(selectedColors());
    // si anotó piezas por color, el stock total es la suma
    const ins = [...$('colorStockList').querySelectorAll('input')];
    const perColor = ins.some(i => i.value !== '');
    const cs = {};
    if (perColor) selectedColors().forEach(n => { cs[n] = Math.max(0, Math.floor(Number(ins.find(i => i.dataset.cs === n)?.value) || 0)); });
    const old = products.find(p => p.id === f.id.value);
    const ref = old ? doc(db, 'products', old.id) : doc(collection(db, 'products'));
    await setDoc(ref, {
      name: f.name.value.trim(), seller: (f.seller?.value || '').trim().slice(0, 60), details: f.details.value.trim(), price: Number(f.price.value),
      wholesalePrice: Number(f.wholesalePrice.value) || 0, noWholesale: !f.inWholesale.checked, available: f.available.checked,
      stock: perColor ? Object.values(cs).reduce((n, v) => n + v, 0) : f.stock.value === '' ? null : Math.max(0, Math.floor(Number(f.stock.value) || 0)),
      colorStock: perColor ? cs : null,
      category: f.category.value.trim(),
      colors: selectedColors(),
      ...(old?.sellerId && { sellerId: old.sellerId }), ...(old?.pending && { pending: true }),
      // tallas y sección las pone el panel de vendedor: editar aquí no debe borrarlas
      ...(old?.department && { department: old.department }), ...(old?.sizes && { sizes: old.sizes }), ...(old?.sizeStock && { sizeStock: old.sizeStock }), ...(old?.createdAt && { createdAt: old.createdAt }),
      image: f.file.files[0] ? await compress(f.file.files[0]) : old?.image || ''
    });
    if (!old) announce(ref.id);
    if (!f.category.value.trim()) aiCategories(false);
    e.target.reset();
    f.id.value = '';
    await load();
  } catch (err) { fail(err); }
  button.disabled = false;
};
$('productForm').onreset = e => { e.target.elements.id.value = ''; setTimeout(() => { renderColors([]); renderColorStock({}); }, 0); };

$('colorsAll').onclick = () => { $('colorChecks').querySelectorAll('input').forEach(i => { i.checked = true; }); renderColorStock(); };
$('colorsNone').onclick = () => { $('colorChecks').querySelectorAll('input').forEach(i => { i.checked = false; }); renderColorStock(); };
$('newColorBtn').onclick = async () => {
  const name = $('newColorName').value.trim();
  if (!name) return $('newColorName').focus();
  if (allColors().some(c => c.name.toLowerCase() === name.toLowerCase())) return alert('Ese color ya existe.');
  const keep = selectedColors();
  try {
    colors = [...colors, { name, hex: $('newColorHex').value }];
    await setDoc(doc(db, 'settings', 'colors'), { list: colors });
    $('newColorName').value = '';
    renderColors([...keep, name]);
  } catch (err) { fail(err); }
};

if ($('boxForm')) {
  $('boxForm').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    $('msg').textContent = '';
    try {
      await setDoc(doc(collection(db, 'boxes')), {
        name: f.name.value.trim(),
        maxPieces: Number(f.maxPieces.value),
        weight: Number(f.weight.value),
        length: Number(f.length.value),
        width: Number(f.width.value),
        height: Number(f.height.value)
      });
      e.target.reset();
      await load();
    } catch (err) { fail(err); }
    btn.disabled = false;
  };
}

$('payForm').onsubmit = async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  for (const k of ['depositPercent', 'wholesaleMin', 'wholesaleGeneral', 'freeShippingMin']) d[k] = Number(d[k]);
  if (!confirm(`¿Guardar CLABE ${d.clabe} a nombre de ${d.beneficiary}?`)) return;
  try { await setDoc(doc(db, 'settings', 'store'), d); await load(); alert('Guardado'); } catch (err) { fail(err); }
};

// Color de un renglón del pedido (los pedidos nuevos lo guardan; en los viejos sale del nombre "Sticker · Azul")
const itemColor = (i, p) => i.color || (p?.colors || []).find(c => String(i.name).endsWith(' · ' + c)) || '';
// Stock: se aparta al crear el pedido (en el servidor) y se devuelve si se cancela; los pedidos viejos lo descuentan al aceptarse
async function applyStock(o, status) {
  const hold = status !== 'cancelado'; // el stock se aparta desde que se crea el pedido
  if (hold === !!o.stockDeducted || (!hold && status !== 'cancelado')) return;
  const sign = hold ? -1 : 1;
  // un paquete mueve el stock de cada sticker que incluye
  for (const i of (o.items || []).flatMap(x => x.parts ? x.parts.map(y => ({ ...y, qty: y.qty * x.qty })) : [x])) {
    if (!i.id) continue;
    const ref = doc(db, 'products', i.id);
    await runTransaction(db, async tx => {
      const s = await tx.get(ref);
      if (!s.exists()) return;
      const data = s.data(), upd = {}, n = sign * Number(i.qty || 0);
      if (typeof data.stock === 'number') upd.stock = Math.max(0, data.stock + n);
      const color = itemColor(i, data);
      if (color && data.colorStock && color in data.colorStock) upd.colorStock = { ...data.colorStock, [color]: Math.max(0, (Number(data.colorStock[color]) || 0) + n) };
      if (i.size && data.sizeStock && i.size in data.sizeStock) upd.sizeStock = { ...data.sizeStock, [i.size]: Math.max(0, (Number(data.sizeStock[i.size]) || 0) + n) };
      if (Object.keys(upd).length) tx.update(ref, upd);
    });
  }
  if (!hold && o.coupon?.code) {
    // al cancelar, el cupón vuelve a quedar disponible
    const cref = doc(db, 'coupons', o.coupon.code);
    await runTransaction(db, async tx => {
      const c = await tx.get(cref);
      if (c.exists()) tx.update(cref, { uses: Math.max(0, Number(c.data().uses || 0) - 1) });
    }).catch(console.error);
  }
  o.stockDeducted = hold;
  await updateDoc(doc(db, 'orders', o.id), { stockDeducted: hold });
}

async function setStatus(o, status, ready = false) {
  await updateDoc(doc(db, 'orders', o.id), { status, ...(o.pickup && { ready }) });
  await applyStock(o, status).catch(console.error);
  const done = !['pendiente', 'cancelado'].includes(status);
  await setDoc(doc(db, 'settings', 'estado_' + o.id), { status, ...(o.pickup && { ready }), ...(done && { folio: o.folio }) }, { merge: true });
  await autoMail(o.id);
}

// Ventana para anotar cualquier cantidad: 50 %, todo o lo que haya llegado
let payOrder = null;
function registerPayment(o) {
  payOrder = o;
  const f = $('payDialogForm').elements;
  const rest = Math.max(0, Math.round((o.total - o.paid) * 100) / 100);
  $('payInfo').textContent = `${o.name} · Total ${money(o.total)} · Ya pagado ${money(o.paid)}`;
  $('payHalf').dataset.amount = Math.round(o.total * 50) / 100;
  $('payHalf').textContent = `50 %: ${money(o.total / 2)}`;
  $('payRest').dataset.amount = rest;
  $('payRest').textContent = `Todo: ${money(rest)}`;
  f.amount.value = '';
  f.ready.checked = o.status === 'pendiente';
  $('payReady').hidden = o.status !== 'pendiente';
  $('payDialog').showModal();
}
$('payCancel').onclick = () => $('payDialog').close();
$('payHalf').onclick = $('payRest').onclick = e => { $('payDialogForm').elements.amount.value = e.target.dataset.amount; };
$('payDialogForm').onsubmit = async e => {
  e.preventDefault();
  const o = payOrder, f = e.target.elements;
  const amount = Math.round(Number(f.amount.value.replace(/[$\s]/g, '').replace(',', '.')) * 100) / 100;
  if (!Number.isFinite(amount) || amount === 0) return alert('Escribe una cantidad, por ejemplo 125 o 125.50');
  const button = e.target.querySelector('[type=submit]');
  if (amount > 0 && o.paid + amount > o.total + 0.5 && !confirm(`Con esto quedaría pagado ${money(o.paid + amount)} y el total es ${money(o.total)}. ¿Anotarlo igual?`)) return;
  button.disabled = true;
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'orders', o.id);
      const current = (await tx.get(ref)).data();
      tx.update(ref, { paid: Math.round((current.paid + amount) * 100) / 100 });
      tx.set(doc(collection(db, 'movements')), { orderId: o.id, folio: o.folio, amount, date: serverTimestamp() });
    });
    $('payDialog').close();
    if (o.status === 'pendiente' && amount > 0 && f.ready.checked) await setStatus(o, 'en preparación');
    await load();
  } catch (err) { $('payDialog').close(); fail(err); }
  finally { button.disabled = false; }
};

async function removeOrders(list) {
  for (const o of list) {
    // que el cliente no lo siga viendo como pendiente
    if (o.status !== 'entregado') await setDoc(doc(db, 'settings', 'estado_' + o.id), { status: 'cancelado' }, { merge: true });
    if (o.status !== 'entregado' && o.status !== 'cancelado') await applyStock(o, 'cancelado').catch(console.error); // devuelve lo apartado
    await deleteDoc(doc(db, 'receipts', o.id));
    await deleteDoc(doc(db, 'orders', o.id));
  }
  await load();
}

$('search').oninput = e => { search = e.target.value.trim().toLowerCase(); renderOrders(); };
$('clearCancelled').onclick = () => {
  const list = orders.filter(o => o.status === 'cancelado');
  if (confirm(`¿Eliminar ${list.length} pedidos cancelados? No se puede deshacer.`)) removeOrders(list).catch(fail);
};

async function buyLabel(o, btn) {
  const totalPieces = (o.items || []).reduce((sum, i) => sum + Number(i.qty || 0) * (i.pieces || 1), 0) || 1;
  const box = pickBox(totalPieces);
  if (!box) {
    alert('Primero registra al menos un paquete en la pestaña "Paquetes".');
    return;
  }

  const cpMatch = String(o.zip || o.cp || o.address || '').match(/\b(\d{5})\b/);
  let destZip = cpMatch ? cpMatch[1] : '';

  if (!destZip) {
    const inputCp = prompt(
      `El pedido ${o.folio} no tiene código postal en su dirección:\n"${o.address}"\n\nEscribe el código postal de 5 dígitos del cliente:`
    );
    if (!inputCp) return;
    destZip = inputCp.trim();
    if (!/^\d{5}$/.test(destZip)) {
      alert('El código postal debe tener exactamente 5 números (ej. 86440).');
      return;
    }
  }

  const ok = confirm(
    `¿Generar y comprar guía para el pedido ${o.folio} (${o.name})?\n` +
    `Destino CP: ${destZip}\n` +
    `Paquete: ${box.name} (${box.length}x${box.width}x${box.height} cm · ${box.weight} kg)\n` +
    `Paquetería solicitada: ${o.carrier || 'Más económica'}\n\n` +
    `El costo de la guía se descontará de tu saldo de Skydropx.`
  );
  if (!ok) return;

  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Comprando guía...';
  $('msg').textContent = '';

  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch('/api/skydropx/ship', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ order: { ...o, zip: destZip }, box })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo comprar la guía');

    const newCarrier = data.carrier || o.carrier || '';
    const cost = Number(data.cost || 0);

    await applyStock(o, 'enviado').catch(console.error);
    await updateDoc(doc(db, 'orders', o.id), {
      status: 'enviado',
      zip: destZip,
      shipmentId: data.shipmentId || '',
      trackingNumber: data.trackingNumber || '',
      labelUrl: data.labelUrl || '',
      trackingUrl: data.trackingUrl || '',
      carrier: newCarrier,
      shippingCost: cost,
      shippedAt: serverTimestamp()
    });

    await setDoc(doc(db, 'settings', 'estado_' + o.id), {
      status: 'enviado',
      folio: o.folio,
      trackingNumber: data.trackingNumber || '',
      trackingUrl: data.trackingUrl || '',
      carrier: newCarrier
    }, { merge: true });

    if (cost > 0) {
      await setDoc(doc(collection(db, 'movements')), {
        orderId: o.id,
        folio: o.folio,
        concept: `Guía ${newCarrier} · pedido ${o.folio}`,
        amount: -Math.abs(cost),
        date: serverTimestamp()
      });
    }

    await autoMail(o.id);
    await load();
    if (data.labelUrl) {
      window.open(data.labelUrl, '_blank', 'noopener');
    } else if (data.shipmentId) {
      alert('La guía ya se compró. Toca "Descargar etiqueta PDF" en unos segundos si aún está generando el archivo.');
    }
  } catch (err) {
    fail(err);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function fetchLabel(o, btn) {
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Buscando PDF...';
  $('msg').textContent = '';

  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch('/api/skydropx/ship', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ shipmentId: o.shipmentId })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo obtener la etiqueta');

    if (!data.labelUrl) {
      alert('La paquetería aún está procesando el PDF. Espera unos segundos y vuelve a tocar "Descargar etiqueta PDF".');
      return;
    }

    await updateDoc(doc(db, 'orders', o.id), {
      trackingNumber: data.trackingNumber || o.trackingNumber || '',
      labelUrl: data.labelUrl,
      trackingUrl: data.trackingUrl || o.trackingUrl || ''
    });

    await setDoc(doc(db, 'settings', 'estado_' + o.id), {
      status: o.status === 'entregado' ? 'entregado' : 'enviado',
      trackingNumber: data.trackingNumber || o.trackingNumber || '',
      trackingUrl: data.trackingUrl || o.trackingUrl || '',
      carrier: o.carrier || ''
    }, { merge: true });

    await autoMail(o.id);
    await load();
    window.open(data.labelUrl, '_blank', 'noopener');
  } catch (err) {
    fail(err);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

// ---------- Correos al cliente: el texto cambia según el estatus y se puede editar ----------
function mailDraft(o) {
  const guide = o.trackingNumber ? `\nPaquetería: ${o.carrier || ''}\nGuía: ${o.trackingNumber}${o.trackingUrl ? `\nRastreo: ${o.trackingUrl}` : ''}` : '';
  const drafts = {
    'pendiente': ['Tu pedido está pendiente de pago', `Estamos esperando tu transferencia de ${money(o.due)} con concepto ${reference(o.id)}. Si ya la hiciste, la estamos verificando.`],
    'en preparación': ['Estamos preparando tu pedido', 'Recibimos tu pago y ya estamos preparando tus stickers.'],
    'enviado': ['Tu pedido va en camino', `Ya enviamos tus stickers.${guide}`],
    'entregado': ['Tu pedido fue entregado', 'La paquetería reporta que tu pedido ya fue entregado. ¡Que disfrutes tus stickers!'],
    'cancelado': ['Tu pedido fue cancelado', 'Tu pedido fue cancelado. Si tienes dudas, responde este correo.']
  };
  const [subject, body] = drafts[o.status] || ['Sobre tu pedido', ''];
  return { subject: `${subject} · ${o.folio}`, message: `Hola ${o.name},\n\n${body}\n\nGracias por comprar en ASTOZ.` };
}

function openMail(o) {
  const f = $('mailForm').elements;
  const draft = mailDraft(o);
  mailOrder = o.id;
  f.to.value = o.email || '';
  f.subject.value = draft.subject;
  f.message.value = draft.message;
  $('mailError').textContent = '';
  $('mailDialog').showModal();
}

// ---------- Gemini (solo asesora, nunca cambia pedidos) ----------
async function ai(body) {
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'La IA no está disponible');
  return data;
}
function aiReceiptBox(id, r) {
  if (!r) return `<button type="button" class="alt" data-ai-receipt="${esc(id)}">Revisar con IA</button>`;
  const ok = r.veredicto === 'ok';
  return `<div class="notice ${ok ? '' : 'error'}"><strong>${ok ? 'La IA no vio problemas' : 'Revísalo bien'}</strong>`
    + `<br>Monto leído: ${r.monto ? money(r.monto) : '—'} · Fecha: ${esc(r.fecha || '—')} · Clave: ${esc(r.clave_rastreo || '—')}`
    + (r.motivos?.length ? `<ul>${r.motivos.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : '')
    + `<small>Es una ayuda: confirma siempre en tu banco que el dinero llegó.</small></div>`
    + `<button type="button" class="link" data-ai-receipt="${esc(id)}">↻ Volver a revisar</button>`;
}
$('aiDraft').onclick = async e => {
  const f = $('mailForm').elements, btn = e.target;
  const intent = prompt('¿Qué quieres decirle? (déjalo vacío para una actualización amable)') ?? null;
  if (intent === null) return;
  btn.disabled = true; btn.textContent = 'Escribiendo...'; $('mailError').textContent = '';
  try { f.message.value = (await ai({ mode: 'draft', orderId: mailOrder, intent })).text; }
  catch (err) { $('mailError').textContent = err.message; }
  btn.disabled = false; btn.textContent = 'Redactar con IA';
};
$('aiSummary').onclick = async e => {
  e.target.disabled = true; $('aiSummaryOut').textContent = 'Pensando...';
  try { $('aiSummaryOut').textContent = (await ai({ mode: 'summary' })).text; }
  catch (err) { $('aiSummaryOut').textContent = err.message; }
  e.target.disabled = false;
};

// Mismo texto, pero como notificación al celular del cliente
let mailOrder = null;
$('pushSend').onclick = async () => {
  const f = $('mailForm').elements;
  $('mailError').textContent = '';
  try {
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
      body: JSON.stringify({ orderId: mailOrder, title: f.subject.value.split(' · ')[0], body: f.message.value.replace(/^Hola[^\n]*\n+/, '').slice(0, 300) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo enviar');
    $('mailError').textContent = data.sent ? 'Notificación enviada ✓' : 'Este cliente no ha activado las notificaciones.';
  } catch (err) { $('mailError').textContent = err.message; }
};
// Barra de avisos (arriba de la barra de pestañas)
const pushExtra = async () => ({ token: await auth.currentUser.getIdToken() });
const pushDismissed = () => { try { return localStorage.getItem('astozPushX') === '1'; } catch { return false; } };
function showPushBar() {
  if (pushGranted()) { pushExtra().then(syncPush).catch(() => {}); return; }
  $('pushBar').hidden = pushDismissed();
}
$('pushOn').onclick = async () => {
  const b = $('pushOn'); b.disabled = true;
  try {
    await activatePush(pushExtra);
    $('pushText').textContent = 'Avisos activados ✓'; b.hidden = true;
    setTimeout(() => { $('pushBar').hidden = true; }, 2500);
  } catch (err) {
    console.warn('Push:', err);
    b.disabled = false;
    $('pushText').textContent = err.message === 'ios' ? 'En iPhone: Compartir → Agregar a inicio y ábrela desde ahí' : err.message === 'sin permiso' ? 'Permite las notificaciones en tu navegador y vuelve a tocar' : 'No se pudo activar. Toca para reintentar';
  }
};
$('pushX').onclick = () => { $('pushBar').hidden = true; try { localStorage.setItem('astozPushX', '1'); } catch {} };

$('mailCancel').onclick = () => $('mailDialog').close();
$('mailForm').onsubmit = async e => {
  e.preventDefault();
  const button = e.target.querySelector('[type=submit]');
  button.disabled = true;
  button.textContent = 'Enviando...';
  $('mailError').textContent = '';
  try {
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
      body: JSON.stringify(Object.fromEntries(new FormData(e.target)))
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo enviar');
    $('mailDialog').close();
    alert('Correo enviado');
  } catch (err) {
    $('mailError').textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Enviar correo';
  }
};

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  try {
    if (d.tab) {
      scrollTo(0, 0);
      document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
      document.querySelectorAll('section').forEach(s => { s.hidden = s.id !== d.tab; });
      if (d.tab === 'vendors') loadVendors();
    } else if (d.filter) {
      filter = d.filter;
      renderOrders();
    } else if (d.edit) {
      $('productBox').open = true;
      const p = products.find(x => x.id === d.edit);
      if (p.pack) return editPack(p);
      const f = $('productForm').elements;
      f.id.value = p.id; f.name.value = p.name; f.details.value = p.details; f.price.value = p.price;
      f.wholesalePrice.value = p.wholesalePrice || ''; f.inWholesale.checked = !p.noWholesale; if (f.seller) f.seller.value = p.seller || ''; f.available.checked = p.available; f.stock.value = typeof p.stock === 'number' ? p.stock : ''; f.file.value = '';
      f.category.value = p.category || '';
      renderColors(p.colors || []);
      renderColorStock(p.colorStock || {});
      scrollTo(0, 0);
    } else if (d.del && confirm('¿Eliminar este sticker?')) {
      await deleteDoc(doc(db, 'products', d.del)); await load();
    } else if (d.cpcopy) {
      try { await navigator.clipboard.writeText(d.cpcopy); b.textContent = 'Copiado ✓'; } catch { prompt('Copia el código:', d.cpcopy); }
    } else if (d.cptoggle) {
      const c = coupons.find(x => x.id === d.cptoggle);
      await updateDoc(doc(db, 'coupons', d.cptoggle), { active: c.active === false }); await load();
    } else if (d.cpdel && confirm(`¿Eliminar el cupón ${d.cpdel}?`)) {
      await deleteDoc(doc(db, 'coupons', d.cpdel)); await load();
    } else if (d.cdone) {
      await updateDoc(doc(db, 'custom', d.cdone), { status: 'atendido' }); await load();
    } else if (d.cdel && confirm('¿Eliminar esta solicitud?')) {
      await deleteDoc(doc(db, 'custom', d.cdel)); await load();
    } else if (d.delcolor && confirm(`¿Quitar el color ${d.delcolor}? Los stickers que lo tenían dejarán de ofrecerlo.`)) {
      await setDoc(doc(db, 'settings', 'colors'), { list: colors.filter(c => c.name !== d.delcolor) }); await load();
    } else if (d.delBox && confirm('¿Eliminar este paquete?')) {
      await deleteDoc(doc(db, 'boxes', d.delBox)); await load();
    } else if (d.ship) {
      await buyLabel(orders.find(o => o.id === d.ship), b);
    } else if (d.fetchLabel) {
      await fetchLabel(orders.find(o => o.id === d.fetchLabel), b);
    } else if (d.receipt) {
      const snap = await getDoc(doc(db, 'receipts', d.receipt));
      const image = snap.exists() ? String(snap.data().image) : '';
      if (!image.startsWith('data:image/jpeg;base64,')) return alert('Este pedido todavía no tiene comprobante.');
      const img = new Image();
      img.src = image;
      img.className = 'receipt';
      img.alt = 'Comprobante de transferencia';
      const card = b.closest('.card');
      card.querySelector('.receipt')?.remove();
      card.appendChild(img);
      const box = document.createElement('div');
      box.className = 'ai-box';
      box.innerHTML = aiReceiptBox(d.receipt, snap.data().ai);
      card.querySelector('.ai-box')?.remove();
      card.appendChild(box);
      img.scrollIntoView({ block: 'nearest' });
    } else if (d.aiReceipt) {
      b.disabled = true; b.textContent = 'Revisando...';
      const r = (await ai({ mode: 'receipt-check', orderId: d.aiReceipt, force: true })).ai;
      b.closest('.ai-box').innerHTML = aiReceiptBox(d.aiReceipt, r);
    } else if (d.pay) {
      registerPayment(orders.find(o => o.id === d.pay));
    } else if (d.cashdone) {
      const o = orders.find(x => x.id === d.cashdone), rest = Math.max(0, Math.round((o.total - o.paid) * 100) / 100);
      const typed = String(document.querySelector(`input[data-code="${o.id}"]`)?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), want = reference(o.id);
      if (typed !== want && 'REF' + typed !== want) return alert('El código no coincide. Escribe el código que el cliente ve en su pedido (empieza con REF).');
      if (confirm(rest ? `¿Ya cobraste ${money(rest)} en efectivo a ${o.name} y le entregaste el pedido?` : `¿Ya le entregaste el pedido a ${o.name}?`)) {
        await runTransaction(db, async tx => {
          const ref = doc(db, 'orders', o.id), current = (await tx.get(ref)).data();
          const left = Math.max(0, Math.round((current.total - current.paid) * 100) / 100);
          tx.update(ref, { paid: Math.round((current.paid + left) * 100) / 100 });
          if (left > 0) tx.set(doc(collection(db, 'movements')), { orderId: o.id, folio: o.folio, amount: left, date: serverTimestamp() });
        });
        await setStatus(o, 'entregado');
        await setDoc(doc(db, 'settings', 'estado_' + o.id), { deliveredAt: serverTimestamp() }, { merge: true });
        await load();
      }
    } else if (d.prepare || d.ready) {
      await setStatus(orders.find(x => x.id === (d.prepare || d.ready)), 'en preparación', !!d.ready); await load();
    } else if (d.advance && confirm('¿Pasar a envío con este anticipo? Quedará un saldo por cobrar.')) {
      await setStatus(orders.find(o => o.id === d.advance), 'en preparación'); await load();
    } else if (d.cancel) {
      const o = orders.find(x => x.id === d.cancel);
      const notes = (o.paid > 0 ? ` Ya pagó ${money(o.paid)}: devuélvelo y anótalo como reembolso.` : '') + (o.shipmentId ? ' Tiene guía: cancélala también en Skydropx.' : '');
      if (confirm(`¿Cancelar el pedido de ${o.name}?${notes}`)) { await setStatus(o, 'cancelado'); await load(); }
    } else if (d.refund) {
      const o = orders.find(x => x.id === d.refund);
      const answer = prompt(`¿Cuánto vas a devolver a ${o.name}? (pagó ${money(o.paid)})`, String(o.paid));
      const amount = Math.round(Number(String(answer ?? '').replace(/[$\s,]/g, '')) * 100) / 100;
      if (answer === null) return;
      if (!(amount > 0 && amount <= o.paid)) return alert('Escribe una cantidad mayor a 0 y no más de lo que pagó.');
      await runTransaction(db, async tx => {
        const ref = doc(db, 'orders', o.id);
        const current = (await tx.get(ref)).data();
        tx.update(ref, { paid: Math.round((current.paid - amount) * 100) / 100, refundRequested: null, refunded: Math.round(((current.refunded || 0) + amount) * 100) / 100 });
        tx.set(doc(collection(db, 'movements')), { orderId: o.id, folio: o.folio, amount: -amount, date: serverTimestamp() });
      });
      await load();
    } else if (d.norefund) {
      await updateDoc(doc(db, 'orders', d.norefund), { refundRequested: null }); await load();
    } else if (d.keep) {
      await updateDoc(doc(db, 'orders', d.keep), { cancelRequested: null }); await load();
    } else if (d.remove) {
      const o = orders.find(x => x.id === d.remove);
      if (confirm(`¿Eliminar el pedido de ${o.name}? No se puede deshacer. El dinero anotado se conserva.`)) await removeOrders([o]);
    } else if (d.clean) {
      const money_ = d.clean === 'dinero';
      const list = money_ ? moves : orders.filter(o => d.clean === 'todos' || o.status === d.clean);
      if (!list.length) return alert('No hay nada que borrar.');
      const what = money_ ? `${list.length} movimientos de dinero` : `${list.length} pedidos`;
      const sure = ['todos', 'dinero'].includes(d.clean)
        ? (prompt(`Vas a borrar ${what}. Escribe BORRAR para confirmar.`) || '').trim().toUpperCase() === 'BORRAR'
        : confirm(`¿Borrar ${what}?`);
      if (!sure) return;
      if (money_) { for (const m of list) await deleteDoc(doc(db, 'movements', m.id)); await load(); }
      else await removeOrders(list);
      alert('Listo');
    } else if (d.delMove && confirm('¿Borrar este movimiento? Cambiará el balance.')) {
      await deleteDoc(doc(db, 'movements', d.delMove)); await load();
    } else if (d.mail) {
      openMail(orders.find(o => o.id === d.mail));
    } else if (d.wa) {
      const o = orders.find(x => x.id === d.wa);
      let phone = o.phone.replace(/\D/g, '');
      if (phone.length === 10) phone = '52' + phone;
      const rest = o.total - o.paid;
      let text;
      if (o.trackingNumber) {
        text = `Hola ${o.name}, tu pedido ${o.folio} ya fue enviado por ${o.carrier || 'paquetería'}. Tu guía de rastreo es: ${o.trackingNumber}${o.trackingUrl ? ` (${o.trackingUrl})` : ''}. ¡Gracias por comprar en ASTOZ!`;
      } else if (rest > 0) {
        text = `Hola ${o.name}, del pedido ${o.folio} restan ${money(rest)}. SPEI a ${settings.beneficiary}, ${settings.bank}, CLABE ${settings.clabe}, concepto ${o.paid ? o.folio : reference(o.id)}.`;
      } else {
        text = `Hola ${o.name}, recibimos el pago de tu pedido ${o.folio}. ¡Gracias!`;
      }
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
    }
  } catch (err) { fail(err); }
});

document.addEventListener('change', e => {
  if (e.target.dataset.cstock) {
    // piezas por color: se guarda cada color y el total
    const id = e.target.dataset.cstock, cs = {};
    document.querySelectorAll(`[data-cstock="${id}"]`).forEach(i => { cs[i.dataset.color] = Math.max(0, Math.floor(Number(i.value) || 0)); });
    updateDoc(doc(db, 'products', id), { colorStock: cs, stock: Object.values(cs).reduce((n, v) => n + v, 0) }).then(load).catch(fail);
    return;
  }
  if (e.target.dataset.stock) {
    const v = e.target.value.trim();
    updateDoc(doc(db, 'products', e.target.dataset.stock), { stock: v === '' ? null : Math.max(0, Math.floor(Number(v) || 0)) }).then(load).catch(fail);
    return;
  }
  const id = e.target.dataset.status;
  const status = e.target.value;
  const extra = {};
  if (id && !['pendiente', 'cancelado'].includes(status)) extra.folio = orders.find(o => o.id === id).folio;
  if (id && status === 'entregado') extra.deliveredAt = serverTimestamp();
  if (id) updateDoc(doc(db, 'orders', id), { status })
    .then(() => applyStock(orders.find(o => o.id === id), status).catch(console.error))
    .then(() => setDoc(doc(db, 'settings', 'estado_' + id), { status, ...extra }, { merge: true }))
    .then(() => autoMail(id)).then(load).catch(fail);
});

// ---- Vendedores: lista, revisión de documentos y decisión ----
const vcall = async body => {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` }, body: JSON.stringify({ kind: 'vendorAdmin', ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
};
const VST = { revision: ['En revisión', '#b45309', '#fdf0e1'], aprobado: ['Aprobado', '#166534', '#e7f5ec'], rechazado: ['Rechazado', '#a3151f', '#fde8ea'] };
let vendors = [];
let vTab = 'resumen', vStats = null;
const PLN = { activa: ['Al corriente', '#166534', '#e7f5ec'], por_vencer: ['Por vencer', '#b45309', '#fdf0e1'], vencida: ['Vencida', '#a3151f', '#fde8ea'], suspendida: ['Pausada', '#a3151f', '#fde8ea'], sin_aceptar: ['Sin activar', '#4b5563', '#eef0f3'] };
const pill = (t, c, bg) => `<span class="vpill" style="background:${bg};color:${c}">${t}</span>`;
const mxn = n => '$' + Number(n || 0).toLocaleString('es-MX', { maximumFractionDigits: 0 });
const fdate = t => t ? new Date(t).toLocaleDateString('es-MX') : '';
function vendTabs() {
  const pend = vendors.filter(v => v.status === 'revision').length, np = vendors.pendingPayments || 0;
  const T = [['resumen', 'Resumen'], ['vendedores', 'Vendedores'], ['solicitudes', 'Solicitudes' + (pend ? ` (${pend})` : '')], ['pagos', 'Cuotas' + (np ? ` (${np})` : '')], ['depositos', 'Depósitos' + (vendors.depositRequests ? ` (${vendors.depositRequests})` : '')]];
  $('vendTabs').innerHTML = T.map(([k, n]) => `<button type="button" class="${k === vTab ? 'on' : ''}" data-vtab="${k}">${n}</button>`).join('');
}
function vCard(v) {
  const s = VST[v.status] || VST.revision, pl = v.plan ? (PLN[v.plan.state] || PLN.sin_aceptar) : null;
  const st = vStats?.vendors.find(x => x.id === v.id);
  return `<div class="card"><strong>${esc(v.storeName)}</strong>${v.exception ? ' <span class="muted">· excepción</span>' : ''} ${pill(s[0], s[1], s[2])} ${v.status === 'aprobado' && pl ? pill('Cuota: ' + pl[0], pl[1], pl[2]) : ''}
    <p class="muted">${esc(v.email)} · CLABE ****${esc(v.clabeLast4 || '')}${v.createdAt ? ' · alta ' + fdate(v.createdAt) : ''}</p>
    ${v.plan?.paidUntil ? `<p class="muted">Al corriente hasta <strong>${fdate(v.plan.paidUntil)}</strong></p>` : ''}
    ${st ? `<p class="muted">${st.products} productos${st.pending ? ` (${st.pending} por aprobar)` : ''} · ${st.orders} pedidos · ${mxn(st.sales)} vendido</p>` : ''}
    <div class="actions"><button type="button" class="alt" data-vview="${esc(v.id)}">Documentos</button>${v.status === 'aprobado' ? `<button type="button" class="alt" data-vgrant="${esc(v.id)}">+30 días</button>${v.plan?.state === 'suspendida' ? `<button type="button" class="alt" data-vact="resume" data-id="${esc(v.id)}">Reactivar</button>` : `<button type="button" class="alt" data-vact="pause" data-id="${esc(v.id)}">Pausar</button>`}` : ''}</div></div>`;
}
function renderVend() {
  vendTabs();
  const t = vStats?.totals, box = $('vendList');
  $('payList').hidden = vTab !== 'pagos'; box.hidden = vTab === 'pagos';
  if (vTab === 'pagos') return;
  if (vTab === 'depositos') return drawDeposits();
  if (vTab === 'resumen') {
    if (!t) { box.innerHTML = '<p class="muted">Cargando estadísticas…</p>'; return; }
    const k = (n, l) => `<div class="card" style="text-align:center;padding:12px 6px"><strong style="font-size:22px;display:block">${n}</strong><span class="muted" style="font-size:12px">${l}</span></div>`;
    box.innerHTML = `<div class="vkpi">${k(t.vendors, 'Vendedores aprobados')}${k(t.revision, 'Solicitudes por revisar')}${k(t.activas + t.porVencer, 'Con cuota al corriente')}${k(t.vencidas, 'Pausados / vencidos')}${k(mxn(t.expectedMonthly), 'Renta mensual esperada')}${k(mxn(t.fees30), 'Rentas cobradas (30 días)')}${k(mxn(t.sales30), 'Ventas de vendedores (30 días)')}${k(mxn(t.sales), 'Ventas totales')}${k(t.orders, 'Pedidos pagados')}${k(`${t.products}${t.pendingProducts ? ` · ${t.pendingProducts} por aprobar` : ''}`, 'Productos de vendedores')}</div>
      <div class="vrank"><h3 style="margin:14px 0 6px">Ranking por ventas</h3>${vStats.vendors.filter(v => v.status === 'aprobado').map((v, i) => `<div class="card" style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span>${i + 1}. <strong>${esc(v.storeName)}</strong><br><small class="muted">${v.orders} pedidos · ${v.products} productos</small></span><strong>${mxn(v.sales)}</strong></div>`).join('') || '<p class="muted">Aún no hay vendedores aprobados.</p>'}</div>`;
    return;
  }
  const list = vTab === 'solicitudes' ? vendors.filter(v => v.status !== 'aprobado') : vendors.filter(v => v.status === 'aprobado');
  box.innerHTML = list.map(vCard).join('') || `<p class="muted">${vTab === 'solicitudes' ? 'No hay solicitudes pendientes ni rechazadas.' : 'Todavía no hay vendedores aprobados.'}</p>`;
}
// Solicitudes de depósito de los vendedores (separadas del chat)
const money2 = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function drawDeposits() {
  const box = $('vendList');
  box.innerHTML = '<p class="muted">Cargando solicitudes…</p>';
  try {
    const { deposits } = await vcall({ action: 'deposits' });
    if (vTab !== 'depositos') return;
    box.innerHTML = deposits.map(d => `<div class="card"><strong>${esc(d.storeName)}</strong> <strong style="float:right;font-size:18px">${money2(d.amount)}</strong>
      <p class="muted">Pedido el ${fdate(d.createdAt)}</p><p class="muted" data-clabe="${esc(d.uid)}"></p>
      <div class="actions"><button type="button" class="alt" data-dbank="${esc(d.uid)}">Ver CLABE</button><button type="button" class="btn" data-dpaid="${esc(d.uid)}" data-amount="${Number(d.amount)}" data-name="${esc(d.storeName)}">Ya deposité</button><button type="button" class="alt" data-dno="${esc(d.uid)}">Descartar</button></div></div>`).join('') || '<p class="muted">No hay solicitudes de depósito.</p>';
  } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
document.addEventListener('click', async e => {
  const bank = e.target.closest('[data-dbank]')?.dataset.dbank, paid = e.target.closest('[data-dpaid]'), no = e.target.closest('[data-dno]')?.dataset.dno;
  try {
    if (bank) { const r = await vcall({ action: 'bank', id: bank }); document.querySelector(`[data-clabe="${bank}"]`).textContent = `${r.fullName} · CLABE ${r.clabe || 'sin registrar'}`; }
    if (paid) {
      const reference = prompt(`Confirma que ya transferiste ${money2(paid.dataset.amount)} a ${paid.dataset.name}.\nEscribe la referencia (opcional):`);
      if (reference === null) return;
      await vcall({ action: 'payout', id: paid.dataset.dpaid, amount: Number(paid.dataset.amount), reference }); loadVendors();
    }
    if (no && confirm('¿Descartar esta solicitud sin registrar ningún depósito?')) { await vcall({ action: 'depositDismiss', id: no }); loadVendors(); }
  } catch (err) { alert(err.message); }
});
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'aviso' && auth.currentUser) loadVendors(); });
async function loadVendors() {
  try {
    const lr = await vcall({ action: 'list' }); vendors = lr.vendors; vendors.pendingPayments = lr.pendingPayments; vendors.depositRequests = lr.depositRequests;
    const pend = vendors.filter(v => v.status === 'revision').length;
    const np = vendors.pendingPayments || 0;
    $('vendBadge').textContent = pend + np + (vendors.depositRequests || 0) || '';
    $('sellerList').innerHTML = vendors.filter(v => v.status === 'aprobado').map(v => `<option value="${esc(v.storeName)}">`).join('');
    renderVend();
    loadPayments(np);
    vcall({ action: 'stats' }).then(r => { vStats = r; renderVend(); }).catch(() => {});
  } catch (e) { $('vendList').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
document.addEventListener('click', async e => {
  const tb = e.target.closest('[data-vtab]')?.dataset.vtab, ac = e.target.closest('[data-vact]');
  if (tb) { vTab = tb; renderVend(); }
  if (ac) {
    const pause = ac.dataset.vact === 'pause';
    if (!confirm(pause ? '¿Pausar a este vendedor? Sus productos se ocultan de la tienda y no podrá usar su panel hasta que lo reactives.' : '¿Reactivar a este vendedor?')) return;
    try { await vcall({ action: ac.dataset.vact, id: ac.dataset.id }); loadVendors(); } catch (err) { alert(err.message); }
  }
});
document.addEventListener('click', async e => {
  const view = e.target.closest('[data-vview]')?.dataset.vview;
  const dec = e.target.closest('[data-vdecide]');
  const purge = e.target.closest('[data-vpurge]')?.dataset.vpurge;
  try {
    if (view) {
      $('vendDetail').innerHTML = '<p class="muted">Descifrando…</p>'; $('vendDialog').showModal();
      const v = await vcall({ action: 'view', id: view }), s = VST[v.status] || VST.revision;
      $('vendDetail').innerHTML = `<h3>${esc(v.storeName)} <small style="color:${s[1]}">${s[0]}</small></h3>
        <p><strong>Nombre:</strong> ${esc(v.fullName)}<br><strong>Nacimiento:</strong> ${esc(v.birth)}<br><strong>CURP:</strong> ${esc(v.curp)}<br><strong>CLABE:</strong> ${esc(v.clabe)}<br><strong>Correo:</strong> ${esc(v.email)}<br><strong>Cuota mensual:</strong> ${esc(v.plan?.state || '')}${v.plan?.paidUntil ? ' hasta ' + new Date(v.plan.paidUntil).toLocaleDateString('es-MX') : ''} <button type="button" class="alt" data-vgrant="${esc(v.id)}">Registrar pago (+30 días)</button><br><strong>Comisión ASTOZ:</strong> ${Number(v.commission)}% ${v.reason ? `<br><strong>Motivo de rechazo:</strong> ${esc(v.reason)}` : ''}</p>
        <p class="muted">Compara la selfie con la foto de la INE. Toca una foto para verla en grande.</p>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">${['selfie', 'selfieR', 'selfieL', 'selfieU', 'selfieD', 'ineFront', 'ineBack'].filter(k => v.photos[k]).map(k => `<div><small>${{ selfie: 'Cara de frente', selfieR: 'Gira a su derecha', selfieL: 'Gira a su izquierda', selfieU: 'Mira arriba', selfieD: 'Mira abajo', ineFront: 'INE frente', ineBack: 'INE reverso' }[k]}</small><img data-zoom src="${esc(v.photos[k])}" alt="" style="width:100%;border-radius:8px;object-fit:cover;aspect-ratio:3/4"></div>`).join('')}</div>
        <div class="actions two" style="margin-top:12px"><button type="button" class="btn" data-vdecide="aprobado" data-id="${esc(v.id)}">Aprobar</button><button type="button" class="alt" data-vdecide="rechazado" data-id="${esc(v.id)}">Rechazar</button></div>
        ${v.status === 'aprobado' ? `<a class="alt" style="display:block;text-align:center;margin-top:8px" href="/vendedor-panel.html?ver=${encodeURIComponent(v.id)}">Ver su panel</a>` : ''}
        <button type="button" class="alt" style="margin-top:8px;width:100%" data-vpurge="${esc(v.id)}">Eliminar sus datos y documentos</button>`;
    }
    if (dec) {
      const reason = dec.dataset.vdecide === 'rechazado' ? prompt('Motivo del rechazo (se le envía por correo):') : '';
      if (dec.dataset.vdecide === 'rechazado' && !reason) return;
      await vcall({ action: 'decide', id: dec.dataset.id, decision: dec.dataset.vdecide, reason });
      $('vendDialog').close(); loadVendors();
    }
    if (purge && confirm('¿Eliminar para siempre los datos y documentos de este vendedor? Sus stickers dejan de venderse.')) { await vcall({ action: 'purge', id: purge }); $('vendDialog').close(); loadVendors(); }
  } catch (err) { alert(err.message); }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-recheck]');
  if (!b) return;
  b.disabled = true; b.textContent = 'Revisando…';
  try {
    const res = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` }, body: JSON.stringify({ mode: 'recheck', id: b.dataset.recheck }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (data.approved) announce(b.dataset.recheck);
    alert(data.approved ? 'La IA lo aprobó: ya está publicado.' : `Sigue pendiente. ${data.why}.${data.detail ? '\n\nDetalle: ' + data.detail : ''}`);
    await load();
  } catch (err) { alert(err.message); b.disabled = false; b.textContent = 'Revisar con IA'; }
});

document.addEventListener('click', async e => {
  const id = e.target.closest('[data-approve]')?.dataset.approve;
  if (!id) return;
  try { await updateDoc(doc(db, 'products', id), { pending: false }); announce(id); await load(); } catch (err) { fail(err); }
});

async function loadPayments(n) {
  if (!n) { $('payList').innerHTML = '<p class="muted">No hay comprobantes de cuota por revisar.</p>'; return; }
  try {
    const { payments } = await vcall({ action: 'payments' });
    $('payList').innerHTML = `<h3 style="margin:8px 0">Pagos de cuota por revisar</h3>` + payments.map(p => `<div class="card"><strong>${esc(p.storeName)}</strong> · $${Number(p.amount)}<p class="muted">${esc(p.reference || 'Sin referencia')} · ${new Date(p.createdAt).toLocaleString('es-MX')}</p><img class="receipt" src="${esc(p.image)}" alt="Comprobante"><div class="actions"><button type="button" data-payok="${esc(p.id)}">Confirmar pago (+30 días)</button><button type="button" class="alt" data-payno="${esc(p.id)}">Rechazar</button></div></div>`).join('');
  } catch (err) { $('payList').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
}
document.addEventListener('click', async e => {
  const ok = e.target.closest('[data-payok]')?.dataset.payok, no = e.target.closest('[data-payno]')?.dataset.payno, gr = e.target.closest('[data-vgrant]')?.dataset.vgrant;
  try {
    if (ok) { if (!confirm('¿Confirmas que recibiste el pago de $300?')) return; await vcall({ action: 'payDecide', paymentId: ok, decision: 'aprobado' }); loadVendors(); }
    if (no) { const r = prompt('Motivo del rechazo (se le envía al vendedor):'); if (!r) return; await vcall({ action: 'payDecide', paymentId: no, decision: 'rechazado', reason: r }); loadVendors(); }
    if (gr) { if (!confirm('¿Registrar un pago de $300 y activar 30 días más?')) return; await vcall({ action: 'grant', id: gr }); alert('Listo, cuenta activa 30 días más.'); loadVendors(); }
  } catch (err) { alert(err.message); }
});

// App instalable: registra el service worker y ofrece "Instalar" en Ajustes
(() => {
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  const box = $('installBox'), txt = $('installTxt'), btn = $('installBtn');
  if (!box || matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
  let ev = null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const ua = navigator.userAgent, inApp = /FBAN|FBAV|Instagram|Line\/|; wv\)|WhatsApp|TikTok|Snapchat/i.test(ua), chrome = /Chrome\//.test(ua) && !/SamsungBrowser|OPR\/|EdgA|Firefox|FxiOS|CriOS/i.test(ua);
  const show = () => { box.hidden = false; if (ev) { txt.textContent = 'Ábrelo desde tu pantalla de inicio, como cualquier app.'; btn.hidden = false; } else txt.textContent = ios ? 'Ábrelo en Safari, toca Compartir y luego "Agregar a pantalla de inicio".' : inApp ? 'Estás dentro de otra app (WhatsApp, Facebook…). Copia el enlace y ábrelo en Chrome para poder instalarla.' : !chrome ? 'Ábrelo en Chrome: en el menú (⋮) aparece "Instalar aplicación". En otros navegadores solo crea un acceso directo.' : 'Si no ves el botón, abre el menú de Chrome (⋮) y busca "Instalar aplicación". Si solo dice "Agregar a pantalla principal", cierra Chrome por completo y ábrelo otra vez.'; };
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ev = e; show(); });
  addEventListener('appinstalled', () => { box.hidden = true; });
  btn.onclick = async () => { if (!ev) return; ev.prompt(); await ev.userChoice.catch(() => {}); ev = null; box.hidden = true; };
  show();
})();

// ---- Mensajes con vendedores ----
let stopChat = null;
async function loadChats() {
  if (!auth.currentUser || document.hidden) return;
  try {
    const { chats } = await vcall({ action: 'chatList' });
    $('chatBadge').textContent = chats.reduce((n, c) => n + c.unread, 0) || '';
    if ($('chats').hidden || !$('chView').hidden) return;
    const have = new Set(chats.map(c => c.id));
    const others = vendors.filter(v => v.status === 'aprobado' && !have.has(v.id)).map(v => ({ id: v.id, storeName: v.storeName, unread: 0, last: 'Sin mensajes. Toca para escribirle.' }));
    $('chThreads').innerHTML = [...chats, ...others].map(c => `<button type="button" class="ch-thread" data-chat="${esc(c.id)}" data-name="${esc(c.storeName)}"><span><strong>${esc(c.storeName)}</strong><small>${esc(c.last)}</small></span><b>${c.unread || ''}</b></button>`).join('') || '<p class="muted">Aún no hay vendedores aprobados.</p>';
  } catch (err) { console.warn('Mensajes:', err); if (!$('chats').hidden) $('chThreads').innerHTML = `<p class="warn">${esc(err.message)}</p>`; }
}
function chatList() {
  stopChat?.(); stopChat = null;
  $('chView').hidden = true; $('chThreads').hidden = false; $('chTitle').textContent = 'Mensajes de vendedores';
  $('chPush').hidden = pushGranted() || !$('pushBar').hidden;
  loadChats();
}
$('chatBtn').addEventListener('click', () => setTimeout(async () => { if (!vendors.length) { try { await loadVendors(); } catch {} } chatList(); }));
$('chBack').onclick = chatList;
$('chThreads').addEventListener('click', e => {
  const b = e.target.closest('[data-chat]'); if (!b) return;
  const id = b.dataset.chat;
  $('chThreads').hidden = true; $('chView').hidden = false; $('chTitle').textContent = b.dataset.name;
  stopChat?.();
  stopChat = mountChat($('chbox'), { load: () => vcall({ action: 'chat', id }).then(r => { loadChats(); return r; }), send: text => vcall({ action: 'chatSend', id, text }), mine: 'a', empty: 'Aún no hay mensajes con esta tienda.' });
});
$('chPush').onclick = async () => {
  try { await activatePush(pushExtra); $('chPush').hidden = true; }
  catch (err) { $('chPush').textContent = err.message === 'sin permiso' ? 'Permite las notificaciones en tu navegador y vuelve a tocar' : 'No se pudo activar. En iPhone agrégalo a la pantalla de inicio.'; }
};
setInterval(loadChats, 30000);
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'aviso' && auth.currentUser) loadChats(); });
navigator.serviceWorker?.startMessages();
