// ASTOZ · capa de experiencia: sugerencias de búsqueda, zoom de foto, esqueletos de carga y volver arriba
(function () {
  const $ = id => document.getElementById(id);
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
  const data = () => (window.astozData ? window.astozData() : { products: [] });

  // ---- Esqueletos de carga ----
  const feat = $('featured');
  if (feat && !feat.children.length) {
    feat.classList.add('ggrid');
    feat.innerHTML = '<div class="sk"><i></i><i></i><i></i></div>'.repeat(4);
    setTimeout(() => {
      if (feat.querySelector('.sk')) feat.innerHTML = '<div class="sk-fail">No pudimos cargar el catálogo. Revisa tu conexión.<br><button type="button" id="skRetry">Reintentar</button></div>';
      $('skRetry')?.addEventListener('click', () => location.reload());
    }, 14000);
  }

  // ---- Sugerencias del buscador ----
  const input = $('hdSearch'), box = $('hdSearchBox');
  if (input && box) {
    const sg = document.createElement('div');
    sg.className = 'sg'; sg.setAttribute('role', 'listbox'); sg.id = 'sg';
    document.body.appendChild(sg);
    let act = -1;
    const place = () => {
      const r = box.getBoundingClientRect(), w = Math.max(r.width, 300);
      sg.style.top = (r.bottom + 8) + 'px';
      sg.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      sg.style.width = Math.min(w, innerWidth - 16) + 'px';
    };
    const close = () => { sg.classList.remove('on'); act = -1; };
    const items = () => [...sg.querySelectorAll('.sg-i')];
    const render = () => {
      const q = norm(input.value.trim());
      if (q.length < 2) return close();
      const list = data().products.filter(p => norm([p.name, p.category, p.seller, p.details].join(' ')).includes(q))
        .sort((a, b) => (norm(b.name).startsWith(q)) - (norm(a.name).startsWith(q))).slice(0, 6);
      sg.innerHTML = list.length
        ? list.map(p => `<button type="button" class="sg-i" role="option" data-sg="${esc(p.id)}">${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="">` : '<span class="sg-ph"></span>'}<span class="sg-t"><b>${esc(p.name)}</b><small>${esc((p.category || '').trim() || 'Sticker')} · ${esc((p.seller || '').trim() || 'ASTOZ')}</small></span><span class="sg-p">${money(p.price)}</span></button>`).join('') + '<button type="button" class="sg-all" data-sgall>Ver todos los resultados</button>'
        : '<div class="sg-none">No encontramos stickers con esa búsqueda.</div>';
      place(); act = -1; sg.classList.add('on');
    };
    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    input.addEventListener('keydown', e => {
      const it = items();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!it.length) return; e.preventDefault();
        act = (act + (e.key === 'ArrowDown' ? 1 : -1) + it.length) % it.length;
        it.forEach((x, i) => x.classList.toggle('act', i === act)); it[act].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && act >= 0) { e.preventDefault(); it[act].click(); }
      else if (e.key === 'Escape') close();
    });
    sg.addEventListener('mousedown', e => e.preventDefault()); // el campo no pierde el foco al tocar
    sg.addEventListener('click', e => {
      const b = e.target.closest('[data-sg]');
      if (b) { close(); input.blur(); window.openProduct?.(b.dataset.sg); return; }
      if (e.target.closest('[data-sgall]')) { close(); input.blur(); location.hash = 'catalogo'; }
    });
    document.addEventListener('click', e => { if (!e.target.closest('#sg, #hdSearchBox, #hdSearchBtn')) close(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && act < 0) close(); });
    addEventListener('resize', () => sg.classList.contains('on') && place());
    addEventListener('scroll', () => sg.classList.contains('on') && place(), { passive: true });
  }

  // ---- Zoom de la foto del sticker ----
  const zb = document.createElement('div');
  zb.className = 'zoom-bg'; zb.setAttribute('role', 'dialog'); zb.setAttribute('aria-label', 'Foto ampliada');
  zb.innerHTML = '<button type="button" class="zoom-x" aria-label="Cerrar foto">×</button><img alt="">';
  document.body.appendChild(zb);
  const zoomOff = () => zb.classList.remove('on');
  document.addEventListener('click', e => {
    const im = e.target.closest('.pd-img img');
    if (im) { const z = zb.querySelector('img'); z.src = im.src; z.alt = im.alt; zb.classList.add('on'); return; }
    if (e.target.closest('.zoom-x') || e.target === zb) zoomOff();
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && zb.classList.contains('on')) { zoomOff(); e.stopPropagation(); } }, true);

  // ---- Volver arriba ----
  const up = document.createElement('button');
  up.type = 'button'; up.className = 'totop'; up.setAttribute('aria-label', 'Volver arriba');
  up.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  document.body.appendChild(up);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  up.addEventListener('click', () => scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' }));
  let tick = false;
  addEventListener('scroll', () => { if (tick) return; tick = true; requestAnimationFrame(() => { up.classList.toggle('on', scrollY > 800); tick = false; }); }, { passive: true });
})();
