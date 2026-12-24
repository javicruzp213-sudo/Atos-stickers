// ASTOZ · diseño móvil: iconos como imagen, chip "Personalizar", acabados y accesos del menú
(function () {
  const $ = s => document.querySelector(s);
  const icons = { inicio: 'home', catalogo: 'bag', personaliza: 'custom', compras: 'box', '': 'cart' };
  document.querySelectorAll('#tabbar > a, #tabbar > button').forEach(el => {
    const i = document.createElement('i');
    i.className = 'm-ico m-only'; i.setAttribute('aria-hidden', 'true');
    i.style.setProperty('--i', `url(/movil/i-${icons[el.dataset.v || '']}.png)`);
    const cart = el.querySelector('.tab-cart');
    if (cart) cart.prepend(i); else el.prepend(i);
    if (el.dataset.v === 'compras') { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.textContent.trim()) n.textContent = 'Pedidos'; }
  });

  const chips = $('#chips');
  const addChip = () => {
    if (!chips || chips.querySelector('.m-chip')) return;
    if (!chips.querySelector('[data-chip]')) chips.innerHTML = '<a class="chip on" href="#catalogo">Todos</a>';
    const a = document.createElement('a');
    a.className = 'chip m-chip m-only'; a.href = '#personaliza'; a.textContent = 'Personalizar';
    chips.firstElementChild.after(a);
  };
  if (chips) { new MutationObserver(addChip).observe(chips, { childList: true }); addChip(); }

  let finish = 'Vinilo brillante';
  const buttons = [...document.querySelectorAll('.m-fin [data-fin]')];
  const pick = name => { finish = name; buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fin === name))); };
  buttons.forEach(b => b.addEventListener('click', () => pick(b.dataset.fin)));
  pick(finish);
  const open = upload => {
    window.openWholesale?.();
    const radio = [...document.querySelectorAll('#wsForm input[name="fin"]')].find(r => r.value === finish);
    if (radio) radio.checked = true;
    if (upload) $('#wsForm input[name="file"]')?.click();
  };
  $('.m-upload')?.addEventListener('click', () => open(true));
  $('.m-quote')?.addEventListener('click', () => open(false));
  $('.m-pulpo')?.addEventListener('click', e => { e.stopPropagation(); window.toggleAI?.(); });

  const nav = $('#mainNav');
  if (nav) [['Mi cuenta', () => $('#accountBtn')?.click()], ['Mis favoritos', () => window.openFavs?.()]].forEach(([label, run]) => {
    const a = document.createElement('a');
    a.href = '#'; a.className = 'm-only'; a.textContent = label;
    a.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); window.closeMenu?.(); run(); });
    nav.appendChild(a);
  });
})();

// Catálogo, carrito y mis compras
(function () {
  const banner = document.querySelector('#catCount');
  banner?.insertAdjacentHTML('afterend', '<div class="m-banner m-only m-nv"><b>Colección Navideña</b><span>Envío a todo México</span></div>');
  document.querySelector('#listaCompras')?.insertAdjacentHTML('afterend', '<div class="m-help m-only"><span>¿Necesitas ayuda con tu pedido?</span><a target="_blank" rel="noopener" href="https://wa.me/529841343905?text=Hola%20ASTOZ%2C%20necesito%20ayuda%20con%20mi%20pedido">Consultar</a></div>');

  // Barra fija del carrito: repite las cantidades que ya calculó la tienda
  const box = document.getElementById('modalContent');
  const dock = () => {
    const ck = box.querySelector('.ck');
    if (!ck || !ck.querySelector('.ck-items') || ck.querySelector('.ck-dock')) return;
    const rows = [...ck.querySelectorAll('.ck-sum > div')];
    const total = rows.pop()?.querySelector('strong')?.textContent || '';
    const d = document.createElement('div');
    d.className = 'ck-dock m-only';
    d.innerHTML = '<div class="l"><span></span><button type="button" onclick="closeModal()">← Seguir viendo stickers</button></div><div class="t"><div><small>Total</small><strong></strong></div><button type="button" data-go>Finalizar compra</button></div>';
    const left = d.querySelector('.l span');
    rows.forEach((r, i) => { if (i) left.append(document.createElement('br')); left.append([...r.children].map(c => c.textContent.trim()).join(' ')); });
    d.querySelector('strong').textContent = total;
    ck.appendChild(d);
  };
  if (box) new MutationObserver(dock).observe(box, { childList: true });
})();
