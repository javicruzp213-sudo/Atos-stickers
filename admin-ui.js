// Comandos y atajos del panel. Solo usa los botones que ya están en pantalla: no toca datos por su cuenta.
const $ = id => document.getElementById(id);
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tab = k => document.querySelector(`nav [data-tab="${k}"], header [data-tab="${k}"]`)?.click();
const filter = k => { tab('orders'); document.querySelector(`#filters [data-filter="${k}"]`)?.click(); };
const open = (section, el) => { tab(section); const d = $(el); if (d) { (d.closest('details') || d).open = true; (d.closest('details') || d).scrollIntoView({ block: 'start' }); } };
const boxTitled = t => { tab('settings'); const d = [...document.querySelectorAll('#settings details')].find(x => plain(x.querySelector('summary').textContent).includes(plain(t))); if (d) { d.open = true; d.scrollIntoView(); } };

const COMMANDS = [
  ['Ir a Pedidos', 'G P', () => tab('orders')], ['Ir a Stickers', 'G S', () => tab('products')], ['Ir a Dinero', 'G D', () => tab('moves')],
  ['Ir a Vendedores', 'G V', () => tab('vendors')], ['Ir a Mensajes de vendedores', 'G M', () => $('chatBtn').click()], ['Ir a Ajustes', 'G A', () => tab('settings')],
  ['Pedidos por cobrar', 'Pedidos', () => filter('pendiente')], ['Pedidos por enviar', 'Pedidos', () => filter('en preparación')],
  ['Pedidos en camino', 'Pedidos', () => filter('enviado')], ['Pedidos terminados', 'Pedidos', () => filter('terminados')],
  ['Agregar sticker', 'Stickers', () => { tab('products'); $('productBox').open = true; $('productForm').elements.name.focus(); }],
  ['Poner categorías con IA', 'Stickers', () => { tab('products'); $('aiCats').click(); }],
  ['Resumen con IA', 'Pedidos', () => { tab('orders'); $('tools').hidden = false; $('aiSummary').click(); }],
  ['Revisar envíos ahora', 'Pedidos', () => { tab('orders'); $('tools').hidden = false; $('syncNow').click(); }],
  ['Crear cupón', 'Ajustes', () => open('settings', 'couponBox')], ['Datos para cobrar', 'Ajustes', () => boxTitled('Datos para cobrar')],
  ['Paquetes de envío', 'Ajustes', () => boxTitled('Paquetes de envío')], ['Mis colores', 'Ajustes', () => boxTitled('Mis colores')],
  ['Abrir Centro de vendedores', 'Depósitos y cuotas', () => { location.href = '/empresa.html'; }],
  ['Ver la tienda', 'Se abre aparte', () => window.open('./', '_blank', 'noopener')],
  ['Ayuda', '?', () => { tab('orders'); $('help').hidden = true; $('helpBtn').click(); }]
];
let found = [], sel = 0;
function search() {
  const q = $('cmdIn').value.trim(), words = plain(q).split(/\s+/).filter(Boolean);
  found = COMMANDS.filter(([t, k]) => words.every(w => plain(t + ' ' + k).includes(w)));
  // cualquier texto también sirve para buscar un pedido
  if (q) found.push([`Buscar pedido “${q}”`, 'Nombre, folio o teléfono', () => { tab('orders'); $('search').value = q; $('search').dispatchEvent(new Event('input')); }]);
  sel = 0; draw();
}
function draw() {
  $('cmdList').replaceChildren(...found.map(([t, k], i) => {
    const b = document.createElement('button'), s = document.createElement('span');
    b.type = 'button'; b.className = i === sel ? 'sel' : ''; b.textContent = t; s.textContent = k; b.append(s); b.onclick = () => run(i); return b;
  }));
  $('cmdList').querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}
function run(i) { const c = found[i]; if (!c) return; $('cmd').close(); c[2](); }
function palette() { if ($('panel').hidden) return; $('cmdIn').value = ''; $('cmd').showModal(); search(); $('cmdIn').focus(); }

$('cmdOpen').onclick = palette;
$('cmdIn').oninput = search;
$('cmdIn').onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; draw(); }
  else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
};
$('cmd').addEventListener('click', e => { if (e.target === $('cmd')) $('cmd').close(); });
let g = 0;
document.addEventListener('keydown', e => {
  if ($('panel').hidden) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('cmd').open) $('cmd').close(); else if (!document.querySelector('dialog[open]')) palette(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || e.target.matches('input,textarea,select')) return;
  const k = e.key.toLowerCase();
  if (Date.now() - g < 1200) { g = 0; const go = { p: 'orders', s: 'products', d: 'moves', v: 'vendors', a: 'settings' }[k]; if (go) return tab(go); if (k === 'm') return $('chatBtn').click(); }
  if (k === 'g') g = Date.now();
  else if (e.key === '/') { e.preventDefault(); palette(); }
  else if (e.key === '?') $('helpBtn').click();
});
