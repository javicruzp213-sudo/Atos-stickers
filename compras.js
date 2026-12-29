// Pago por transferencia, Mis compras, estado de envío y calificación
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { WHATSAPP, money, esc } from './config.js';
import { tellAdmin, pushButton, syncPush } from './push-client.js';
import { pickupCard, PICKUP } from './pickup.js';

// Las compras se guardan por cuenta: otra cuenta en el mismo teléfono no ve las ajenas
let uid = null;
const KEY_GUEST = 'atos_orders';
const keyFor = id => (id ? `atos_orders_${id}` : KEY_GUEST);
const $ = id => document.getElementById(id);
const wa = text => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;
const day = t => new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
// El concepto de la transferencia sale del id del pedido (el panel calcula el mismo)
export const reference = id => 'REF' + id.slice(-6).toUpperCase();

let db, getSettings, chosen = null, open = null, tab = 'todos';
const live = {}; // estado actual de cada pedido

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(keyFor(uid)));
    if (list) return list;
    if (uid) return [];
    const old = JSON.parse(localStorage.getItem('atos_order')); // pedido hecho con la versión anterior
    return old ? [{ id: old.id, folio: old.folio, items: [], receipt: true }] : [];
  } catch { return []; }
}
let orders = read();
const store = () => { try { localStorage.setItem(keyFor(uid), JSON.stringify(orders.slice(0, 20))); } catch {} };

// Al entrar o salir de una cuenta se cambia de lista (las compras anteriores a las cuentas quedan solo para quien no ha iniciado sesión).
document.addEventListener('atos-auth', () => {
  const next = window.atosAuth?.uid || null;
  if (next === uid) return;
  uid = next;
  orders = read();
  if (!db) return;
  chosen = null; open = null;
  Object.keys(live).forEach(k => delete live[k]);
  render();
  refresh();
  syncPush({ orderIds: orders.map(o => o.id) });
});
const find = id => orders.find(o => o.id === id);

function modal(html) { $('modalContent').innerHTML = html; $('modal').classList.add('open'); }

const orderLink = id => `${location.origin}/?pedido=${id}`;
// Enlace para ver el pedido sin cuenta, desde cualquier teléfono
const linkBox = id => `<div class="pay-link"><small>Guarda el enlace de tu pedido: con él lo ves desde cualquier teléfono, sin cuenta.</small>
  <div class="pay-link-row"><button type="button" class="rate-select-btn" data-copy="${esc(orderLink(id))}">Copiar enlace</button>
  <a class="rate-select-btn" href="${wa(`Mi pedido en ASTOZ: ${orderLink(id)}`)}" target="_blank" rel="noopener">Mandarlo por WhatsApp</a></div></div>`;

export function startPayment(order) {
  orders.unshift({ ...order, createdAt: Date.now() });
  store();
  render();
  order.pickup ? stepCash(order.id) : stepTransfer(order.id);
  syncPush({ orderIds: orders.map(o => o.id) });
  refresh();
}

const row = (label, value) => `<div class="pay-data"><div><small>${label}</small><strong>${esc(value)}</strong></div>
  <button type="button" class="rate-select-btn" data-copy="${esc(value)}">Copiar</button></div>`;

function stepTransfer(id) {
  const o = find(id), s = getSettings();
  open = null;
  modal(`<p class="pay-step">Paso 1 de 3</p>
    <h2>Transfiere ${money(o.due)}</h2>
    <p class="guarantee">Compra protegida: si tu pedido no te llega, te devolvemos tu dinero.</p>
    <p class="muted">Tienes 48 horas para pagar y subir tu comprobante; después el pedido se cancela solo.</p>
    ${row('Beneficiario', s.beneficiary)}${row('Banco', s.bank)}${row('CLABE', s.clabe)}${row('Concepto', reference(id))}
    <button type="button" class="action pay-main" data-receipt="${id}">Ya transferí →</button>
    ${linkBox(id)}`);
}

const isPickup = o => !!(o.pickup || live[o.id]?.pickup);
// Pago en efectivo: se paga al recoger el pedido en el local
function stepCash(id) {
  const o = find(id), loc = o.pickupLoc || live[id]?.pickupLoc || PICKUP, own = !loc.s || loc.s === 'ASTOZ';
  open = null;
  const wlink = loc.w ? `https://wa.me/52${String(loc.w).replace(/\D/g, '')}?text=${encodeURIComponent(`Hola, hice el pedido ${reference(id)} en ASTOZ y lo voy a recoger y pagar en efectivo. ¿A qué hora los encuentro?`)}` : own ? wa(`Hola ASTOZ, hice el pedido ${reference(id)} y lo voy a recoger y pagar en efectivo. ¿A qué hora los encuentro?`) : '';
  modal(`<p class="pay-step">Pedido registrado ✓</p>
    <h2>Paga ${money(o.due)} en efectivo al recogerlo</h2>
    <p class="muted">No necesitas transferir ni mandar comprobante. Ve al local, dile tu código y paga ahí.</p>
    ${row('Tu código de pedido', reference(id))}
    ${pickupCard(loc)}
    ${wlink ? `<a class="action pay-main" href="${wlink}" target="_blank" rel="noopener" style="text-align:center;text-decoration:none">Avisar por WhatsApp que voy</a>` : ''}
    ${linkBox(id)}`);
}

function stepReceipt(id) {
  const o = find(id);
  open = null;
  modal(`<p class="pay-step">Paso 2 de 3</p>
    <h2>Verifica y manda tu comprobante</h2>
    <p class="muted">Revisa que sea por <strong>${money(o.due)}</strong> con concepto <strong>${reference(id)}</strong>.</p>
    <form id="receiptForm" data-id="${id}">
      <div class="field"><label for="receiptFile">Foto o captura del comprobante</label><input id="receiptFile" type="file" accept="image/*" required></div>
      <button type="submit" class="action pay-main">Verificar y enviar comprobante</button>
    </form>
    <div id="receiptError"></div>
    <button type="button" class="quote-link" data-transfer="${id}">← Ver datos de transferencia</button>`);
}

function stepFolio(id) {
  const folio = folioOf(find(id));
  open = id;
  modal(`<p class="pay-step">Paso 3 de 3</p>
    ${folio
      ? `<h2>¡Pago confirmado!</h2><p class="muted">Este es tu folio. Guárdalo.</p>${row('Folio', folio)}`
      : `<h2>Estamos verificando tu pago</h2><div class="notice">Tu folio aparecerá aquí y en <strong>Mis compras</strong> cuando confirmemos la transferencia.</div>`}
    <button type="button" class="action pay-main" data-go-orders>Ver mis compras</button>
    ${linkBox(id)}`);
}

async function compress(file) {
  const img = await createImageBitmap(file);
  for (let size = 1600; size >= 700; size -= 300) {
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.8);
    if (data.length < 900000) return data;
  }
  throw new Error('La imagen es demasiado pesada');
}

async function sendReceipt(form) {
  const id = form.dataset.id;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  button.textContent = 'Enviando...';
  try {
    await setDoc(doc(db, 'receipts', id), { image: await compress($('receiptFile').files[0]), createdAt: serverTimestamp() });
    tellAdmin('receipt', id);
    fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'receipt-check', orderId: id }) }).catch(() => {});
    find(id).receipt = true;
    store();
    render();
    stepFolio(id);
  } catch (err) {
    console.error('Comprobante:', err);
    button.disabled = false;
    button.textContent = 'Verificar y enviar comprobante';
    $('receiptError').innerHTML = `<div class="notice error">No pudimos subir tu comprobante. <a target="_blank" rel="noopener" href="${wa(`Hola ASTOZ, envío el comprobante ${reference(id)} por ${money(find(id).due)}`)}"><u>Mándalo por WhatsApp</u></a>.</div>`;
  }
}

// El folio solo se muestra cuando el dueño confirmó el pago
const folioOf = o => live[o.id]?.folio || o.folio || '';
const delivered = o => live[o.id]?.status === 'entregado' || live[o.id]?.step === 5;

function stepOf(o) {
  const s = live[o.id] || {};
  if (delivered(o)) return 5;
  if (s.trackingNumber) return Math.max(3, s.step || 3);
  if (s.status === 'enviado') return 3;
  return s.status === 'en preparación' ? 2 : 1;
}

function label(o) {
  const s = live[o.id] || {};
  if (s.status === 'cancelado') return ['Cancelado', 'bad'];
  if (delivered(o)) return ['Entregado', 'ok'];
  if (s.trackingNumber) return [s.label || 'Envío registrado', 'ok'];
  if (s.status === 'enviado') return ['Enviado', 'ok'];
  if (isPickup(o)) return s.status === 'en preparación' ? [s.ready ? 'Listo para recoger' : 'En preparación', 'ok'] : ['Pedido realizado', 'wait'];
  if (s.status === 'en preparación') return ['En preparación', 'ok'];
  return [o.receipt ? 'Verificando pago' : 'Falta tu comprobante', 'wait'];
}

// Paso del pedido en el local: 0 realizado, 1 en preparación, 2 listo, 3 entregado
const pickStep = o => delivered(o) ? 3 : live[o.id]?.status !== 'en preparación' ? 0 : live[o.id].ready ? 2 : 1;

function rating(o, k = '') {
  if (!delivered(o)) return '';
  if (o.stars) return `<div class="rating"><span class="stars-done" aria-label="${o.stars} de 5 estrellas">${'★'.repeat(o.stars)}${'☆'.repeat(5 - o.stars)}</span> ¡Gracias por calificar!</div>`;
  return `<form class="rating" data-rate="${o.id}">
    <strong>¿Cómo calificas tu compra?</strong>
    <div class="stars">${[5, 4, 3, 2, 1].map(n => `<input type="radio" name="stars" id="${k}s${n}-${o.id}" value="${n}" required><label for="${k}s${n}-${o.id}" title="${n} estrellas">★</label>`).join('')}</div>
    <input type="text" name="comment" maxlength="300" placeholder="Cuenta cómo te fue" aria-label="Comentario">
    <button type="submit" class="rate-select-btn">Enviar calificación</button>
    <small class="bad-text"></small>
  </form>`;
}

const sentOut = o => !delivered(o) && (!!live[o.id]?.trackingNumber || live[o.id]?.status === 'enviado');
const stageOf = o => delivered(o) ? 4 : sentOut(o) ? 3 : (live[o.id]?.status === 'en preparación' ? 3 : 2); // paso activo (1 pedido, 2 pago, 3 en ruta, 4 entregado)
const inTab = o => tab === 'todos' || (tab === 'ent' ? finished(o) : tab === 'camino' ? sentOut(o) : !finished(o) && !sentOut(o));
const progress = o => { const a = isPickup(o) ? pickStep(o) + 1 : stageOf(o), alert = a === 2 && !o.receipt && !isPickup(o); return `<ol class="op-steps">${(isPickup(o) ? ['Realizado', 'Preparando', 'Listo', 'Entregado'] : ['Pedido', 'Pago', 'En ruta', 'Entregado']).map((t, i) => { const n = i + 1, cls = n < a || a === 4 ? 'done' : n === a ? (alert ? 'alert' : 'now') : ''; return `<li class="${cls}"><i>${cls === 'done' ? '✓' : cls === 'alert' ? '!' : ''}</i><span>${n}. ${t}</span></li>`; }).join('')}</ol>`; };
const finished = o => delivered(o) || live[o.id]?.status === 'cancelado';
const canCancel = o => !delivered(o) && !live[o.id]?.trackingNumber && !['enviado', 'cancelado'].includes(live[o.id]?.status);

async function cancelOrder(id, button) {
  if (!confirm('¿Seguro que quieres cancelar este pedido?')) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/order/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: id }) });
    const { result } = await res.json();
    if (!res.ok) throw new Error('error');
    if (result === 'cancelled') (live[id] ||= {}).status = 'cancelado';
    else if (result === 'requested') find(id).cancelAsked = true;
    else alert('Este pedido ya no se puede cancelar desde aquí. Escríbenos por WhatsApp.');
    store();
    button.blur();
    render();
  } catch (err) {
    console.error('Cancelar:', err);
    button.disabled = false;
    alert('No pudimos cancelar. Escríbenos por WhatsApp.');
  }
}

async function askRefund(id, button) {
  const reason = prompt('Cuéntanos qué pasó con tu pedido (opcional):', '');
  if (reason === null) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/order/refund', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: id, reason }) });
    const { result } = await res.json();
    if (!res.ok) throw new Error('error');
    if (result === 'requested') find(id).refundAsked = true;
    else alert('Este pedido todavía no se puede reembolsar desde aquí. Escríbenos por WhatsApp.');
    store();
    button.blur();
    render();
  } catch (err) {
    console.error('Reembolso:', err);
    button.disabled = false;
    alert('No pudimos enviar tu solicitud. Escríbenos por WhatsApp.');
  }
}

function card(o) {
  const s = live[o.id] || {};
  const [text, tone] = label(o);
  const folio = folioOf(o);
  const end = s.deliveredAt || s.eventDate;
  return `<details class="order" data-order="${o.id}">
    <summary><div class="order-top">
      <div><strong>${folio ? 'Folio ' + esc(folio) : 'Folio pendiente'}</strong><small>${o.createdAt ? day(o.createdAt) : ''}</small></div>
      <span class="order-state ${tone}">${esc(text)}</span>
    </div>${progress(o)}</summary>
    <p>${(o.items || []).map(i => `${Number(i.qty)} × ${esc(i.name)}`).join(', ')}</p>
    ${o.total ? `<p><strong>${money(o.total)}</strong></p>` : ''}
    ${s.trackingNumber ? `<p class="muted">Guía ${esc(s.carrier)}: ${esc(s.trackingNumber)}</p>
      <button type="button" class="quote-link" data-show="${o.id}">Ver estado del envío</button>` : ''}
    ${delivered(o) ? `<p class="delivered">✓ Envío finalizado${end ? ' el ' + day(end) : ''}</p>` : ''}
    ${isPickup(o) && !finished(o) ? `<button type="button" class="op-main" data-cash="${o.id}">Ver ubicación y cómo pagar</button>` : ''}
    ${!isPickup(o) && !o.receipt && !folio ? `<button type="button" class="op-main" data-transfer="${o.id}">Subir comprobante de pago</button>` : ''}
    ${s.trackingNumber ? `<button type="button" class="op-sec" data-show="${o.id}">Rastrear envío</button>` : ''}
    ${finished(o) && !live[o.id]?.status?.includes('cancel') ? '<a class="op-sec" href="#catalogo">Volver a comprar</a>' : ''}
    ${canCancel(o) ? (o.cancelAsked
      ? `<p class="muted">Pediste cancelar. Te confirmaremos pronto. <a target="_blank" rel="noopener" href="${wa(`Hola ASTOZ, quiero cancelar mi pedido ${folio || reference(o.id)}`)}"><u>Escribir por WhatsApp</u></a></p>`
      : `<button type="button" class="quote-link" data-cancel="${o.id}">Cancelar pedido</button>`) : ''}
    ${!delivered(o) && s.status === 'enviado' ? (o.refundAsked
      ? `<p class="muted">Pediste reembolso. Te contactaremos pronto. <a target="_blank" rel="noopener" href="${wa(`Hola ASTOZ, pedí reembolso de mi pedido ${folio || reference(o.id)}`)}"><u>Escribir por WhatsApp</u></a></p>`
      : `<button type="button" class="quote-link refund-btn" data-refund="${o.id}">¿No te llegó? Solicitar reembolso</button>`) : ''}
    ${rating(o)}
    <button type="button" class="quote-link" data-hide="${o.id}">Quitar de mi lista</button>
  </details>`;
}

// El estado de envío aparece solo cuando ya hay una guía registrada
function renderShipment() {
  const sent = orders.filter(o => live[o.id]?.trackingNumber);
  const o = sent.find(x => x.id === chosen) || sent.find(x => !delivered(x)) || sent.find(x => !x.stars);
  $('estadoEnvio').hidden = !o;
  if (!o) return;
  const s = live[o.id];
  $('envioTexto').textContent = `${folioOf(o)} · ${s.carrier} ${s.trackingNumber}`;
  $('envioEvento').textContent = s.event || s.label || 'Guía registrada. Esperando movimientos de la paquetería.';
  document.querySelectorAll('#envioPasos .step').forEach((el, i) => el.classList.toggle('done', i < stepOf(o)));
  const done = document.querySelectorAll('#envioPasos .step.done');
  $('envioPasos').dataset.now = done.length ? done[done.length - 1].innerHTML.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';
}

// La tarjeta "Estado de tu pedido" del inicio sigue tu compra activa más reciente
function renderBar() {
  const bar = $('orderBar');
  if (!bar) return;
  const o = orders.find(x => !finished(x));
  // sin pedido en curso: si ya llegó uno y falta calificarlo, se lo recordamos aquí (sin ventanas)
  const toRate = !o && orders.find(x => delivered(x) && !x.stars);
  bar.hidden = !o && !toRate; // sin compras no se muestra: así el inicio queda limpio
  if (bar.hidden) return;
  const s5 = o ? (label(o)[0] === 'Falta tu comprobante' || label(o)[0] === 'Verificando pago' ? 1 : stepOf(o)) : 5;
  const pk = o && isPickup(o);
  const cur = pk ? pickStep(o) : Math.min(3, Math.max(0, s5 === 5 ? 3 : s5 === 4 ? 2 : s5 - 1)); // Recibido, Preparación, Enviado o Listo, Entregado
  bar.querySelectorAll('.ob-steps span')[2].lastChild.textContent = pk ? 'Listo' : 'Enviado';
  $('orderBarTitle').textContent = o ? `Tu pedido ${folioOf(o) || reference(o.id)}` : 'Tu pedido llegó';
  $('orderBarText').textContent = o ? label(o)[0] : 'Califícalo';
  bar.querySelectorAll('.ob-steps span').forEach((el, i) => {
    const done = s5 === 5 || i < cur;
    el.classList.toggle('done', done);
    el.classList.toggle('now', !done && i === cur);
  });
}

function render() {
  const list = $('listaCompras');
  // no borrar una calificación que el cliente está escribiendo
  if (!list.contains(document.activeElement) || document.activeElement.tagName === 'SUMMARY') {
    const opened = new Set([...list.querySelectorAll('details[open]')].map(d => d.dataset.order));
    const cnt = { todos: orders.length, pend: orders.filter(o => !finished(o) && !sentOut(o)).length, camino: orders.filter(sentOut).length, ent: orders.filter(finished).length };
    $('comprasTabs').innerHTML = [['todos', 'Todos'], ['pend', 'Pendientes'], ['camino', 'En camino'], ['ent', 'Entregados']].map(([k, t]) => `<button type="button" data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}${cnt[k] ? ` (${cnt[k]})` : ''}</button>`).join('');
    list.innerHTML = orders.filter(inTab).map(card).join('')
      || `<div class="empty-catalog"><strong>${tab === 'todos' ? 'Aún no tienes compras.' : 'No hay pedidos en esta pestaña.'}</strong></div>`;
    list.querySelectorAll('details').forEach(d => { d.open = opened.has(d.dataset.order); });
  }
  renderShipment();
  renderBar();
}

async function track(s) {
  if (s.checked && Date.now() - s.checked < 300000) return;
  s.checked = Date.now();
  try {
    const res = await fetch(`/api/skydropx/track?tracking_number=${encodeURIComponent(s.trackingNumber)}&carrier=${encodeURIComponent(s.carrier)}`);
    if (!res.ok) return;
    const d = await res.json();
    Object.assign(s, { step: Number(d.step), label: d.status_label, event: d.last_event, eventDate: Number(d.step) === 5 ? d.date : null });
  } catch (err) { console.warn('Rastreo:', err); }
}

async function refresh() {
  await Promise.all(orders.map(async o => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'estado_' + o.id));
      if (!snap.exists()) return;
      const d = snap.data();
      const s = live[o.id] ||= {};
      if (s.trackingNumber !== d.trackingNumber) Object.assign(s, { checked: 0, step: 0, label: '', event: '', eventDate: null });
      Object.assign(s, { pickup: !!d.pickup, pickupLoc: d.pickupLoc, status: d.status, ready: !!d.ready, folio: d.folio, trackingNumber: d.trackingNumber, carrier: d.carrier || 'Paquetería', deliveredAt: d.deliveredAt?.toMillis?.() });
      if (s.trackingNumber) await track(s);
    } catch (err) { console.error('Estado:', err); }
  }));
  render();
  if (open && $('modal').classList.contains('open') && folioOf(find(open))) stepFolio(open);
  askReview();
}

// Al entregarse el pedido se le pide una vez su calificación y comentario
function askReview() {
  if ($('modal').classList.contains('open')) return;
  const o = orders.find(x => delivered(x) && !x.stars && !x.asked);
  if (!o) return;
  o.asked = true;
  store();
  modal(`<h2>¡Gracias por tu compra!</h2><p class="muted">¿Cómo te fue? Elige tus estrellas y deja un comentario para que otros conozcan la tienda. Las reseñas se publican sin tu nombre.</p>${rating(o, 'm')}`);
}

// Abre un pedido desde su enlace (?pedido=ID): se agrega a "Mis compras" de este teléfono
async function adoptLink() {
  const id = new URLSearchParams(location.search).get('pedido');
  if (!id || !/^[A-Za-z0-9]{5,40}$/.test(id)) return;
  try {
    const snap = await getDoc(doc(db, 'settings', 'estado_' + id));
    if (snap.exists() && !find(id)) {
      orders.unshift({ id, folio: snap.data().folio || '', items: [], receipt: snap.data().status !== 'pendiente', createdAt: Date.now() });
      store();
      syncPush({ orderIds: orders.map(o => o.id) });
    }
    history.replaceState(null, '', location.pathname + '#compras');
    await refresh();
    location.hash = 'compras';
  } catch (err) { console.error('Enlace de pedido:', err); }
}

export function initCompras(database, settingsGetter) {
  db = database;
  getSettings = settingsGetter;
  adoptLink();

  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-copy],[data-receipt],[data-transfer],[data-cash],[data-go-orders],[data-show],[data-cancel],[data-refund],[data-tab],[data-hide]');
    if (!t) return;
    const d = t.dataset;
    if (d.copy !== undefined) {
      try { await navigator.clipboard.writeText(d.copy); t.textContent = 'Copiado ✓'; } catch { t.textContent = 'Cópialo a mano'; }
    } else if (d.cancel) cancelOrder(d.cancel, t);
    else if (d.refund) askRefund(d.refund, t);
    else if (d.receipt) stepReceipt(d.receipt);
    else if (d.transfer) stepTransfer(d.transfer);
    else if (d.cash) stepCash(d.cash);
    else if (d.show) { chosen = d.show; renderShipment(); location.hash = 'rastreo'; }
    else if (d.tab) { tab = d.tab; document.activeElement?.blur(); render(); }
    else if (d.hide) { orders = orders.filter(o => o.id !== d.hide); store(); document.activeElement?.blur(); render(); }
    else { open = null; window.closeModal(); location.hash = 'compras'; }
  });

  document.addEventListener('submit', async e => {
    const form = e.target;
    if (form.id === 'receiptForm') {
      e.preventDefault();
      sendReceipt(form);
    } else if (form.dataset.rate) {
      e.preventDefault();
      const id = form.dataset.rate;
      const stars = Number(new FormData(form).get('stars'));
      try {
        await setDoc(doc(db, 'ratings', id), { stars, comment: new FormData(form).get('comment').trim(), createdAt: serverTimestamp() });
        find(id).stars = stars;
        store();
        if (form.closest('#modalContent')) $('modalContent').innerHTML = '<h2>¡Gracias por calificar!</h2><p class="muted">Tu opinión nos ayuda mucho.</p>';
        document.activeElement?.blur();
        render();
      } catch (err) {
        console.error('Calificación:', err);
        form.querySelector('.bad-text').textContent = 'No pudimos guardar tu calificación.';
      }
    }
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 60000);
  navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'aviso') refresh(); });
  navigator.serviceWorker?.startMessages();
  render();
  refresh();
  pushButton($('listaCompras'), 'Avisarme del estado de mi pedido', () => ({ orderIds: orders.map(o => o.id) }));
}
