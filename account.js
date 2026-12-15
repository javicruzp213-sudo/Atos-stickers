// Cuentas de clientes: Google o correo y contraseña. Los datos de envío se guardan en Firestore (users/{uid}).
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile, signOut, onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { esc } from './config.js';

const $ = id => document.getElementById(id);
const FIELDS = ['street', 'neighborhood', 'city', 'state', 'zip'];
let auth, db, user = null, profile = {}, mode = 'login', note = '';

const G = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 010-9.4l-7.9-6.1a24 24 0 000 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';

const ERRORS = {
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'Correo o contraseña incorrectos.',
  'auth/invalid-email': 'Escribe un correo válido.',
  'auth/email-already-in-use': 'Ese correo ya tiene cuenta. Inicia sesión (o prueba con Google).',
  'auth/weak-password': 'La contraseña es muy débil. Usa al menos 8 caracteres.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.',
  'auth/network-request-failed': 'Sin conexión. Revisa tu internet.',
  'auth/account-exists-with-different-credential': 'Ese correo ya existe con otro método. Entra con el método que usaste antes.',
  'auth/operation-not-allowed': 'Este método de acceso no está activado todavía.',
  'auth/unauthorized-domain': 'Este sitio aún no está autorizado para iniciar sesión.'
};
const fail = e => ERRORS[e?.code] || 'No se pudo completar. Inténtalo de nuevo.';

// ---------- perfil (Firestore + copia local para autollenar aunque falle la red) ----------
const cacheKey = () => 'atos_profile_' + (user?.uid || '');
function readCache() { try { return JSON.parse(localStorage.getItem(cacheKey())) || {}; } catch { return {}; } }
function writeCache() { try { localStorage.setItem(cacheKey(), JSON.stringify(profile)); } catch {} }
async function loadProfile() {
  profile = { name: user.displayName || '', email: user.email || '', ...readCache() };
  try {
    const s = await getDoc(doc(db, 'users', user.uid));
    if (s.exists()) profile = { ...profile, ...s.data() };
  } catch {}
  writeCache();
  window.atosProfile = profile;
}
async function saveProfile(data) {
  profile = { ...profile, ...data, email: user.email || profile.email || '' };
  writeCache(); window.atosProfile = profile;
  document.dispatchEvent(new Event('atos-auth'));
  const clean = { name: profile.name || '', email: profile.email, updatedAt: serverTimestamp() };
  FIELDS.forEach(k => { clean[k] = String(profile[k] || '').slice(0, 120); });
  clean.name = clean.name.slice(0, 80);
  await setDoc(doc(db, 'users', user.uid), clean, { merge: true });
}

window.getIdToken = () => (user ? user.getIdToken() : Promise.resolve(null));
window.saveAddress = data => user ? saveProfile(data).then(header) : Promise.reject(new Error('sin sesión'));

// Rellena formularios de compra (nombre, correo, dirección) si el campo está vacío
window.prefill = root => {
  const p = window.atosProfile; if (!p || !root) return;
  const map = { name: p.name, email: p.email, address: p.street, zip_to: p.zip, state: p.state, city: p.city, neighborhood: p.neighborhood };
  root.querySelectorAll('input[name], textarea[name]').forEach(el => { if (!el.value && map[el.name]) el.value = map[el.name]; });
};

// ---------- interfaz ----------
function header() {
  const b = $('accountBtn');
  const m = $('menuAccount');
  if (m) m.textContent = user ? 'Mi cuenta' : 'Entrar / Crear cuenta';
  if (user) {
    const first = (profile.name || user.displayName || user.email || '?').trim();
    b.className = 'accountbtn user';
    b.innerHTML = `<span class="acc-avatar">${esc(first[0].toUpperCase())}</span>`;
    b.setAttribute('aria-label', 'Mi cuenta de ' + first.split(/\s+/)[0]);
  } else {
    b.className = 'accountbtn';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg><span class="acc-text">Entrar</span>';
    b.setAttribute('aria-label', 'Iniciar sesión o crear cuenta');
  }
}
const field = (label, name, attrs = '') => `<div class="a-field"><label for="a_${name}">${label}</label><input id="a_${name}" name="${name}" ${attrs}></div>`;
const addressFields = p => `
  ${field('Calle y número', 'street', `autocomplete="address-line1" maxlength="120" required value="${esc(p.street || '')}"`)}
  ${field('Colonia', 'neighborhood', `maxlength="80" required value="${esc(p.neighborhood || '')}"`)}
  ${field('Municipio o ciudad', 'city', `autocomplete="address-level2" maxlength="80" required value="${esc(p.city || '')}"`)}
  <div class="a-two">
    ${field('Estado', 'state', `autocomplete="address-level1" maxlength="80" required value="${esc(p.state || '')}"`)}
    ${field('C.P.', 'zip', `inputmode="numeric" autocomplete="postal-code" pattern="[0-9]{5}" maxlength="5" required value="${esc(p.zip || '')}"`)}
  </div>`;
const passField = (label, name, auto) => `<div class="a-field"><label for="a_${name}">${label}</label>
  <div class="a-pass"><input id="a_${name}" name="${name}" type="password" autocomplete="${auto}" minlength="8" required><button type="button" data-a="toggle">Ver</button></div></div>`;

function sheet() {
  if (user) return `
    <div class="a-who"><span class="acc-avatar big">${esc((profile.name || user.email || '?')[0].toUpperCase())}</span>
      <div><strong>${esc(profile.name || 'Mi cuenta')}</strong><small>${esc(user.email || '')}</small></div></div>
    ${(window.myCoupons || []).map(c => `<div class="a-coupon">🎟️ Tienes un cupón: <strong>${esc(c.code)}</strong> · −${Number(c.percent)}%<small>Se aplica solo en tu carrito.</small></div>`).join('')}
    ${!user.emailVerified && user.providerData.some(p => p.providerId === 'password') ? '<p class="a-note">Confirma tu correo con el enlace que te enviamos. <button type="button" class="a-link" data-a="verify">Reenviar</button></p>' : ''}
    <form id="authForm" novalidate data-form="profile">
      <h3>Mis datos</h3>
      ${field('Nombre completo', 'name', `autocomplete="name" maxlength="80" required value="${esc(profile.name || '')}"`)}
      <h3>Dirección de entrega</h3>
      <p class="a-sub" style="margin:2px 0 0;font-size:13px">Cámbiala cuando quieras: se usará en tus próximos pedidos.</p>
      ${addressFields(profile)}
      <p class="a-msg" id="aMsg" role="alert">${esc(note)}</p>
      <button type="submit" class="a-main">Guardar cambios</button>
    </form>
    <div class="a-row"><a class="a-ghost" href="#compras" data-a="close">Mis compras</a><button type="button" class="a-ghost" data-a="out">Cerrar sesión</button></div>`;
  const perk = (d, t) => `<li><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg><span>${t}</span></li>`;
  return `
    <div class="a-hero"><img src="don-pulpo.jpg" alt="" width="64" height="64"><h2>Bienvenido a ASTOZ</h2>
      <p class="a-sub">Entra con un toque y compra más rápido.</p></div>
    <ul class="a-perks">
      ${perk('<path d="M12 21s7-5.2 7-11a7 7 0 10-14 0c0 5.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>', 'Guarda tu dirección de envío')}
      ${perk('<path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 7.5L12 12.5l8.7-5M12 12.5V21"/>', 'Sigue tus pedidos paso a paso')}
      ${perk('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'Tus compras siempre a la mano')}
    </ul>
    <button type="button" class="a-google" data-a="google">${G}<span>Continuar con Google</span></button>
    <p class="a-msg" id="aMsg" role="alert">${esc(note)}</p>
    <details class="a-legacy"${mode === 'login' && note ? ' open' : ''}>
      <summary>Ya tengo cuenta con correo y contraseña</summary>
      <form id="authForm" novalidate data-form="login">
        ${field('Correo', 'email', 'type="email" autocomplete="email" maxlength="120" required')}
        ${passField('Contraseña', 'password', 'current-password')}
        <button type="button" class="a-link" data-a="reset">¿Olvidaste tu contraseña?</button>
        <button type="submit" class="a-main">Iniciar sesión</button>
      </form>
    </details>
    <p class="a-fine">Tus datos solo se usan para tus envíos.</p>`;
}
function render() {
  $('authBody').innerHTML = sheet();
}
window.openAccount = () => open();
let prevOverflow = '';
function open() { note = ''; render(); if (!$('authBg').classList.contains('open')) prevOverflow = document.body.style.overflow; $('authBg').classList.add('open'); document.body.style.overflow = 'hidden'; }
function close() { $('authBg').classList.remove('open'); document.body.style.overflow = prevOverflow; }
const msg = (t, ok) => { const m = $('aMsg'); if (m) { m.textContent = t; m.className = 'a-msg' + (ok ? ' ok' : ''); } };
const busy = (form, on) => form?.querySelectorAll('button').forEach(b => { b.disabled = on; });

async function google() {
  const btn = document.querySelector('[data-a=google]');
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported'].includes(e.code)) {
      msg('Abriendo Google…', true);
      return signInWithRedirect(auth, provider).catch(err => { msg(fail(err)); if (btn) btn.disabled = false; });
    }
    if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) msg(fail(e));
  }
  if (btn) btn.disabled = false;
}

async function submit(e) {
  e.preventDefault();
  const form = e.target, f = Object.fromEntries(new FormData(form)), kind = form.dataset.form;
  if (!form.checkValidity()) { form.reportValidity(); return; }
  busy(form, true); msg('');
  try {
    if (kind === 'login') await signInWithEmailAndPassword(auth, f.email.trim(), f.password);
    else if (kind === 'register') {
      const cred = await createUserWithEmailAndPassword(auth, f.email.trim(), f.password);
      user = cred.user;
      await updateProfile(user, { displayName: f.name.trim().slice(0, 80) }).catch(() => {});
      sendEmailVerification(user).catch(() => {});
      const data = { name: f.name.trim() };
      FIELDS.forEach(k => { data[k] = (f[k] || '').trim(); });
      try { await saveProfile(data); note = 'Cuenta creada. Te enviamos un correo para confirmarla.'; }
      catch { profile = { ...profile, ...data }; writeCache(); window.atosProfile = profile; note = 'Cuenta creada, pero no pude guardar tu dirección en línea. La usaremos en este dispositivo.'; }
      header(); render();
    } else {
      const data = { name: f.name.trim() };
      FIELDS.forEach(k => { data[k] = (f[k] || '').trim(); });
      await updateProfile(user, { displayName: data.name.slice(0, 80) }).catch(() => {});
      try { await saveProfile(data); msg('Datos guardados', true); }
      catch { msg('Se guardaron en este dispositivo, pero no en línea.'); }
      header();
    }
  } catch (err) { msg(fail(err)); }
  busy(form, false);
}

function click(e) {
  if (e.target === $('authBg')) return close();
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a;
  if (a === 'close') close();
  else if (a === 'tab') { mode = b.dataset.m; note = ''; render(); }
  else if (a === 'google') google();
  else if (a === 'toggle') { const i = b.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Ver' : 'Ocultar'; }
  else if (a === 'reset') {
    const email = ($('a_email')?.value || '').trim();
    if (!email) return msg('Escribe tu correo arriba y vuelve a tocar el enlace.');
    sendPasswordResetEmail(auth, email).then(() => msg('Te enviamos un correo para cambiar tu contraseña.', true)).catch(err => msg(fail(err)));
  }
  else if (a === 'verify') sendEmailVerification(user).then(() => { b.textContent = 'Enviado'; b.disabled = true; }).catch(err => msg(fail(err)));
  else if (a === 'out') signOut(auth).then(close);
}

export function initAccount(app, firestore) {
  db = firestore; auth = getAuth(app); auth.languageCode = 'es';
  const bg = $('authBg');
  bg.innerHTML = '<div class="auth-sheet" role="dialog" aria-modal="true" aria-label="Mi cuenta"><div class="a-top"><img src="logo-astoz.png" alt="ASTOZ" height="30"><button type="button" class="a-x" data-a="close" aria-label="Cerrar">×</button></div><div id="authBody"></div></div>';
  bg.addEventListener('click', click);
  bg.addEventListener('submit', submit);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  document.addEventListener('atos-coupons', () => { if ($('authBg').classList.contains('open')) render(); });
  $('accountBtn').addEventListener('click', open);
  getRedirectResult(auth).catch(e => { open(); msg(fail(e)); });
  header();
  onAuthStateChanged(auth, async u => {
    const wasOut = !user; user = u;
    window.atosProfile = null; // no mostrar datos de la cuenta anterior mientras carga la nueva
    window.atosAuth = { ready: true, user: !!u, uid: u?.uid || null, email: u?.email || '' };
    document.dispatchEvent(new Event('atos-auth'));
    if (u) {
      await loadProfile();
      // Google: guarda nombre y correo la primera vez (la dirección se agrega después)
      if (!profile.name && u.displayName) { profile.name = u.displayName; saveProfile({ name: u.displayName }).catch(() => {}); }
      else if (wasOut && u.providerData.some(p => p.providerId === 'google.com')) saveProfile({}).catch(() => {});
    } else { profile = {}; window.atosProfile = null; }
    header();
    window.atosAuth = { ready: true, user: !!u, uid: u?.uid || null, email: u?.email || '' };
    document.dispatchEvent(new Event('atos-auth'));
    // si entró desde el carrito, regresa directo a su compra
    if (u && wasOut && $('modal')?.classList.contains('open')) close();
    if ($('authBg').classList.contains('open')) render();
  });
}
