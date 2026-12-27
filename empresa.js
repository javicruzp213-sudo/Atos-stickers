import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig, esc } from './config.js';

const auth = getAuth(initializeApp(firebaseConfig));
const OK = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com', 'contactodesarrollotecnologico@gmail.com'];
const $ = id => document.getElementById(id);
const mxn = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fdate = t => t ? new Date(t).toLocaleDateString('es-MX') : '';
const pill = (t, c) => `<span class="pill ${c}">${t}</span>`;
const PLN = { activa: ['Al corriente', 'ok'], por_vencer: ['Por vencer', 'warn'], vencida: ['Vencida', 'bad2'], suspendida: ['Pausada', 'bad2'], sin_aceptar: ['Sin activar', 'gray'] };
const VST = { revision: ['En revisión', 'warn'], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'bad2'] };
const msg = (t, el = 'msg') => { $(el).textContent = t || ''; $(el).hidden = !t; };

// ---------- sesión ----------
const gp = new GoogleAuthProvider(); gp.setCustomParameters({ prompt: 'select_account' });
const inApp = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\/|; wv\)/i.test(navigator.userAgent);
if (inApp) $('gBtn').hidden = true;
getRedirectResult(auth).catch(e => msg(e.message, 'lmsg'));
$('gBtn').onclick = async () => { try { await signInWithPopup(auth, gp); } catch (e) { if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') signInWithRedirect(auth, gp); else msg('No se pudo entrar con Google.', 'lmsg'); } };
$('lshow').onclick = () => { const p = $('lpass'); const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('lshow').textContent = s ? 'Ocultar' : 'Ver'; };
$('lform').onsubmit = async e => { e.preventDefault(); try { await signInWithEmailAndPassword(auth, $('lemail').value.trim(), $('lpass').value); } catch { msg('Correo o contraseña incorrectos.', 'lmsg'); } };
$('out').onclick = () => signOut(auth);
let started = false;
onAuthStateChanged(auth, async u => {
  if (u && !OK.includes((u.email || '').toLowerCase())) { $('login').hidden = false; $('app').hidden = true; started = false; msg('Esa cuenta no está autorizada.', 'lmsg'); return; }
  $('login').hidden = !!u; $('app').hidden = !u;
  if (u && !started) { started = true; buildNav(); go('resumen'); } if (!u) started = false;
});

const call = async body => {
  const go = async force => fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken(force)}` }, body: JSON.stringify({ kind: 'vendorAdmin', ...body }) });
  let r = await go(false); if (r.status === 401) r = await go(true);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo completar');
  return d;
};

// ---------- datos ----------
let F = null, V = [], P = [], tab = 'resumen', q = '', flt = '';
async function load() {
  msg('');
  try {
    const [l, s, p] = await Promise.all([call({ action: 'list' }), call({ action: 'stats' }), call({ action: 'payouts' })]);
    V = l.vendors; V.pp = l.pendingPayments; F = s; P = p.payouts;
    const stat = id => F.vendors.find(x => x.id === id) || {};
    V.forEach(v => Object.assign(v, { s: stat(v.id) }));
  } catch (e) { msg(e.message); }
  buildNav(); render();
}
const ICON = { resumen: 'M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z', solicitudes: 'M9 12l2 2 4-4M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', vendedores: 'M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0', finanzas: 'M12 2v20M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6', cuotas: 'M3 6h18v12H3zM3 10h18', exportar: 'M12 3v12m0 0l-4-4m4 4l4-4M4 21h16' };
function buildNav() {
  const pend = V.filter(v => v.status === 'revision').length, np = V.pp || 0;
  const T = [['resumen', 'Resumen', 0], ['solicitudes', 'Solicitudes', pend], ['vendedores', 'Vendedores', 0], ['finanzas', 'Finanzas', 0], ['cuotas', 'Cuotas', np], ['exportar', 'Exportar', 0]];
  $('nav').innerHTML = `<div class="brand">ASTOZ<small>Centro de vendedores</small></div>` + T.map(([k, n, c]) => `<button class="${k === tab ? 'on' : ''}" data-go="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[k]}"/></svg>${n}${c ? `<span class="n">${c}</span>` : ''}</button>`).join('') + `<div class="foot">Datos sensibles cifrados con AES-256-GCM</div>`;
}
function go(t) { tab = t; q = ''; flt = ''; $('title').textContent = { resumen: 'Resumen', solicitudes: 'Solicitudes', vendedores: 'Vendedores', finanzas: 'Finanzas', cuotas: 'Cuotas mensuales', exportar: 'Exportar y respaldo' }[t]; buildNav(); if (!F) load(); else render(); scrollTo(0, 0); }

// ---------- vistas ----------
const kpi = (n, l, dark) => `<div class="kpi${dark ? ' dark' : ''}"><span>${l}</span><b>${n}</b></div>`;
function vcard(v) {
  const pl = v.plan ? (PLN[v.plan.state] || PLN.sin_aceptar) : null, s = v.s || {}, st = VST[v.status] || VST.revision;
  return `<div class="card"><div class="row sp"><strong>${esc(v.storeName)}${v.exception ? ' <small>· excepción</small>' : ''}</strong><span>${pill(st[0], st[1])} ${v.status === 'aprobado' && pl ? pill(pl[0], pl[1]) : ''}</span></div>
  <p class="muted" style="margin:4px 0">${esc(v.email)} · CLABE ****${esc(v.clabeLast4 || '')}${v.createdAt ? ' · alta ' + fdate(v.createdAt) : ''}${v.plan?.paidUntil ? ' · cuota hasta ' + fdate(v.plan.paidUntil) : ''}</p>
  ${v.status === 'aprobado' ? `<p style="margin:4px 0">${s.products || 0} productos${s.pending ? ` (${s.pending} por aprobar)` : ''} · ${s.orders || 0} pedidos · vendido <b>${mxn(s.sales)}</b> · por depositar <b>${mxn(Math.max(0, s.balance))}</b></p>` : ''}
  <div class="row" style="margin-top:8px"><button data-doc="${esc(v.id)}">Documentos</button>${v.status === 'aprobado' ? `<button data-grant="${esc(v.id)}">+30 días</button><button data-cash="${esc(v.id)}" data-on="${v.cashPickup ? '0' : '1'}" title="Si está en Sí, sus stickers pueden pagarse en efectivo en tu local">💵 Efectivo: ${v.cashPickup ? 'Sí' : 'No'}${v.cashPickup && !v.hasLoc ? ' ⚠ falta ubicación' : ''}</button>${v.plan?.state === 'suspendida' ? `<button data-act="resume" data-id="${esc(v.id)}">Reactivar</button>` : `<button data-act="pause" data-id="${esc(v.id)}">Pausar</button>`}<button class="pri" data-pay="${esc(v.id)}" ${s.balance > 0 ? '' : 'disabled'}>Dispersar</button>` : ''}${v.status === 'revision' ? `<button class="pri" data-dec="aprobado" data-id="${esc(v.id)}">Aprobar</button><button class="bad" data-dec="rechazado" data-id="${esc(v.id)}">Rechazar</button>` : ''}</div></div>`;
}
function chart() {
  const m = F.months; if (!m.length) return '<p class="muted">Aún no hay movimientos.</p>';
  const max = Math.max(1, ...m.flatMap(x => [x.sales, x.fees, x.payouts]));
  const h = n => Math.max(2, Math.round(n / max * 118));
  return `<div class="leg"><span><i style="background:#6d28d9"></i>Ventas de vendedores</span><span><i style="background:#16a34a"></i>Rentas cobradas (ingreso)</span><span><i style="background:#f97316"></i>Dispersado (egreso)</span></div><div class="bars">${m.map(x => `<div class="m"><div class="b" title="Ventas ${mxn(x.sales)} · Rentas ${mxn(x.fees)} · Dispersado ${mxn(x.payouts)}"><i style="height:${h(x.sales)}px;background:#6d28d9"></i><i style="height:${h(x.fees)}px;background:#16a34a"></i><i style="height:${h(x.payouts)}px;background:#f97316"></i></div><small>${x.month.slice(2).replace('-', '/')}</small></div>`).join('')}</div>`;
}
function render() {
  const t = F?.totals, el = $('view');
  if (!F) { el.innerHTML = '<p class="muted">Cargando…</p>'; return; }
  if (tab === 'resumen') {
    el.innerHTML = `<div class="kpis">${kpi(mxn(t.fees30), 'Ingresos por rentas (30 días)', 1)}${kpi(mxn(t.pendingPayout), 'Por dispersar a vendedores')}${kpi(mxn(t.payouts30), 'Dispersado (30 días)')}${kpi(mxn(t.sales30), 'Ventas de vendedores (30 días)')}${kpi(t.vendors, 'Vendedores aprobados')}${kpi(t.activas + t.porVencer, 'Cuota al corriente')}${kpi(t.vencidas, 'Pausados / vencidos')}${kpi(t.revision, 'Solicitudes por revisar')}</div>
    <div class="grid c2"><div class="card"><h3 style="margin:0 0 6px">Ingresos y egresos por mes</h3>${chart()}</div>
    <div class="card"><h3 style="margin:0 0 6px">Ranking por ventas</h3><div class="scroll"><table>${F.vendors.filter(v => v.status === 'aprobado').slice(0, 8).map((v, i) => `<tr><td>${i + 1}. <b>${esc(v.storeName)}</b><br><small>${v.orders} pedidos · ${v.products} productos</small></td><td class="r"><b>${mxn(v.sales)}</b></td></tr>`).join('') || '<tr><td class="muted">Aún no hay vendedores aprobados.</td></tr>'}</table></div></div></div>
    <p class="muted">Rentas esperadas este mes: ${mxn(t.expectedMonthly)} · Rentas cobradas en total: ${mxn(t.fees)} · Dispersado en total: ${mxn(t.payouts)} · Productos de vendedores: ${t.products}${t.pendingProducts ? ` (${t.pendingProducts} por aprobar en Admin → Stickers)` : ''}</p>`;
  } else if (tab === 'solicitudes') {
    const l = V.filter(v => v.status !== 'aprobado');
    el.innerHTML = `<div class="grid c3">${l.map(vcard).join('') || '<p class="muted">No hay solicitudes pendientes ni rechazadas.</p>'}</div>`;
  } else if (tab === 'vendedores') {
    el.innerHTML = `<div class="tools"><input id="q" type="search" placeholder="Buscar tienda o correo" value="${esc(q)}"><select id="flt"><option value="">Todos los estados</option>${Object.entries(PLN).map(([k, v]) => `<option value="${k}"${flt === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select></div><div class="grid c3" id="vl"></div>`;
    list();
  } else if (tab === 'finanzas') {
    el.innerHTML = `<div class="kpis">${kpi(mxn(t.fees), 'Ingresos: rentas cobradas', 1)}${kpi(mxn(t.payouts), 'Egresos: dispersado a vendedores')}${kpi(mxn(t.net), 'Ventas netas de vendedores')}${kpi(mxn(t.pendingPayout), 'Pendiente por dispersar')}</div>
    <div class="card"><h3 style="margin:0 0 6px">Por dispersar a cada vendedor</h3><p class="muted" style="margin:0 0 6px">Venta + envío de los pedidos que envió el vendedor − guías. Sin comisión.</p><div class="scroll"><table><tr><th>Tienda</th><th class="r hide-m">Neto</th><th class="r hide-m">Depositado</th><th class="r">Pendiente</th><th></th></tr>${F.vendors.filter(v => v.status === 'aprobado').map(v => `<tr><td>${esc(v.storeName)}</td><td class="r hide-m">${mxn(v.net)}</td><td class="r hide-m">${mxn(v.paid)}</td><td class="r"><b>${mxn(v.balance)}</b></td><td class="r"><button class="pri" data-pay="${esc(v.id)}" ${v.balance > 0 ? '' : 'disabled'}>Dispersar</button></td></tr>`).join('')}</table></div></div>
    <div class="card"><h3 style="margin:0 0 6px">Historial de dispersiones (egresos)</h3><div class="scroll"><table><tr><th>Fecha</th><th>Tienda</th><th>Referencia</th><th class="r">Monto</th></tr>${P.map(p => `<tr><td>${fdate(p.createdAt)}</td><td>${esc(p.storeName)}</td><td>${esc(p.reference || p.note || '')}</td><td class="r">${mxn(p.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aún no hay dispersiones.</td></tr>'}</table></div></div>`;
  } else if (tab === 'cuotas') {
    el.innerHTML = '<p class="muted">Cargando comprobantes…</p>'; pays();
  } else if (tab === 'exportar') {
    el.innerHTML = `<div class="card"><h3 style="margin:0 0 6px">Exportar a Excel (CSV)</h3><p class="muted">Sin datos sensibles (no incluye CURP ni CLABE completa).</p><div class="row"><button data-csv="vendedores">Vendedores</button><button data-csv="dispersiones">Dispersiones</button><button data-csv="rentas">Rentas cobradas</button><button data-csv="meses">Resumen por mes</button></div></div>
    <div class="card"><h3 style="margin:0 0 6px">Respaldo cifrado con datos sensibles</h3><p class="muted">Incluye nombre, nacimiento, CURP y CLABE de cada vendedor (sin fotos). Se cifra aquí mismo con tu contraseña antes de descargarse; sin ella nadie puede abrirlo. <b>Guarda bien la contraseña: no se puede recuperar.</b></p>
      <label>Contraseña del respaldo (mínimo 10 caracteres)</label><input id="bp" type="password" autocomplete="new-password"><div style="height:8px"></div><button class="pri" id="bk">Descargar respaldo cifrado</button></div>
    <div class="card"><h3 style="margin:0 0 6px">Abrir un respaldo cifrado</h3><input type="file" id="bf" accept=".enc,.json"><label>Contraseña</label><input id="bp2" type="password" autocomplete="off"><div style="height:8px"></div><button id="bo">Descifrar y descargar CSV</button></div>`;
  }
}
function list() {
  const s = q.toLowerCase(), l = V.filter(v => v.status === 'aprobado' && (!flt || v.plan?.state === flt) && (!s || (v.storeName + ' ' + v.email).toLowerCase().includes(s)));
  $('vl').innerHTML = l.map(vcard).join('') || '<p class="muted">Sin resultados.</p>';
}
async function pays() {
  try {
    const { payments } = await call({ action: 'payments' });
    $('view').innerHTML = payments.map(p => `<div class="card"><div class="row sp"><strong>${esc(p.storeName)}</strong><b>${mxn(p.amount)}</b></div><p class="muted" style="margin:4px 0">${esc(p.reference || 'Sin referencia')} · ${new Date(p.createdAt).toLocaleString('es-MX')}</p><img src="${esc(p.image)}" alt="Comprobante" data-zoom style="max-width:320px;width:100%;border-radius:10px;cursor:zoom-in"><div class="row" style="margin-top:8px"><button class="pri" data-payok="${esc(p.id)}">Confirmar pago</button><button class="bad" data-payno="${esc(p.id)}">Rechazar</button></div></div>`).join('') || '<p class="muted">No hay comprobantes por revisar.</p>';
  } catch (e) { msg(e.message); }
}

// ---------- exportar / cifrado ----------
const csv = rows => '\ufeff' + rows.map(r => r.map(c => { c = String(c ?? ''); if (/^[=+\-@]/.test(c)) c = "'" + c; return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(',')).join('\r\n');
const save = (name, data, type = 'text/csv;charset=utf-8') => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))), unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function aesKey(pass, salt) { const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
async function exportCsv(kind) {
  const d = await call({ action: 'export' }), day = new Date().toISOString().slice(0, 10);
  if (kind === 'vendedores') save(`vendedores-${day}.csv`, csv([['Tienda', 'Correo', 'Estado', 'Cuota', 'Cuota hasta', 'Alta', 'Productos', 'Pedidos', 'Ventas', 'Neto', 'Depositado', 'Pendiente'], ...d.vendors.map(v => [v.storeName, v.email, VST[v.status]?.[0] || v.status, PLN[v.plan]?.[0] || '', fdate(v.paidUntil), fdate(v.createdAt), v.products, v.orders, v.sales, v.net, v.paid, v.balance])]));
  if (kind === 'dispersiones') save(`dispersiones-${day}.csv`, csv([['Fecha', 'Tienda', 'Monto', 'Referencia', 'Nota'], ...d.payoutRows.map(p => [fdate(p.at), p.storeName, p.amount, p.reference, p.note])]));
  if (kind === 'rentas') save(`rentas-${day}.csv`, csv([['Fecha', 'Tienda', 'Monto', 'Tipo', 'Referencia'], ...d.fees.map(p => [fdate(p.at), p.storeName, p.amount, p.manual ? 'Registrado por admin' : 'Comprobante', p.reference])]));
  if (kind === 'meses') save(`resumen-mensual-${day}.csv`, csv([['Mes', 'Ventas de vendedores', 'Rentas cobradas (ingreso)', 'Dispersado (egreso)'], ...d.months.map(m => [m.month, m.sales, m.fees, m.payouts])]));
}
async function backup() {
  const pass = $('bp').value; if (pass.length < 10) return msg('La contraseña debe tener al menos 10 caracteres.');
  const d = await call({ action: 'export', sensitive: true });
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), key = await aesKey(pass, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ at: Date.now(), vendors: d.sensitive })));
  save(`respaldo-vendedores-${new Date().toISOString().slice(0, 10)}.enc`, JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256-250000', salt: b64(salt), iv: b64(iv), data: b64(ct) }), 'application/octet-stream');
  $('bp').value = ''; msg('');
}
async function openBackup() {
  const f = $('bf').files[0], pass = $('bp2').value; if (!f || !pass) return msg('Elige el archivo y escribe la contraseña.');
  try {
    const j = JSON.parse(await f.text()), pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, await aesKey(pass, unb64(j.salt)), unb64(j.data));
    const { vendors } = JSON.parse(new TextDecoder().decode(pt));
    save('vendedores-datos-sensibles.csv', csv([['Tienda', 'Correo', 'Nombre', 'Nacimiento', 'CURP', 'CLABE'], ...vendors.map(v => [v.storeName, v.email, v.fullName, v.birth, v.curp, v.clabe])])); msg('');
  } catch { msg('Contraseña incorrecta o archivo dañado.'); }
}

// ---------- acciones ----------
const dlg = html => { $('dbody').innerHTML = html; if (!$('dlg').open) $('dlg').showModal(); };
document.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; list(); } });
document.addEventListener('change', e => { if (e.target.id === 'flt') { flt = e.target.value; list(); } });
document.addEventListener('click', async e => {
  const t = e.target, b = t.closest('button'), z = t.closest('[data-zoom]');
  if (z) { $('zimg').src = z.src; $('zoom').showModal(); return; }
  if (!b) return;
  const d = b.dataset;
  try {
    if (d.go) go(d.go);
    else if (b.id === 'refresh') { b.disabled = true; await load(); b.disabled = false; }
    else if (d.csv) exportCsv(d.csv).catch(er => msg(er.message));
    else if (b.id === 'bk') { b.disabled = true; await backup().catch(er => msg(er.message)); b.disabled = false; }
    else if (b.id === 'bo') openBackup();
    else if (d.doc) {
      dlg('<p class="muted">Descifrando…</p>');
      const v = await call({ action: 'view', id: d.doc }), st = VST[v.status] || VST.revision;
      dlg(`<h3 style="margin:0 0 6px">${esc(v.storeName)} ${pill(st[0], st[1])}</h3><p><b>Nombre:</b> ${esc(v.fullName)}<br><b>Nacimiento:</b> ${esc(v.birth)}<br><b>CURP:</b> ${esc(v.curp)}<br><b>CLABE:</b> ${esc(v.clabe)}<br><b>Correo:</b> ${esc(v.email)}${v.reason ? `<br><b>Motivo de rechazo:</b> ${esc(v.reason)}` : ''}</p><p class="muted">Compara la selfie con la INE. Toca una foto para verla en grande.</p><div class="photos">${['selfie', 'selfieR', 'selfieL', 'selfieU', 'selfieD', 'ineFront', 'ineBack'].filter(k => v.photos[k]).map(k => `<div><small>${{ selfie: 'De frente', selfieR: 'Derecha', selfieL: 'Izquierda', selfieU: 'Arriba', selfieD: 'Abajo', ineFront: 'INE frente', ineBack: 'INE reverso' }[k]}</small><img data-zoom src="${esc(v.photos[k])}" alt=""></div>`).join('')}</div>
      <div class="row" style="margin-top:12px">${v.status !== 'aprobado' ? `<button class="pri" data-dec="aprobado" data-id="${esc(v.id)}">Aprobar</button>` : ''}<button class="bad" data-dec="rechazado" data-id="${esc(v.id)}">Rechazar</button><button data-purge="${esc(v.id)}" class="bad">Eliminar sus datos</button><button onclick="dlg.close()">Cerrar</button></div>`);
    } else if (d.dec) {
      const reason = d.dec === 'rechazado' ? prompt('Motivo del rechazo (se le envía por correo):') : '';
      if (d.dec === 'rechazado' && !reason) return;
      await call({ action: 'decide', id: d.id, decision: d.dec, reason }); $('dlg').close(); await load();
    } else if (d.purge) { if (confirm('¿Eliminar para siempre los datos y documentos de este vendedor?')) { await call({ action: 'purge', id: d.purge }); $('dlg').close(); await load(); } }
    else if (d.grant) { if (confirm('¿Registrar el pago de $300 y activar 30 días más? Cuenta como ingreso.')) { await call({ action: 'grant', id: d.grant }); await load(); } }
    else if (d.cash !== undefined) { await call({ action: 'cash', id: d.cash, on: d.on === '1' }); await load(); }
    else if (d.act) { if (confirm(d.act === 'pause' ? '¿Pausar a este vendedor? Sus productos se ocultan y no podrá usar su panel.' : '¿Reactivar a este vendedor?')) { await call({ action: d.act, id: d.id }); await load(); } }
    else if (d.payok) { if (confirm('¿Confirmas que recibiste el pago de $300?')) { await call({ action: 'payDecide', paymentId: d.payok, decision: 'aprobado' }); await load(); } }
    else if (d.payno) { const r = prompt('Motivo del rechazo (se le envía al vendedor):'); if (r) { await call({ action: 'payDecide', paymentId: d.payno, decision: 'rechazado', reason: r }); await load(); } }
    else if (d.pay) {
      const v = F.vendors.find(x => x.id === d.pay); dlg('<p class="muted">Cargando datos bancarios…</p>');
      const bk = await call({ action: 'bank', id: d.pay });
      dlg(`<h3 style="margin:0 0 6px">Dispersar a ${esc(v.storeName)}</h3><p class="muted" style="margin:0">Pendiente: <b>${mxn(v.balance)}</b></p><div class="card" style="margin:10px 0"><small>Beneficiario</small><br><b>${esc(bk.fullName)}</b><br><small>CLABE</small><br><b style="font-size:17px;letter-spacing:.05em">${esc(bk.clabe)}</b> <button data-copy="${esc(bk.clabe)}">Copiar</button></div>
        <p class="muted">Haz la transferencia en tu banco y luego registra aquí el depósito: se descuenta del saldo y se le avisa al vendedor por correo.</p>
        <form id="pf" data-id="${esc(d.pay)}"><label>Monto depositado (MXN)</label><input name="amount" type="number" step="0.01" min="0.01" max="${v.balance}" value="${v.balance}" required><label>Referencia / clave de rastreo</label><input name="reference" maxlength="60"><label>Nota (opcional)</label><input name="note" maxlength="200"><div class="row" style="margin-top:12px"><button class="pri" type="submit">Registrar depósito</button><button type="button" onclick="dlg.close()">Cancelar</button></div></form>`);
    } else if (d.copy) { navigator.clipboard?.writeText(d.copy); b.textContent = 'Copiado'; }
  } catch (er) { msg(er.message); if ($('dlg').open) $('dlg').close(); }
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'pf') return; e.preventDefault();
  const f = e.target, btn = f.querySelector('[type=submit]'); btn.disabled = true;
  try { await call({ action: 'payout', id: f.dataset.id, amount: f.amount.value, reference: f.reference.value, note: f.note.value }); $('dlg').close(); await load(); }
  catch (er) { msg(er.message); btn.disabled = false; $('dlg').close(); }
});
