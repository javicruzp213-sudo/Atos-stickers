// Página de registro de vendedores: login, datos, verificación facial guiada con cámara e INE.
// Todo viaja por HTTPS y el servidor lo guarda cifrado.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, createUserWithEmailAndPassword, sendEmailVerification } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig, esc } from './config.js';

const auth = getAuth(initializeApp(firebaseConfig));
const $ = id => document.getElementById(id);
const CURP = /^[A-Z][AEIOUX][A-Z]{2}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const clabeOk = c => { if (!/^\d{18}$/.test(c)) return false; const w = [3, 7, 1]; const s = [...c.slice(0, 17)].reduce((n, d, i) => n + ((Number(d) * w[i % 3]) % 10), 0); return (10 - (s % 10)) % 10 === Number(c[17]); };
let user = null;

async function call(body) {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, idToken: await auth.currentUser.getIdToken() }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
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
// ---- Entrada ----
const prov = new GoogleAuthProvider(); prov.setCustomParameters({ prompt: 'select_account' });
let ready; const authReady = new Promise(r => { ready = r; });
onAuthStateChanged(auth, u => { user = u; ready(); if (u && sessionStorage.getItem('vend_go')) { sessionStorage.removeItem('vend_go'); open(); } });
getRedirectResult(auth).catch(() => {});
const begin = async () => { await Promise.race([authReady, new Promise(r => setTimeout(r, 3000))]); user = auth.currentUser || user; user ? open() : form(''); };
document.querySelectorAll('[data-begin]').forEach(b => { b.onclick = begin; });
const googleIn = async () => {
  sessionStorage.setItem('vend_go', '1');
  try { await signInWithPopup(auth, prov); } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return signInWithRedirect(auth, prov);
    sessionStorage.removeItem('vend_go');
    if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) alert('No se pudo iniciar sesión. Intenta de nuevo.');
  }
};
const show = html => { $('app').hidden = true; $('hero').hidden = true; $('flow').hidden = false; $('flow').innerHTML = `<button type="button" class="alt" id="backLand" style="width:auto;padding:8px 12px;margin-bottom:10px">← Volver</button>` + html; $('backLand').onclick = () => { stopCam(); $('flow').hidden = true; $('app').hidden = false; $('hero').hidden = false; window.scrollTo({ top: 0, behavior: 'smooth' }); }; $('flow').scrollIntoView({ behavior: 'smooth' }); };

async function open() {
  show('<p class="muted">Cargando…</p>');
  let st = { status: null };
  try { st = await call({ kind: 'vendorStatus' }); } catch {}
  if (st.status === 'revision') return show(`<h2>Registro en revisión</h2><p class="muted">Recibimos tu registro como <strong>${esc(st.storeName)}</strong>. Revisamos tus datos y te avisamos por correo si fue aprobado.</p>`);
  if (st.status === 'aprobado') return show(`<h2>¡Registro aprobado!</h2><p class="muted"><strong>${esc(st.storeName)}</strong> ya es vendedor de ASTOZ. Sube tus stickers y revisa tus pedidos desde tu panel.</p><a class="go" href="/vendedor-panel.html">Ir a mi panel</a>`);
  form(st.status === 'rechazado' ? st.reason : '');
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
let shots = {}, stream = null, cancelled = false;
const stopCam = () => { cancelled = true; stream?.getTracks().forEach(t => t.stop()); stream = null; };

async function runFace() {
  const box = $('faceBox'); shots = {}; cancelled = false;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
  } catch {
    box.innerHTML = `<div class="err">No pudimos abrir la cámara. Revisa el permiso de cámara del navegador. Si no puedes, toma una foto de frente:</div><input type="file" name="selfieFile" accept="image/*" capture="user" style="margin-top:8px">`;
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
    say(s.t, 'Mantén la posición hasta la foto');
    for (let n = SECS; n > 0 && !cancelled; n--) { $('cnt').textContent = n; await wait(1000); }
    if (cancelled) return;
    const c = document.createElement('canvas'), k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    if (FIELD[s.k]) shots[FIELD[s.k]] = c.toDataURL('image/jpeg', .8);
    $('cam').classList.add('shot'); $('cnt').textContent = '✓'; dots[i].className = 'done'; await wait(700);
  }
  stopCam();
  if (Object.keys(shots).length < 5) return;
  box.innerHTML = `<div class="okb">✓ Verificación facial completa</div><div class="thumbs">${['selfie', 'selfieR', 'selfieL', 'selfieU', 'selfieD'].map(k => `<img src="${shots[k]}" alt="">`).join('')}</div><button type="button" class="alt" id="redo" style="margin-top:8px">Repetir verificación</button>`;
  $('redo').onclick = runFace;
}

function form(rejected) {
  const file = (name, label, hint) => `<label>${label}</label><input type="file" name="${name}" accept="image/*" hidden><input type="file" data-for="${name}" accept="image/*" capture="environment" hidden>
      <div class="row2"><button type="button" class="alt" data-cam="${name}">📷 Tomar foto</button><button type="button" class="alt" data-gal="${name}">Elegir de galería</button></div><small class="muted">${hint}</small> <small data-st="${name}"></small>`;
  show(`<h2>Regístrate como vendedor</h2>
    ${rejected ? `<div class="err">Tu registro anterior no fue aprobado: ${esc(rejected)}. Corrige y vuelve a enviarlo.</div>` : ''}
    <p class="muted">Revisamos tu información antes de activar tu tienda.</p>
    <form id="vForm" novalidate>
      <label>Nombre de tu tienda (lo verán los clientes)</label><input name="storeName" required maxlength="60">
      <label>Nombre completo (como aparece en tu INE)</label><input name="fullName" required maxlength="100" autocomplete="name">
      <label>Fecha de nacimiento</label><input name="birth" type="date" required max="${new Date().toISOString().slice(0, 10)}">
      <label>CURP</label><input name="curp" required maxlength="18" autocapitalize="characters" style="text-transform:uppercase">
      <label>CLABE interbancaria (18 dígitos, para depositarte)</label><input name="clabe" required inputmode="numeric" maxlength="22">
      ${user ? `<label>Correo electrónico</label><input value="${esc(user.email || '')}" readonly>` : `<div class="card" style="background:#f6f5fb;margin:14px 0 0"><strong>Tu cuenta de vendedor</strong><p class="muted" style="margin:4px 0 0">Con este correo y contraseña entrarás después a tu panel para ver si te aceptaron.</p>
        <label>Correo electrónico</label><input name="email" type="email" autocomplete="email" inputmode="email">
        <label>Contraseña (mínimo 6 caracteres)</label><input name="pass" type="password" autocomplete="new-password">
        <label>Repite la contraseña</label><input name="pass2" type="password" autocomplete="new-password">
        <button type="button" class="alt" id="gIn" style="margin-top:10px">Prefiero usar mi cuenta de Google</button></div>`}
      <label>Verificación facial</label>
      <div id="faceBox"><p class="muted">Usaremos tu cámara para tomar 5 fotos de tu cara: de frente, a la derecha, a la izquierda, arriba y abajo. Tendrás unos segundos en cada posición. No grabamos video.</p><button type="button" class="alt" id="faceGo">Abrir cámara y comenzar</button></div>
      ${file('ineFront', 'INE o IFE (frente)', 'Que se lean bien tus datos y tu foto.')}
      ${file('ineBack', 'INE o IFE (reverso)', 'Que se lea completa.')}
      <label class="consent" style="margin-top:14px"><input type="checkbox" name="consent"> Acepto el aviso de privacidad y que ASTOZ trate mis datos personales sensibles (identificación y verificación facial) para validar mi registro y depositarme mis ventas.</label>
      <button type="submit" class="go" style="margin-top:14px">Enviar registro</button>
      <div id="vError"></div>
    </form>`);
  $('faceGo').onclick = runFace;
  if ($('gIn')) $('gIn').onclick = googleIn;
  const f = $('vForm'), ine = {};
  f.addEventListener('change', async e => {
    const i = e.target, key = i.name || i.dataset.for; if (!['ineFront', 'ineBack'].includes(key)) return;
    const n = f.querySelector(`[data-st="${key}"]`); delete ine[key];
    if (!i.files[0]) return;
    const heic = /hei[cf]/i.test(i.files[0].type + i.files[0].name);
    try { ine[key] = await shrink(i.files[0]); n.textContent = '✓ Foto lista'; n.style.color = '#166534'; }
    catch (x) { n.textContent = heic ? 'Esa foto está en formato HEIC y no se puede leer. Usa "Tomar foto" o elige una imagen JPG o PNG.' : x.message; n.style.color = '#991b1b'; i.value = ''; }
  });
  f.addEventListener('click', e => {
    const c = e.target.closest('[data-cam]')?.dataset.cam, g = e.target.closest('[data-gal]')?.dataset.gal;
    if (c) f.querySelector(`[data-for="${c}"]`).click(); if (g) f.elements[g].click();
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const err = m => { $('vError').innerHTML = `<div class="err">${esc(m)}</div>`; };
    const v = Object.fromEntries(new FormData(f)), curp = String(v.curp || '').trim().toUpperCase(), clabe = String(v.clabe || '').replace(/\s/g, ''), m = CURP.exec(curp), b = String(v.birth || '');
    if (!v.storeName.trim() || v.fullName.trim().length < 5) return err('Escribe el nombre de tu tienda y tu nombre completo.');
    if (!b || (Date.now() - new Date(b + 'T00:00:00Z')) / 31557600000 < 18) return err('Debes ser mayor de edad.');
    if (!m || m[1] !== b.slice(2, 4) || m[2] !== b.slice(5, 7) || m[3] !== b.slice(8, 10)) return err('La CURP no es válida o no coincide con tu fecha de nacimiento.');
    if (!clabeOk(clabe)) return err('La CLABE no es válida. Revisa los 18 dígitos.');
    const sf = f.elements.selfieFile?.files?.[0];
    if (!shots.selfie && !sf) return err('Falta la verificación facial. Toca "Abrir cámara y comenzar".');
    if (!ine.ineFront || !ine.ineBack) return err('Faltan las dos fotos de tu INE.');
    const em = String(v.email || '').trim().toLowerCase();
    if (!auth.currentUser) {
      if (!/^\S+@\S+\.\S+$/.test(em)) return err('Escribe un correo electrónico válido.');
      if (String(v.pass || '').length < 6) return err('La contraseña debe tener al menos 6 caracteres.');
      if (v.pass !== v.pass2) return err('Las contraseñas no coinciden.');
    }
    if (!f.elements.consent.checked) return err('Debes aceptar el aviso de privacidad.');
    const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      if (!auth.currentUser) {
        try { const cr = await createUserWithEmailAndPassword(auth, em, v.pass); sendEmailVerification(cr.user).catch(() => {}); }
        catch (x) { throw new Error({ 'auth/email-already-in-use': 'Ese correo ya tiene una cuenta. Entra con tu contraseña desde "Ya soy vendedor" (arriba), o usa otro correo.', 'auth/weak-password': 'La contraseña es muy débil.', 'auth/invalid-email': 'El correo no es válido.' }[x.code] || 'No se pudo crear la cuenta. Intenta de nuevo.'); }
      }
      const { ineFront, ineBack } = ine;
      const face = shots.selfie ? shots : { selfie: await shrink(sf, 800) };
      await call({ kind: 'vendorSubmit', storeName: v.storeName.trim(), fullName: v.fullName.trim(), birth: b, curp, clabe, ...face, ineFront, ineBack, consent: true });
      stopCam(); show('<h2>¡Registro enviado!</h2><p class="muted">Tu cuenta quedó creada y tu registro está <strong>en revisión</strong>. Entra a tu panel con tu correo y contraseña para ver si ya te aceptaron; también te avisaremos por correo.</p><a class="go" href="/vendedor-panel.html">Ir a mi panel</a><a class="alt" href="/" style="display:block;text-align:center;text-decoration:none;margin-top:8px">Volver a la tienda</a>');
    } catch (ex) { btn.disabled = false; btn.textContent = 'Enviar registro'; err(ex.message); }
  });
}
addEventListener('pagehide', stopCam);
