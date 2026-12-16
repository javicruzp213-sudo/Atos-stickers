// Panel del vendedor: cada vendedor solo ve y modifica lo suyo (el servidor lo valida con su cuenta)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signInWithEmailAndPassword, sendPasswordResetEmail, getRedirectResult, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, money, esc } from './config.js';

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
let palette = [], products = [], me = null, orders = [];

async function api(body) {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorPanel', idToken: await (auth.currentUser || curUser).getIdToken(), ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
const err = m => { $('err').textContent = m || ''; };
const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
$('g').onclick = async () => { err(); try { await signInWithPopup(auth, prov); } catch (e) { if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov); { if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) err('No se pudo iniciar sesión.'); } } };
getRedirectResult(auth).catch(() => {});
$('out').onclick = () => signOut(auth);
$('lf').onsubmit = async e => {
  e.preventDefault(); err(); const f = e.target.elements;
  try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.pass.value); } catch (x) {
    err({ 'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos o usa "Olvidé mi contraseña".', 'auth/network-request-failed': 'Sin conexión. Revisa tu internet.', 'auth/user-disabled': 'Esta cuenta está deshabilitada.' }[x.code] || 'Correo o contraseña incorrectos.');
  }
};
$('forgot').onclick = async () => {
  const em = $('lf').elements.email.value.trim(); if (!em) return err('Escribe tu correo arriba y vuelve a tocar "Olvidé mi contraseña".');
  try { await sendPasswordResetEmail(auth, em); err(''); alert('Si ese correo tiene cuenta, te enviamos un enlace para cambiar la contraseña.'); } catch { err('No se pudo enviar el correo.'); }
};

let curUser = null, gen = 0;
onAuthStateChanged(auth, async user => {
  const my = ++gen;
  // Firebase a veces avisa "sin sesión" un instante antes de confirmar la sesión: se espera para no mostrar el formulario por error
  if (!user) { await new Promise(r => setTimeout(r, 1500)); if (my !== gen) return; if (auth.currentUser) user = auth.currentUser; }
  curUser = user;
  $('login').hidden = !!user; $('out').hidden = !user; $('tabs').hidden = true; $('box').hidden = true;
  ['products', 'orders', 'money', 'ship'].forEach(t => { $('tab-' + t).hidden = true; });
  if (!user) return;
  try {
    const stale = () => my !== gen;
    const st = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorStatus', idToken: await user.getIdToken() }) }).then(r => r.ok ? r.json() : { _fail: 1 }).catch(() => ({ _fail: 1 }));
    if (stale()) return;
    if (st._fail) { $('box').hidden = false; $('box').innerHTML = '<h2>No pudimos revisar tu estado</h2><p class="muted">Revisa tu conexión e intenta de nuevo.</p><button class="main" type="button" onclick="location.reload()">Reintentar</button>'; return; }
    if (st.status !== 'aprobado') {
      $('box').hidden = false;
      $('box').innerHTML = st.status === 'revision' ? `<h2>Registro en revisión</h2><span class="pill wait">En revisión</span><p class="muted">Recibimos tu registro como <strong>${esc(st.storeName)}</strong>. Estamos revisando tus datos y documentos. Vuelve a entrar más tarde; también te avisaremos por correo.</p>`
        : st.status === 'rechazado' ? `<h2>Registro no aprobado</h2><span class="pill off">Rechazado</span><p class="muted">${esc(st.reason || 'Revisa tus datos.')}</p><a class="main" href="/vender.html">Corregir y volver a enviar</a>`
        : `<h2>Esta cuenta no es de vendedor</h2><p class="muted">Entraste con <strong>${esc(user.email || 'tu cuenta')}</strong>, que no tiene registro de vendedor. Si te registraste con otro correo, entra con esa cuenta.</p><button class="main" type="button" id="switchAcc">Entrar con otra cuenta</button><a class="alt" href="/vender.html" style="display:block;margin-top:10px">Registrarme como vendedor con esta cuenta</a>`;
      $('switchAcc')?.addEventListener('click', () => signOut(auth));
      return;
    }
    me = await api({ action: 'me' });
    if (stale()) return;
    $('store').textContent = me.storeName; $('av').textContent = (me.storeName || 'A').trim().charAt(0).toUpperCase();
    const pal = await getDoc(doc(db, 'settings', 'colors')).catch(() => null);
    palette = pal?.exists() ? pal.data().list || [] : [];
    $('tabs').hidden = false; show('products');
  } catch (e) {
    $('box').hidden = false;
    $('box').innerHTML = `<h2>Panel no disponible</h2><p class="muted">${esc(e.message)}</p><p class="muted">Si ya te registraste, espera a que ASTOZ apruebe tu registro. Si no, <a href="/">regístrate como vendedor desde la tienda</a> (menú → Vende en ASTOZ).</p>`;
  }
});
function show(t) {
  ['products', 'orders', 'money', 'ship'].forEach(x => { $('tab-' + x).hidden = x !== t; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  err(); if (t === 'products') loadProducts(); else if (t === 'ship') loadProfile(); else loadOrders();
}
$('tabs').onclick = e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) show(t); };

// ---- Productos ----
const status = p => p.pending ? '<span class="pill wait">En revisión</span>' : p.available === false ? '<span class="pill off">Oculto</span>' : '<span class="pill ok">Publicado</span>';
async function loadProducts() {
  try { products = (await api({ action: 'products' })).products; } catch (e) { return err(e.message); }
  const live = products.filter(p => !p.pending && p.available !== false).length;
  $('plist').innerHTML = `<div class="kpis"><div><strong>${products.length}</strong><span>Productos</span></div><div><strong>${live}</strong><span>Publicados</span></div><div><strong>${products.length - products.filter(p => !p.pending).length}</strong><span>En revisión</span></div></div>` + products.map(p => `<div class="card"><div class="item">${p.image ? `<img src="${esc(p.image)}" alt="">` : '<img alt="">'}<div><strong>${esc(p.name)}</strong><br>${status(p)}<br><span class="muted">${money(p.price)}${p.wholesalePrice ? ` · mayoreo ${money(p.wholesalePrice)}` : ''} · quedan ${Number(p.stock) || 0}</span></div></div>
    <div class="acts"><button class="alt" data-edit="${esc(p.id)}" type="button">Editar</button><button class="danger" data-del="${esc(p.id)}" type="button">Eliminar</button></div></div>`).join('') || '<div class="card empty">Todavía no tienes stickers.<br>Toca “+ Agregar sticker” para subir el primero.</div>';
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

// ---- Pedidos, ganancias y envío ----
const ST = { 'en preparación': ['Por enviar', 'wait', 1], enviado: ['Enviado', 'ok', 2], entregado: ['Entregado', 'ok', 3] };
const mx = n => money(Math.abs(n));
async function loadOrders() {
  try { const r = await api({ action: 'orders' }); orders = r.orders; me.commission = r.commission; } catch (e) { return err(e.message); }
  const stuck = orders.filter(o => o.ship?.incomplete);
  if (stuck.length && !loadOrders.retry) { loadOrders.retry = 1; Promise.all(stuck.map(o => api({ action: 'refresh', orderId: o.id }).catch(() => {}))).then(() => { setTimeout(() => { loadOrders.retry = 0; }, 20000); loadOrders(); }); }
  const pending = orders.filter(o => !o.ship).length;
  $('olist').innerHTML = `<div class="kpis"><div><strong>${orders.length}</strong><span>Pedidos pagados</span></div><div><strong>${pending}</strong><span>Por enviar</span></div><div><strong>${orders.length - pending}</strong><span>Con guía</span></div></div>` + (orders.map(o => {
    const st = o.ship && o.status === 'en preparación' ? ['Con guía', 'ok', 2] : ST[o.status] || [o.status, 'off', 0];
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><strong>Pedido ${esc(o.folio)}</strong><span class="pill ${st[1]}">${esc(st[0])}</span></div>
    <div class="steps">${[1, 2, 3].map(n => `<i class="${n <= st[2] ? 'on' : ''}"></i>`).join('')}</div>
    <p style="margin:6px 0">${o.items.map(i => `${Number(i.qty)} × ${esc(i.name)}${i.color ? ' (' + esc(i.color) + ')' : ''}`).join('<br>')}</p>
    <p class="muted">Enviar a: <strong>${esc(o.name)}</strong> · ${esc(o.phone)}<br>${esc(o.address)}</p>
    ${o.ship ? `<div class="okb" style="background:#dcfce7;color:#14532d;padding:10px 12px;border-radius:14px;font-size:14px">📦 ${esc(o.ship.carrier)} · ${o.ship.tracking ? `guía <strong>${esc(o.ship.tracking)}</strong>` : 'preparando tu guía…'}</div>
      <div class="acts">${o.ship.labelUrl ? `<a class="main" href="${esc(o.ship.labelUrl)}" target="_blank" rel="noopener">Descargar guía (PDF)</a>` : ''}${o.ship.trackingUrl ? `<a class="alt" href="${esc(o.ship.trackingUrl)}" target="_blank" rel="noopener">Rastrear</a>` : ''}</div>`
    : `<button class="main" data-guide="${esc(o.id)}" type="button">${o.buying ? 'Generando guía…' : 'Generar guía de envío'}</button>
      <details><summary>Ya tengo mi propia guía</summary><form data-ship="${esc(o.id)}" class="row" style="align-items:end"><div><label>Paquetería</label><input name="carrier" required maxlength="40" placeholder="Estafeta"></div><div><label>No. de guía</label><input name="tracking" required maxlength="40"></div><button class="alt" style="grid-column:1/3" type="submit">Guardar guía</button></form></details>`}</div>`;
  }).join('') || '<div class="card empty">Aún no tienes pedidos pagados.<br>Cuando un cliente compre tus stickers y ASTOZ confirme su pago, aparecen aquí.</div>');
  const sum = k => orders.reduce((n, o) => n + o[k], 0), gross = sum('amount'), net = sum('net');
  $('mlist').innerHTML = `<div class="stat"><div class="big"><span class="muted">Te corresponde (neto)</span><strong>${money(net)}</strong></div>
    <div><span class="muted">Ventas</span><strong>${money(gross)}</strong></div><div><span class="muted">Pedidos</span><strong>${orders.length}</strong></div></div>
    <div class="card"><h2>Desglose total</h2><table class="bd"><tr><td>Ventas de tus stickers</td><td>${money(gross)}</td></tr><tr><td>Comisión ASTOZ (${me.commission}%)</td><td class="neg">−${mx(sum('fee'))}</td></tr><tr><td>Envío que pagaron los clientes</td><td class="pos">+${mx(sum('shipPaid'))}</td></tr><tr><td>Costo de tus guías</td><td class="neg">−${mx(sum('guideCost'))}</td></tr><tr class="tot"><td>Neto a depositarte</td><td>${money(net)}</td></tr></table></div>
    ${orders.map(o => `<div class="card"><strong>Pedido ${esc(o.folio)}</strong> <span class="muted">· ${o.items.reduce((n, i) => n + i.qty, 0)} pzas</span><table class="bd"><tr><td>Venta</td><td>${money(o.amount)}</td></tr><tr><td>Comisión ASTOZ (${me.commission}%)</td><td class="neg">−${mx(o.fee)}</td></tr><tr><td>Envío cobrado al cliente</td><td class="pos">+${mx(o.shipPaid)}</td></tr><tr><td>Guía${o.ship?.auto ? '' : ' (tuya)'}</td><td class="neg">${o.ship?.auto ? '−' + mx(o.guideCost) : '$0.00'}</td></tr><tr class="tot"><td>Neto</td><td>${money(o.net)}</td></tr></table></div>`).join('')}
    <p class="muted">Se cuentan solo pedidos con pago confirmado. ASTOZ te deposita el neto a la CLABE que registraste. El costo de la guía se descuenta solo cuando la generas desde el panel.</p>`;
}
$('olist').onsubmit = async e => {
  e.preventDefault(); const id = e.target.dataset.ship; if (!id) return;
  try { await api({ action: 'ship', orderId: id, carrier: e.target.elements.carrier.value, tracking: e.target.elements.tracking.value }); loadOrders(); } catch (x) { err(x.message); }
};
$('olist').onclick = async e => {
  const b = e.target.closest('[data-guide]'); if (!b) return;
  if (!confirm('Se generará la guía con la paquetería más barata y su costo se descontará de tus ganancias. ¿Continuar?')) return;
  b.disabled = true; b.textContent = 'Generando guía…'; err();
  try { await api({ action: 'guide', orderId: b.dataset.guide }); } catch (x) { err(x.message); }
  loadOrders();
};
async function loadProfile() {
  let o; try { o = (await api({ action: 'profile' })).origin || {}; } catch (e) { return err(e.message); }
  const f = (n, l, ph = '', t = 'text') => `<label>${l}</label><input name="${n}" type="${t}" value="${esc(o[n] || '')}" placeholder="${esc(ph)}" required>`;
  $('slist').innerHTML = `<form id="pf" class="card"><h2>Desde dónde envías</h2><p class="muted">Esta dirección es el remitente de tus guías. Los clientes la verán en la etiqueta.</p>
    ${f('name', 'Nombre del remitente', 'Tu tienda o tu nombre')}${f('phone', 'Teléfono (10 dígitos)', '5512345678', 'tel')}${f('zip', 'Código postal', '86400')}
    <div class="row"><div>${f('state', 'Estado')}</div><div>${f('city', 'Ciudad o municipio')}</div></div>${f('neighborhood', 'Colonia')}${f('street', 'Calle y número', 'Av. Juárez 123')}
    <button class="main" type="submit" style="margin-top:14px">Guardar dirección</button></form>`;
  const zip = $('pf').elements.zip;
  zip.oninput = async () => {
    if (!/^\d{5}$/.test(zip.value)) return;
    try { const p = (await (await fetch('https://api.zippopotam.us/mx/' + zip.value)).json()).places?.[0], f = $('pf').elements; if (p) { if (!f.state.value) f.state.value = p.state; if (!f.city.value) f.city.value = p['place name']; if (!f.neighborhood.value) f.neighborhood.value = p['place name']; } } catch {}
  };
  $('pf').onsubmit = async e => {
    e.preventDefault(); err(); const f = e.target.elements;
    try { await api({ action: 'profile', save: true, ...Object.fromEntries(['name', 'phone', 'zip', 'state', 'city', 'neighborhood', 'street'].map(k => [k, f[k].value])) }); err(''); alert('Dirección guardada. Ya puedes generar guías.'); }
    catch (x) { err(x.message); }
  };
}
