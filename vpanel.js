// Panel del vendedor: cada vendedor solo ve y modifica lo suyo (el servidor lo valida con su cuenta)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signInWithEmailAndPassword, sendPasswordResetEmail, getRedirectResult, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, money, esc } from './config.js';

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
let palette = [], products = [], me = null, orders = [];

async function api(body) {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorPanel', idToken: await auth.currentUser.getIdToken(), ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
const err = m => { $('err').textContent = m || ''; };
const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
$('g').onclick = async () => { err(); try { await signInWithPopup(auth, prov); } catch (e) { if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov); err('No se pudo iniciar sesión.'); } };
getRedirectResult(auth).catch(() => {});
$('out').onclick = () => signOut(auth);
$('lf').onsubmit = async e => {
  e.preventDefault(); err(); const f = e.target.elements;
  try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.pass.value); } catch { err('Correo o contraseña incorrectos.'); }
};
$('forgot').onclick = async () => {
  const em = $('lf').elements.email.value.trim(); if (!em) return err('Escribe tu correo arriba y vuelve a tocar "Olvidé mi contraseña".');
  try { await sendPasswordResetEmail(auth, em); err(''); alert('Si ese correo tiene cuenta, te enviamos un enlace para cambiar la contraseña.'); } catch { err('No se pudo enviar el correo.'); }
};

onAuthStateChanged(auth, async user => {
  $('login').hidden = !!user; $('out').hidden = !user; $('tabs').hidden = true; $('box').hidden = true;
  ['products', 'orders', 'money'].forEach(t => { $('tab-' + t).hidden = true; });
  if (!user) return;
  try {
    const st = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorStatus', idToken: await user.getIdToken() }) }).then(r => r.json()).catch(() => ({}));
    if (st.status !== 'aprobado') {
      $('box').hidden = false;
      $('box').innerHTML = st.status === 'revision' ? `<h2>Registro en revisión</h2><span class="pill wait">En revisión</span><p class="muted">Recibimos tu registro como <strong>${esc(st.storeName)}</strong>. Estamos revisando tus datos y documentos. Vuelve a entrar más tarde; también te avisaremos por correo.</p>`
        : st.status === 'rechazado' ? `<h2>Registro no aprobado</h2><span class="pill off">Rechazado</span><p class="muted">${esc(st.reason || 'Revisa tus datos.')}</p><a class="main" href="/vender.html">Corregir y volver a enviar</a>`
        : `<h2>Aún no te has registrado</h2><p class="muted">Tu cuenta existe pero falta llenar tu registro de vendedor.</p><a class="main" href="/vender.html">Completar mi registro</a>`;
      return;
    }
    me = await api({ action: 'me' });
    $('store').textContent = me.storeName;
    const pal = await getDoc(doc(db, 'settings', 'colors')).catch(() => null);
    palette = pal?.exists() ? pal.data().list || [] : [];
    $('tabs').hidden = false; show('products');
  } catch (e) {
    $('box').hidden = false;
    $('box').innerHTML = `<h2>Panel no disponible</h2><p class="muted">${esc(e.message)}</p><p class="muted">Si ya te registraste, espera a que ASTOZ apruebe tu registro. Si no, <a href="/">regístrate como vendedor desde la tienda</a> (menú → Vende en ASTOZ).</p>`;
  }
});
function show(t) {
  ['products', 'orders', 'money'].forEach(x => { $('tab-' + x).hidden = x !== t; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  err(); if (t === 'products') loadProducts(); else loadOrders();
}
$('tabs').onclick = e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) show(t); };

// ---- Productos ----
const status = p => p.pending ? '<span class="pill wait">En revisión</span>' : p.available === false ? '<span class="pill off">Oculto</span>' : '<span class="pill ok">Publicado</span>';
async function loadProducts() {
  try { products = (await api({ action: 'products' })).products; } catch (e) { return err(e.message); }
  $('plist').innerHTML = products.map(p => `<div class="card"><div class="item">${p.image ? `<img src="${esc(p.image)}" alt="">` : '<img alt="">'}<div><strong>${esc(p.name)}</strong><br>${status(p)}<br><span class="muted">${money(p.price)}${p.wholesalePrice ? ` · mayoreo ${money(p.wholesalePrice)}` : ''} · quedan ${Number(p.stock) || 0}</span></div></div>
    <div class="acts"><button class="alt" data-edit="${esc(p.id)}" type="button">Editar</button><button class="danger" data-del="${esc(p.id)}" type="button">Eliminar</button></div></div>`).join('') || '<p class="muted">Todavía no tienes stickers. Agrega el primero.</p>';
}
function renderStock(sel = [], cs = {}, stock = '') {
  const colors = [...$('colorChecks').querySelectorAll('input:checked')].map(i => i.value);
  $('stockBox').innerHTML = colors.length
    ? `<label>Piezas por color</label><div class="row">${colors.map(c => `<div><small>${esc(c)}</small><input type="number" min="0" data-cs="${esc(c)}" value="${Number(cs[c]) || 0}"></div>`).join('')}</div>`
    : `<label>Piezas en stock</label><input name="stock" type="number" min="0" required value="${esc(stock)}">`;
}
function openForm(p) {
  const f = $('pForm'); f.reset(); f.hidden = false;
  f.elements.id.value = p?.id || '';
  ['name', 'details', 'price', 'wholesalePrice'].forEach(k => { f.elements[k].value = p?.[k] || ''; });
  f.elements.available.checked = p ? p.available !== false : true;
  $('colorChecks').innerHTML = palette.map(c => `<label><input type="checkbox" value="${esc(c.name)}" ${p?.colors?.includes(c.name) ? 'checked' : ''}> <span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${esc(c.hex)};border:1px solid #0004"></span> ${esc(c.name)}</label>`).join('') || '<span class="muted">El administrador aún no define colores.</span>';
  renderStock(p?.colors, p?.colorStock || {}, p?.stock ?? '');
  f.scrollIntoView({ behavior: 'smooth' });
}
$('newP').onclick = () => openForm(null);
$('cancelP').onclick = () => { $('pForm').hidden = true; };
$('colorChecks').onchange = () => renderStock();
$('plist').onclick = async e => {
  const ed = e.target.closest('[data-edit]')?.dataset.edit, del = e.target.closest('[data-del]')?.dataset.del;
  if (ed) openForm(products.find(p => p.id === ed));
  if (del && confirm('¿Eliminar este sticker?')) { try { await api({ action: 'delete', id: del }); loadProducts(); } catch (x) { err(x.message); } }
};
function shrink(file, max = 900, q = .75) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', q)); };
    img.onerror = () => no(new Error('No se pudo leer la foto')); img.src = url;
  });
}
$('pForm').onsubmit = async e => {
  e.preventDefault(); err();
  const f = e.target.elements, btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
  try {
    const colors = [...$('colorChecks').querySelectorAll('input:checked')].map(i => i.value), colorStock = {};
    $('stockBox').querySelectorAll('[data-cs]').forEach(i => { colorStock[i.dataset.cs] = Number(i.value) || 0; });
    await api({ action: 'save', id: f.id.value || undefined, name: f.name.value, details: f.details.value, price: f.price.value, wholesalePrice: f.wholesalePrice.value, available: f.available.checked, colors, colorStock: colors.length ? colorStock : null, stock: f.stock?.value, image: f.file.files[0] ? await shrink(f.file.files[0]) : undefined });
    e.target.hidden = true; loadProducts();
  } catch (x) { err(x.message); }
  btn.disabled = false;
};

// ---- Pedidos y ganancias ----
const ST = { 'en preparación': ['Por enviar', 'wait'], enviado: ['Enviado', 'ok'], entregado: ['Entregado', 'ok'] };
async function loadOrders() {
  try { const r = await api({ action: 'orders' }); orders = r.orders; me.commission = r.commission; } catch (e) { return err(e.message); }
  $('olist').innerHTML = orders.map(o => `<div class="card"><strong>Pedido ${esc(o.folio)}</strong> <span class="pill ${(ST[o.status] || ['', 'off'])[1]}">${esc((ST[o.status] || [o.status])[0])}</span>
    <p>${o.items.map(i => `${Number(i.qty)} × ${esc(i.name)}${i.color ? ' (' + esc(i.color) + ')' : ''}`).join('<br>')}</p>
    <p class="muted">Tu venta: <strong>${money(o.amount)}</strong><br>Enviar a: ${esc(o.name)} · ${esc(o.phone)}<br>${esc(o.address)}</p>
    ${o.ship ? `<p class="pill ok">Guía: ${esc(o.ship.carrier)} ${esc(o.ship.tracking)}</p>` : `<form data-ship="${esc(o.id)}" class="row" style="align-items:end"><div><label>Paquetería</label><input name="carrier" required maxlength="40" placeholder="Estafeta"></div><div><label>No. de guía</label><input name="tracking" required maxlength="40"></div><button class="main" style="grid-column:1/3" type="submit">Marcar como enviado</button></form>`}</div>`).join('')
    || '<p class="muted">Aún no tienes pedidos pagados. Cuando un cliente compre tus stickers y ASTOZ confirme su pago, aparecen aquí.</p>';
  const gross = orders.reduce((n, o) => n + o.amount, 0), fee = gross * me.commission / 100;
  $('mlist').innerHTML = `<div class="stat"><div><span class="muted">Ventas pagadas</span><strong>${money(gross)}</strong></div><div><span class="muted">Pedidos</span><strong>${orders.length}</strong></div><div><span class="muted">Comisión ASTOZ (${me.commission}%)</span><strong>−${money(fee)}</strong></div><div><span class="muted">Te corresponde</span><strong style="color:#166534">${money(gross - fee)}</strong></div></div>
    <p class="muted" style="margin-top:12px">ASTOZ te deposita a la CLABE que registraste. Las ventas se cuentan cuando el pago del cliente ya fue confirmado.</p>`;
}
$('olist').onsubmit = async e => {
  e.preventDefault(); const id = e.target.dataset.ship; if (!id) return;
  try { await api({ action: 'ship', orderId: id, carrier: e.target.elements.carrier.value, tracking: e.target.elements.tracking.value }); loadOrders(); } catch (x) { err(x.message); }
};
