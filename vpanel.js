// Panel del vendedor: cada vendedor solo ve y modifica lo suyo (el servidor lo valida con su cuenta)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signInWithEmailAndPassword, signInWithCustomToken, getRedirectResult, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, collection, query, where, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, money, esc } from './config.js';
import { mountChat } from './chat-ui.js';
import { openPack, withPacks } from './pack.js';

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
const $ = id => document.getElementById(id);
let palette = [], products = [], me = null, orders = [], boxes = [];
const IC = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.5L12 12.5l8.7-5M12 12.5V21"/>',
  bag: '<rect x="4" y="6" width="16" height="15" rx="3"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6M9 12h6"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M8 15l3-3 2 2 3-4"/>',
  truck: '<path d="M2 6h11v10H2zM13 9h4.5L21 12.5V16h-8"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  cart: '<path d="M3 4h2l2.4 11h10.2L20 8H6"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>',
  chart: '<path d="M4 20v-5M10 20v-8M16 20v-6M3 9l6-5 4 3 7-5"/>',
  star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.4 6.4 20.3l1.1-6.2L3 9.7l6.2-.9z"/>',
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="3"/><path d="M16 13.5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  go: '<path d="M9 5l7 7-7 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  sort: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  dots: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  store: '<path d="M3 9l2-5h14l2 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 17v.3"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  out: '<path d="M14 4H5v16h9M10 12h11M17 8l4 4-4 4"/>'
};
const I = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
document.querySelectorAll('[data-ic]').forEach(e => e.insertAdjacentHTML('afterbegin', I(e.dataset.ic)));
const TABS = ['home', 'products', 'orders', 'money', 'ship', 'config', 'chat'];
const WA = t => 'https://wa.me/529841343905?text=' + encodeURIComponent(t);
const sold = o => !o.pickup || o.status === 'entregado'; // el efectivo cuenta como venta hasta que se cobra
// Seguimiento en el local: 0 pedido realizado, 1 en preparación, 2 listo para recoger, 3 entregado
const pickStep = o => o.status === 'entregado' ? 3 : o.status !== 'en preparación' ? 0 : o.ready ? 2 : 1;
const track = o => `<ol class="pks">${['Pedido realizado', 'En preparación', 'Listo para recoger', 'Entregado'].map((t, i) => `<li class="${i < pickStep(o) || pickStep(o) === 3 ? 'done' : i === pickStep(o) ? 'now' : ''}">${t}</li>`).join('')}</ol>`;
function pickActions(o) {
  if (o.status === 'entregado') return `${track(o)}<p class="note">Cobrado en efectivo y entregado. Ese dinero es tuyo: ASTOZ no lo deposita.</p>`;
  const step = pickStep(o);
  if (step < 2) return `${track(o)}<button class="main" type="button" data-step="${step ? 'listo' : 'preparando'}" data-id="${esc(o.id)}">${step ? 'Ya está listo para recoger' : 'Empezar a preparar'}</button><p class="muted">Al tocarlo le avisamos al cliente.</p>`;
  return `${track(o)}<form data-cash="${esc(o.id)}"><p class="muted">Cuando llegue, pídele su <strong>código de pedido</strong> (empieza con REF), escríbelo y cóbrale ${money(o.amount)}.</p><input name="code" required maxlength="14" placeholder="Código del cliente (REF…)" autocomplete="off" autocapitalize="characters" class="up"><button class="main" type="submit">Verificar código y entregar</button></form>`;
}
const thumb = o => { const p = products.find(x => x.name === o.items[0]?.name); return `<span class="th">${p?.image ? `<img src="${esc(p.image)}" alt="">` : I('box')}</span>`; };
function ostat(o) { return o.status === 'entregado' ? ['Entregado', 'ok', 'done'] : o.pickup ? [['Pedido nuevo', 'wait', 'pick'], ['En preparación', 'todo', 'pick'], ['Listo para recoger', 'sent', 'pick']][pickStep(o)] : o.ship ? ['Enviado', 'sent', 'sent'] : ['Por enviar', 'todo', 'todo']; }
const when = ms => ms ? new Date(ms).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) + ' · ' + new Date(ms).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
const total = (list, f) => list.reduce((n, o) => n + f(o), 0);
const DAY = 86400000;
// Cambio de los últimos 30 días contra los 30 anteriores; si antes no hubo nada, no se muestra porcentaje
function trend(list, f, at = o => o.createdAt) {
  const now = Date.now(), a = total(list.filter(o => at(o) > now - 30 * DAY), f), b = total(list.filter(o => at(o) <= now - 30 * DAY && at(o) > now - 60 * DAY), f);
  if (!b) return '';
  const p = Math.round((a - b) / b * 100);
  return `<em class="${p < 0 ? 'down' : ''}">${p < 0 ? '↘' : '↗'} ${p > 0 ? '+' : ''}${p}%</em>`;
}
// Saldo: siempre es el total pendiente; el periodo elegido solo cambia el desglose de ventas, envíos y guías
function balance(list) {
  const online = list.filter(o => !o.pickup);
  const sales = total(online, o => o.amount), ship = total(online, o => o.shipPaid || 0), guides = total(online, o => o.guideCost || 0), fees = total(online, o => o.fee || 0);
  const hold = total(orders.filter(o => !o.pickup), o => o.shipHold || 0), asked = me.deposit;
  const diff = Math.round((total(orders, o => o.net) - total(me.payouts || [], p => p.amount)) * 100) / 100, pend = Math.max(0, diff);
  const paid = total(me.payouts || [], p => p.amount);
  const uncollected = total(online, o => o.uncollected || 0);
  const line = (label, n, sign) => `<li><span>${label}</span><b>${sign}${money(n)}</b></li>`;
  return `<div class="bal"><div class="hero"><p>Total a depositarte</p><b>${money(pend)}</b>${pend > 0.009 ? '' : '<span>Al corriente</span>'}</div>
    <div class="card"><ul class="desg">${line('Ventas en línea', sales, '')}${line('Envíos de pedidos enviados', ship, '+')}${line('Costo de guías', guides, '−')}${fees ? line('Comisión', fees, '−') : ''}${uncollected > 0.009 ? line('Aún sin cobrar al cliente', uncollected, '−') : ''}${line('Ya depositado', paid, '−')}</ul>${hold > 0.009 ? `<p class="hi">Envío por confirmar: ${money(hold)} menos la guía</p>` : ''}${asked ? `<p class="hi">Solicitud enviada el ${new Date(asked.at).toLocaleDateString('es-MX')} por ${money(asked.amount)}</p>` : ''}${diff < 0 ? `<p class="hi">Hay ${money(-diff)} que se descontarán de tus próximas ventas.</p>` : ''}</div>
    ${pend > 0.009 && !(asked && Math.abs(asked.amount - pend) < 0.01) ? `<button class="lime" type="button" data-deposit="${esc(money(pend))}">${asked ? 'Actualizar solicitud' : 'Solicitar depósito'}</button>` : ''}</div>`;
}

// Un administrador entra con su cuenta a ?ver=<vendedor> para ayudarle; el servidor limita lo que puede hacer
const AS = new URLSearchParams(location.search).get('ver') || '';
if (AS) document.body.classList.add('asadmin');
async function api(body) {
  const send = async force => {
    const u = auth.currentUser || curUser; if (!u) throw new Error('Tu sesión terminó. Entra de nuevo.');
    return fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorPanel', idToken: await u.getIdToken(force), ...(AS && { as: AS }), ...body }) });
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
$('g').onclick = async () => { err(); opened(); try { await signInWithPopup(auth, prov); } catch (e) { if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov); { if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) err('No se pudo iniciar sesión.'); } } };
getRedirectResult(auth).catch(() => {});
$('lfs').onclick = () => { const p = $('lfp'); const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('lfs').textContent = s ? 'Ocultar' : 'Ver'; };
$('lf').onsubmit = async e => {
  e.preventDefault(); err(); const f = e.target.elements; opened();
  try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.pass.value); } catch (x) {
    err({ 'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos o usa "Olvidé mi contraseña".', 'auth/network-request-failed': 'Sin conexión. Revisa tu internet.', 'auth/user-disabled': 'Esta cuenta está deshabilitada.' }[x.code] || 'Correo o contraseña incorrectos.');
  }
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
  stopLive();
  curUser = user;
  if (!user) $('boot').hidden = true;
  $('login').hidden = !!user; $('gate').hidden = true; $('bio').hidden = !huellaUid(); clearInterval(codeT); $('tabs').hidden = true; $('box').hidden = true; $('sheet').hidden = true; document.body.classList.toggle('in', !!user); delete document.body.dataset.t;
  TABS.forEach(t => { $('tab-' + t).hidden = true; });
  if (!user) return;
  try {
    const stale = () => my !== gen;
    if (AS) return await enter(user, my); // ver el panel de un vendedor: sin registro ni huella propios
    const st = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorStatus', idToken: await user.getIdToken() }) }).then(r => r.ok ? r.json() : { _fail: 1 }).catch(() => ({ _fail: 1 }));
    if (stale()) return;
    if (st._fail) { $('box').hidden = false; $('box').innerHTML = '<h2>No pudimos revisar tu estado</h2><p class="muted">Revisa tu conexión e intenta de nuevo.</p><button class="main" type="button" onclick="location.reload()">Reintentar</button>'; return; }
    if (st.status === null) return notVendor(user);
    if (st.status !== 'aprobado') {
      if (st.status === 'revision') watchApproval(user, my);
      $('box').hidden = false;
      $('box').innerHTML = (st.status === 'revision' ? `<h2>Registro en revisión</h2><span class="pill wait">En revisión</span><p class="muted">Recibimos tu registro como <strong>${esc(st.storeName)}</strong>. Estamos revisando tus datos y documentos. También te avisaremos por correo.</p>`
        : `<h2>Registro no aprobado</h2><span class="pill off">Rechazado</span><p class="muted">${esc(st.reason || 'Revisa tus datos.')}</p><a class="lime" href="/vender.html#registro">Corregir y volver a enviar</a>`) + '<button class="line" type="button" id="switchAcc">Entrar con otra cuenta</button>';
      $('switchAcc').onclick = () => signOut(auth);
      return;
    }
    if (huellaUid() === user.uid && !isOpen()) return lockScreen(user);
    await enter(user, my);
  } catch (e) {
    $('box').hidden = false;
    $('box').innerHTML = `<h2>Panel no disponible</h2><p class="muted">${esc(e.message)}</p><button class="lime" type="button" onclick="location.reload()">Reintentar</button>`;
  } finally { $('boot').hidden = true; }
});

async function enter(user, my) {
    me = await api({ action: 'me' });
    if (my !== gen) return;
    $('av').textContent = initials();
    const pal = await getDoc(doc(db, 'settings', 'colors')).catch(() => null);
    palette = pal?.exists() ? pal.data().list || [] : [];
    if (me.plan.locked) return planScreen();
    $('tabs').hidden = false; if (!AS) planBar(); show('home'); startLive(AS || user.uid);
    if (AS) return asBar();
    if (location.hash === '#chat') show('chat'); else checkUnread();
}

function asBar() {
  if ($('asBar')) return;
  document.body.insertAdjacentHTML('afterbegin', `<div id="asBar">Viendo como admin: <b>${esc(me.storeName)}</b> <a href="/empresa.html">Salir</a></div>`);
}

// ---- Entrada: cuenta sin registro y código por correo ----
let codeT = null;
const LOGO = '<img class="logo" src="/tema/logo.webp" alt="ASTOZ">';
function notVendor(user) {
  const g = $('gate'); g.hidden = false; g.className = 'scr center';
  g.innerHTML = `${LOGO}<div class="mid"><h1>Este correo no tiene<br>cuenta de vendedor</h1><p class="sub">${esc(user.email || '')}</p><button class="lime" type="button" id="other">Usar otro correo</button><a class="txt" href="/vender.html#registro">Crear cuenta de vendedor</a></div>`;
  $('other').onclick = () => signOut(auth);
}
function lockScreen(user) {
  const g = $('gate'); g.hidden = false; g.className = 'scr center';
  g.innerHTML = `${LOGO}<div class="mid"><h1>Entra con tu huella</h1><p class="sub">${esc(user.email || '')}</p><p class="cerr" id="berr" role="alert"></p><button class="lime" type="button" id="unlock">Usar huella</button><button class="txt" type="button" id="usePw">Entrar con contraseña</button></div>`;
  $('unlock').onclick = async () => {
    $('unlock').disabled = true; $('berr').textContent = '';
    try {
      const uid = await bioAssert();
      if (uid !== user.uid) return; // era la huella de otra cuenta: Firebase ya cambió de sesión y vuelve a dibujar
      g.hidden = true; $('boot').hidden = false;
      await enter(user, gen).catch(panelError);
      $('boot').hidden = true;
    } catch (e) { $('berr').textContent = bioMessage(e); $('unlock').disabled = false; }
  };
  $('usePw').onclick = () => signOut(auth);
}
const panelError = x => { $('box').hidden = false; $('box').innerHTML = `<h2>Panel no disponible</h2><p class="muted">${esc(x.message)}</p><button class="lime" type="button" onclick="location.reload()">Reintentar</button>`; };

// ---- Recuperar contraseña con código por correo ----
$('forgot').onclick = () => recover($('lf').elements.email.value.trim());
function recover(email) {
  err(); $('login').hidden = true; clearInterval(codeT);
  const g = $('gate'); g.hidden = false; g.className = 'scr';
  const back = () => { clearInterval(codeT); g.hidden = true; $('login').hidden = false; };
  g.innerHTML = `${LOGO}<h1>Recupera tu contraseña</h1><p class="sub">Te enviamos un código de 6 dígitos a tu correo</p>
    <form id="rf" novalidate><input id="rmail" type="email" inputmode="email" autocomplete="email" placeholder="Correo" aria-label="Correo" value="${esc(email)}"><p class="cerr" id="cerr" role="alert"></p><button class="lime" type="submit" id="rsend">Enviar código</button></form>
    <button class="txt" type="button" id="rback">Volver</button>`;
  $('rback').onclick = back;
  $('rf').onsubmit = async e => {
    e.preventDefault(); const mail = $('rmail').value.trim().toLowerCase(); $('rsend').disabled = true; $('cerr').textContent = '';
    try { const r = await access({ action: 'resetSend', email: mail }); codeScreen(mail, r.expiresAt, back); }
    catch (x) { $('cerr').textContent = x.message; $('rsend').disabled = false; }
  };
}
function codeScreen(email, expiresAt, back) {
  const g = $('gate');
  g.innerHTML = `${LOGO}<h1>Confirma que eres tú</h1><p class="sub">Si ${esc(email)} es de un vendedor,<br>le llegó un código de 6 dígitos</p>
    <form id="cf6" novalidate><label class="code"><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Código de 6 dígitos">${'<i></i>'.repeat(6)}</label>
    <p class="sub" id="exp"></p><input id="npw" type="password" autocomplete="new-password" placeholder="Nueva contraseña (mín. 6)" aria-label="Nueva contraseña"><p class="cerr" id="cerr" role="alert"></p><button class="lime" type="submit" id="val">Cambiar contraseña</button></form>
    <p class="foot">¿No te llegó?<button type="button" id="resend">Reenviar código</button></p>
    <p class="legal">Nunca compartas este código con nadie<br><button type="button" id="rback">Volver</button></p>`;
  const input = $('code'), cells = [...g.querySelectorAll('.code i')];
  const paint = () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); cells.forEach((c, i) => { c.textContent = input.value[i] || ''; c.classList.toggle('on', i === Math.min(input.value.length, 5) && document.activeElement === input); }); };
  input.oninput = () => { $('cerr').textContent = ''; paint(); }; input.onfocus = input.onblur = paint;
  const count = until => {
    clearInterval(codeT);
    const tick = () => { const s = Math.max(0, Math.round((until - Date.now()) / 1000)); if (!$('exp')) return clearInterval(codeT); $('exp').textContent = s ? `El código vence en ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : 'El código venció. Pide uno nuevo.'; };
    tick(); codeT = setInterval(tick, 1000);
    $('resend').disabled = true; setTimeout(() => { if ($('resend')) $('resend').disabled = false; }, 60000);
  };
  $('resend').onclick = async () => { $('resend').disabled = true; try { count((await access({ action: 'resetSend', email })).expiresAt); } catch (e) { $('cerr').textContent = e.message; $('resend').disabled = false; } };
  $('rback').onclick = back;
  $('cf6').onsubmit = async e => {
    e.preventDefault();
    const password = $('npw').value;
    if (input.value.length !== 6) return ($('cerr').textContent = 'Escribe los 6 dígitos.');
    if (password.length < 6) return ($('cerr').textContent = 'La contraseña debe tener al menos 6 caracteres.');
    $('val').disabled = true;
    try {
      await access({ action: 'resetConfirm', email, code: input.value, password });
      huellaSet(''); clearInterval(codeT); opened();
      await signInWithEmailAndPassword(auth, email, password);
    } catch (x) { $('cerr').textContent = x.message; if (/[Cc]ódigo/.test(x.message)) { input.value = ''; paint(); } $('val').disabled = false; }
  };
  count(expiresAt); input.focus(); paint();
}

// ---- Entrar con huella (passkey: la huella nunca sale del teléfono) ----
const bioOK = !!(window.PublicKeyCredential && navigator.credentials && window.AuthenticatorAttestationResponse?.prototype.getPublicKey);
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = v => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const store = (s, k, v) => { try { if (v === undefined) return s.getItem(k) || ''; if (v) s.setItem(k, v); else s.removeItem(k); } catch {} return ''; };
function huellaUid() { return bioOK ? store(localStorage, 'astoz_huella') : ''; }
function huellaSet(uid) { store(localStorage, 'astoz_huella', uid); if (!uid) store(localStorage, 'astoz_huella_id', ''); }
function opened() { store(sessionStorage, 'astoz_abierto', '1'); }
function isOpen() { return !!store(sessionStorage, 'astoz_abierto'); }
const bioMessage = e => e.name === 'NotAllowedError' ? 'No se confirmó la huella. Toca de nuevo.' : e.name === 'InvalidStateError' ? 'Este dispositivo ya tiene la huella registrada.' : e.message;
async function access(body) {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorLogin', ...body }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar. Revisa tu conexión.');
  return data;
}
async function bioAssert() {
  const { challenge } = await access({ action: 'bioStart' }), id = store(localStorage, 'astoz_huella_id');
  const c = await navigator.credentials.get({ publicKey: { challenge: unb64(challenge), userVerification: 'required', timeout: 60000, ...(id && { allowCredentials: [{ type: 'public-key', id: unb64(id) }] }) } });
  let r;
  try { r = await access({ action: 'bioLogin', id: c.id, clientData: b64(c.response.clientDataJSON), authData: b64(c.response.authenticatorData), signature: b64(c.response.signature) }); }
  catch (e) { if (/ya no está activa/.test(e.message)) huellaSet(''); throw e; }
  opened(); huellaSet(r.uid); store(localStorage, 'astoz_huella_id', c.id);
  await signInWithCustomToken(auth, r.token);
  return r.uid;
}
async function bioRegister() {
  const { challenge } = await api({ action: 'bioOptions' });
  const c = await navigator.credentials.create({ publicKey: {
    challenge: unb64(challenge), rp: { name: 'ASTOZ Vendedores' },
    user: { id: new TextEncoder().encode(curUser.uid), name: curUser.email || me.storeName, displayName: me.storeName },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, timeout: 60000 } });
  await api({ action: 'bioSave', id: c.id, clientData: b64(c.response.clientDataJSON), authData: b64(c.response.getAuthenticatorData()), publicKey: b64(c.response.getPublicKey()) });
  huellaSet(curUser.uid); store(localStorage, 'astoz_huella_id', c.id); opened();
}
if (huellaUid()) $('bio').hidden = false;
$('bio').onclick = async () => { err(); try { await bioAssert(); } catch (e) { err(bioMessage(e)); if (!huellaUid()) $('bio').hidden = true; } };
function bioCard() {
  const box = $('bioCard'); if (!box || !bioOK) return;
  const on = huellaUid() === curUser.uid;
  box.hidden = false;
  box.innerHTML = `<div><strong>${on ? 'Huella activada' : 'Entra con tu huella'}</strong>${on ? 'Se pide al abrir el panel en este dispositivo' : 'Sin escribir tu contraseña cada vez'}</div><button type="button" data-bio="${on ? 'off' : 'on'}">${on ? 'Quitar' : 'Activar'}</button>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-bio]'); if (!b) return;
  b.disabled = true; err();
  try {
    if (b.dataset.bio === 'off') { if (!confirm('¿Quitar la huella de tu cuenta?')) { b.disabled = false; return; } await api({ action: 'bioOff' }); huellaSet(''); }
    else await bioRegister();
    $('bio').hidden = !huellaUid();
    if (shownTab === 'home') renderHome(); else bioCard();
  } catch (x) { err(bioMessage(x)); alert(bioMessage(x)); b.disabled = false; }
});

let shownTab = null;
const person = () => (curUser?.displayName || me?.storeName || 'A').trim();
const initials = () => person().split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('');
function show(t, push = true) {
  if (push) { if (shownTab && shownTab !== t) history.pushState({ t }, ''); else history.replaceState({ t }, ''); }
  shownTab = t;
  TABS.forEach(x => { $('tab-' + x).hidden = x !== t; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  document.body.dataset.t = t;
  if (t === 'products') closeForm();
  if (t === 'money') histView = false;
  scrollTo(0, 0); err(); $('sheet').hidden = true;
  ({ home: loadHome, products: loadProducts, orders: loadOrders, money: loadOrders, ship: loadProfile, config: drawConfig, chat: openChat })[t]();
  if (t !== 'chat') { stopChat?.(); stopChat = null; }
}
addEventListener('popstate', e => { if (e.state?.t && me && !me.plan?.locked) show(e.state.t, false); });
$('tabs').onclick = e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) show(t); };
$('logoH').onclick = () => { if (me && !me.plan?.locked) show('home'); };
$('av').onclick = () => { if (me && !me.plan?.locked) show('config'); else signOut(auth); };
// ---- Chat con el desarrollador ----
let stopChat = null, unread = 0, chatDraft = '';
function setUnread(n) { unread = n; $('helpN').textContent = n || ''; const c = $('helpCard'); if (c) c.outerHTML = helpCard(); }
const helpCard = () => `<div class="card help${unread ? ' new' : ''}" id="helpCard"><div><strong>${unread ? 'El desarrollador te contestó' : 'Chat con el desarrollador'}</strong><small>${unread ? 'Tienes un mensaje sin leer' : '¿Dudas o algo falla? Escríbenos aquí'}</small></div><button type="button" class="lime" data-go="chat">${unread ? 'Ver' : 'Escribir'}</button></div>`;
$('helpTop').onclick = () => { if (me && !me.plan?.locked) show('chat'); };
function openChat() {
  stopChat?.();
  setUnread(0);
  stopChat = mountChat($('chbox'), { load: () => api({ action: 'chat' }), send: text => api({ action: 'chatSend', text }), mine: 'v', draft: chatDraft, empty: 'Cuéntale tu duda o problema al desarrollador. Aquí mismo te contesta.' });
  chatDraft = '';
  $('chHint').hidden = pushOK && Notification.permission === 'granted';
}
async function checkUnread() {
  if (!me || me.plan?.locked || !auth.currentUser || document.hidden || shownTab === 'chat') return;
  try { setUnread((await api({ action: 'chatUnread' })).unread); if (shownTab === 'config') $('chatN').textContent = unread || ''; } catch {}
}
setInterval(checkUnread, 30000);
$('chGo').onclick = () => show('config');
document.addEventListener('click', e => {
  const d = e.target.closest('[data-deposit]'); if (!d || !confirm(`¿Solicitar el depósito de ${d.dataset.deposit}?`)) return;
  d.disabled = true;
  api({ action: 'depositAsk' }).then(r => {
    me.deposit = r.deposit; ordersSig = '';
    alert(`Solicitud de depósito enviada por ${money(r.deposit.amount)}.`);
    if (shownTab === 'home') renderHome(); else if (shownTab === 'money') drawMoney(); else show(shownTab);
  }).catch(err => { alert(err.message); d.disabled = false; });
});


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
// Avisos de pedidos nuevos en el celular (notificaciones push)
const pushOK = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function subscribePush() {
  const w = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  let sub = await w.pushManager.getSubscription();
  if (!sub) { const { publicKey } = await (await fetch('/api/push')).json(), raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')); sub = await w.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) }); }
  await api({ action: 'pushsub', subscription: sub.toJSON() });
}
function pushReady(box) {
  box.hidden = false;
  box.innerHTML = '<div><strong>Avisos activados</strong>Te avisamos de cada pedido nuevo</div><button id="testPush" type="button">Probar</button>';
}
function pushCard() {
  const box = $('pushCard'); if (!box) return;
  if (pushOK && Notification.permission === 'granted') { // ya activados: liga este dispositivo a tu tienda y deja probarlo
    subscribePush().then(() => pushReady(box), () => { box.hidden = false; box.innerHTML = '<div><strong>Avisos sin conectar</strong>No se pudo registrar este dispositivo.</div><button id="doPush" type="button">Reintentar</button>'; });
    return;
  }
  box.hidden = false;
  box.innerHTML = pushOK ? '<div><strong>Entérate al instante de cada pedido</strong>Activa los avisos y te llegan a este dispositivo cuando alguien compre.</div><button id="doPush" type="button">Activar</button>' : '<div><strong>Avisos de pedidos</strong>En iPhone: toca Compartir, “Agregar a pantalla de inicio” y abre el panel desde ahí para activarlos.</div>';
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'testPush') return;
  const b = e.target, text = b.parentElement.querySelector('div'); b.disabled = true;
  try {
    const { sent } = await api({ action: 'pushtest' });
    text.innerHTML = `<strong>Prueba enviada a ${Number(sent)} dispositivo${sent === 1 ? '' : 's'}</strong>Si no aparece aquí, revisa que las notificaciones del navegador estén permitidas en los ajustes del equipo.`;
  } catch { text.innerHTML = '<strong>No se pudo enviar la prueba</strong>Revisa tu internet e inténtalo de nuevo.'; }
  b.disabled = false;
});
document.addEventListener('click', async e => {
  if (e.target.id !== 'doPush') return;
  const b = e.target; b.disabled = true;
  try { if (await Notification.requestPermission() !== 'granted') throw new Error('permiso'); await subscribePush(); pushReady($('pushCard')); }
  catch (x) { b.disabled = false; $('pushCard').querySelector('div').insertAdjacentHTML('beforeend', '<br><span style="color:#b91c1c">' + (x.message === 'permiso' ? 'Permite las notificaciones en tu navegador y vuelve a tocar.' : 'No se pudo activar. Intenta de nuevo.') + '</span>'); }
});
async function loadHome() {
  if (!$('kg')) $('hlist').innerHTML = '<div id="kg"><p class="wait-msg"><span class="spin"></span> Cargando tu resumen…</p></div>';
  try {
    const [pr, od] = await Promise.all([api({ action: 'products' }), api({ action: 'orders' })]);
    products = pr.products; setOrders(od);
    renderHome();
  } catch (e) { err(e.message); $('hlist').innerHTML = ''; }
}
const owed = () => Math.max(0, Math.round((total(orders, o => o.net) - total(me.payouts || [], p => p.amount)) * 100) / 100);
function renderHome() {
  if (!$('kg')) return;
  const gross = total(orders.filter(sold), o => o.amount), pend = owed(), paid = total(me.payouts || [], p => p.amount);
  const state = pend > 0.009 ? `<button type="button" data-go="money">Por depositarte: ${money(pend)} ›</button>` : paid > 0 ? '<span>Ya depositado en tu cuenta</span>' : gross > 0 ? '<span>Al corriente</span>' : '<span>Aún sin ventas</span>';
  const card = (o, label) => {
    const pieces = o.items.reduce((n, i) => n + Number(i.qty) * (i.pieces || 1), 0);
    return `<div class="card todo">${thumb(o)}<div><strong>${esc(o.items[0]?.name || o.folio)}${o.items.length > 1 ? ` y ${o.items.length - 1} más` : ''}</strong><small>${pieces} ${pieces === 1 ? 'pieza' : 'piezas'} · ${new Date(o.createdAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</small></div><button class="lime" type="button" data-open="${esc(o.id)}">${label}</button></div>`;
  };
  const group = (title, key, label) => { const list = orders.filter(o => ostat(o)[2] === key); return list.length ? `<h3 class="grp">${title}</h3>${list.slice(0, 3).map(o => card(o, label)).join('')}${list.length > 3 ? `<button class="txt" type="button" data-go="orders">Ver los ${list.length}</button>` : ''}` : ''; };
  const needLoc = me.cash && !me.hasLoc ? '<div class="card warn"><strong>Falta la ubicación de tu local</strong><p class="muted">Tus clientes no verán el pago en efectivo hasta que la registres.</p><button class="line" data-go="ship" type="button">Configurar mi local</button></div>' : '';
  const offer = bioOK && huellaUid() !== curUser.uid ? '<div class="card install"><div><strong>Entra con tu huella</strong>Sin escribir tu contraseña cada vez</div><button type="button" data-bio="on">Activar</button></div>' : '';
  $('kg').innerHTML = `<div class="hero"><p>Vendido</p><b>${money(gross)}</b>${state}</div>${helpCard()}${offer}${needLoc}
    ${group('Por enviar', 'todo', 'Generar guía')}${group('Para recoger en tu local', 'pick', 'Ver seguimiento')}
    <button class="line add" type="button" data-new>+ &nbsp;Agregar sticker</button>`;
}
function openOrder(id) {
  ofil = 'all'; $('oq').value = ''; show('orders'); drawOrders();
  const d = $('olist').querySelector(`details.oc[data-id="${CSS.escape(id)}"]`);
  if (d) { d.open = true; d.scrollIntoView({ block: 'start' }); }
}
$('hlist').onclick = e => {
  const o = e.target.closest('[data-open]'); if (o) return openOrder(o.dataset.open);
  if (e.target.closest('[data-new]')) { show('products'); return openForm(null); }
  const t = e.target.closest('[data-go]')?.dataset.go; if (t) show(t);
};


// ---- Productos ----
const pstate = p => p.pending ? ['En revisión', 'wait', 'pend'] : p.available === false ? ['Oculto', 'off', 'off'] : ['Activo', 'ok', 'live'];
let pfil = 'all', psort = 'name';
function drawProducts() {
  const q = $('pq').value.trim().toLowerCase(), cnt = k => products.filter(p => pstate(p)[2] === k).length;
  const tabs = [['all', 'Todos', products.length], ['live', 'Activos', cnt('live')], ['pend', 'En revisión', cnt('pend')], ['off', 'Ocultos', cnt('off')]].filter(t => t[0] !== 'off' || t[2]);
  if (!tabs.some(t => t[0] === pfil)) pfil = 'all';
  const stockOf = p => Number(p.stock) || 0;
  const list = withPacks(products).filter(p => (pfil === 'all' || pstate(p)[2] === pfil) && [p.name, p.category].join(' ').toLowerCase().includes(q));
  if (psort === 'stock') list.sort((a, z) => stockOf(a) - stockOf(z));
  if (psort === 'price') list.sort((a, z) => z.price - a.price);
  if (psort === 'name') list.sort((a, z) => a.name.localeCompare(z.name, 'es'));
  drawWsBtn();
  $('plist').innerHTML = `<div class="chips">${tabs.map(t => `<button type="button" class="chip${t[0] === pfil ? ' on' : ''}" data-pf="${t[0]}">${t[1]} (${t[2]})</button>`).join('')}</div>
    <div class="rows">${list.map(p => { const st = pstate(p), n = stockOf(p); return `<div class="card pc"><span class="th">${p.image ? `<img src="${esc(p.image)}" alt="">` : I('box')}</span>
      <div class="pb"><strong>${esc(p.name)}</strong><small>${p.category ? esc(p.category) + ' · ' : ''}<span class="${n <= 3 ? 'low' : ''}">${p.pack && p.stock === null ? `Incluye ${p.pieces}` : n ? `Quedan ${n}` : 'Agotado'}</span></small><em class="${st[1]}">${st[0]}</em></div>
      <div class="pr"><b>${money(p.price)}</b><details class="menu"><summary aria-label="Opciones de ${esc(p.name)}">${I('dots')}</summary><div><button data-edit="${esc(p.id)}" type="button">Editar</button>${p.pack ? '' : `<button data-stock="${esc(p.id)}" type="button">Reponer</button>`}<button class="red" data-del="${esc(p.id)}" type="button">Eliminar</button></div></details></div></div>`; }).join('')
    || `<div class="card empty">${products.length ? 'No hay stickers en esta vista.' : 'Todavía no tienes stickers.<br>Toca “Agregar sticker” para subir el primero.'}</div>`}</div>`;
}
async function loadProducts() {
  if (!$('plist').innerHTML) $('plist').innerHTML = '<p class="wait-msg"><span class="spin"></span> Cargando productos…</p>';
  try { const r = await api({ action: 'products' }); products = r.products; storeWs = r.wholesale || 0; wsMin = r.wholesaleMin || 10; } catch (e) { return err(e.message); }
  drawProducts();
}
// ---- Mayoreo: un precio para la tienda y se marcan los stickers que entran ----
let storeWs = 0, wsMin = 10;
const inWs = p => Number(p.wholesalePrice) > 0;
const singles = () => products.filter(p => !p.pack);
// ---- Paquetes ----
function editPack(pack) {
  openPack({ stickers: singles().filter(p => !p.pending), pack, save: async data => {
    const r = await api({ action: 'packSave', ...data });
    await loadProducts();
    alert(r.pending ? 'Paquete guardado. Quedó en revisión de ASTOZ.' : 'Paquete guardado y publicado en la tienda.');
  } });
}
$('packBtn').onclick = () => editPack();
function drawWsBtn() {
  const n = singles().filter(inWs).length;
  $('wsBtn').textContent = storeWs ? `Mayoreo: ${money(storeWs)} · ${n} sticker${n === 1 ? '' : 's'}` : 'Poner precio de mayoreo';
}
const wsChecks = () => [...$('wsList').querySelectorAll('input')];
function openWs() {
  if (!singles().length) return alert('Primero agrega tus stickers.');
  formView(true); $('pForm').hidden = true; $('pTtl').hidden = true; $('wsBtn').hidden = true; $('packBtn').hidden = true; $('wsForm').hidden = false;
  const old = singles().filter(inWs).map(p => Number(p.wholesalePrice));
  $('wsPrice').value = storeWs || (old.length ? Math.max(...old) : '');
  $('wsHelp').textContent = `Tu cliente lo paga al juntar ${wsMin} piezas de tu tienda. Puede combinar diseños.`;
  $('wsList').innerHTML = singles().map(p => `<label class="wsrow"><input type="checkbox" value="${esc(p.id)}" ${!old.length || inWs(p) ? 'checked' : ''}> <span>${esc(p.name)}</span><b>${money(p.price)}</b></label>`).join('');
  $('wsAll').checked = wsChecks().every(i => i.checked);
  scrollTo(0, 0);
}
function closeWs() { $('wsForm').hidden = true; formView(false); }
async function saveWs(price, ids, done) {
  err();
  try { await api({ action: 'wholesale', price, ids }); closeWs(); await loadProducts(); alert(done); }
  catch (x) { err(x.message); alert(x.message); }
}
$('wsBtn').onclick = openWs;
$('wsCancel').onclick = closeWs;
$('wsAll').onchange = e => wsChecks().forEach(i => { i.checked = e.target.checked; });
$('wsList').onchange = () => { $('wsAll').checked = wsChecks().every(i => i.checked); };
$('wsForm').onsubmit = async e => {
  e.preventDefault();
  const price = Number($('wsPrice').value), ids = wsChecks().filter(i => i.checked).map(i => i.value), btn = e.target.querySelector('[type=submit]');
  if (!(price >= 1)) return alert('Escribe tu precio de mayoreo.');
  if (!ids.length) return alert('Marca al menos un sticker.');
  btn.disabled = true;
  await saveWs(price, ids, 'Listo. Tu mayoreo ya está en la tienda.');
  btn.disabled = false;
};
$('wsOff').onclick = () => { if (confirm('¿Quitar el mayoreo de tu tienda?')) saveWs(0, [], 'Mayoreo quitado.'); };
$('pq').oninput = () => drawProducts();
$('sortBtn').onclick = () => { $('sheet').hidden = false; };
$('sheet').onclick = e => { if (e.target === $('sheet') || e.target.name === 'psort') { if (e.target.name === 'psort') { psort = e.target.value; drawProducts(); } $('sheet').hidden = true; } };
function formView(on) { $('pForm').hidden = !on; $('pTtl').hidden = !on; $('wsForm').hidden = true; ['ptools', 'newP', 'wsBtn', 'packBtn', 'plist'].forEach(id => { $(id).hidden = on; }); }
function closeForm() { formView(false); }
document.addEventListener('click', e => { document.querySelectorAll('details.menu[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }); });
function renderStock(sel = [], cs = {}, stock = '') {
  const colors = [...$('colorChecks').querySelectorAll('input:checked')].map(i => i.value);
  $('stockBox').innerHTML = colors.length
    ? `<label>Piezas por color</label><div class="row">${colors.map(c => `<div><small>${esc(c)}</small><input type="number" min="0" data-cs="${esc(c)}" value="${Number(cs[c]) || 0}"></div>`).join('')}</div>`
    : `<label>Piezas en stock</label><input name="stock" type="number" min="0" required placeholder="0" value="${esc(stock)}">`;
}
function openForm(p) {
  const f = $('pForm'); f.reset(); formView(true);
  $('pTtl').textContent = p ? 'Editar sticker' : 'Nuevo sticker'; $('fileT').innerHTML = p?.image ? 'Cambiar foto del sticker' : '+ &nbsp;Subir foto del sticker';
  f.elements.id.value = p?.id || '';
  ['name', 'details', 'price', 'category'].forEach(k => { f.elements[k].value = p?.[k] || ''; });
  drawCatSug();
  f.elements.available.checked = p ? p.available !== false : true;
  f.elements.mayoreo.checked = p ? inWs(p) : true;
  f.elements.mayoreo.disabled = !storeWs;
  $('wsOne').querySelector('span').textContent = storeWs ? `Entra en mayoreo (${money(storeWs)})` : 'Mayoreo: primero pon tu precio en Productos';
  $('colorChecks').innerHTML = palette.map(c => `<label><input type="checkbox" value="${esc(c.name)}" ${p?.colors?.includes(c.name) ? 'checked' : ''}> <span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${esc(c.hex)};border:1px solid #0004"></span> ${esc(c.name)}</label>`).join('') || '<span class="muted">El administrador aún no define colores.</span>';
  renderStock(p?.colors, p?.colorStock || {}, p?.stock ?? '');
  scrollTo(0, 0);
}
$('pForm').elements.file.onchange = e => { $('fileT').textContent = e.target.files[0]?.name || '+ Subir foto del sticker'; };
function drawCatSug() {
  const cur = $('pForm').elements.category.value.trim().toLowerCase();
  const all = [...new Set([...(me.categories || []), ...products.map(p => p.category).filter(Boolean)])];
  $('catSug').innerHTML = all.map(c => `<button type="button" class="chip${c.toLowerCase() === cur ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
}
$('catSug').onclick = e => { const c = e.target.closest('[data-cat]')?.dataset.cat; if (c) { $('pForm').elements.category.value = c; drawCatSug(); } };
$('pForm').elements.category.oninput = drawCatSug;
$('newP').onclick = () => openForm(null);
$('cancelP').onclick = closeForm;
$('colorChecks').onchange = () => renderStock();
$('plist').onclick = async e => {
  const f = e.target.closest('[data-pf]'); if (f) { pfil = f.dataset.pf; return drawProducts(); }
  const ed = e.target.closest('[data-edit]')?.dataset.edit, del = e.target.closest('[data-del]')?.dataset.del, re = e.target.closest('[data-stock]')?.dataset.stock;
  if (ed || re) e.target.closest('details').open = false;
  if (ed) { const p = products.find(x => x.id === ed); p.pack ? editPack(p) : openForm(p); }
  if (re) { openForm(products.find(p => p.id === re)); $('stockBox').querySelector('input')?.focus({ preventScroll: true }); }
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
    btn.textContent = 'Revisando…';
    const saved = await api({ action: 'save', id: f.id.value || undefined, name: f.name.value, details: f.details.value, category: f.category.value, price: f.price.value, mayoreo: storeWs ? f.mayoreo.checked : false, available: f.available.checked, colors, colorStock: colors.length ? colorStock : null, stock: f.stock?.value, image: f.file.files[0] ? await shrink(f.file.files[0]) : undefined });
    closeForm(); await loadProducts();
    alert(saved.pending ? 'Sticker guardado. Quedó en revisión de ASTOZ.' : 'Sticker guardado y publicado en la tienda.');
  } catch (x) { err(x.message); alert(x.message); }
  btn.disabled = false; btn.textContent = 'Guardar';
};

// ---- Pedidos y ganancias ----
const mx = n => money(Math.abs(n));
let ofil = 'all', range = '30';
function drawOrders() {
  const cnt = k => orders.filter(o => ostat(o)[2] === k).length, q = $('oq').value.trim().toLowerCase();
  const chips = [['all', 'Todos', orders.length], ['todo', 'Por enviar', cnt('todo')], ['sent', 'Enviados', cnt('sent')], ['pick', 'En local', cnt('pick')], ['done', 'Entregados', cnt('done')]].filter(c => c[0] === 'all' || c[2] || c[0] === 'todo' || c[0] === 'done');
  if (!chips.some(c => c[0] === ofil)) ofil = 'all';
  const list = orders.filter(o => (ofil === 'all' || ostat(o)[2] === ofil) && (!q || [o.folio, o.name, ...o.items.map(i => i.name)].join(' ').toLowerCase().includes(q)));
  const open = new Set([...$('olist').querySelectorAll('details.oc[open]')].map(d => d.dataset.id));
  const chosen = [...$('olist').querySelectorAll('[data-box]')].map(x => [x.dataset.box, x.value]);
  $('olist').innerHTML = (orders.length ? `<div class="chips">${chips.map(c => `<button type="button" class="chip${c[0] === ofil ? ' on' : ''}" data-f="${c[0]}">${c[1]} (${c[2]})</button>`).join('')}</div>` : '') + '<div class="rows">' + (list.map(o => {
    const st = ostat(o);
    return `<details class="card oc" data-id="${esc(o.id)}"${open.has(o.id) ? ' open' : ''}><summary class="ro">${thumb(o)}<span class="ro-t"><strong>${esc(o.folio)}</strong><small>${when(o.createdAt)}</small></span><span class="ro-a"><b>${money(o.amount)}</b><span class="pill ${st[1]}">${st[0]}</span></span>${I('go')}</summary><div class="oc-b">
    <ul>${o.items.map(i => `<li><b>${Number(i.qty)}×</b> ${esc(i.name)}${i.color ? ' (' + esc(i.color) + ')' : ''}</li>`).join('')}</ul>
    <div class="to"><small>${o.pickup ? 'Cliente' : 'Enviar a'}</small><strong>${esc(o.name)}</strong><span>${esc(o.address)}<br>${esc(o.phone)}</span></div>
    ${o.pickup ? pickActions(o): o.ship ? `<p class="muted">${esc(o.ship.carrier)}${o.ship.tracking ? ' · ' + esc(o.ship.tracking) : ' · preparando guía…'}</p>
      <div class="acts">${o.ship.labelUrl ? `<a class="main" href="${esc(o.ship.labelUrl)}" target="_blank" rel="noopener">Descargar guía</a>` : ''}${o.ship.trackingUrl ? `<a class="alt" href="${esc(o.ship.trackingUrl)}" target="_blank" rel="noopener">Rastrear</a>` : ''}</div>`
    : `${boxSelect(o)}<button class="main" data-guide="${esc(o.id)}" type="button">${o.buying ? 'Generando guía…' : 'Generar guía'}</button>
      <details class="own"><summary>Ya tengo mi propia guía</summary><form data-ship="${esc(o.id)}"><label>Paquetería</label><input name="carrier" required maxlength="40" placeholder="Estafeta"><label>No. de guía</label><input name="tracking" required maxlength="40"><button class="alt" type="submit">Guardar guía</button></form></details>`}
    </div></details>`;
  }).join('') || '<div class="card empty">' + (orders.length ? 'No hay pedidos en esta vista.' : 'Aún no tienes pedidos pagados.<br>Cuando un cliente compre y ASTOZ confirme su pago, aparecen aquí.') + '</div>') + '</div>'
    + (cnt('sent') && ofil !== 'sent' ? `<button class="banner" type="button" data-f="sent">${I('truck')}<span><strong>Seguimiento de envíos</strong>Revisa la guía y el rastreo de tus pedidos enviados.</span>${I('go')}</button>` : '');
  chosen.forEach(([id, v]) => { const x = $('olist').querySelector(`[data-box="${CSS.escape(id)}"]`); if (x) x.value = v; });
}
// Caja con la que se genera la guía: viene elegida la que corresponde a la cantidad de stickers
function boxSelect(o) {
  if (!boxes.length) return '';
  const qty = o.items.reduce((n, i) => n + Number(i.qty) * (i.pieces || 1), 0), def = boxes.find(b => qty <= b.maxPieces) || boxes[boxes.length - 1];
  return `<label>Caja que vas a usar</label><select data-box="${esc(o.id)}" class="boxsel">${boxes.map(b => `<option value="${esc(b.name)}"${b === def ? ' selected' : ''}>${esc(b.name)} · ${b.length} × ${b.width} × ${b.height} cm · ${b.weight} kg</option>`).join('')}</select>`;
}
// Ventas por día de los últimos 7 días
function chart() {
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 6 + i); return d; });
  const v = days.map(d => total(orders.filter(o => sold(o) && new Date(o.createdAt).toDateString() === d.toDateString()), o => o.amount));
  const max = Math.max(...v, 1), x = i => 20 + i * 60, y = n => 112 - n / max * 94, pts = v.map((n, i) => `${x(i)},${y(n)}`).join(' ');
  return `<figure class="card chart"><figcaption>Ventas de los últimos 7 días</figcaption><svg viewBox="0 0 400 140" role="img" aria-label="${days.map((d, i) => `${d.getDate()}: ${money(v[i])}`).join(', ')}">
    <polyline points="${pts}"/>${v.map((n, i) => `<circle cx="${x(i)}" cy="${y(n)}" r="5"><title>${money(n)}</title></circle><text x="${x(i)}" y="135">${days[i].getDate()} ${days[i].toLocaleDateString('es-MX', { month: 'short' }).replace('.', '')}</text>`).join('')}</svg></figure>`;
}
let histView = false;
const depRows = list => list.map(p => `<div class="card dep"><span><strong>${p.reference ? 'Ref. ' + esc(p.reference) : 'Depósito'}</strong><small>${new Date(p.at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}</small></span><b>${money(p.amount)}</b></div>`).join('') || '<div class="card empty">Aún no hay depósitos.</div>';
function drawMoney() {
  const month = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime(), from = range === '30' ? Date.now() - 30 * DAY : range === 'mes' ? month : 0;
  const rs = orders.filter(o => o.createdAt >= from), deps = me.payouts || [];
  if (histView) {
    const tile = (label, n) => `<div class="card st"><span>${label}</span><b>${money(n).replace(/\.00$/, '')}</b></div>`;
    $('mlist').innerHTML = `<h1 class="ttl">Historial</h1>
      <div class="stats">${tile('Ventas', total(orders.filter(sold), o => o.amount))}${tile('Envíos', total(orders, o => o.shipPaid || 0))}${tile('Guías', total(orders, o => o.guideCost || 0))}</div>
      ${chart()}<h3 class="grp">Depósitos realizados</h3><div class="rows">${depRows(deps)}</div>
      ${orders.length ? `<h3 class="grp">Por pedido</h3><div class="rows">${orders.map(o => `<details class="card mrow"><summary><span><strong>${esc(o.folio)}</strong><small>${o.pickup ? 'Efectivo · lo cobras tú' : 'Te corresponde'}</small></span><b>${money(o.pickup ? o.amount : o.net)}</b></summary><table class="bd"><tr><td>Venta</td><td>${money(o.amount)}</td></tr><tr><td>Envío cobrado</td><td>+${mx(o.shipPaid)}</td></tr><tr><td>Guía</td><td>${o.ship?.auto ? '−' + mx(o.guideCost) : '$0.00'}</td></tr>${o.uncollected > 0.009 ? `<tr><td>Aún sin cobrar</td><td>−${mx(o.uncollected)}</td></tr>` : ''}</table></details>`).join('')}</div>` : ''}
      <p class="fine">Solo pedidos con pago confirmado.<br>ASTOZ te deposita a tu CLABE.</p>
      <button class="txt" type="button" data-hist>‹ Volver a Ganancias</button>`;
    return;
  }
  const cash = total(rs.filter(o => o.pickup && sold(o)), o => o.amount);
  $('mlist').innerHTML = `<h1 class="ttl">Ganancias</h1><div class="chips">${[['30', 'Últimos 30 días'], ['mes', 'Este mes'], ['todo', 'Todo']].map(c => `<button type="button" class="chip${c[0] === range ? ' on' : ''}" data-r="${c[0]}">${c[1]}</button>`).join('')}</div>
    ${balance(rs)}
    ${cash ? `<p class="note">En efectivo cobraste tú ${money(cash)}. Ese dinero ya es tuyo.</p>` : ''}
    ${chart()}
    <h3 class="grp">Depósitos realizados</h3><div class="rows">${depRows(deps.slice(0, 3))}</div>
    <button class="line" type="button" data-hist>Ver historial</button>`;
}
async function loadOrders() {
  if (!$('olist').innerHTML) $('olist').innerHTML = $('mlist').innerHTML = '<p class="wait-msg"><span class="spin"></span> Cargando…</p>';
  try { if (!products.length) products = (await api({ action: 'products' }).catch(() => ({ products: [] }))).products; setOrders(await api({ action: 'orders' })); } catch (e) { return err(e.message); }
  const stuck = orders.filter(o => o.ship?.incomplete);
  if (stuck.length && !loadOrders.retry) { loadOrders.retry = 1; Promise.all(stuck.map(o => api({ action: 'refresh', orderId: o.id }).catch(() => {}))).then(() => { setTimeout(() => { loadOrders.retry = 0; }, 20000); loadOrders(); }); }
  drawOrders(); drawMoney();
}
$('oq').oninput = () => drawOrders();
$('mlist').onclick = e => {
  const r = e.target.closest('[data-r]'); if (r) { range = r.dataset.r; return drawMoney(); }
  if (e.target.closest('[data-hist]')) { histView = !histView; drawMoney(); scrollTo(0, 0); }
};
$('olist').onsubmit = async e => {
  e.preventDefault();
  const cid = e.target.dataset.cash;
  if (cid) {
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; err();
    try { await api({ action: 'cashdone', orderId: cid, code: e.target.elements.code.value }); } catch (x) { err(x.message); btn.disabled = false; return; }
    return loadOrders();
  }
  const id = e.target.dataset.ship; if (!id) return;
  try { await api({ action: 'ship', orderId: id, carrier: e.target.elements.carrier.value, tracking: e.target.elements.tracking.value }); loadOrders(); } catch (x) { err(x.message); }
};
$('olist').onclick = async e => {
  const fc = e.target.closest('[data-f]'); if (fc) { ofil = fc.dataset.f; return drawOrders(); }
  const st = e.target.closest('[data-step]');
  if (st) {
    st.disabled = true; err();
    try { await api({ action: 'cashstep', orderId: st.dataset.id, step: st.dataset.step }); } catch (x) { err(x.message); st.disabled = false; return; }
    return loadOrders();
  }
  const b = e.target.closest('[data-guide]'); if (!b) return;
  const box = b.parentElement.querySelector('[data-box]')?.value;
  if (!confirm(`Se generará la guía${box ? ` para la caja "${box}"` : ''} con la paquetería más barata y su costo se descontará de tus ganancias. ¿Continuar?`)) return;
  b.disabled = true; b.textContent = 'Generando guía…'; err();
  try { await api({ action: 'guide', orderId: b.dataset.guide, box }); } catch (x) { err(x.message); }
  loadOrders();
};
async function loadProfile() {
  let o; try { o = (await api({ action: 'profile' })).origin || {}; } catch (e) { return err(e.message); }
  const f = (n, l, ph = '', t = 'text', wide = '') => `<div class="fl ${wide}"><label>${l}</label><input name="${n}" type="${t}" value="${esc(o[n] || '')}" placeholder="${esc(ph)}" required></div>`;
  // Local para pagos en efectivo (solo si el admin activó el efectivo en esta tienda)
  let pk = null; if (me.cash) { try { pk = (await api({ action: 'pickup' })).pickup || {}; } catch { pk = {}; } }
  const cfHtml = pk ? `<p class="lead">Aquí recogen y pagan tus clientes en efectivo.</p><form id="cf" class="card">
    <label>Dirección del local</label><textarea name="address" required maxlength="150" rows="2" placeholder="Calle, número, colonia y referencias">${esc(pk.a || '')}</textarea>
    <label>Horario (opcional)</label><input name="hours" maxlength="80" value="${esc(pk.h || '')}" placeholder="Lun a Sáb, 10:00 a 18:00">
    <label>WhatsApp (opcional)</label><input name="whatsapp" type="tel" inputmode="numeric" maxlength="14" value="${esc(pk.w || '')}" placeholder="Tu número">
    <label>Ubicación en el mapa</label><input name="coords" required value="${pk.lat != null ? esc(pk.lat + ', ' + pk.lng) : ''}" placeholder="Latitud, longitud">
    <button class="line" type="button" id="geo">Usar mi ubicación actual</button>
    <p class="fine">Toca el botón estando en tu local.</p><button class="lime" type="submit">Ver en el mapa</button></form>` : '';
  const full = o.street && o.zip;
  const seg = pk ? '<div class="seg"><button type="button" data-seg="pf">Remitente</button><button type="button" data-seg="cf">Local efectivo</button></div>' : '';
  const sum = full ? `<h3 class="grp">Dirección de remitente</h3><div class="card addr"><strong>${esc(o.name)}</strong><span>${esc(o.street)}, ${esc(o.neighborhood)}<br>${esc(o.city)}, ${esc(o.state)} · C.P. ${esc(o.zip)}</span><button type="button" id="editO">Editar dirección</button></div>` : `<div class="card empty">Aún no registras tu dirección de remitente.<br><button type="button" class="lime" id="editO">Agregar dirección</button></div>`;
  $('slist').innerHTML = `<div id="vList"><h1 class="ttl">Mi envío</h1>${seg}<div class="sg" data-s="pf">${sum}<p class="fine">Esta dirección sale en tus guías de envío.</p></div>${pk ? `<div class="sg" data-s="cf" hidden>${cfHtml}</div>` : ''}</div>
    <div id="vEdit" hidden><h1 class="ttl">Editar envío</h1><p class="lead">Tus clientes verán estos datos en la etiqueta.</p><form id="pf" class="card">
    ${f('name', 'Nombre del remitente', 'Nombre completo', 'text', 'wide')}${f('phone', 'Teléfono', '10 dígitos', 'tel')}${f('zip', 'Código postal', '00000')}
    ${f('state', 'Estado', 'Estado')}${f('city', 'Ciudad o municipio', 'Ciudad')}${f('neighborhood', 'Colonia', 'Colonia', 'text', 'wide')}${f('street', 'Calle y número', 'Calle y número', 'text', 'wide')}
    <button class="lime" type="submit">Guardar cambios</button><button class="line" type="button" id="cancelO">Cancelar</button></form></div>
    ${pk ? '<div id="vMap" hidden><h1 class="ttl">Tu local</h1><p class="lead">Revisa que el pin esté en tu local.</p><div id="cmap"></div><button class="lime" type="button" id="saveLoc">Guardar local</button><button class="line" type="button" id="backLoc">Corregir datos</button><p class="fine">Entrega local y cobro en efectivo en tu zona.</p></div>' : ''}`;
  const view = k => { ['vList', 'vEdit', 'vMap'].forEach(id => { if ($(id)) $(id).hidden = id !== k; }); scrollTo(0, 0); };
  const pickSeg = k => { $('slist').querySelectorAll('.sg').forEach(d => { d.hidden = d.dataset.s !== k; }); $('slist').querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.seg === k)); };
  pickSeg('pf');
  $('slist').querySelectorAll('.seg button').forEach(b => { b.onclick = () => pickSeg(b.dataset.seg); });
  $('editO').onclick = () => view('vEdit');
  $('cancelO').onclick = () => view('vList');
  if (pk) {
    const parseC = v => { const m = String(v).match(/(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)/); return m ? [Number(m[1]), Number(m[2])] : null; };
    const review = () => {
      err(); if (!$('cf').reportValidity()) return;
      const c = parseC($('cf').elements.coords.value);
      if (!c) return err('Las coordenadas no se entienden. Ejemplo: 20.677945, -87.127097');
      $('cmap').innerHTML = `<iframe title="Mapa de tu local" loading="lazy" src="https://maps.google.com/maps?q=${c[0]},${c[1]}&z=17&output=embed"></iframe>`;
      view('vMap');
    };
    $('geo').onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => { $('cf').elements.coords.value = p.coords.latitude.toFixed(6) + ', ' + p.coords.longitude.toFixed(6); if ($('cf').elements.address.value.trim()) review(); else $('cf').elements.address.focus(); }, x => err(x.code === 1 ? 'Permite el acceso a la ubicación en los permisos del navegador y vuelve a tocar. O pega las coordenadas desde Google Maps.' : 'No pudimos obtener tu ubicación. Enciende el GPS o pega las coordenadas desde Google Maps.'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }) : err('Tu navegador no permite usar la ubicación. Pega las coordenadas.');
    $('cf').onsubmit = e => { e.preventDefault(); review(); };
    $('backLoc').onclick = () => view('vList') || pickSeg('cf');
    $('saveLoc').onclick = async () => {
      err(); const f = $('cf').elements, c = parseC(f.coords.value);
      try { await api({ action: 'pickup', save: true, address: f.address.value, hours: f.hours.value, whatsapp: f.whatsapp.value, lat: c[0], lng: c[1] }); me.hasLoc = true; alert('Local guardado. Tus clientes ya pueden pagar en efectivo y verán este mapa.'); view('vList'); pickSeg('cf'); } catch (x) { err(x.message); }
    };
  }
  const zip = $('pf').elements.zip;
  zip.oninput = async () => {
    if (!/^\d{5}$/.test(zip.value)) return;
    try { const p = (await (await fetch('https://api.zippopotam.us/mx/' + zip.value)).json()).places?.[0], f = $('pf').elements; if (p) { if (!f.state.value) f.state.value = p.state; if (!f.city.value) f.city.value = p['place name']; if (!f.neighborhood.value) f.neighborhood.value = p['place name']; } } catch {}
  };
  $('pf').onsubmit = async e => {
    e.preventDefault(); err(); const f = e.target.elements;
    try { await api({ action: 'profile', save: true, ...Object.fromEntries(['name', 'phone', 'zip', 'state', 'city', 'neighborhood', 'street'].map(k => [k, f[k].value])) }); err(''); alert('Dirección guardada. Ya puedes generar guías.'); loadProfile(); }
    catch (x) { err(x.message); }
  };
}

// ---- Actualización en vivo ----
// Stickers: Firestore avisa al momento. Pedidos y saldo: se consultan cada 30 s con el panel a la vista (cada 2 min si nadie lo toca, para no gastar consultas).
let stopProducts = null, liveT = null, busy = false, ordersSig = '', lastTouch = Date.now(), lastPoll = 0;
['pointerdown', 'keydown', 'scroll'].forEach(ev => addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
function setOrders(r) { me.deposit = r.deposit; me.followers = r.followers; me.commission = r.commission; orders = r.orders; boxes = r.boxes || []; me.payouts = r.payouts || []; ordersSig = JSON.stringify(r); }
function stopLive() { stopProducts?.(); stopProducts = null; clearInterval(liveT); liveT = null; ordersSig = ''; }
function startLive(uid) {
  stopLive();
  stopProducts = onSnapshot(query(collection(db, 'products'), where('sellerId', '==', uid)), snap => {
    products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (shownTab === 'products' && !$('plist').querySelector('details.menu[open]')) drawProducts();
  }, e => console.warn('En vivo:', e.message));
  liveT = setInterval(() => { if (Date.now() - lastTouch < 300000 || Date.now() - lastPoll >= 120000) refreshOrders(); }, 30000);
}
// No se redibuja mientras el vendedor está escribiendo
const typing = () => !!$('olist').querySelector('details.own[open]') || [...$('olist').querySelectorAll('input')].some(i => i.value || i === document.activeElement) || document.activeElement?.matches('[data-box]');
async function refreshOrders() {
  if (busy || document.hidden || !me || me.plan?.locked || !auth.currentUser || !['home', 'orders', 'money'].includes(shownTab)) return;
  busy = true; lastPoll = Date.now();
  try {
    const r = await api({ action: 'orders' });
    if (JSON.stringify(r) !== ordersSig && !(shownTab === 'orders' && typing())) {
      setOrders(r);
      if (shownTab === 'home') renderHome(); else { drawOrders(); drawMoney(); }
    }
  } catch (e) { console.warn('En vivo:', e.message); }
  busy = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshOrders(); checkUnread(); } });
addEventListener('online', refreshOrders);
// Registro en revisión: en cuanto ASTOZ responde, el panel se abre solo
function watchApproval(user, my) {
  const t = setInterval(async () => {
    if (my !== gen) return clearInterval(t);
    if (document.hidden) return;
    try {
      const r = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'vendorStatus', idToken: await user.getIdToken() }) });
      if (r.ok && (await r.json()).status !== 'revision') location.reload();
    } catch {}
  }, 30000);
}

// ---- Configuración ----
async function logout() {
  try { // primero se desliga este dispositivo de los avisos de la tienda
    const w = pushOK && await navigator.serviceWorker.getRegistration(), sub = w && await w.pushManager.getSubscription();
    if (sub) await api({ action: 'pushoff', endpoint: sub.endpoint });
  } catch (e) { console.warn('Avisos:', e); }
  store(sessionStorage, 'astoz_abierto', ''); signOut(auth);
}
function drawConfig() {
  const row = (label, attrs, tag = 'a', cls = '') => `<${tag} class="cr ${cls}" ${attrs}><span>${label}</span>${I('go')}</${tag}>`;
  const p = me.plan;
  $('clist').innerHTML = `<h1 class="ttl">Configuración</h1>${p.state === 'activa' ? `<p class="plan-ok">Cuota al corriente hasta el ${dt(p.paidUntil)}</p>` : ''}
    <div class="card me"><i>${esc(initials())}</i><span><strong>${esc(person())}</strong><small>${esc(curUser?.email || '')}</small></span></div>
    <div id="bioCard" class="card install" hidden></div>
    <div id="pushCard" class="card install" hidden></div>
    <div id="installCard" class="card install" hidden></div>
    ${me.followers == null ? '' : `<p class="note"><b>${me.followers} ${me.followers === 1 ? 'seguidor' : 'seguidores'}</b> en tu tienda</p>`}
    <div class="card list">${row('Ver mi tienda', `href="/#tienda/${encodeURIComponent(me.storeName)}" target="_blank" rel="noopener"`)}${row('Cuota mensual y pagos', 'type="button" data-plan', 'button')}${row('Dirección de envío', 'type="button" data-ship-go', 'button')}${row('Términos y condiciones', 'href="/terminos.html" target="_blank" rel="noopener"')}${row('Aviso de privacidad', 'href="/privacidad.html" target="_blank" rel="noopener"')}${row(`Chat con el desarrollador <b class="badge" id="chatN">${unread || ''}</b>`, 'type="button" data-chat', 'button')}${row('Cerrar sesión', 'type="button" data-out', 'button', 'red')}</div>`;
  bioCard(); pushCard(); installCard();
}
$('clist').onclick = e => {
  if (e.target.closest('[data-plan]')) planScreen(true);
  if (e.target.closest('[data-ship-go]')) show('ship');
  if (e.target.closest('[data-out]')) logout();
  if (e.target.closest('[data-chat]')) show('chat');
};

// ---- Cuota mensual por usar la plataforma ----
const dt = ms => new Date(ms).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
function planBar() {
  const p = me.plan; $('planBar').innerHTML = '';
  if (p.state === 'por_vencer') $('planBar').innerHTML = `<div class="card" style="background:#fef3c7;border-color:#f6d98a"><strong>Tu cuota mensual vence ${p.daysLeft <= 1 ? 'mañana o hoy' : 'en ' + p.daysLeft + ' días'}</strong><p class="muted" style="margin:4px 0 10px">Paga $${p.amount} antes del ${dt(p.paidUntil)} para que tu cuenta siga abierta.</p><button class="main" type="button" id="payNow">${p.proofPending ? 'Ver mi comprobante' : 'Pagar ahora'}</button></div>`;
  $('payNow')?.addEventListener('click', () => planScreen(true));
}
async function planScreen(fromActive) {
  err(); $('tabs').hidden = true; TABS.forEach(t => { $('tab-' + t).hidden = true; }); delete document.body.dataset.t; $('planBar').innerHTML = '';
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
      <label>Comprobante de pago (foto o captura)</label><input type="file" id="payFile" accept="image/*"><label>Referencia o clave de rastreo (opcional)</label><input id="pr" maxlength="60">
      <button class="main" type="button" id="sendPay" style="margin-top:14px">Enviar comprobante</button>${back}`;
    $('sendPay').onclick = async () => {
      const f = $('payFile').files[0]; if (!f) return err('Selecciona la foto de tu comprobante.');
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

// Llegó una notificación con el panel abierto: se refrescan pedidos, saldo y mensajes en ese momento
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'aviso') { refreshOrders(); checkUnread(); } });
navigator.serviceWorker?.startMessages();
