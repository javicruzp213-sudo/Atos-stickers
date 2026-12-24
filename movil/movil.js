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
