import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { firebaseConfig, esc } from './config.js';
import { mountChat } from './chat-ui.js';

const auth = getAuth(initializeApp(firebaseConfig));
const OK = ['cruzpablojavier552@gmail.com', 'mxdinocruz@gmail.com', 'contactodesarrollotecnologico@gmail.com'];
const $ = id => document.getElementById(id);
const mxn = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdate = t => t ? new Date(t).toLocaleDateString('es-MX') : '';
const tag = (t, c) => `<span class="tag ${c}">${t}</span>`;
const PLN = { activa: ['Al corriente', 'ok'], por_vencer: ['Por vencer', 'warn'], vencida: ['Vencida', 'bad'], suspendida: ['Pausada', 'bad'], sin_aceptar: ['Sin activar', 'off'] };
const VST = { revision: ['En revisión', 'warn'], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'bad'] };
const msg = (t, el = 'msg') => { $(el).textContent = t || ''; $(el).hidden = !t; };

// ---------- sesión ----------
const gp = new GoogleAuthProvider(); gp.setCustomParameters({ prompt: 'select_account' });
const inApp = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\/|; wv\)/i.test(navigator.userAgent);
if (inApp) $('gBtn').hidden = true;
getRedirectResult(auth).catch(e => msg(e.message, 'lmsg'));
$('gBtn').onclick = async () => { try { await signInWithPopup(auth, gp); } catch (e) { if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') signInWithRedirect(auth, gp); else msg('No se pudo entrar con Google.', 'lmsg'); } };
$('lshow').onclick = () => { const p = $('lpass'); const s = p.type === 'password'; p.type = s ? 'text' : 'password'; $('lshow').textContent = s ? 'Ocultar' : 'Ver'; };
$('lform').onsubmit = async e => { e.preventDefault(); try { await signInWithEmailAndPassword(auth, $('lemail').value.trim(), $('lpass').value); } catch { msg('Correo o contraseña incorrectos.', 'lmsg'); } };
let started = false;
onAuthStateChanged(auth, async u => {
  if (u && !OK.includes((u.email || '').toLowerCase())) { $('login').hidden = false; $('app').hidden = true; started = false; msg('Esa cuenta no está autorizada.', 'lmsg'); return; }
  $('login').hidden = !!u; $('app').hidden = !u;
  if (u) buildNav();
  if (u && !started) { started = true; $('who').textContent = u.email; go('inicio'); }
  if (!u) { started = false; F = null; V = []; document.querySelectorAll('dialog[open]').forEach(x => x.close()); $('toast').hidePopover?.(); $('toast').hidden = true; }
});

const call = async body => {
  const go = async force => fetch('/api/order/create', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken(force)}` }, body: JSON.stringify({ kind: 'vendorAdmin', ...body }) });
  let r = await go(false); if (r.status === 401) r = await go(true);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo completar');
  return d;
};

// ---------- datos ----------
let F = null, V = [], P = [], DEP = [], PAY = [], CH = [];
let tab = 'inicio', q = '', flt = '', seg = 'activos', money = 'solicitudes', sort = 'sales', chatId = '', stopChat = null, loadedAt = 0, loading = null;
const store = id => V.find(v => v.id === id);
const fdt = t => t ? new Date(t).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const counts = () => ({ apps: V.filter(v => v.status === 'revision').length, deps: DEP.length, pays: PAY.length, chats: CH.reduce((n, c) => n + (c.unread || 0), 0) });

function load() {
  if (loading) return loading;
  $('refresh').disabled = true;
  return loading = (async () => {
    msg('');
    try {
      const [l, s, p, d, pay, c] = await Promise.all(['list', 'stats', 'payouts', 'deposits', 'payments', 'chatList'].map(action => call({ action })));
      F = s; P = p.payouts; DEP = d.deposits; PAY = pay.payments; CH = c.chats;
      V = l.vendors.map(v => ({ ...v, s: F.vendors.find(x => x.id === v.id) || {} }));
      loadedAt = Date.now();
      $('stamp').textContent = 'Actualizado ' + new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { msg(e.message); }
    loading = null; $('refresh').disabled = false;
    buildNav(); render();
  })();
}
// Cada minuto revisa si llegó algo nuevo; solo entonces vuelve a leer todo (las estadísticas son lo más pesado)
async function peek() {
  if (document.hidden || !started || !F || loading || document.querySelector('dialog[open]')) return;
  try {
    const [l, c] = await Promise.all([call({ action: 'list' }), call({ action: 'chatList' })]);
    const before = counts();
    const changed = (l.depositRequests || 0) !== before.deps || (l.pendingPayments || 0) !== before.pays || l.vendors.length !== V.length || l.vendors.filter(v => v.status === 'revision').length !== before.apps;
    if (changed || Date.now() - loadedAt > 600000) return load();
    const fresh = JSON.stringify(c.chats) !== JSON.stringify(CH); CH = c.chats;
    if (fresh) { buildNav(); if (tab === 'mensajes') threads(); else if (tab === 'inicio') render(); }
  } catch { /* se intenta en la siguiente vuelta */ }
}
setInterval(peek, 60000);
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'aviso' && started) load(); });

// ---------- navegación ----------
const I = {
  inicio: '<path d="M4 13h4l2 3h4l2-3h4M4 13l3-8h10l3 8v6H4z"/>',
  tiendas: '<path d="M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0"/>',
  dinero: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><circle cx="12" cy="12" r="2.6"/>',
  mensajes: '<path d="M4 5h16v11H9l-5 4z"/>',
  reportes: '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 21h16"/>',
  mas: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  salir: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  admin: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>'
};
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
const TABS = { inicio: 'Inicio', tiendas: 'Tiendas', dinero: 'Dinero', mensajes: 'Mensajes', reportes: 'Reportes' };
function buildNav() {
  const n = counts(), badge = { tiendas: n.apps, dinero: n.deps + n.pays, mensajes: n.chats };
  const item = ([k, t]) => `<button type="button" class="${k === tab ? 'on' : ''}${k === 'reportes' ? ' desk' : ''}" data-go="${k}"${k === tab ? ' aria-current="page"' : ''}>${icon(k)}${t}${badge[k] ? `<span class="n">${badge[k]}</span>` : ''}</button>`;
  $('rail').innerHTML = `<div class="brand"><img src="./logo-astoz.png" alt=""><span>ASTOZ<small>Centro de vendedores</small></span></div>${Object.entries(TABS).map(item).join('')}
    <button type="button" class="mob" id="more">${icon('mas')}Más</button>
    <button type="button" class="desk" data-href="/admin.html">${icon('admin')}Admin de la tienda</button>
    <button type="button" class="desk" id="out">${icon('salir')}Salir</button>
    <div class="foot"><span id="who">${esc(auth.currentUser?.email || '')}</span></div>`;
}
function go(t, opt = {}) {
  if (stopChat) { stopChat(); stopChat = null; }
  tab = t; q = ''; flt = ''; chatId = '';
  if (opt.seg) seg = opt.seg; if (opt.money) money = opt.money; if (opt.chat) chatId = opt.chat;
  buildNav();
  if (!F) { frame(); $('view').innerHTML = '<div class="sheet empty">Cargando datos…</div>'; load(); } else render();
  scrollTo(0, 0);
}
function frame() {
  const n = counts(), total = n.apps + n.deps + n.pays + (n.chats ? 1 : 0);
  $('title').textContent = TABS[tab];
  $('sub').textContent = { inicio: !F ? '' : total ? 'Esto es lo que espera tu respuesta.' : 'No hay nada esperando tu respuesta.', tiendas: 'Toca una tienda para abrir su expediente.', dinero: 'Depósitos a vendedores y cuotas que te pagan.', mensajes: 'Se borran 30 minutos después de leídos.', reportes: 'Descargas para tu contabilidad y respaldo.' }[tab];
  $('headAct').innerHTML = '';
}

// ---------- vistas ----------
const empty = (t, s = '') => `<div class="empty"><b>${t}</b>${s}</div>`;
const statusTag = v => {
  if (v.status !== 'aprobado') { const s = VST[v.status] || VST.revision; return tag(s[0], s[1]); }
  const p = PLN[v.plan?.state] || PLN.sin_aceptar; return tag(p[0], p[1]);
};
const item = (title, detail, amount, buttons) => `<div class="q"><i></i><div><div class="what"><b>${title}</b><span>${detail}</span></div>${amount ? `<span class="amt">${amount}</span>` : ''}<div class="acts">${buttons}</div></div></div>`;
function queue() {
  const rows = [
    ...DEP.map(d => item(`${esc(d.storeName)} pide su depósito`, `Solicitado el ${fdt(d.createdAt)}`, mxn(d.amount), `<button type="button" class="pri" data-pay="${esc(d.uid)}">Depositar</button><button type="button" data-open="${esc(d.uid)}">Expediente</button>`)),
    ...PAY.map(p => item(`${esc(p.storeName)} envió su pago de cuota`, `${esc(p.reference || 'Sin referencia')} · ${fdt(p.createdAt)}`, mxn(p.amount), `<button type="button" class="pri" data-go="dinero" data-money="cuotas">Revisar comprobante</button>`)),
    ...V.filter(v => v.status === 'revision').map(v => item(`${esc(v.storeName)} quiere vender`, `${esc(v.email)}${v.createdAt ? ' · ' + fdate(v.createdAt) : ''}`, '', `<button type="button" class="pri" data-open="${esc(v.id)}">Revisar solicitud</button>`)),
    ...CH.filter(c => c.unread).map(c => item(`${esc(c.storeName)} te escribió`, esc(c.last), '', `<button type="button" class="pri" data-go="mensajes" data-chat="${esc(c.id)}">Responder</button>`))
  ];
  if (F.totals.pendingProducts) rows.push(item(`${F.totals.pendingProducts} sticker${F.totals.pendingProducts > 1 ? 's' : ''} de vendedores por aprobar`, 'Se aprueban en el admin de la tienda, sección Stickers.', '', '<a class="btn" href="/admin.html">Abrir admin</a>'));
  return rows.join('') || empty('Todo al día', 'Las solicitudes, pagos y mensajes nuevos aparecerán aquí.');
}
function chart() {
  const m = F.months; if (!m.length) return '<p class="mut">Aún no hay movimientos.</p>';
  const max = Math.max(1, ...m.flatMap(x => [x.sales, x.fees, x.payouts])), h = n => n ? Math.max(3, Math.round(n / max * 128)) : 0;
  return `<div class="leg"><span><i class="c1"></i>Ventas de tiendas</span><span><i class="c2"></i>Cuotas cobradas</span><span><i class="c3"></i>Depositado</span></div><div class="bars">${m.map(x => `<div class="m"><div class="b" title="Ventas ${mxn(x.sales)} · Cuotas ${mxn(x.fees)} · Depositado ${mxn(x.payouts)}"><i class="c1" style="height:${h(x.sales)}px"></i><i class="c2" style="height:${h(x.fees)}px"></i><i class="c3" style="height:${h(x.payouts)}px"></i></div>${x.month.slice(2).replace('-', '/')}</div>`).join('')}</div>`;
}
const ledger = () => {
  const t = F.totals, row = (l, v, c = '') => `<div class="${c}"><dt>${l}</dt><dd>${v}</dd></div>`;
  return `<dl class="ledger">${row('Debes depositar', mxn(t.pendingPayout), 'sum')}${row('Depositado en 30 días', mxn(t.payouts30))}${row('Cuotas cobradas en 30 días', mxn(t.fees30))}${row('Cuotas esperadas al mes', mxn(t.expectedMonthly))}${row('Ventas de tiendas en 30 días', mxn(t.sales30))}</dl>`;
};
function home() {
  const t = F.totals, top = F.vendors.filter(v => v.status === 'aprobado').slice(0, 5);
  return `<div class="home"><div>
      <section class="sheet"><header><h2>Pendientes</h2></header>${queue()}</section>
      <section class="sheet"><header><h2>Movimiento por mes</h2></header><div class="pad">${chart()}</div></section></div>
    <div><section class="sheet"><header><h2>Estado de caja</h2></header>${ledger()}</section>
      <section class="sheet"><header><h2>Tiendas</h2><button type="button" class="lnk" data-go="tiendas">Ver todas</button></header>
        <dl class="ledger"><div><dt>Aprobadas</dt><dd>${t.vendors}</dd></div><div><dt>Con cuota al corriente</dt><dd>${t.activas + t.porVencer}</dd></div><div><dt>Pausadas o vencidas</dt><dd>${t.vencidas}</dd></div>${top.map(v => `<div><dt><button type="button" class="lnk" data-open="${esc(v.id)}">${esc(v.storeName)}</button></dt><dd>${mxn(v.sales)}</dd></div>`).join('')}</dl></section></div></div>`;
}
const SEG = { activos: ['Aprobadas', v => v.status === 'aprobado'], solicitudes: ['Solicitudes', v => v.status === 'revision'], rechazadas: ['Rechazadas', v => v.status === 'rechazado'] };
const segmented = (map, on, attr) => `<div class="seg">${map.map(([k, t, c]) => `<button type="button" class="${k === on ? 'on' : ''}" data-${attr}="${k}">${t}${c ? ` <span class="n">${c}</span>` : ''}</button>`).join('')}</div>`;
function stores() {
  return `<div class="tools">${segmented(Object.entries(SEG).map(([k, v]) => [k, v[0], k === 'solicitudes' ? counts().apps : 0]), seg, 'seg')}
    <input id="q" type="search" placeholder="Buscar tienda o correo" value="${esc(q)}" aria-label="Buscar tienda o correo">
    ${seg === 'activos' ? `<select id="flt" aria-label="Filtrar por cuota"><option value="">Todas las cuotas</option>${Object.entries(PLN).map(([k, v]) => `<option value="${k}"${flt === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>` : ''}</div>
    <section class="sheet" id="tl">${table()}</section>`;
}
function table() {
  const s = q.toLowerCase().trim();
  const by = { storeName: (a, z) => a.storeName.localeCompare(z.storeName, 'es'), sales: (a, z) => (z.s.sales || 0) - (a.s.sales || 0), balance: (a, z) => (z.s.balance || 0) - (a.s.balance || 0) };
  const list = V.filter(v => SEG[seg][1](v) && (!flt || seg !== 'activos' || v.plan?.state === flt) && (!s || (v.storeName + ' ' + v.email).toLowerCase().includes(s))).sort(by[sort]);
  if (!list.length) return empty(s || flt ? 'Sin resultados' : seg === 'activos' ? 'Aún no hay tiendas aprobadas' : seg === 'solicitudes' ? 'No hay solicitudes' : 'No hay rechazadas', s || flt ? 'Prueba con otro nombre o quita el filtro.' : '');
  const head = (k, t, c = '') => `<th class="${c}"><button type="button" data-sort="${k}">${t}${sort === k ? ' ▾' : ''}</button></th>`;
  const approved = seg === 'activos';
  return `<table class="tbl stack"><thead><tr>${head('storeName', 'Tienda')}<th>${approved ? 'Cuota' : 'Estado'}</th>${approved ? `<th>Cuota hasta</th><th class="r">Productos</th><th class="r">Pedidos</th>${head('sales', 'Vendido', 'r')}${head('balance', 'Por depositar', 'r')}` : '<th>Alta</th>'}</tr></thead><tbody>${list.map(v => `<tr data-open="${esc(v.id)}" tabindex="0"><td><b>${esc(v.storeName)}</b>${v.exception ? ' ' + tag('Excepción', 'off') : ''}<small>${esc(v.email)}</small></td><td data-l="${approved ? 'Cuota' : 'Estado'}">${statusTag(v)}</td>${approved ? `<td data-l="Cuota hasta">${fdate(v.plan?.paidUntil) || '—'}</td><td class="r" data-l="Productos">${v.s.products || 0}</td><td class="r" data-l="Pedidos">${v.s.orders || 0}</td><td class="r" data-l="Vendido">${mxn(v.s.sales)}</td><td class="r" data-l="Por depositar"><b>${mxn(Math.max(0, v.s.balance || 0))}</b></td>` : `<td data-l="Alta">${fdate(v.createdAt) || '—'}</td>`}</tr>`).join('')}</tbody></table>`;
}
function cash() {
  const tabs = segmented([['solicitudes', 'Por depositar', DEP.length], ['cuotas', 'Cuotas', PAY.length], ['historial', 'Historial', 0]], money, 'money');
  let body;
  if (money === 'solicitudes') {
    const asked = new Set(DEP.map(d => d.uid));
    const rows = F.vendors.filter(v => v.status === 'aprobado' && v.balance > 0).sort((a, z) => asked.has(z.id) - asked.has(a.id) || z.balance - a.balance);
    body = `<section class="sheet"><header><h2>Saldo por tienda</h2><b>${mxn(F.totals.pendingPayout)}</b></header>${rows.length ? `<table class="tbl stack"><thead><tr><th>Tienda</th><th class="r">Ganado</th><th class="r">Depositado</th><th class="r">Pendiente</th><th></th></tr></thead><tbody>${rows.map(v => `<tr><td><button type="button" class="lnk" data-open="${esc(v.id)}">${esc(v.storeName)}</button>${asked.has(v.id) ? ' ' + tag('Lo pidió', 'warn') : ''}</td><td class="r" data-l="Ganado">${mxn(v.net)}</td><td class="r" data-l="Depositado">${mxn(v.paid)}</td><td class="r" data-l="Pendiente"><b>${mxn(v.balance)}</b></td><td class="r"><span class="acts">${asked.has(v.id) ? `<button type="button" data-dno="${esc(v.id)}">Descartar solicitud</button>` : ''}<button type="button" class="pri" data-pay="${esc(v.id)}">Depositar</button></span></td></tr>`).join('')}</tbody></table>` : empty('No debes nada a las tiendas')}<p class="pad mut">Solo lo que ya cobraste al cliente: venta más envío de los pedidos que envió la tienda, menos las guías. Sin comisión.</p></section>`;
  } else if (money === 'cuotas') {
    body = PAY.length ? PAY.map(p => `<section class="sheet"><header><h2>${esc(p.storeName)}</h2><b>${mxn(p.amount)}</b></header><div class="pad"><p class="mut" style="margin-bottom:10px">${esc(p.reference || 'Sin referencia')} · ${fdt(p.createdAt)}</p><img class="shot" src="${esc(p.image)}" alt="Comprobante de ${esc(p.storeName)}" data-zoom><div class="acts" style="margin-top:12px"><button type="button" class="pri" data-payok="${esc(p.id)}">Confirmar pago</button><button type="button" class="bad" data-payno="${esc(p.id)}">Rechazar</button></div></div></section>`).join('') : `<section class="sheet">${empty('No hay comprobantes por revisar', 'Cuando una tienda envíe su pago de cuota aparecerá aquí.')}</section>`;
  } else {
    body = `<section class="sheet"><header><h2>Depósitos registrados</h2><button type="button" data-csv="dispersiones">Descargar CSV</button></header>${P.length ? `<table class="tbl stack"><thead><tr><th>Tienda</th><th>Fecha</th><th>Referencia</th><th class="r">Monto</th></tr></thead><tbody>${P.map(p => `<tr><td><b>${esc(p.storeName)}</b></td><td data-l="Fecha">${fdate(p.createdAt)}</td><td data-l="Referencia">${esc(p.reference || p.note || '—')}</td><td class="r" data-l="Monto">${mxn(p.amount)}</td></tr>`).join('')}</tbody></table>` : empty('Aún no hay depósitos')}</section>`;
  }
  return `<div class="tools">${tabs}</div>${body}`;
}
const inbox = () => `<section class="sheet inbox${chatId ? ' open' : ''}"><div class="threads" id="th"></div><div class="convo">${chatId ? '<button type="button" id="chBack" style="margin-bottom:8px">Todas las conversaciones</button>' : ''}<h2 style="margin-bottom:8px">${esc(store(chatId)?.storeName || '')}</h2><div class="ch" id="chbox">${chatId ? '' : empty('Elige una conversación', 'También puedes escribirle a una tienda desde su expediente.')}</div></div></section>`;
function threads() {
  if (!$('th')) return;
  $('th').innerHTML = CH.map(c => `<button type="button" class="${c.id === chatId ? 'on' : ''}" data-go="mensajes" data-chat="${esc(c.id)}"><b>${esc(c.storeName)}${c.unread ? `<span class="n">${c.unread}</span>` : ''}</b><span>${esc(c.last)}</span></button>`).join('') || empty('Sin conversaciones');
}
function openChat() {
  if (!chatId) return;
  const id = chatId;
  stopChat = mountChat($('chbox'), {
    load: async () => { const r = await call({ action: 'chat', id }); const c = CH.find(x => x.id === id); if (c?.unread) { c.unread = 0; buildNav(); threads(); } return r; },
    send: text => call({ action: 'chatSend', id, text }), mine: 'a', empty: 'Aún no hay mensajes con esta tienda.'
  });
}
function reports() {
  const block = (t, d, b) => `<section class="sheet"><header><h2>${t}</h2></header><div class="pad"><p class="mut" style="margin-bottom:12px">${d}</p>${b}</div></section>`;
  return block('Excel (CSV)', 'No incluyen CURP ni CLABE completa.', '<div class="acts">' + [['vendedores', 'Tiendas'], ['dispersiones', 'Depósitos'], ['rentas', 'Cuotas cobradas'], ['meses', 'Resumen por mes']].map(([k, t]) => `<button type="button" data-csv="${k}">${t}</button>`).join('') + '</div>')
    + block('Respaldo cifrado con datos sensibles', 'Nombre, nacimiento, CURP y CLABE de cada tienda, sin fotos. Se cifra en este equipo antes de descargarse. <b>La contraseña no se puede recuperar.</b>', '<label for="bp" style="margin-top:0">Contraseña del respaldo (mínimo 10 caracteres)</label><input id="bp" type="password" autocomplete="new-password" style="max-width:360px;display:block;margin-bottom:10px"><button type="button" class="pri" id="bk">Descargar respaldo</button>')
    + block('Abrir un respaldo', 'Lo descifra en este equipo y descarga un CSV.', '<input type="file" id="bf" accept=".enc,.json" aria-label="Archivo de respaldo"><label for="bp2">Contraseña</label><input id="bp2" type="password" autocomplete="off" style="max-width:360px;display:block;margin-bottom:10px"><button type="button" id="bo">Descifrar y descargar</button>');
}
function render() {
  frame();
  if (!F) { $('view').innerHTML = `<div class="sheet empty"><b>No se pudieron cargar los datos</b><button type="button" data-retry>Intentar de nuevo</button></div>`; return; }
  // Si estás escribiendo o conversando, no se redibuja encima
  if (tab === 'mensajes' && stopChat && $('th')) return threads();
  if (tab === 'reportes' && $('bp')) return;
  if (stopChat) { stopChat(); stopChat = null; }
  $('view').innerHTML = { inicio: home, tiendas: stores, dinero: cash, mensajes: inbox, reportes: reports }[tab]();
  if (tab === 'mensajes') { threads(); openChat(); }
}

// ---------- ventanas ----------
const head = (t, extra = '') => `<div class="top"><div><h2>${t}</h2>${extra}</div><button type="button" data-close>Cerrar</button></div>`;
const open = id => { const d = $(id); if (!d.open) d.showModal(); return d; };
let toastTimer;
function toast(t) {
  const el = $('toast'); el.textContent = t; el.hidden = false; el.showPopover?.();      // encima de cualquier ventana abierta
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidePopover?.(); el.hidden = true; }, 3200);
}
// Confirmación propia; con "input" pide además un texto obligatorio
function ask({ title, text, ok, danger, input }) {
  return new Promise(done => {
    const d = $('dlg');
    d.innerHTML = `<form method="dialog">${head(title)}<div class="body"><p>${text}</p>${input ? `<label for="ai">${input}</label><textarea id="ai" rows="3" maxlength="300" required></textarea>` : ''}<div class="acts" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancelar</button><button class="${danger ? 'bad' : 'pri'}" value="ok">${ok}</button></div></div></form>`;
    d.returnValue = '';
    d.addEventListener('close', () => done(d.returnValue === 'ok' ? (input ? d.querySelector('#ai').value.trim() : true) : null), { once: true });
    d.showModal();
  });
}
let sideId = '';
function file(id) {
  const v = store(id); if (!v) return msg('Esa tienda ya no existe.');
  sideId = id;
  const s = v.s, ok = v.status === 'aprobado', hist = P.filter(p => p.uid === id).slice(0, 6), row = (l, x) => `<div><dt>${l}</dt><dd>${x}</dd></div>`;
  $('side').innerHTML = `${head(esc(v.storeName), `<p style="margin-top:4px">${statusTag(v)} <span class="mut">${esc(v.email)}</span></p>`)}<div class="body">
    <div class="acts">${ok ? `${s.balance > 0 ? `<button type="button" class="pri" data-pay="${esc(id)}">Depositar ${mxn(s.balance)}</button>` : ''}<button type="button" data-go="mensajes" data-chat="${esc(id)}">Enviar mensaje</button><a class="btn" href="/vendedor-panel.html?ver=${encodeURIComponent(id)}">Ver su panel</a><button type="button" data-grant="${esc(id)}">Dar 30 días</button>${v.plan?.state === 'suspendida' ? `<button type="button" data-act="resume" data-id="${esc(id)}">Reactivar</button>` : `<button type="button" class="bad" data-act="pause" data-id="${esc(id)}">Pausar</button>`}`
      : `<button type="button" class="pri" data-dec="aprobado" data-id="${esc(id)}">Aprobar</button><button type="button" class="bad" data-dec="rechazado" data-id="${esc(id)}">Rechazar</button>`}</div>
    <h3>Cuenta</h3><dl class="kv">${row('Alta', fdate(v.createdAt) || '—')}${row('CLABE', '•••• ' + esc(v.clabeLast4 || '—'))}${ok ? row('Cuota pagada hasta', fdate(v.plan?.paidUntil) || '—') + row('Pago en efectivo en su local', `${v.cashPickup ? 'Activado' : 'Apagado'} <button type="button" class="lnk" data-cash="${esc(id)}" data-on="${v.cashPickup ? '0' : '1'}">${v.cashPickup ? 'Apagar' : 'Activar'}</button>${v.cashPickup && !v.hasLoc ? '<br><span class="tag warn">Falta su ubicación</span>' : ''}`) : ''}</dl>
    ${ok ? `<h3>Ventas</h3><dl class="kv">${row('Productos', `${s.products || 0}${s.pending ? ` (${s.pending} por aprobar)` : ''}`)}${row('Pedidos', s.orders || 0)}${row('Vendido', mxn(s.sales))}${row('Depositado', mxn(s.paid))}${row('Por depositar', mxn(Math.max(0, s.balance || 0)))}</dl>
    <h3>Últimos depósitos</h3>${hist.length ? `<dl class="kv">${hist.map(p => row(`${fdate(p.createdAt)} ${esc(p.reference || '')}`, mxn(p.amount))).join('')}</dl>` : '<p class="mut">Todavía ninguno.</p>'}` : ''}
    <h3>Identidad y documentos</h3><div id="docs"><p class="mut" style="margin-bottom:8px">Están cifrados. Se abren solo cuando los pides.</p><button type="button" data-doc="${esc(id)}">Abrir documentos</button></div></div>`;
  open('side').scrollTop = 0;
  if (v.status === 'revision') docs(id);
}
const PHOTOS = { selfie: 'De frente', selfieR: 'Derecha', selfieL: 'Izquierda', selfieU: 'Arriba', selfieD: 'Abajo', ineFront: 'INE frente', ineBack: 'INE reverso' };
async function docs(id) {
  const box = () => sideId === id && $('side').open ? $('side').querySelector('#docs') : null;
  if (box()) box().innerHTML = '<p class="mut">Descifrando…</p>';
  try {
    const v = await call({ action: 'view', id });
    if (!box()) return;
    box().innerHTML = `<dl class="kv">${[['Nombre', v.fullName], ['Nacimiento', v.birth], ['CURP', v.curp], ['CLABE', v.clabe], ['Motivo de rechazo', v.reason]].filter(x => x[1]).map(([l, x]) => `<div><dt>${l}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl>
      <p class="mut" style="margin-top:10px">Compara la selfie con la INE. Toca una foto para verla grande.</p><div class="photos">${Object.keys(PHOTOS).filter(k => v.photos[k]).map(k => `<figure><img data-zoom src="${esc(v.photos[k])}" alt="${PHOTOS[k]}">${PHOTOS[k]}</figure>`).join('')}</div>
      <p style="margin-top:14px"><button type="button" class="bad" data-purge="${esc(id)}">Eliminar sus datos para siempre</button></p>`;
  } catch (e) { if (box()) box().innerHTML = `<p class="err">${esc(e.message)}</p><button type="button" data-doc="${esc(id)}">Intentar de nuevo</button>`; }
}
async function deposit(id) {
  const v = F.vendors.find(x => x.id === id);
  if (!v || !(v.balance > 0)) return toast('Esa tienda no tiene saldo por depositar.');
  $('dlg').innerHTML = head('Depositar a ' + esc(v.storeName)) + '<div class="body"><p class="mut">Cargando datos bancarios…</p></div>';
  open('dlg');
  const bank = await call({ action: 'bank', id });
  if (!$('dlg').open) return;
  $('dlg').innerHTML = `${head('Depositar a ' + esc(v.storeName))}<div class="body"><p>Pendiente: <b>${mxn(v.balance)}</b></p>
    <div class="bank"><span class="mut">${esc(bank.fullName || 'Sin nombre registrado')}</span><b>${esc(bank.clabe || 'Sin CLABE registrada')}</b>${bank.clabe ? `<button type="button" data-copy="${esc(bank.clabe)}">Copiar CLABE</button>` : ''}</div>
    <p class="mut">Primero haz la transferencia en tu banco. Al registrarla se descuenta del saldo y se avisa a la tienda.</p>
    <form id="pf" data-id="${esc(id)}"><label for="pa">Monto transferido (MXN)</label><input id="pa" name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" max="${v.balance}" value="${v.balance}" required><label for="pr">Referencia o clave de rastreo</label><input id="pr" name="reference" maxlength="60"><label for="pn">Nota (opcional)</label><input id="pn" name="note" maxlength="200"><div class="acts" style="margin-top:16px;justify-content:flex-end"><button type="button" data-close>Cancelar</button><button type="submit" class="pri">Registrar depósito</button></div></form></div>`;
}

// ---------- operaciones ----------
async function done(body, text) { await call(body); toast(text); $('dlg').close(); await load(); if ($('side').open) file(sideId); }
async function pause(id, act) {
  const v = store(id), stop = act === 'pause';
  if (await ask({ title: `${stop ? 'Pausar' : 'Reactivar'} ${esc(v.storeName)}`, text: stop ? 'Sus productos se ocultan de la tienda y no podrá usar su panel.' : 'Sus productos y su panel vuelven a estar disponibles.', ok: stop ? 'Pausar tienda' : 'Reactivar tienda', danger: stop })) await done({ action: act, id }, stop ? 'Tienda pausada' : 'Tienda reactivada');
}
async function grant(id) {
  if (await ask({ title: `Dar 30 días a ${esc(store(id).storeName)}`, text: 'Registra un pago de cuota de $300 y suma 30 días. Cuenta como ingreso.', ok: 'Registrar pago' })) await done({ action: 'grant', id }, 'Se sumaron 30 días');
}
async function decide(id, decision) {
  const v = store(id), no = decision === 'rechazado';
  const r = await ask({ title: `${no ? 'Rechazar' : 'Aprobar'} a ${esc(v.storeName)}`, text: no ? 'La tienda recibe el motivo por correo y puede volver a enviar su registro.' : 'Confirma que ya comparaste sus fotos con la INE. Se le avisa por correo.', ok: no ? 'Rechazar solicitud' : 'Aprobar tienda', danger: no, input: no ? 'Motivo' : '' });
  if (r) await done({ action: 'decide', id, decision, reason: no ? r : '' }, no ? 'Solicitud rechazada' : 'Tienda aprobada');
}

// ---------- comandos ----------
function commands() {
  const c = [];
  const add = (t, k, run) => c.push({ t, k, run });
  Object.entries(TABS).forEach(([k, t]) => add('Ir a ' + t, 'G ' + t[0], () => go(k)));
  add('Ver solicitudes de registro', 'Tiendas', () => go('tiendas', { seg: 'solicitudes' }));
  add('Revisar comprobantes de cuota', 'Dinero', () => go('dinero', { money: 'cuotas' }));
  add('Ver historial de depósitos', 'Dinero', () => go('dinero', { money: 'historial' }));
  add('Actualizar datos', 'R', load);
  add('Abrir ayuda', '?', help);
  add('Abrir admin de la tienda', 'Stickers y pedidos', () => location.href = '/admin.html');
  [['vendedores', 'tiendas'], ['dispersiones', 'depósitos'], ['rentas', 'cuotas cobradas'], ['meses', 'resumen por mes']].forEach(([k, t]) => add('Descargar CSV de ' + t, 'Reportes', () => exportCsv(k).then(() => toast('Descarga lista')).catch(e => msg(e.message))));
  add('Cerrar sesión', '', () => signOut(auth));
  V.forEach(v => {
    add(v.storeName, 'Expediente', () => file(v.id));
    if (v.status !== 'aprobado') return;
    if (v.s.balance > 0) add('Depositar a ' + v.storeName, mxn(v.s.balance), () => deposit(v.id));
    add('Mensaje a ' + v.storeName, 'Mensajes', () => go('mensajes', { chat: v.id }));
    add('Dar 30 días a ' + v.storeName, 'Cuota', () => grant(v.id));
    const act = v.plan?.state === 'suspendida' ? 'resume' : 'pause';
    add((act === 'pause' ? 'Pausar ' : 'Reactivar ') + v.storeName, 'Tienda', () => pause(v.id, act));
  });
  return c;
}
let found = [], sel = 0;
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function search() {
  const words = plain($('cmdIn').value).split(/\s+/).filter(Boolean);
  found = commands().filter(c => words.every(w => plain(c.t + ' ' + c.k).includes(w))).slice(0, 40);
  sel = 0; drawCmd();
}
function drawCmd() {
  $('cmdList').innerHTML = found.map((c, i) => `<button type="button" role="option" aria-selected="${i === sel}" class="${i === sel ? 'sel' : ''}" data-cmd="${i}">${esc(c.t)}<span>${esc(c.k)}</span></button>`).join('') || empty('Nada coincide', 'Prueba con el nombre de la tienda o con “depositar”.');
  $('cmdList').querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}
function run(i) { const c = found[i]; if (!c) return; $('cmd').close(); Promise.resolve(c.run()).catch(e => msg(e.message)); }
function palette() { if (!F) return; $('cmdIn').value = ''; open('cmd'); search(); $('cmdIn').focus(); }

// ---------- ayuda ----------
const GUIDE = [
  ['Aprobar una tienda nueva', 'En Inicio toca “Revisar solicitud”. Se abren sus documentos: compara la selfie con la INE y revisa que el nombre coincida. Luego Aprobar o Rechazar.'],
  ['Depositar a una tienda', 'Toca “Depositar”, copia la CLABE y haz la transferencia en tu banco. Después regresa y pulsa “Registrar depósito” con la clave de rastreo.'],
  ['Cobrar la cuota de $300', 'En Dinero, pestaña Cuotas, revisa la foto del comprobante contra tu banco antes de confirmar. Si te pagó en efectivo, usa “Dar 30 días” en su expediente.'],
  ['Pausar una tienda', 'Abre su expediente y toca Pausar. Sus productos se ocultan hasta que la reactives.'],
  ['Stickers por aprobar', 'La IA aprueba la mayoría. Los dudosos se revisan en el admin de la tienda, sección Stickers.'],
  ['Mensajes', 'Se borran 30 minutos después de leídos. Si hay algo que debas recordar, apúntalo aparte.']
];
function help() {
  $('help').innerHTML = `${head('Ayuda')}<div class="body">${GUIDE.map(([t, d]) => `<details><summary>${t}</summary><p>${d}</p></details>`).join('')}
    <h3>Atajos de teclado</h3><dl class="kv">${[['Ctrl K', 'Buscar o ejecutar un comando'], ['/', 'Lo mismo, con una tecla'], ['G luego I', 'Inicio'], ['G luego T', 'Tiendas'], ['G luego D', 'Dinero'], ['G luego M', 'Mensajes'], ['G luego R', 'Reportes'], ['R', 'Actualizar datos'], ['?', 'Esta ayuda'], ['Esc', 'Cerrar ventana']].map(([k, d]) => `<div><dt>${d}</dt><dd><kbd>${k}</kbd></dd></div>`).join('')}</dl></div>`;
  open('help');
}

// ---------- eventos ----------
$('cmdOpen').onclick = palette;
$('helpOpen').onclick = help;
$('cmdIn').oninput = search;
$('cmdIn').onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; drawCmd(); } }
  else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
};
let gKey = 0;
document.addEventListener('keydown', e => {
  if ($('app').hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('cmd').open) $('cmd').close(); else if (!$('dlg').open) palette(); return; }
  if (e.key === 'Enter' && e.target.matches('tr[data-open]')) return file(e.target.dataset.open);
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || e.target.matches('input,textarea,select')) return;
  const k = e.key.toLowerCase();
  if (Date.now() - gKey < 1200) { const t = { i: 'inicio', t: 'tiendas', d: 'dinero', m: 'mensajes', r: 'reportes' }[k]; gKey = 0; if (t) return go(t); }
  if (k === 'g') gKey = Date.now();
  else if (k === 'r') load();
  else if (e.key === '/') { e.preventDefault(); palette(); }
  else if (e.key === '?') help();
});
document.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; $('tl').innerHTML = table(); } });
document.addEventListener('change', e => { if (e.target.id === 'flt') { flt = e.target.value; $('tl').innerHTML = table(); } });
document.addEventListener('click', async e => {
  const zoom = e.target.closest('[data-zoom]');
  if (zoom) { $('zimg').src = zoom.src; open('zoom'); return; }
  if (e.target.matches('#side,#help,#cmd,#zoom')) {                     // clic fuera de la ventana
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
    return;
  }
  const b = e.target.closest('button,[data-open]'); if (!b) return;
  const d = b.dataset;
  try {
    if (b.hasAttribute('data-close')) b.closest('dialog').close();
    else if (d.cmd !== undefined) run(Number(d.cmd));
    else if (d.go) { document.querySelectorAll('dialog[open]').forEach(x => x.close()); go(d.go, { chat: d.chat, money: d.money }); }
    else if (d.open) file(d.open);
    else if (d.href) location.href = d.href;
    else if (b.id === 'out') signOut(auth);
    else if (b.id === 'more') {
      $('dlg').innerHTML = `${head('Más')}<div class="body" style="display:grid;gap:8px"><button type="button" data-go="reportes">Reportes</button><a class="btn" href="/admin.html">Admin de la tienda</a><button type="button" id="out">Salir</button></div>`; open('dlg');
    }
    else if (b.id === 'refresh' || b.hasAttribute('data-retry')) await load();
    else if (b.id === 'chBack') go('mensajes');
    else if (d.seg) { seg = d.seg; flt = ''; render(); }
    else if (d.money) { money = d.money; render(); }
    else if (d.sort) { sort = d.sort; $('tl').innerHTML = table(); }
    else if (d.doc) await docs(d.doc);
    else if (d.pay) await deposit(d.pay);
    else if (d.copy) { await navigator.clipboard.writeText(d.copy); b.textContent = 'CLABE copiada'; }
    else if (d.csv) { await exportCsv(d.csv); toast('Descarga lista'); }
    else if (b.id === 'bk') { b.disabled = true; try { await backup(); } finally { b.disabled = false; } }
    else if (b.id === 'bo') await openBackup();
    else if (d.dec) await decide(d.id, d.dec);
    else if (d.grant) await grant(d.grant);
    else if (d.act) await pause(d.id, d.act);
    else if (d.cash !== undefined) await done({ action: 'cash', id: d.cash, on: d.on === '1' }, d.on === '1' ? 'Pago en efectivo activado' : 'Pago en efectivo apagado');
    else if (d.purge) { if (await ask({ title: 'Eliminar datos para siempre', text: 'Se borran los datos y documentos de esta tienda y sus stickers dejan de venderse. No se puede deshacer.', ok: 'Eliminar datos', danger: true })) { $('side').close(); await done({ action: 'purge', id: d.purge }, 'Datos eliminados'); } }
    else if (d.dno) { if (await ask({ title: 'Descartar solicitud', text: 'La solicitud se quita sin registrar ningún depósito. El saldo de la tienda no cambia.', ok: 'Descartar', danger: true })) await done({ action: 'depositDismiss', id: d.dno }, 'Solicitud descartada'); }
    else if (d.payok) { if (await ask({ title: 'Confirmar pago de cuota', text: '¿Ya viste los $300 en tu banco?', ok: 'Confirmar pago' })) await done({ action: 'payDecide', paymentId: d.payok, decision: 'aprobado' }, 'Pago confirmado'); }
    else if (d.payno) { const r = await ask({ title: 'Rechazar comprobante', text: 'La tienda recibe el motivo por correo y puede enviar otro.', ok: 'Rechazar', danger: true, input: 'Motivo' }); if (r) await done({ action: 'payDecide', paymentId: d.payno, decision: 'rechazado', reason: r }, 'Comprobante rechazado'); }
  } catch (er) { $('dlg').close(); $('side').close(); msg(er.message); scrollTo(0, 0); }
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'pf') return; e.preventDefault();
  const f = e.target, btn = f.querySelector('[type=submit]'); btn.disabled = true;
  try { await done({ action: 'payout', id: f.dataset.id, amount: f.amount.value, reference: f.reference.value, note: f.note.value }, 'Depósito registrado'); }
  catch (er) { $('dlg').close(); $('side').close(); msg(er.message); scrollTo(0, 0); }
});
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

