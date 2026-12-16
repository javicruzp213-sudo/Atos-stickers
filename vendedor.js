// Registro de vendedores: datos personales, selfie e INE. Todo viaja por HTTPS y se cifra en el servidor.
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);
const CURP = /^[A-Z][AEIOUX][A-Z]{2}(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/;
const clabeOk = c => { if (!/^\d{18}$/.test(c)) return false; const w = [3, 7, 1]; const s = [...c.slice(0, 17)].reduce((n, d, i) => n + ((Number(d) * w[i % 3]) % 10), 0); return (10 - (s % 10)) % 10 === Number(c[17]); };

function shrink(file, max = 1000, q = .72) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', q));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('No se pudo leer la foto')); };
    img.src = url;
  });
}
async function call(body) {
  const res = await fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar');
  return data;
}
const shell = inner => window.cartModal(`<div class="ck vend"><button type="button" class="ck-back" onclick="closeModal()">← Volver</button>${inner}</div>`);

window.openVendor = async () => {
  const user = window.atosAuth?.user;
  if (!user) {
    return shell(`<h2>Vende en ASTOZ</h2><p class="muted">Para registrarte como vendedor entra primero con tu cuenta de Google. Así podemos avisarte cuando revisemos tu registro.</p>
      <button type="button" class="ck-go" id="vLogin">Entrar con Google</button>`) || ($('vLogin').onclick = () => window.openAccount?.());
  }
  shell('<h2>Vende en ASTOZ</h2><p class="muted">Cargando…</p>');
  let st = { status: null };
  try { st = await call({ kind: 'vendorStatus', idToken: await window.getIdToken() }); } catch {}
  if (st.status === 'revision') return shell(`<h2>Registro en revisión</h2><p class="muted">Recibimos tu registro como <strong>${esc(st.storeName)}</strong>. Revisamos tus datos y te avisamos por correo si fue aprobado.</p>`);
  if (st.status === 'aprobado') return shell(`<h2>¡Registro aprobado!</h2><p class="muted"><strong>${esc(st.storeName)}</strong> ya es vendedor de ASTOZ. Ya puedes subir tus stickers y ver tus pedidos.</p><a class="btn primary" href="/vendedor-panel.html" style="display:block;text-align:center;text-decoration:none">Ir a mi panel</a>`);
  form(user, st.status === 'rechazado' ? st.reason : '');
};

function form(user, rejected) {
  const pick = (name, label, hint) => `<div class="field"><label>${label}</label><input type="file" name="${name}" accept="image/*" ${name === 'selfie' ? 'capture="user"' : ''} required><small class="muted">${hint}</small><img class="v-prev" alt="" hidden></div>`;
  shell(`<h2>Regístrate como vendedor</h2>
    ${rejected ? `<div class="notice error">Tu registro anterior no fue aprobado: ${esc(rejected)}. Corrige y vuelve a enviarlo.</div>` : ''}
    <p class="muted">Revisamos tu información antes de activar tu tienda. Tus datos se guardan cifrados y solo el administrador autorizado puede verlos.</p>
    <form id="vForm" novalidate>
      <div class="field"><label>Nombre de tu tienda (lo verán los clientes)</label><input name="storeName" required maxlength="60"></div>
      <div class="field"><label>Nombre completo (como aparece en tu INE)</label><input name="fullName" required maxlength="100" autocomplete="name"></div>
      <div class="field"><label>Fecha de nacimiento</label><input name="birth" type="date" required max="${new Date().toISOString().slice(0, 10)}"></div>
      <div class="field"><label>CURP</label><input name="curp" required maxlength="18" autocapitalize="characters" style="text-transform:uppercase"></div>
      <div class="field"><label>CLABE interbancaria (18 dígitos, para depositarte)</label><input name="clabe" required inputmode="numeric" maxlength="22"></div>
      <div class="field"><label>Correo electrónico</label><input value="${esc(window.atosAuth?.email || '')}" readonly></div>
      ${pick('selfie', 'Selfie (verificación facial)', 'Toma una foto de tu cara, de frente y con buena luz, sin lentes ni gorra.')}
      ${pick('ineFront', 'INE o IFE (frente)', 'Que se lean bien tus datos y tu foto.')}
      ${pick('ineBack', 'INE o IFE (reverso)', 'Que se lea completa.')}
      <label class="check-row"><input type="checkbox" name="consent"> Acepto el aviso de privacidad y que ASTOZ trate mis datos personales sensibles (identificación y verificación facial) para validar mi registro y depositarme mis ventas.</label>
      <button type="submit" class="ck-go">Enviar registro</button>
      <div id="vError"></div>
    </form>`);
  const f = $('vForm');
  f.addEventListener('change', e => {
    const i = e.target; if (i.type !== 'file' || !i.files[0]) return;
    const p = i.parentElement.querySelector('.v-prev'); p.src = URL.createObjectURL(i.files[0]); p.hidden = false;
  });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const err = m => { $('vError').innerHTML = `<div class="notice error">${esc(m)}</div>`; };
    const v = Object.fromEntries(new FormData(f)), curp = String(v.curp || '').trim().toUpperCase(), clabe = String(v.clabe || '').replace(/\s/g, '');
    const m = CURP.exec(curp), b = String(v.birth || '');
    if (!v.storeName.trim() || v.fullName.trim().length < 5) return err('Escribe el nombre de tu tienda y tu nombre completo.');
    if (!b || (Date.now() - new Date(b + 'T00:00:00Z')) / 31557600000 < 18) return err('Debes ser mayor de edad.');
    if (!m || m[1] !== b.slice(2, 4) || m[2] !== b.slice(5, 7) || m[3] !== b.slice(8, 10)) return err('La CURP no es válida o no coincide con tu fecha de nacimiento.');
    if (!clabeOk(clabe)) return err('La CLABE no es válida. Revisa los 18 dígitos.');
    if (!f.elements.selfie.files[0] || !f.elements.ineFront.files[0] || !f.elements.ineBack.files[0]) return err('Faltan la selfie y las dos fotos de tu INE.');
    if (!f.elements.consent.checked) return err('Debes aceptar el aviso de privacidad.');
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      const [selfie, ineFront, ineBack] = await Promise.all(['selfie', 'ineFront', 'ineBack'].map(k => shrink(f.elements[k].files[0])));
      await call({ kind: 'vendorSubmit', idToken: await window.getIdToken(), storeName: v.storeName.trim(), fullName: v.fullName.trim(), birth: b, curp, clabe, selfie, ineFront, ineBack, consent: true });
      shell('<h2>¡Registro enviado!</h2><p class="muted">Tu registro está <strong>en revisión</strong>. Te avisaremos por correo cuando lo aprobemos.</p>');
    } catch (ex) { btn.disabled = false; btn.textContent = 'Enviar registro'; err(ex.message); }
  });
}
