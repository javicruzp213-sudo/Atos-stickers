import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig, esc } from './config.js';

const auth = getAuth(initializeApp(firebaseConfig));
const OK = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com'];
const $ = id => document.getElementById(id);
const msg = (t, el = 'msg') => { $(el).textContent = t || ''; $(el).hidden = !t; if (el === 'lmsg') $(el).classList.remove('okmsg'); };
const mxn = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fdate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${+m[3]} ${MES[+m[2] - 1].slice(0, 3)} ${m[1]}` : ''; };
const fmonth = k => { const [y, m] = k.split('-'); return `${MES[+m - 1]} ${y}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
let tt;
const toast = (t, bad) => { const e = $('toast'); e.textContent = t; e.className = bad ? 'bad' : ''; e.hidden = false; clearTimeout(tt); tt = setTimeout(() => { e.hidden = true; }, 5000); };
const mailNote = m => m === 'sent' ? toast('✉ Recibo enviado por correo') : m === 'error' ? toast('El pago se guardó, pero no se pudo enviar el correo. Revisa GMAIL_USER y GMAIL_APP_PASSWORD en Vercel.', 1) : m === 'noemail' ? toast('Pago guardado. Este usuario no tiene correo, así que no se le avisó.') : 0;
const ST = { verificado: ['Verificado', 'ok'], pendiente: ['Pendiente', 'warn'], rechazado: ['Rechazado', 'bad'] };

// ---------- sesión ----------
const gp = new GoogleAuthProvider(); gp.setCustomParameters({ prompt: 'select_account' });
const inApp = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\/|; wv\)/i.test(navigator.userAgent);
if (inApp) $('gBtn').hidden = true;
getRedirectResult(auth).catch(e => msg(e.message, 'lmsg'));
$('gBtn').onclick = async () => { try { await signInWithPopup(auth, gp); } catch (e) { if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') signInWithRedirect(auth, gp); else msg('No se pudo entrar con Google.', 'lmsg'); } };
if ($('lshow')) $('lshow').onclick = () => { const p = $('lpass'); const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('lshow').textContent = s ? 'Ocultar' : 'Ver'; };
$('lform').onsubmit = async e => { e.preventDefault(); try { await signInWithEmailAndPassword(auth, $('lemail').value.trim(), $('lpass').value); } catch { msg('Correo o contraseña incorrectos.', 'lmsg'); } };
// Recuperar contraseña: siempre responde lo mismo, exista o no la cuenta
let resetWait = false;
$('lreset').onclick = async () => {
  const em = $('lemail').value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) { msg('Escribe tu correo arriba y vuelve a tocar “Olvidé mi contraseña”.', 'lmsg'); $('lemail').focus(); return; }
  if (resetWait) return;
  resetWait = true; $('lreset').disabled = true;
  try { if (OK.includes(em)) await sendPasswordResetEmail(auth, em); } catch (e) { if (e.code === 'auth/too-many-requests') { msg('Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', 'lmsg'); } }
  if (!$('lmsg').textContent.startsWith('Demasiados')) { msg('Si ese correo está autorizado, te enviamos un enlace para crear una nueva contraseña. Revisa también la carpeta de spam.', 'lmsg'); $('lmsg').classList.add('okmsg'); }
  setTimeout(() => { resetWait = false; $('lreset').disabled = false; }, 30000);
};
$('lemail').addEventListener('input', () => { $('lmsg').classList.remove('okmsg'); });
$('out').onclick = () => signOut(auth);
let started = false;
onAuthStateChanged(auth, async u => {
  if (u && !OK.includes((u.email || '').toLowerCase())) { $('login').hidden = false; $('app').hidden = true; started = false; msg('Esa cuenta no está autorizada.', 'lmsg'); return; }
  $('login').hidden = !!u; $('app').hidden = !u;
  if (u && !started) { started = true; load(); } if (!u) started = false;
});

const call = async body => {
  const go = async force => fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken(force)}` }, body: JSON.stringify({ kind: 'pagos', ...body }) });
  let r = await go(false); if (r.status === 401) r = await go(true);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'No se pudo completar'), { status: r.status, data: d });
  return d;
};

// ---------- datos ----------
let D = [], P = [], tab = 'usuarios', sel = null, uq = '', uf = 'todos', pq = '', ps = '', pd = '', pm = '';
async function load() {
  msg('');
  try { const r = await call({ action: 'list' }); D = r.debtors; P = r.payments; } catch (e) { msg(e.message); }
  render();
}
const byId = id => D.find(x => x.id === id);
const stats = d => {
  const mine = P.filter(p => p.debtorId === d.id);
  const paid = mine.filter(p => p.status === 'verificado').reduce((n, p) => n + p.amount, 0);
  const pend = mine.filter(p => p.status === 'pendiente').reduce((n, p) => n + p.amount, 0);
  return { paid, pend, left: Math.max(0, d.owed - paid), n: mine.length, done: d.owed > 0 && paid >= d.owed };
};
const sum = (l, f) => l.reduce((n, x) => n + f(x), 0);

// ---------- navegación ----------
const IC = { usuarios: 'M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21c.5-4 3.5-6 8-6s7.5 2 8 6', pagos: 'M4 6h16v12H4zM4 10h16M8 15h3', totales: 'M5 20V10M12 20V4M19 20v-7' };
function nav() {
  $('nav').innerHTML = [['usuarios', 'Usuarios'], ['pagos', 'Pagos'], ['totales', 'Totales']].map(([k, n]) =>
    `<button class="${k === tab ? 'on' : ''}" data-tab="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${IC[k]}"/></svg>${n}</button>`).join('');
}
$('nav').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; sel = null; window.scrollTo(0, 0); render(); } };
function render() {
  nav();
  const v = $('view'), fab = $('fab');
  fab.hidden = false;
  if (tab === 'usuarios' && !sel) { fab.textContent = '+ Nuevo usuario'; fab.onclick = () => debtorForm(); v.innerHTML = vUsers(); }
  else if (tab === 'usuarios') { fab.textContent = '📷 Subir comprobante'; fab.onclick = () => pickFiles(sel); v.innerHTML = vDetail(byId(sel)); }
  else if (tab === 'pagos') { fab.textContent = '📷 Subir comprobante'; fab.onclick = () => pickFiles(''); v.innerHTML = vPays(); }
  else { fab.hidden = true; v.innerHTML = vTotals(); }
}

// ---------- vistas ----------
const kpi = (l, n, dark) => `<div class="kpi${dark ? ' dark' : ''}"><span>${l}</span><b>${n}</b></div>`;
function vUsers() {
  const act = D.filter(d => !d.closed);
  const tl = sum(act, d => stats(d).left), tp = sum(P.filter(p => p.status === 'verificado'), p => p.amount), tpe = sum(P.filter(p => p.status === 'pendiente'), p => p.amount);
  let l = D.slice().sort((a, b) => (stats(b).left > 0) - (stats(a).left > 0) || a.name.localeCompare(b.name, 'es'));
  if (uf === 'saldo') l = l.filter(d => stats(d).left > 0 && !d.closed);
  if (uf === 'liquidados') l = l.filter(d => stats(d).done || d.closed);
  if (uq) l = l.filter(d => norm(d.name + ' ' + d.concept + ' ' + d.phone).includes(norm(uq)));
  return `<div class="kpis">${kpi('Te deben', mxn(tl), 1)}${kpi('Cobrado', mxn(tp))}${kpi('Por verificar', mxn(tpe))}</div>
  <input id="uq" type="search" placeholder="Buscar usuario…" value="${esc(uq)}" autocomplete="off">
  <div class="chips">${[['todos', 'Todos'], ['saldo', 'Con saldo'], ['liquidados', 'Liquidados']].map(([k, n]) => `<button class="${uf === k ? 'on' : ''}" data-uf="${k}">${n}</button>`).join('')}</div>
  ${l.length ? l.map(d => { const s = stats(d), pc = d.owed > 0 ? Math.min(100, Math.round(s.paid / d.owed * 100)) : (s.paid > 0 ? 100 : 0);
    return `<div class="card link" data-open="${esc(d.id)}"><div class="row"><h3 class="grow">${esc(d.name)}</h3>${d.closed ? '<span class="pill gray">Cerrado</span>' : s.done ? '<span class="pill ok">Liquidado</span>' : s.pend ? '<span class="pill warn">Por verificar</span>' : ''}</div>
    ${d.concept ? `<small>${esc(d.concept)}</small>` : ''}<div class="bar2"><i style="width:${pc}%"></i></div>
    <div class="nums"><span>Debe <b>${mxn(d.owed)}</b></span><span>Pagó <b>${mxn(s.paid)}</b></span><span>Falta <b>${mxn(s.left)}</b></span></div></div>`; }).join('')
    : `<div class="empty"><b>${D.length ? 'Sin resultados' : 'Aún no hay usuarios'}</b>${D.length ? 'Prueba con otra búsqueda.' : 'Crea un usuario con lo que debe y ve agregando sus comprobantes.'}</div>`}`;
}
const payCard = (p, showName) => { const d = byId(p.debtorId) || { name: '(usuario borrado)' }, st = ST[p.status] || ST.pendiente;
  return `<div class="card pay"><div><b>${showName ? esc(d.name) : fdate(p.date)}</b>${showName ? `<br><small>${fdate(p.date)}</small>` : ''}</div><div class="amt">${mxn(p.amount)}</div>
  <div><small>${[p.bank, p.reference && 'Ref. ' + p.reference, p.concept].filter(Boolean).map(esc).join(' · ') || 'Sin más datos'}</small></div><div style="text-align:right"><span class="pill ${st[1]}">${st[0]}</span>${p.notified ? '<br><small>✉ Recibo enviado</small>' : ''}</div>
  <div class="acts"><select data-st="${esc(p.id)}" aria-label="Estado">${Object.entries(ST).map(([k, v]) => `<option value="${k}"${k === p.status ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>
  ${p.status === 'verificado' ? `<button class="sm" data-resend="${esc(p.id)}">${p.notified ? '✉ Reenviar recibo' : '✉ Enviar recibo'}</button>` : ''}${p.hasPhoto ? `<button class="sm" data-photo="${esc(p.id)}">📎 Ver foto</button>` : ''}<button class="sm" data-pedit="${esc(p.id)}">Editar</button><button class="sm bad" data-pdel="${esc(p.id)}">Borrar</button></div></div>`; };
function vDetail(d) {
  if (!d) { sel = null; return vUsers(); }
  const s = stats(d), pc = d.owed > 0 ? Math.min(100, Math.round(s.paid / d.owed * 100)) : (s.paid > 0 ? 100 : 0);
  const l = P.filter(p => p.debtorId === d.id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const tel = String(d.phone || '').replace(/\D/g, '');
  return `<div class="row" style="margin-bottom:10px"><button class="sm" data-back>← Usuarios</button><span class="grow"></span><button class="sm" data-dedit="${esc(d.id)}">Editar</button><button class="sm bad" data-ddel="${esc(d.id)}">Borrar</button></div>
  <div class="card"><div class="row"><h3 class="grow" style="font-size:20px">${esc(d.name)}</h3>${d.closed ? '<span class="pill gray">Cerrado</span>' : s.done ? '<span class="pill ok">Liquidado</span>' : ''}</div>
  ${d.concept ? `<div>${esc(d.concept)}</div>` : ''}${d.note ? `<small>${esc(d.note)}</small><br>` : ''}
  ${d.email ? `<small>✉ ${esc(d.email)}</small><br>` : '<small>Sin correo: no recibirá avisos. Agrégalo en “Editar”.</small><br>'}${tel.length >= 10 ? `<small><a href="tel:${esc(tel)}">${esc(d.phone)}</a> · <a href="https://wa.me/52${esc(tel.slice(-10))}" target="_blank" rel="noopener">WhatsApp</a></small>` : ''}
  <div class="bar2"><i style="width:${pc}%"></i></div>
  <div class="nums"><span>Debe <b>${mxn(d.owed)}</b></span><span>Pagó <b>${mxn(s.paid)}</b></span><span>Falta <b>${mxn(s.left)}</b></span>${s.pend ? `<span>Por verificar <b>${mxn(s.pend)}</b></span>` : ''}</div></div>
  <h3 style="margin:16px 2px 8px">Pagos (${l.length})</h3>
  ${l.length ? l.map(p => payCard(p)).join('') : '<div class="empty"><b>Sin pagos todavía</b>Toca “Subir comprobante” para registrar el primero.</div>'}
  <div style="text-align:center;margin-top:6px"><button class="sm" data-manual="${esc(d.id)}">Registrar pago sin foto</button></div>`;
}
const filtered = () => P.filter(p => (!ps || p.status === ps) && (!pd || p.debtorId === pd) && (!pm || p.date.startsWith(pm)) &&
  (!pq || norm([(byId(p.debtorId) || {}).name, p.bank, p.reference, p.concept, p.amount].join(' ')).includes(norm(pq)))).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
function vPays() {
  const l = filtered();
  return `<div class="kpis">${kpi('Pagos', l.length, 1)}${kpi('Verificado', mxn(sum(l.filter(p => p.status === 'verificado'), p => p.amount)))}${kpi('Pendiente', mxn(sum(l.filter(p => p.status === 'pendiente'), p => p.amount)))}</div>
  <input id="pq" type="search" placeholder="Buscar por usuario, referencia, banco, monto…" value="${esc(pq)}" autocomplete="off">
  <div class="two" style="margin:8px 0 6px"><select id="ps"><option value="">Todos los estados</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}"${ps === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>
  <select id="pd"><option value="">Todos los usuarios</option>${D.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).map(d => `<option value="${esc(d.id)}"${pd === d.id ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
  <div class="row" style="margin-bottom:10px"><input id="pm" type="month" value="${esc(pm)}" style="width:auto;flex:1" aria-label="Mes"><button id="pdf" class="sm">⬇ Exportar a PDF</button></div>
  ${l.length ? l.map(p => payCard(p, true)).join('') : `<div class="empty"><b>${P.length ? 'Sin resultados' : 'Aún no hay pagos'}</b>${P.length ? 'Cambia los filtros.' : 'Sube tu primer comprobante con el botón de abajo.'}</div>`}`;
}
function vTotals() {
  const M = {}; P.forEach(p => { if (p.status === 'rechazado') return; const k = p.date.slice(0, 7); (M[k] ||= { v: 0, p: 0, n: 0 }); M[k][p.status === 'verificado' ? 'v' : 'p'] += p.amount; M[k].n++; });
  const ks = Object.keys(M).sort().reverse(), max = Math.max(1, ...ks.map(k => M[k].v + M[k].p));
  const rows = D.map(d => ({ d, s: stats(d) })).sort((a, b) => b.s.left - a.s.left);
  return `<div class="kpis">${kpi('Te deben', mxn(sum(D.filter(d => !d.closed), d => stats(d).left)), 1)}${kpi('Cobrado', mxn(sum(P.filter(p => p.status === 'verificado'), p => p.amount)))}${kpi('Usuarios', D.length)}</div>
  <div class="row" style="margin-bottom:10px"><b class="grow">Por mes</b><button id="pdf2" class="sm">⬇ Resumen (PDF)</button></div>
  <div class="card">${ks.length ? ks.map(k => `<div class="mrow"><span>${fmonth(k)}<br><small>${M[k].n} pago${M[k].n === 1 ? '' : 's'}</small></span><div class="mb"><i style="width:${Math.round((M[k].v + M[k].p) / max * 100)}%"></i></div><span style="text-align:right"><b>${mxn(M[k].v)}</b>${M[k].p ? `<br><small>+${mxn(M[k].p)} pend.</small>` : ''}</span></div>`).join('') : '<div class="empty">Todavía no hay pagos.</div>'}</div>
  <b style="display:block;margin:16px 2px 8px">Por usuario</b>
  <div class="card" style="overflow-x:auto">${rows.length ? `<table><tr><th>Usuario</th><th class="n">Debe</th><th class="n">Pagó</th><th class="n">Falta</th></tr>${rows.map(({ d, s }) => `<tr><td>${esc(d.name)}</td><td class="n">${mxn(d.owed)}</td><td class="n">${mxn(s.paid)}</td><td class="n"><b>${mxn(s.left)}</b></td></tr>`).join('')}</table>` : '<div class="empty">Sin usuarios.</div>'}</div>`;
}

// ---------- eventos de la lista ----------
const view = $('view');
view.addEventListener('input', e => {
  if (e.target.id === 'uq') { uq = e.target.value; const p = e.target.selectionStart; render(); const n = $('uq'); n.focus(); n.setSelectionRange(p, p); }
  if (e.target.id === 'pq') { pq = e.target.value; const p = e.target.selectionStart; render(); const n = $('pq'); n.focus(); n.setSelectionRange(p, p); }
});
view.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'ps') { ps = t.value; render(); } else if (t.id === 'pd') { pd = t.value; render(); } else if (t.id === 'pm') { pm = t.value; render(); }
  else if (t.dataset.st) { try { const r = await call({ action: 'payStatus', id: t.dataset.st, status: t.value }); const pp = P.find(p => p.id === t.dataset.st); pp.status = t.value; if (r.mail === 'sent') pp.notified = true; mailNote(r.mail === 'noemail' ? '' : r.mail); msg(''); } catch (er) { msg(er.message); } render(); }
});
view.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-open]'); if (!b) return;
  const d = b.dataset;
  if (d.uf) { uf = d.uf; render(); }
  else if (d.open) { sel = d.open; window.scrollTo(0, 0); render(); }
  else if (b.hasAttribute('data-back')) { sel = null; render(); }
  else if (d.dedit) debtorForm(byId(d.dedit));
  else if (d.ddel) { const x = byId(d.ddel); if (confirm(`¿Borrar a ${x.name} y todos sus pagos? No se puede deshacer.`)) { try { await call({ action: 'debtorDelete', id: x.id }); sel = null; await load(); } catch (er) { msg(er.message); } } }
  else if (d.resend) { b.disabled = true; try { await call({ action: 'resend', id: d.resend }); toast('✉ Recibo enviado por correo'); await load(); } catch (er) { toast(er.message, 1); b.disabled = false; } }
  else if (d.photo) showPhoto(d.photo);
  else if (d.pedit) payForm({ pay: P.find(p => p.id === d.pedit) });
  else if (d.pdel) { if (confirm('¿Borrar este pago y su foto?')) { try { await call({ action: 'payDelete', id: d.pdel }); await load(); } catch (er) { msg(er.message); } } }
  else if (d.manual) payForm({ debtorId: d.manual });
  else if (b.id === 'pdf' || b.id === 'pdf2') {
    b.disabled = true;
    try { await (b.id === 'pdf' ? exportPays() : exportSummary()); } catch { toast('No se pudo crear el PDF. Revisa tu conexión e inténtalo de nuevo.', 1); }
    b.disabled = false;
  }
});

// ---------- formularios ----------
const dlg = $('dlg'), body = $('dbody');
const open = h => { body.innerHTML = h; if (!dlg.open) dlg.showModal(); };
const shut = () => { if (dlg.open) dlg.close(); };
function debtorForm(d) {
  open(`<h2>${d ? 'Editar usuario' : 'Nuevo usuario'}</h2><div class="err" id="fe" hidden></div>
  <label>Nombre</label><input id="f_name" maxlength="80" value="${esc(d?.name || '')}" autocomplete="off">
  <label>¿Qué debe? (concepto)</label><input id="f_concept" maxlength="120" value="${esc(d?.concept || '')}" placeholder="Ej. Renta, pedido, préstamo…">
  <div class="two"><div><label>Monto que debe (MXN)</label><input id="f_owed" inputmode="decimal" value="${d ? d.owed : ''}" placeholder="0.00"></div><div><label>Teléfono (opcional)</label><input id="f_phone" inputmode="tel" maxlength="20" value="${esc(d?.phone || '')}"></div></div>
  <label>Correo (para mandarle sus recibos)</label><input id="f_email" type="email" inputmode="email" maxlength="100" autocomplete="off" value="${esc(d?.email || '')}" placeholder="correo@ejemplo.com">
  <label>Nota (opcional)</label><input id="f_note" maxlength="300" value="${esc(d?.note || '')}">
  ${d ? `<label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="f_closed" style="width:auto"${d.closed ? ' checked' : ''}> Cuenta cerrada (ya no cuenta en “Te deben”)</label>` : ''}
  <div class="row" style="margin-top:14px"><button class="grow" id="f_cancel">Cancelar</button><button class="pri grow" id="f_save">Guardar</button></div>`);
  $('f_cancel').onclick = shut;
  $('f_save').onclick = async () => {
    const btn = $('f_save'); btn.disabled = true;
    try {
      const r = await call({ action: 'debtorSave', id: d?.id, name: $('f_name').value, concept: $('f_concept').value, owed: $('f_owed').value, phone: $('f_phone').value, email: $('f_email').value, note: $('f_note').value, closed: $('f_closed')?.checked });
      shut(); await load(); if (!d) { sel = r.id; render(); }
    } catch (e) { $('fe').textContent = e.message; $('fe').hidden = false; btn.disabled = false; }
  };
}
// Fotos: se reducen en el celular antes de subirlas
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('No pude abrir esa imagen.')); i.src = url; });
    let w = img.naturalWidth, h = img.naturalHeight; const k = Math.min(1, 1500 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
    for (let q = 0.82; q >= 0.4; q -= 0.1) { const s = c.toDataURL('image/jpeg', q); if (s.length <= 450000) return s; }
    const c2 = document.createElement('canvas'); c2.width = Math.round(w * .7); c2.height = Math.round(h * .7); c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
    return c2.toDataURL('image/jpeg', 0.6);
  } finally { URL.revokeObjectURL(url); }
}
let queue = [], qDebtor = '';
const pickFiles = debtorId => { if (!D.length) { msg('Primero crea un usuario.'); tab = 'usuarios'; sel = null; render(); return; } qDebtor = debtorId; $('file').value = ''; $('file').click(); };
$('file').onchange = e => { queue = [...e.target.files]; nextFile(); };
async function nextFile() {
  const f = queue.shift(); if (!f) { shut(); return; }
  open(`<h2>Leyendo comprobante…</h2><p><span class="spin"></span>Un momento, la IA está sacando los datos.${queue.length ? ` <small>(${queue.length} más en espera)</small>` : ''}</p>`);
  let image, read = null, note = '';
  try { image = await shrink(f); } catch (e) { open(`<h2>No se pudo abrir la foto</h2><div class="err">${esc(e.message)}</div><button class="grow" id="skip" style="width:100%">Continuar</button>`); $('skip').onclick = nextFile; return; }
  try { read = await call({ action: 'read', image }); if (!read.isReceipt) note = 'Esta foto no parece un comprobante de pago. Revisa los datos.'; }
  catch (e) { note = e.message; }
  let guess = qDebtor;
  if (!guess && read?.payer) { const n = norm(read.payer); const m = D.filter(d => { const x = norm(d.name); return x && (n.includes(x) || x.includes(n) || x.split(' ').filter(w => w.length > 2).every(w => n.includes(w))); }); if (m.length === 1) guess = m[0].id; }
  payForm({ debtorId: guess, image, read, note, more: queue.length });
}
function payForm({ pay, debtorId, image, read, note, more }) {
  const p = pay || {}, r = read || {};
  const v = { debtorId: p.debtorId || debtorId || '', amount: p.amount ?? r.amount ?? '', date: p.date || r.date || today(), bank: p.bank ?? r.bank ?? '', reference: p.reference ?? r.reference ?? '', concept: p.concept ?? r.concept ?? '', status: p.status || 'verificado' };
  open(`<h2>${pay ? 'Editar pago' : 'Registrar pago'}</h2>
  ${image ? `<img class="thumb" src="${image}" alt="Comprobante">` : ''}
  ${read ? '<div class="ai">✨ La IA llenó los datos. Revísalos antes de guardar.</div>' : ''}${note ? `<div class="err">${esc(note)}</div>` : ''}<div class="err" id="fe" hidden></div>
  <label>Usuario que pagó</label><select id="p_debtor"><option value="">— Elige —</option>${D.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).map(d => `<option value="${esc(d.id)}"${d.id === v.debtorId ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
  <div class="two"><div><label>Monto (MXN)</label><input id="p_amount" inputmode="decimal" value="${esc(v.amount)}" placeholder="0.00"></div><div><label>Fecha</label><input id="p_date" type="date" value="${esc(v.date)}"></div></div>
  <div class="two"><div><label>Banco</label><input id="p_bank" maxlength="60" value="${esc(v.bank)}"></div><div><label>Referencia / clave de rastreo</label><input id="p_ref" maxlength="60" value="${esc(v.reference)}"></div></div>
  <label>Concepto</label><input id="p_concept" maxlength="120" value="${esc(v.concept)}">
  <label style="display:flex;gap:8px;align-items:center;font-weight:500" id="p_nl"><input type="checkbox" id="p_notify" style="width:auto"> <span id="p_nt"></span></label>
  <label>Estado</label><select id="p_status">${Object.entries(ST).map(([k, s]) => `<option value="${k}"${k === v.status ? ' selected' : ''}>${s[0]}</option>`).join('')}</select>
  <div class="row" style="margin-top:14px"><button class="grow" id="p_cancel">${more ? 'Omitir' : 'Cancelar'}</button><button class="pri grow" id="p_save">Guardar${more ? ' y seguir' : ''}</button></div>`);
  const sync = () => { const dd = byId($('p_debtor').value), ok = dd?.email && $('p_status').value === 'verificado' && !p.notified; $('p_notify').checked = !!ok && !pay; $('p_notify').disabled = !ok; $('p_nt').textContent = !dd ? 'Enviar recibo por correo' : !dd.email ? 'Este usuario no tiene correo (agrégalo en “Editar”)' : p.notified ? 'Ya se le envió el recibo de este pago' : $('p_status').value !== 'verificado' ? 'El recibo se envía cuando el pago queda verificado' : `Enviar recibo a ${dd.email}`; };
  $('p_debtor').onchange = sync; $('p_status').onchange = sync; sync();
  if (pay && !p.notified && byId(v.debtorId)?.email && v.status === 'verificado') { $('p_notify').disabled = false; }
  $('p_cancel').onclick = () => { image && queue.length ? nextFile() : shut(); };
  const save = async force => {
    const btn = $('p_save'); btn.disabled = true;
    try {
      const r = await call({ action: 'paySave', id: pay?.id, debtorId: $('p_debtor').value, amount: $('p_amount').value, date: $('p_date').value, bank: $('p_bank').value, reference: $('p_ref').value, concept: $('p_concept').value, status: $('p_status').value, image, ai: !!read && !pay, force, notify: $('p_notify').checked });
      mailNote(r.mail); await load(); if (image && queue.length) nextFile(); else shut();
    } catch (e) {
      if (e.status === 409 && e.data?.dup && confirm(e.message + '\n\nAceptar = guardarlo de todos modos.')) return save(true);
      $('fe').textContent = e.message; $('fe').hidden = false; btn.disabled = false;
    }
  };
  $('p_save').onclick = () => save(false);
}
async function showPhoto(id) {
  try { const r = await call({ action: 'photo', id }); $('zimg').src = r.image; $('zoom').showModal(); } catch (e) { msg(e.message); }
}
$('zclose').onclick = () => { $('zoom').close(); $('zimg').removeAttribute('src'); };

// ---------- exportar a PDF ----------
// La librería (incluida en /vendor) se carga solo al exportar
let libs;
const loadScript = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = () => { e.remove(); no(new Error(src)); }; document.head.appendChild(e); });
const pdfLib = () => libs ||= loadScript('/vendor/jspdf.umd.min.js').then(() => loadScript('/vendor/jspdf.plugin.autotable.min.js')).catch(e => { libs = null; throw e; });
// La letra del PDF no tiene emojis ni otros alfabetos: se quitan para que no salgan símbolos raros
const clean = v => String(v ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '').trim();
const cash = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INK = [12, 31, 38], PET = [15, 92, 99], MUTED = [90, 107, 112], LINE = [216, 224, 225], AMBER = [138, 83, 0], GREEN = [18, 107, 70], RED = [168, 38, 43];
const TONE = { Verificado: GREEN, Liquidada: GREEN, Pendiente: AMBER, Abierta: AMBER, Rechazado: RED };
// Hoja vertical (se lee bien en el celular): franja con el título, tres cifras grandes y las tablas
async function makePdf(name, title, subtitle, figures, tables) {
  await pdfLib();
  const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'letter' });
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight(), M = 12;
  const text = (t, x, y, size, color, bold, opt) => doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color).text(t, x, y, opt);
  doc.setFillColor(...INK).rect(0, 0, w, 34, 'F');
  text('PAY CONTROL', M, 13, 11, [159, 190, 196], true);
  text(clean(title), M, 25, 22, [255, 255, 255], true);
  text(made(), w - M, 13, 10, [159, 190, 196], false, { align: 'right' });
  const box = (w - M * 2 - 8) / 3;
  figures.forEach(([label, value, color], i) => {
    const x = M + i * (box + 4);
    doc.setDrawColor(...LINE).setLineWidth(0.3).roundedRect(x, 40, box, 24, 2, 2, 'S');
    text(label, x + 5, 48, 10, MUTED);
    let size = 19; doc.setFont('helvetica', 'bold').setFontSize(size);
    while (size > 9 && doc.getTextWidth(value) > box - 10) doc.setFontSize(--size);
    text(value, x + 5, 58, size, color, true);
  });
  let y = 72;
  if (subtitle) { const lines = doc.setFontSize(10).splitTextToSize(clean(subtitle), w - M * 2); text(lines, M, y, 10, MUTED); y += lines.length * 4.6 + 3; }
  tables.forEach(t => {
    if (y > h - 45) { doc.addPage(); y = 16; }
    text(t.title, M, y + 2, 13, INK, true);
    doc.autoTable({ startY: y + 5, head: [t.head], body: t.body.map(r => r.map(c => String(c).split('\n').map(clean).filter(Boolean).join('\n'))), foot: t.foot ? [t.foot] : undefined, showFoot: 'lastPage', theme: 'plain', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 10.5, textColor: INK, cellPadding: { top: 2.8, bottom: 2.8, left: 2.2, right: 2.2 }, overflow: 'linebreak', lineColor: LINE, valign: 'top' },
      headStyles: { textColor: MUTED, fontSize: 9.5, fontStyle: 'bold', lineWidth: { bottom: 0.6 }, lineColor: INK },
      bodyStyles: { lineWidth: { bottom: 0.2 } }, footStyles: { fillColor: [238, 242, 242], fontStyle: 'bold' }, columnStyles: t.widths || {}, margin: { left: M, right: M, top: 16, bottom: 18 },
      didParseCell: c => {
        if (t.money.includes(c.column.index)) c.cell.styles.halign = 'right';
        if (c.section !== 'body') return;
        const tone = TONE[c.cell.raw]; if (tone) { c.cell.styles.textColor = tone; c.cell.styles.fontStyle = 'bold'; }
        if (c.column.index === t.strong) c.cell.styles.fontStyle = 'bold';
      } });
    y = doc.lastAutoTable.finalY + 12;
  });
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setDrawColor(...LINE).setLineWidth(0.3).line(M, h - 12, w - M, h - 12);
    text('PAY CONTROL S.A. DE C.V.', M, h - 7, 8.5, MUTED); text(`Página ${i} de ${pages}`, w - M, h - 7, 8.5, MUTED, false, { align: 'right' });
  }
  doc.save(name);
}
const made = () => `Generado el ${fdate(today())}`;
// Cuánto debe, cuánto ha pagado y cuánto falta, por usuario y en total (saldo de la cuenta completa, sin filtro de mes)
function accounts(list) {
  const rows = list.map(d => ({ d, s: stats(d) })).sort((a, b) => b.s.left - a.s.left);
  const n = [sum(rows, u => u.d.owed), sum(rows, u => u.s.paid), sum(rows, u => u.s.left)];
  return { rows, foot: n.map(cash), figures: [['Debe', cash(n[0]), INK], ['Pagado', cash(n[1]), GREEN], ['Falta', cash(n[2]), AMBER]] };
}
function exportPays() {
  const l = filtered(), pend = sum(l.filter(p => p.status === 'pendiente'), p => p.amount);
  const filters = [pm && fmonth(pm), ps && ST[ps][0], pd && byId(pd)?.name, pq && `búsqueda "${pq}"`].filter(Boolean).join(', ');
  const ids = new Set(l.map(p => p.debtorId)), acc = accounts(D.filter(d => pd ? d.id === pd : pm || ps || pq ? ids.has(d.id) : true));
  return makePdf(`pagos-${today()}.pdf`, 'Estado de pagos', `${l.length} pago${l.length === 1 ? '' : 's'}${filters ? `. Filtro: ${filters}` : ''}. Las cifras de arriba son de la cuenta completa.${pend ? ` Por verificar: ${cash(pend)}.` : ''}`, acc.figures, [
    { title: 'Por usuario', head: ['Usuario', 'Debe', 'Pagó', 'Falta'], money: [1, 2, 3], strong: 3, body: acc.rows.map(({ d, s }) => [d.name, cash(d.owed), cash(s.paid), cash(s.left)]), foot: ['Total', ...acc.foot] },
    { title: 'Pagos', head: ['Fecha', 'Usuario y concepto', 'Banco y referencia', 'Estado', 'Monto'], money: [4], strong: 4, widths: { 0: { cellWidth: 27 }, 3: { cellWidth: 27 }, 4: { cellWidth: 29 } },
      body: l.map(p => [fdate(p.date), `${clean(byId(p.debtorId)?.name)}\n${clean(p.concept)}`, `${clean(p.bank)}\n${clean(p.reference)}`, (ST[p.status] || [''])[0], cash(p.amount)]) }
  ]);
}
function exportSummary() {
  const acc = accounts(D), open = D.filter(d => !d.closed);
  const M = {}; P.forEach(p => { if (p.status === 'rechazado') return; const k = p.date.slice(0, 7); (M[k] ||= { v: 0, p: 0, n: 0 }); M[k][p.status === 'verificado' ? 'v' : 'p'] += p.amount; M[k].n++; });
  return makePdf(`resumen-pagos-${today()}.pdf`, 'Resumen de cuentas', `Falta en cuentas abiertas: ${cash(sum(open, d => stats(d).left))}.`, acc.figures, [
    { title: 'Por usuario', head: ['Usuario y concepto', 'Debe', 'Pagó', 'Falta', 'Cuenta'], money: [1, 2, 3], strong: 3, body: acc.rows.map(({ d, s }) => [`${clean(d.name)}\n${clean(d.concept)}`, cash(d.owed), cash(s.paid), cash(s.left), d.closed ? 'Cerrada' : s.done ? 'Liquidada' : 'Abierta']), foot: ['Total', ...acc.foot, ''] },
    { title: 'Por mes', head: ['Mes', 'Verificado', 'Pendiente', 'Pagos'], money: [1, 2, 3], body: Object.keys(M).sort().reverse().map(k => [fmonth(k), cash(M[k].v), cash(M[k].p), M[k].n]) }
  ]);
}
