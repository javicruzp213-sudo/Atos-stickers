// Página de registro de vendedores: login, datos, verificación facial guiada con cámara e INE.
// Todo viaja por HTTPS y el servidor lo guarda cifrado.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, createUserWithEmailAndPassword, sendEmailVerification, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig, esc } from './config.js';

const auth = getAuth(initializeApp(firebaseConfig));
const $ = id => document.getElementById(id);
const CURP = /^[A-Z][AEIOUX][A-Z]{2}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const clabeOk = c => { if (!/^\d{18}$/.test(c)) return false; const w = [3, 7, 1]; const s = [...c.slice(0, 17)].reduce((n, d, i) => n + ((Number(d) * w[i % 3]) % 10), 0); return (10 - (s % 10)) % 10 === Number(c[17]); };
let user = null;

async function call(body) {
  if (!auth.currentUser) throw new Error('Tu sesión se cerró. Vuelve a entrar para continuar.');
  const send = async force => fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, idToken: await auth.currentUser.getIdToken(force) }) });
  let res = await send(false);
  if (res.status === 401) res = await send(true).catch(() => res); // token caducado: se renueva y se reintenta una vez
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('No pudimos validar tu sesión. Toca "Salir" arriba y vuelve a entrar.');
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
const inApp = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\/|; wv\)/i.test(navigator.userAgent);
async function shrink(file, max = 1000, q = .72) {
  const draw = (src, w, h) => { const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
  try { const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); const r = draw(bmp, bmp.width, bmp.height); bmp.close?.(); return r; } catch {}
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); ok(draw(img, img.naturalWidth, img.naturalHeight)); };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('No se pudo leer la foto. Usa "Tomar foto" o elige una imagen JPG o PNG.')); };
    img.src = url;
  });
}

// ---- Verificación facial guiada ----
const STEPS = [
  { k: 'R', t: 'Gira tu cara a la DERECHA', a: '→', side: 'right' },
  { k: 'C', t: 'Mira al FRENTE', a: '' },
  { k: 'L', t: 'Gira tu cara a la IZQUIERDA', a: '←', side: 'left' },
  { k: 'U', t: 'Levanta la cara hacia ARRIBA', a: '↑' },
  { k: 'C2', t: 'Mira al FRENTE otra vez', a: '' },
  { k: 'D', t: 'Baja la cara hacia ABAJO', a: '↓' }
];
const FIELD = { C: 'selfie', R: 'selfieR', L: 'selfieL', U: 'selfieU', D: 'selfieD' };
const SECS = 4, wait = ms => new Promise(r => setTimeout(r, ms));
let stream = null, cancelled = false;
const stopCam = () => { cancelled = true; stream?.getTracks().forEach(t => t.stop()); stream = null; };

// Sonidos y voz de la verificación, como en las apps de banco (generados por el navegador, sin archivos)
let audio = null;
function tone(freq, at, len, vol = .3) {
  if (!audio) return;
  const t = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .01); g.gain.setValueAtTime(vol, t + len * .6); g.gain.exponentialRampToValueAtTime(.0001, t + len);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len + .02);
}
const sndTick = () => tone(880, 0, .07, .18);            // bip de la cuenta regresiva
const sndShot = () => { tone(1568, 0, .12); tone(2093, .13, .22); navigator.vibrate?.(60); }; // ti-rin: foto tomada
const sndDone = () => { tone(1047, 0, .14); tone(1319, .14, .14); tone(1568, .28, .14); tone(2093, .42, .5); navigator.vibrate?.([70, 60, 140]); };
function speak(text) {
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'es-MX'; u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch {} // sin voz en este navegador: quedan los sonidos y el texto
}

async function runFace() {
  // el audio solo se puede activar desde el toque del botón
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  speak('Verificación facial. Centra tu cara en el óvalo.');
  const box = $('faceBox'); D.shots = {}; cancelled = false;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
  } catch {
    box.innerHTML = `<div class="err">No pudimos abrir la cámara. Revisa el permiso de cámara del navegador y vuelve a intentar.</div><button type="button" class="alt" id="faceGo2" style="margin-top:10px">Reintentar</button><p class="muted" style="margin-top:10px">O toma una foto de frente:</p><input type="file" id="selfieFile" accept="image/*" capture="user">`;
    $('faceGo2').onclick = runFace;
    $('selfieFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { D.selfieOnly = await shrink(f, 800); box.innerHTML = '<div class="okb">✓ Foto lista</div>'; } catch (x) { box.innerHTML = `<div class="err">${esc(x.message)}</div>`; } };
    return;
  }
  box.innerHTML = `<div class="cam" id="cam"><video playsinline muted autoplay></video><div class="oval"></div><div class="cnt" id="cnt"></div><div class="arrow" id="arr"></div><div class="say" id="say"></div></div><div class="dots">${STEPS.map(() => '<i></i>').join('')}</div>`;
  const v = box.querySelector('video'); v.srcObject = stream; await v.play().catch(() => {});
  const say = (t, s = '') => { $('say').innerHTML = `${esc(t)}<small>${esc(s)}</small>`; }, dots = [...box.querySelectorAll('.dots i')];
  const arr = (a, side) => { $('arr').textContent = a; $('arr').style.left = side === 'right' ? 'auto' : '10%'; $('arr').style.right = side === 'right' ? '10%' : 'auto'; if (a === '↑' || a === '↓') { $('arr').style.left = '44%'; $('arr').style.right = 'auto'; } };
  // Prepárate
  say('Prepárate', 'Centra tu cara en el óvalo, con buena luz y sin lentes ni gorra.');
  for (let n = 4; n > 0 && !cancelled; n--) { $('cnt').textContent = n; await wait(1000); }
  for (let i = 0; i < STEPS.length && !cancelled; i++) {
    const s = STEPS[i]; dots[i].className = 'on'; arr(s.a, s.side); $('cam').classList.remove('shot');
    say(s.t, 'Mantén la posición hasta la foto'); speak(s.t.toLowerCase());
    for (let n = SECS; n > 0 && !cancelled; n--) { $('cnt').textContent = n; if (n < SECS) sndTick(); await wait(1000); }
    if (cancelled) return;
    const c = document.createElement('canvas'), k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    if (FIELD[s.k]) D.shots[FIELD[s.k]] = c.toDataURL('image/jpeg', .8);
    $('cam').classList.add('shot'); $('cnt').textContent = '✓'; sndShot(); dots[i].className = 'done'; await wait(700);
  }
  stopCam();
  if (Object.keys(D.shots).length < 5) return;
  sndDone(); speak('Verificación completa.');
  box.innerHTML = `<div class="okb">✓ Verificación facial completa</div><p class="muted" style="margin-top:8px">Por seguridad, tus fotos no se muestran en pantalla.</p><button type="button" class="alt" id="redo" style="margin-top:8px">Repetir verificación</button>`;
  $('redo').onclick = runFace;
}


// ---- Estado y navegación ----
const D = { shots: {}, ine: {}, f: {} }; // datos del registro (se conservan al cambiar de paso)
const PANEL = '/vendedor-panel.html';
// Tras iniciar sesión aquí no se vuelve a pedir la huella al llegar al panel
const fresh = () => { try { sessionStorage.setItem('astoz_abierto', '1'); } catch {} };
let current = 0; // paso visible: 0 crear cuenta, 1 a 5 registro, -1 fuera del registro
const show = html => { $('land').hidden = true; $('flow').hidden = false; $('flow').innerHTML = html; window.scrollTo({ top: 0 }); };
const home = () => { current = -1; stopCam(); $('flow').hidden = true; $('land').hidden = false; window.scrollTo({ top: 0 }); };
const errBox = m => { $('err').innerHTML = m ? `<div class="err">${esc(m)}</div>` : ''; };
let ready; const authReady = new Promise(r => { ready = r; });
onAuthStateChanged(auth, u => { user = u; $('hdrOut').hidden = !u; ready(); });
$('hdrOutBtn').onclick = async () => { stopCam(); await signOut(auth); location.href = '/vender.html'; };
const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
getRedirectResult(auth).then(r => { if (r?.user) { fresh(); go(); } }).catch(() => {});
document.querySelectorAll('[data-go]').forEach(b => { b.onclick = async () => {
  if (b.dataset.go === 'login') return location.assign(PANEL); // hay un solo inicio de sesión: el del panel
  await Promise.race([authReady, new Promise(r => setTimeout(r, 3000))]); user = auth.currentUser || user; user ? go(b.dataset.go) : account();
}; });
// Al abrir la página: cada quien llega directo a donde va
(async () => {
  const want = location.hash; if (want) history.replaceState(null, '', location.pathname);
  if (want) show('<div class="card"><p class="muted">Cargando…</p></div>');
  await Promise.race([authReady, new Promise(r => setTimeout(r, 4000))]); user = auth.currentUser || user;
  if (!user) { if (want === '#crear' || want === '#registro') account(); else if (want) home(); return; }
  if (want === '#registro' || want === '#crear') return go(want === '#crear' ? 'signup' : undefined);
  const st = await call({ kind: 'vendorStatus' }).catch(() => null);
  if (st?.status === 'aprobado' || st?.status === 'rechazado') location.replace(PANEL);
  else if (st?.status === 'revision') review(st);
})();
// El botón "atrás" del teléfono regresa un paso, no saca del registro
addEventListener('popstate', e => {
  if (current < 0) { if (e.state) history.back(); return; }
  const n = e.state?.s;
  if (n >= 1 && n < current) { save(); step(n, false); } else if (n === undefined) home();
});

// ---- Paso 0: cuenta (primero crear cuenta o entrar) ----
function account() {
  if (current !== 0) history.pushState({ s: 0 }, '');
  current = 0;
  show(`<div class="ax axfix" data-th="vendedor"><div class="ax-wrap"><button type="button" class="ax-back" id="bk">← Volver</button><div style="clear:both"></div>
    <img class="logo" src="/tema/logo.webp" alt="ASTOZ">
    <h1 class="ax-h">Crea tu cuenta de vendedor</h1><p class="ax-s">Con ella entrarás a tu panel y a tu registro</p>
    <div class="ax-tabs tabs"><button type="button" class="on">Crear cuenta</button><button type="button" id="goLogin">Entrar</button></div>
    <button type="button" class="ax-g" id="gg"><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M47 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 7.2-10.4 7.2-17.6z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.1.8-4.6l-8-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z"/></svg> Continuar con Google</button>
    <div class="ax-or">o con tu correo</div>
    <form id="af" novalidate><div class="ax-f"><label for="afe">Correo electrónico</label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg><input id="afe" name="email" type="email" autocomplete="email" inputmode="email" placeholder="Correo"></div>
    <div class="ax-f pw"><label for="afp">Contraseña</label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg><input id="afp" name="pass" type="password" autocomplete="new-password" placeholder="Contraseña (mín. 6)"><button type="button" id="pwsh" class="ax-t">Ver</button></div>
    <div class="ax-f"><label for="afp2">Repite la contraseña</label><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg><input id="afp2" name="pass2" type="password" autocomplete="new-password" placeholder="Repite la contraseña"></div>
    <div id="err" style="margin-bottom:10px"></div><button type="submit" class="ax-btn">Crear cuenta y continuar</button></form>
    <p class="ax-legal">Al continuar aceptas los <a href="/terminos.html" target="_blank" rel="noopener">Términos y condiciones</a><span class="sep">·</span><a href="/privacidad.html" target="_blank" rel="noopener">Aviso de privacidad</a></p></div></div>`);
  $('pwsh').onclick = () => { const p = $('af').elements.pass; const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('af').elements.pass2.type = p.type; $('pwsh').textContent = s ? 'Ocultar' : 'Ver'; };
  $('bk').onclick = home;
  $('goLogin').onclick = () => location.assign(PANEL);
  if (inApp) { $('gg').hidden = true; $('gg').nextElementSibling.hidden = true; $('gg').insertAdjacentHTML('afterend', '<p class="ax-hint">Para entrar con Google abre esta página en Chrome.</p>'); }
  $('gg').onclick = async () => {
    try { await signInWithPopup(auth, prov); fresh(); go(); } catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov);
      if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) errBox('No se pudo iniciar sesión con Google.');
    }
  };
  $('af').onsubmit = async e => {
    e.preventDefault(); errBox(''); const f = e.target.elements, em = f.email.value.trim().toLowerCase(), btn = e.target.querySelector('[type=submit]');
    if (!/^\S+@\S+\.\S+$/.test(em)) return errBox('Escribe un correo electrónico válido.');
    if (f.pass.value.length < 6) return errBox('La contraseña debe tener al menos 6 caracteres.');
    if (f.pass.value !== f.pass2.value) return errBox('Las contraseñas no coinciden.');
    btn.disabled = true;
    try {
      const cr = await createUserWithEmailAndPassword(auth, em, f.pass.value); sendEmailVerification(cr.user).catch(() => {});
      fresh(); go();
    } catch (x) {
      btn.disabled = false;
      errBox({ 'auth/email-already-in-use': 'Ese correo ya tiene cuenta. Toca "Entrar" arriba.', 'auth/weak-password': 'La contraseña es muy débil.', 'auth/invalid-email': 'El correo no es válido.', 'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.', 'auth/network-request-failed': 'Sin conexión. Revisa tu internet.' }[x.code] || 'No se pudo crear la cuenta.');
    }
  };
}

// ---- Después de entrar: estado del registro ----
async function go(mode) {
  show('<div class="card"><p class="muted">Cargando…</p></div>');
  let st = null;
  try { st = await call({ kind: 'vendorStatus' }); } catch {}
  if (!st) return show('<div class="card"><h2>No pudimos revisar tu estado</h2><p class="muted">Revisa tu conexión e intenta de nuevo.</p><button type="button" class="go" onclick="location.reload()">Reintentar</button></div>');
  if (st.status === 'aprobado') { location.replace(PANEL); return; }
  if (st.status === 'revision') return review(st);
  if (mode && !D.keep) {
    // Ya hay una sesión abierta (por ejemplo la de cliente) y esa cuenta aún no es de vendedor: se deja elegir
    return show(`<div class="card"><button type="button" class="link" id="bk" style="width:auto;padding:0 0 8px">← Volver</button><h2>${'Ya tienes una sesión abierta'}</h2>
      <p class="muted">Tienes la sesión abierta con <strong>${esc(user?.email || 'otra cuenta')}</strong>, que no tiene registro de vendedor.</p>
      <button type="button" class="go" id="useThis" style="margin-top:14px">Registrarme con esta cuenta</button>
      <button type="button" class="alt" id="other" style="margin-top:10px">Usar otra cuenta</button></div>`);
  }
  D.f = {}; D.shots = {}; D.ine = {}; D.reason = st.status === 'rechazado' ? st.reason : '';
  step(1);
}

function review(st) {
  current = -1;
  show(`<div class="card"><h2>Registro en revisión</h2><p class="okb" style="margin:8px 0">⏳ Estamos revisando tu registro como <strong>${esc(st.storeName)}</strong></p><p class="muted">Te avisamos por correo cuando esté aprobado.</p><a class="go" href="${PANEL}" style="margin-top:14px">Ir a mi panel</a></div>`);
}

// Si la sesión se cierra a medio registro, se vuelve a entrar aquí mismo sin perder lo capturado
function relogin() {
  $('err').innerHTML = `<div class="err">Tu sesión se cerró. Vuelve a entrar para enviar; tus datos siguen aquí.</div>
    <button type="button" class="alt" id="reG" style="margin-top:10px">Entrar con Google</button>
    <input type="email" id="reE" placeholder="Correo" autocomplete="email" value="${esc(D.email || '')}" style="margin-top:10px">
    <input type="password" id="reP" placeholder="Contraseña" autocomplete="current-password" style="margin-top:8px">
    <button type="button" class="alt" id="reM" style="margin-top:8px">Entrar con correo</button><p class="muted" id="reX" role="alert"></p>`;
  const enter = async fn => {
    try { await fn(); user = auth.currentUser; fresh(); $('err').innerHTML = '<div class="okb">Listo. Toca "Enviar registro".</div>'; }
    catch (e) { if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) $('reX').textContent = 'No se pudo entrar. Revisa tus datos.'; }
  };
  $('reG').onclick = () => { const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' }); enter(() => signInWithPopup(auth, prov)); };
  $('reM').onclick = () => enter(() => signInWithEmailAndPassword(auth, $('reE').value.trim(), $('reP').value));
  $('reG').scrollIntoView({ block: 'center' });
}

// ---- Registro por pasos ----
const TITLES = ['Tu tienda', 'Tus datos', 'Verificación facial', 'Tu INE', 'Confirmar'];
const frame = (n, inner, next = 'Continuar') => show(`<div class="card"><div class="prog">${TITLES.map((_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div>
  <p class="muted">Paso ${n} de ${TITLES.length}</p><h2>${TITLES[n - 1]}</h2>${D.reason && n === 1 ? `<div class="err">Tu registro anterior no fue aprobado: ${esc(D.reason)}. Corrige y vuelve a enviarlo.</div>` : ''}${inner}
  <div id="err"></div><div class="nav ${n === 1 ? 'one' : ''}">${n > 1 ? '<button type="button" class="alt" id="prev">Atrás</button>' : ''}<button type="button" class="go" id="next">${next}</button></div></div>`);
const val = n => $('f')?.elements?.[n]?.value ?? '';
function save() { const f = $('f'); if (f) for (const el of f.elements) if (el.name && el.type !== 'file' && el.type !== 'checkbox') D.f[el.name] = el.value; }
const tf = (n, l, extra = '') => `<label>${l}</label><input name="${n}" value="${esc(D.f[n] || '')}" ${extra}>`;

function step(n, push = true) {
  if (user?.email) D.email = user.email;
  if (push && n > current) history.pushState({ s: n }, '');
  current = n;
  if (n > 1) stopCam();
  if (n === 1) {
    frame(1, `<form id="f" novalidate>${tf('storeName', 'Nombre de tu tienda (lo verán los clientes)', 'maxlength="60"')}${tf('fullName', 'Tu nombre completo (como en tu INE)', 'maxlength="100" autocomplete="name"')}${tf('birth', 'Fecha de nacimiento', `type="date" max="${new Date().toISOString().slice(0, 10)}"`)}</form>`);
    $('next').onclick = () => { save(); const v = D.f; if (!v.storeName.trim() || v.fullName.trim().length < 5) return errBox('Escribe el nombre de tu tienda y tu nombre completo.'); if (!v.birth || (Date.now() - new Date(v.birth + 'T00:00:00Z')) / 31557600000 < 18) return errBox('Debes ser mayor de edad.'); step(2); };
  }
  if (n === 2) {
    frame(2, `<form id="f" novalidate>${tf('curp', 'CURP', 'maxlength="18" autocapitalize="characters" style="text-transform:uppercase"')}${tf('clabe', 'CLABE interbancaria (18 dígitos, para depositarte)', 'inputmode="numeric" maxlength="22"')}<p class="muted" style="margin-top:10px">Tu correo: <strong>${esc(user?.email || '')}</strong></p></form>`);
    $('next').onclick = () => { save(); const curp = D.f.curp.trim().toUpperCase(), clabe = D.f.clabe.replace(/\s/g, ''), m = CURP.exec(curp), b = D.f.birth;
      if (!m || m[1] !== b.slice(2, 4) || m[2] !== b.slice(5, 7) || m[3] !== b.slice(8, 10)) return errBox('La CURP no es válida o no coincide con tu fecha de nacimiento.');
      if (!clabeOk(clabe)) return errBox('La CLABE no es válida. Revisa los 18 dígitos.'); D.f.curp = curp; D.f.clabe = clabe; step(3); };
  }
  if (n === 3) {
    const done = D.shots.selfie || D.selfieOnly;
    frame(3, `<div id="faceBox">${done ? `<div class="okb">✓ Verificación facial completa</div><button type="button" class="alt" id="faceGo" style="margin-top:8px">Repetir</button>` : `<p class="muted">Tomaremos 5 fotos de tu cara con la cámara: al frente, a la derecha, a la izquierda, arriba y abajo. Tendrás unos segundos en cada una. No grabamos video.</p><button type="button" class="go" id="faceGo">Abrir cámara y comenzar</button>`}</div>`);
    $('faceGo').onclick = async () => { await runFace(); if (D.shots.selfie) step(3); };
    $('next').onclick = () => { if (!done) return errBox('Falta la verificación facial.'); step(4); };
  }
  if (n === 4) {
    const pick = (k, l) => `<label>${l}</label><input type="file" data-for="${k}" accept="image/*" capture="environment" hidden><input type="file" data-gal="${k}" accept="image/*" hidden><div class="row2"><button type="button" class="alt" data-cam="${k}">📷 Tomar foto</button><button type="button" class="alt" data-galb="${k}">Galería</button></div><small data-st="${k}" class="muted">${D.ine[k] ? '✓ Foto lista' : ''}</small>`;
    frame(4, `<p class="muted">Que se lean bien tus datos y tu foto.</p><div id="f">${pick('ineFront', 'INE o IFE (frente)')}${pick('ineBack', 'INE o IFE (reverso)')}</div>`);
    const root = $('flow');
    root.onchange = async e => {
      const i = e.target, key = i.dataset.for || i.dataset.gal; if (!key || !i.files[0]) return; const n2 = root.querySelector(`[data-st="${key}"]`); delete D.ine[key];
      const heic = /hei[cf]/i.test(i.files[0].type + i.files[0].name);
      try { D.ine[key] = await shrink(i.files[0]); n2.textContent = '✓ Foto lista'; n2.style.color = '#b6f500'; } catch (x) { n2.textContent = heic ? 'Esa foto está en HEIC y no se puede leer. Usa "Tomar foto" o una imagen JPG o PNG.' : x.message; n2.style.color = '#ffb4ab'; i.value = ''; }
    };
    root.onclick = e => { const c = e.target.closest('[data-cam]')?.dataset.cam, g = e.target.closest('[data-galb]')?.dataset.galb; if (c) root.querySelector(`[data-for="${c}"]`).click(); if (g) root.querySelector(`[data-gal="${g}"]`).click(); };
    $('next').onclick = () => { if (!D.ine.ineFront || !D.ine.ineBack) return errBox('Faltan las dos fotos de tu INE.'); step(5); };
  }
  if (n === 5) {
    const f = D.f, face = D.shots.selfie ? '5 fotos ✓' : '1 foto ✓';
    frame(5, `<table class="sum"><tr><td>Tienda</td><td>${esc(f.storeName)}</td></tr><tr><td>Nombre</td><td>${esc(f.fullName)}</td></tr><tr><td>CURP</td><td>${esc(f.curp)}</td></tr><tr><td>CLABE</td><td>•••• ${esc(f.clabe.slice(-4))}</td></tr><tr><td>Verificación facial</td><td>${face}</td></tr><tr><td>INE</td><td>Frente y reverso ✓</td></tr></table>
      <label class="consent" style="margin-top:14px"><input type="checkbox" id="consent"> Acepto los <a href="/terminos.html" target="_blank" rel="noopener">términos y condiciones</a>, el <a href="/privacidad.html" target="_blank" rel="noopener">aviso de privacidad</a> y que ASTOZ trate mis datos personales sensibles (identificación y verificación facial) para validar mi registro y depositarme mis ventas.</label>`, 'Enviar registro');
    $('next').onclick = async () => {
      if (!$('consent').checked) return errBox('Debes aceptar los términos y el aviso de privacidad.');
      if (!auth.currentUser) return relogin();
      const btn = $('next'); btn.disabled = true; btn.textContent = 'Enviando…';
      try {
        const faceData = D.shots.selfie ? D.shots : { selfie: D.selfieOnly };
        await call({ kind: 'vendorSubmit', storeName: f.storeName.trim(), fullName: f.fullName.trim(), birth: f.birth, curp: f.curp, clabe: f.clabe, ...faceData, ...D.ine, consent: true });
        stopCam(); D.shots = {}; D.ine = {}; D.selfieOnly = null;
        current = -1; show(`<div class="card"><h2>¡Registro enviado!</h2><p class="okb" style="margin:8px 0">⏳ Tu registro está en revisión</p><p class="muted">Te avisaremos por correo cuando esté aprobado.</p><a class="go" href="${PANEL}" style="margin-top:14px">Ir a mi panel</a></div>`);
      } catch (ex) { btn.disabled = false; btn.textContent = 'Enviar registro'; if (!auth.currentUser) return relogin(); errBox(ex.message); }
    };
  }
  if (n > 1) $('prev').onclick = () => { save(); history.back(); };
}
$('flow').addEventListener('click', async e => {
  if (e.target.id === 'useThis') { D.keep = true; go(); }
  if (e.target.id === 'other') { await signOut(auth); user = null; account(); }
  if (e.target.id === 'bk') home();
});
addEventListener('pagehide', stopCam);
