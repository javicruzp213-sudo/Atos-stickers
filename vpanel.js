// Panel del vendedor: cada vendedor solo ve y modifica lo suyo (el servidor lo valida con su cuenta)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signInWithEmailAndPassword, sendPasswordResetEmail, getRedirectResult, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, money, esc } from './config.js';

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
let palette = [], products = [], me = null, orders = [];

async function api(body) {
  const send = async force => {
    const u = auth.currentUser || curUser; if (!u) throw new Error('Tu sesión terminó. Entra de nuevo.');
    return fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorPanel', idToken: await u.getIdToken(force), ...body }) });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true).catch(() => res); // el token pudo caducar: se renueva y se reintenta una vez
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('No pudimos validar tu sesión en este momento. Intenta de nuevo; si sigue, toca "Salir" y vuelve a entrar.');
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
// Google no deja iniciar sesión dentro de navegadores integrados de apps (Facebook, Instagram, TikTok...)
const inApp = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\/|; wv\)/i.test(navigator.userAgent);
const err = m => { $('err').textContent = m || ''; };
if (inApp) { $('g').hidden = true; $('inapp').hidden = false; }
const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
$('g').onclick = async () => { err(); try { await signInWithPopup(auth, prov); } catch (e) { if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov); { if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) err('No se pudo iniciar sesión.'); } } };
getRedirectResult(auth).catch(() => {});
$('out').onclick = () => signOut(auth);
$('lfs').onclick = () => { const p = $('lfp'); const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('lfs').textContent = s ? 'Ocultar' : 'Ver'; };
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

let curUser = null, gen = 0, flowUid = null;
onAuthStateChanged(auth, async user => {
  if (user && user.uid === flowUid) return; // aviso repetido de la misma sesión: no se vuelve a dibujar la pantalla
  if (!user) {
    // Firebase a veces avisa "sin sesión" un instante (o desde otra pestaña): se espera y se vuelve a revisar antes de mostrar el formulario
    const g0 = gen; await new Promise(r => setTimeout(r, 1500)); if (g0 !== gen) return;
    const c = auth.currentUser; if (c) { if (c.uid === flowUid) return; user = c; }
  }
  const my = ++gen; flowUid = user ? user.uid : null;
  curUser = user;
  if (!user) $('boot').hidden = true;
  $('login').hidden = !!user; $('out').hidden = !user; $('tabs').hidden = true; $('box').hidden = true;
  ['home', 'products', 'orders', 'money', 'ship'].forEach(t => { $('tab-' + t).hidden = true; });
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
    if (me.plan.locked) return planScreen();
    $('tabs').hidden = false; planBar(); show('home');
  } catch (e) {
    $('box').hidden = false;
    $('box').innerHTML = `<h2>Panel no disponible</h2><p class="muted">${esc(e.message)}</p><p class="muted">Si ya te registraste, espera a que ASTOZ apruebe tu registro. Si no, <a href="/">regístrate como vendedor desde la tienda</a> (menú → Vende en ASTOZ).</p>`;
  } finally { $('boot').hidden = true; }
});
let shownTab = null;
function show(t, push = true) {
  if (push) { if (shownTab && shownTab !== t) history.pushState({ t }, ''); else history.replaceState({ t }, ''); }
  shownTab = t;
  ['home', 'products', 'orders', 'money', 'ship'].forEach(x => { $('tab-' + x).hidden = x !== t; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  err(); if (t === 'home') loadHome(); else if (t === 'products') loadProducts(); else if (t === 'ship') loadProfile(); else loadOrders();
}
addEventListener('popstate', e => { if (e.state?.t && me && !me.plan?.locked) show(e.state.t, false); });
$('tabs').onclick = e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) show(t); };


// ---- Inicio: resumen del negocio ----
let installEv = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; if (shownTab === 'home') installCard(); });
addEventListener('appinstalled', () => { installEv = null; const c = $('installCard'); if (c) c.remove(); });
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function installCard() {
  const box = $('installCard'); if (!box || standalone) return;
  if (installEv) box.innerHTML = '<img src="/icon-vendedor-192.png" alt=""><div><strong>Instala la app</strong>Ábrela como cualquier app, desde tu pantalla de inicio.</div><button id="doInstall" type="button">Instalar</button>';
  else if (isIOS) box.innerHTML = '<img src="/icon-vendedor-192.png" alt=""><div><strong>Instala la app</strong>Toca Compartir y luego "Agregar a pantalla de inicio".</div>';
  else box.innerHTML = '<img src="/icon-vendedor-192.png" alt=""><div><strong>Instala la app</strong>En el menú del navegador (⋮) elige "Instalar aplicación" o "Agregar a pantalla de inicio".</div>';
  box.hidden = false;
}
document.addEventListener('click', async e => {
  if (e.target.id === 'doInstall' && installEv) { installEv.prompt(); await installEv.userChoice.catch(() => {}); installEv = null; $('installCard').hidden = true; }
});
async function loadHome() {
  $('hlist').innerHTML = `<div class="hello"><h2>Hola, ${esc(me.storeName)}</h2><p>Esto es lo que pasa hoy en tu tienda.</p></div><div id="installCard" class="install" hidden></div><div class="kgrid" id="kg"><p class="muted">Cargando…</p></div>`;
  installCard();
  try {
    const [pr, od] = await Promise.all([api({ action: 'products' }), api({ action: 'orders' })]);
    products = pr.products; orders = od.orders; me.payouts = od.payouts || [];
    const toShip = orders.filter(o => !o.ship && !o.pickup).length, net = orders.reduce((n, o) => n + o.net, 0), paidOut = me.payouts.reduce((n, p) => n + p.amount, 0);
    const live = products.filter(p => !p.pending && p.available !== false).length, pend = products.filter(p => p.pending).length;
    $('kg').outerHTML = `<div class="kgrid"><button class="kc${toShip ? ' hot' : ''}" data-go="orders" type="button"><span>Pedidos por enviar</span><b>${toShip}</b></button><button class="kc" data-go="money" type="button"><span>Pendiente por depositar</span><b>${money(Math.max(0, net - paidOut))}</b></button><button class="kc" data-go="products" type="button"><span>Stickers publicados</span><b>${live}</b></button><button class="kc${pend ? ' hot' : ''}" data-go="products" type="button"><span>En revisión por ASTOZ</span><b>${pend}</b></button></div>
      <div class="quick"><button data-go="newP" type="button">+ Agregar sticker</button><button data-go="ship" type="button">Mi dirección de envío</button></div>
      <p class="muted" style="text-align:center">Tu tienda en línea: <a href="/#tienda/${encodeURIComponent(me.storeName)}" target="_blank" rel="noopener">ver cómo la ven tus clientes</a></p>`;
  } catch (e) { err(e.message); $('kg').outerHTML = ''; }
}
$('hlist').onclick = e => {
  const t = e.target.closest('[data-go]')?.dataset.go; if (!t) return;
  if (t === 'newP') { show('products'); setTimeout(() => openForm(null), 400); } else show(t);
};

// ---- Productos ----
const status = p => p.pending ? '<span class="pill wait">En revisión</span>' : p.available === false ? '<span class="pill off">Oculto</span>' : '<span class="pill ok">Publicado</span>';
async function loadProducts() {
  if (!$('plist').innerHTML) $('plist').innerHTML = '<p class="muted" style="text-align:center;padding:24px 0"><span class="spin" style="border-color:#d9d3ee;border-top-color:#6d28d9"></span> Cargando productos…</p>';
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
  if (!$('olist').innerHTML) $('olist').innerHTML = '<p class="muted" style="text-align:center;padding:24px 0"><span class="spin" style="border-color:#d9d3ee;border-top-color:#6d28d9"></span> Cargando pedidos…</p>';
  try { const r = await api({ action: 'orders' }); orders = r.orders; me.commission = r.commission; me.payouts = r.payouts || []; } catch (e) { return err(e.message); }
  const stuck = orders.filter(o => o.ship?.incomplete);
  if (stuck.length && !loadOrders.retry) { loadOrders.retry = 1; Promise.all(stuck.map(o => api({ action: 'refresh', orderId: o.id }).catch(() => {}))).then(() => { setTimeout(() => { loadOrders.retry = 0; }, 20000); loadOrders(); }); }
  const todo = orders.filter(o => !o.ship && !o.pickup).length;
  $('olist').innerHTML = (todo ? `<p class="muted" style="margin:0 0 10px"><strong>${todo}</strong> pedido${todo > 1 ? 's' : ''} por enviar</p>` : '') + (orders.map(o => {
    const st = o.status === 'entregado' ? ['Entregado', 'ok'] : o.pickup ? ['Recoge en local', 'wait'] : o.ship ? ['Enviado', 'ok'] : ['Por enviar', 'wait'];
    return `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><strong>${esc(o.folio)}</strong><span class="pill ${st[1]}">${st[0]}</span></div>
    <p style="margin:8px 0">${o.items.map(i => `${Number(i.qty)} × ${esc(i.name)}${i.color ? ' (' + esc(i.color) + ')' : ''}`).join('<br>')}</p>
    ${o.pickup ? '<p class="muted" style="margin:0 0 8px">💵 El cliente recoge y paga en efectivo en el local. Este pedido no lleva guía.</p>' : o.ship ? `<p class="muted" style="margin:0 0 8px">📦 ${esc(o.ship.carrier)}${o.ship.tracking ? ' · ' + esc(o.ship.tracking) : ' · preparando guía…'}</p>
      <div class="acts">${o.ship.labelUrl ? `<a class="main" href="${esc(o.ship.labelUrl)}" target="_blank" rel="noopener">Descargar guía</a>` : ''}${o.ship.trackingUrl ? `<a class="alt" href="${esc(o.ship.trackingUrl)}" target="_blank" rel="noopener">Rastrear</a>` : ''}</div>`
    : `<button class="main" data-guide="${esc(o.id)}" type="button">${o.buying ? 'Generando guía…' : 'Generar guía'}</button>
      <details><summary>Ya tengo mi propia guía</summary><form data-ship="${esc(o.id)}" class="row" style="align-items:end"><div><label>Paquetería</label><input name="carrier" required maxlength="40" placeholder="Estafeta"></div><div><label>No. de guía</label><input name="tracking" required maxlength="40"></div><button class="alt" style="grid-column:1/3" type="submit">Guardar guía</button></form></details>`}
    <details><summary>Datos del cliente</summary><p class="muted" style="margin:6px 0 0"><strong>${esc(o.name)}</strong> · ${esc(o.phone)}<br>${esc(o.address)}</p></details></div>`;
  }).join('') || '<div class="card empty">Aún no tienes pedidos pagados.<br>Cuando un cliente compre y ASTOZ confirme su pago, aparecen aquí.</div>');
  const sum = k => orders.reduce((n, o) => n + o[k], 0), gross = sum('amount'), net = sum('net'), paidOut = (me.payouts || []).reduce((n, p) => n + p.amount, 0);
  $('mlist').innerHTML = `<div class="stat"><div class="big"><span class="muted">Te corresponde</span><strong>${money(net)}</strong></div></div>
    <div class="card"><table class="bd"><tr><td>Ya depositado por ASTOZ</td><td class="pos">${money(paidOut)}</td></tr><tr><td><strong>Pendiente por depositar</strong></td><td><strong>${money(Math.max(0, net - paidOut))}</strong></td></tr></table>${(me.payouts || []).slice(0, 5).map(p => `<p class="muted" style="margin:6px 0 0">${new Date(p.at).toLocaleDateString('es-MX')} · ${money(p.amount)}${p.reference ? ' · ' + esc(p.reference) : ''}</p>`).join('')}</div>
    <div class="card"><table class="bd"><tr><td>Ventas</td><td>${money(gross)}</td></tr><tr><td>Envío cobrado a clientes</td><td class="pos">+${mx(sum('shipPaid'))}</td></tr><tr><td>Costo de tus guías</td><td class="neg">−${mx(sum('guideCost'))}</td></tr></table></div>
    ${orders.length ? `<h3 style="margin:18px 4px 8px;font-size:15px">Por pedido</h3>` : ''}${orders.map(o => `<details class="card" style="padding:12px 16px"><summary style="display:flex;justify-content:space-between;color:var(--tx);margin:0"><span>${esc(o.folio)}</span><strong>${money(o.net)}</strong></summary><table class="bd"><tr><td>Venta</td><td>${money(o.amount)}</td></tr><tr><td>Envío cobrado</td><td class="pos">+${mx(o.shipPaid)}</td></tr><tr><td>Guía</td><td class="neg">${o.ship?.auto ? '−' + mx(o.guideCost) : '$0.00'}</td></tr></table></details>`).join('')}
    <p class="muted">Solo pedidos con pago confirmado. ASTOZ te deposita a tu CLABE.</p>`;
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

// ---- Cuota mensual por usar la plataforma ----
const dt = ms => new Date(ms).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
function planBar() {
  const p = me.plan; $('planBar').innerHTML = '';
  if (p.state === 'por_vencer') $('planBar').innerHTML = `<div class="card" style="background:#fef3c7;border-color:#f6d98a"><strong>Tu cuota mensual vence ${p.daysLeft <= 1 ? 'mañana o hoy' : 'en ' + p.daysLeft + ' días'}</strong><p class="muted" style="margin:4px 0 10px">Paga $${p.amount} antes del ${dt(p.paidUntil)} para que tu cuenta siga abierta.</p><button class="main" type="button" id="payNow">${p.proofPending ? 'Ver mi comprobante' : 'Pagar ahora'}</button></div>`;
  else if (p.state === 'activa') $('planBar').innerHTML = `<p class="muted" style="margin:0 0 10px;text-align:center">Cuota al corriente hasta el ${dt(p.paidUntil)}</p>`;
  $('payNow')?.addEventListener('click', () => planScreen(true));
}
async function planScreen(fromActive) {
  err(); $('tabs').hidden = true; ['home', 'products', 'orders', 'money', 'ship'].forEach(t => { $('tab-' + t).hidden = true; }); $('planBar').innerHTML = '';
  const box = $('box'); box.hidden = false;
  let r; try { r = await api({ action: 'plan' }); } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  const pl = r.plan, back = fromActive ? '<button class="alt" type="button" id="backPanel" style="margin-top:10px;width:100%">Volver a mi panel</button>' : '';
  const fee = `<span class="pill wait">$${pl.amount} al mes</span>`;
  const info = `<p class="muted">Es la cuota por usar la plataforma ASTOZ (tu tienda, tu panel, guías y pedidos). <strong>No es una membresía.</strong> Se paga cada mes y te avisamos 3 días antes de que venza.</p>`;
  const done = () => { box.innerHTML += ''; };
  const pay = () => {
    box.innerHTML = `<h2>Datos para pagar</h2>${fee}<p class="muted" style="margin-top:8px">Haz una transferencia SPEI de <strong>$${pl.amount}</strong> y sube tu comprobante.</p>
      <table class="bd"><tr><td>Beneficiario</td><td>${esc(r.bank.beneficiary)}</td></tr><tr><td>Banco</td><td>${esc(r.bank.bank)}</td></tr><tr><td>CLABE</td><td><strong>${esc(r.bank.clabe)}</strong></td></tr><tr><td>Concepto</td><td>${esc(r.concept)}</td></tr><tr><td>Monto</td><td><strong>$${pl.amount}.00</strong></td></tr></table>
      ${pl.lastRejection ? `<p class="muted" style="color:#b91c1c">Tu comprobante anterior no se pudo validar: ${esc(pl.lastRejection)}</p>` : ''}
      <label>Comprobante de pago (foto o captura)</label><input type="file" id="pf" accept="image/*"><label>Referencia o clave de rastreo (opcional)</label><input id="pr" maxlength="60">
      <button class="main" type="button" id="sendPay" style="margin-top:14px">Enviar comprobante</button>${back}`;
    $('sendPay').onclick = async () => {
      const f = $('pf').files[0]; if (!f) return err('Selecciona la foto de tu comprobante.');
      $('sendPay').disabled = true; err();
      try { await api({ action: 'planProof', image: await shrink(f, 1100, .72), reference: $('pr').value }); planScreen(fromActive); } catch (x) { err(x.message); $('sendPay').disabled = false; }
    };
    $('backPanel')?.addEventListener('click', () => location.reload());
  };
  if (pl.proofPending) {
    box.innerHTML = `<h2>Comprobante en revisión</h2><span class="pill wait">En revisión</span><p class="muted" style="margin-top:8px">Recibimos tu comprobante. En cuanto ASTOZ confirme tu pago, tu cuenta se abre y te llega un correo.</p><button class="alt" type="button" id="recheck" style="width:100%">Revisar de nuevo</button>${back}`;
    $('recheck').onclick = () => location.reload(); $('backPanel')?.addEventListener('click', () => location.reload()); return;
  }
  if (pl.state === 'sin_aceptar') {
    box.innerHTML = `<h2>Activa tu cuenta</h2>${fee}${info}<p class="muted">Para empezar a vender, acepta el pago mensual y envía tu primer pago.</p>
      <button class="main" type="button" id="acc" style="margin-top:10px">Aceptar pago mensual</button><button class="danger" type="button" id="rej" style="margin-top:10px;width:100%">Rechazar</button>`;
    $('acc').onclick = async () => { try { await api({ action: 'planAccept' }); pay(); } catch (x) { err(x.message); } };
    $('rej').onclick = async () => { if (!confirm('Si rechazas, tu cuenta se cierra temporalmente y tus stickers se ocultan hasta que pagues. ¿Rechazar?')) return; try { await api({ action: 'planReject' }); planScreen(); } catch (x) { err(x.message); } };
    return;
  }
  if (pl.state === 'activa' || pl.state === 'por_vencer') return pay();
  box.innerHTML = `<h2>${pl.state === 'vencida' ? 'Tu cuota venció' : 'Cuenta cerrada temporalmente'}</h2><span class="pill off">En pausa</span>${info}<p class="muted">${pl.state === 'vencida' ? `Venció el ${dt(pl.paidUntil)}. ` : ''}Tus stickers están ocultos y no puedes recibir pedidos nuevos hasta que pagues.</p><button class="main" type="button" id="payGo" style="margin-top:10px">Pagar $${pl.amount} y reactivar</button>`;
  $('payGo').onclick = async () => { try { await api({ action: 'planAccept' }); } catch {} pay(); };
}

// Si algo inesperado falla en pantalla, se avisa con claridad en lugar de quedarse trabado en silencio
addEventListener('unhandledrejection', e => { if (e.reason?.name === 'AbortError') return; err('Algo no salió como esperábamos. Intenta de nuevo; si sigue, cierra y abre la app.'); console.warn(e.reason); });
addEventListener('error', e => { if (e.error && e.message && !/ResizeObserver/.test(e.message)) { err('Algo no salió como esperábamos. Intenta de nuevo; si sigue, cierra y abre la app.'); console.warn(e.error || e.message); } });
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
