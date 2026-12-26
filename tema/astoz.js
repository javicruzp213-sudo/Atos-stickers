// ASTOZ · diseño nuevo (negro y verde). Arma las pantallas Inicio, Tiendas, Tienda y Perfil
// con los datos reales de la tienda; los pagos y pedidos siguen usando el mismo código.
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0).replace(/\.00$/, '');
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const WA = 'https://wa.me/529841343905?text=';
  const ic = n => `<i class="ic" style="--i:url(/tema/ic-${n}.png)" aria-hidden="true"></i>`;
  const data = () => window.astozData?.() || { products: [], settings: {} };
  const sellerName = p => (p.seller || '').trim() || 'ASTOZ';
  const photo = p => String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">` : '<span class="ph"></span>';
  document.body.classList.add('az');

  // Tiendas que sigues (se guardan en este dispositivo)
  let follow = [];
  try { follow = JSON.parse(localStorage.getItem('astoz_siguiendo') || '[]').filter(x => typeof x === 'string'); } catch {}
  const follows = n => follow.includes(n);
  const tellFollow = (n, on, ask) => import('/push-client.js').then(m => m.followStore(n, on, ask)).catch(e => console.warn('Seguir:', e));
  // Las tiendas que ya seguía antes se registran una vez
  try { if (follow.length && !localStorage.getItem('astoz_siguiendo_ok')) { follow.slice(0, 20).forEach(n => tellFollow(n, true, false)); localStorage.setItem('astoz_siguiendo_ok', '1'); } } catch {}
  const followBtn = (n, cls = '') => `<button type="button" class="seguir ${cls}${follows(n) ? ' on' : ''}" data-follow="${esc(n)}">${follows(n) ? 'Siguiendo' : 'Seguir'}</button>`;

  const stores = () => {
    const map = new Map();
    data().products.forEach(p => { const n = sellerName(p); if (!map.has(n)) map.set(n, []); map.get(n).push(p); });
    return [...map].map(([name, list]) => ({ name, list, official: name === 'ASTOZ' }))
      .sort((a, b) => follows(b.name) - follows(a.name) || b.official - a.official || b.list.length - a.list.length);
  };
  const avatar = s => `<span class="ava">${s.official ? '<img src="/tema/logo.webp" alt="">' : esc(s.name.trim()[0] || 'A').toUpperCase()}</span>`;
  const count = n => `${n} sticker${n === 1 ? '' : 's'}`;
  const kind = s => s.official ? 'Tienda oficial' : 'Vendedor verificado';
  const check = '<span class="ok" title="Verificado">✓</span>';

  // ---------- Encabezado, menú lateral y barra de abajo ----------
  const LINKS = [['inicio', 'Inicio', 'home'], ['tiendas', 'Tiendas', 'tiendas'], ['catalogo', 'Buscar', 'buscar'], ['compras', 'Pedidos', 'pedidos'], ['perfil', 'Perfil', 'perfil']];
  document.body.insertAdjacentHTML('afterbegin', `
    <div class="az-top">
      <button type="button" class="az-btn az-menu" aria-label="Abrir menú"><b></b></button>
      <button type="button" class="az-btn az-back" aria-label="Regresar">${ic('atras')}</button>
      <a class="az-logo" href="#inicio" aria-label="ASTOZ, inicio"><img src="/tema/logo.webp" alt="ASTOZ"></a>
      <strong class="az-title"></strong>
      <nav class="az-links" aria-label="Secciones">${LINKS.map(([v, t]) => `<a href="#${v}" data-v="${v}">${t}</a>`).join('')}<a href="#personaliza">Personalizar</a></nav>
      <button type="button" class="az-btn az-cart" aria-label="Abrir carrito"><i class="ic" style="--i:url(/movil/i-cart.png)" aria-hidden="true"></i><em hidden></em></button>
    </div>
    <div class="az-drawer" hidden><div>
      <img src="/tema/logo.webp" alt="ASTOZ">
      ${LINKS.map(([v, t, i]) => `<a href="#${v}">${ic(i)}${t}</a>`).join('')}
      <a href="#personaliza">${ic('subir')}Personalizar</a>
      <a href="#rastreo">${ic('camion')}Rastrear envío</a>
      <a href="/vender.html">${ic('tienda')}Vende en ASTOZ</a>
    </div></div>`);
  document.body.insertAdjacentHTML('beforeend', `<nav class="az-tabs" aria-label="Menú inferior">${LINKS.map(([v, t, i]) => `<a href="#${v}" data-v="${v}">${ic(i)}<span>${t}</span></a>`).join('')}</nav>`);
  const drawer = $('.az-drawer');
  $('.az-menu').onclick = () => { drawer.hidden = false; };
  drawer.addEventListener('click', e => { if (e.target === drawer || e.target.closest('a')) drawer.hidden = true; });
  $('.az-back').onclick = () => (history.length > 1 ? history.back() : (location.hash = 'inicio'));
  $('.az-cart').onclick = () => window.openCart?.();
  const badge = () => { const n = Number($('#cartCount')?.textContent) || 0, b = $('.az-cart em'); b.textContent = n; b.hidden = !n; };
  new MutationObserver(badge).observe($('#cartCount'), { childList: true, characterData: true, subtree: true });
  badge();

  // ---------- Pantallas ----------
  const main = $('main');
  main.insertAdjacentHTML('afterbegin', `
    <section class="az-home" data-view="inicio">
      <div class="az-hero">
        <div><h1>Stickers que<br><em>hacen tu estilo.</em></h1><p>Compra, personaliza y apoya a vendedores locales.</p><a class="btn" href="#catalogo">Explorar catálogo →</a></div>
        <img src="/tema/hero-a.webp" alt="">
      </div>
      <div class="az-sheet">
        <ul class="az-trust"><li>${ic('camion')}<span>Envío a<br>todo México</span></li><li>${ic('escudo')}<span>Compra<br>segura</span></li><li><a href="${WA}${encodeURIComponent('Hola ASTOZ, necesito ayuda')}" target="_blank" rel="noopener">${ic('soporte')}<span>Soporte por<br>WhatsApp</span></a></li></ul>
        <div class="az-h"><h2>Tiendas destacadas 🔥</h2><a href="#tiendas">Ver todas →</a></div>
        <div class="az-feat"></div>
        <div class="az-cats-wrap" hidden><div class="az-h"><h2>Categorías</h2><a href="#catalogo">Ver todas →</a></div><div class="az-cats"></div></div>
        <div class="az-h"><h2>Stickers</h2><a href="#catalogo">Ver catálogo →</a></div>
        <div class="az-grid"></div>
        <a class="az-custom" href="#personaliza">${ic('subir')}<span><b>Personaliza tu sticker</b><small>Sube tu imagen y te cotizamos</small></span><i>›</i></a>
      </div>
    </section>
    <section class="az-page" data-view="tiendas">
      <label class="az-search">${ic('buscar')}<input type="search" id="azStoreQ" placeholder="Buscar tiendas..." aria-label="Buscar tiendas"></label>
      <div class="az-pills" id="azStoreTabs"><button type="button" class="on" data-st="todas">Todas</button><button type="button" data-st="mias">Siguiendo</button></div>
      <div class="az-stores"></div>
    </section>
    <section class="az-store" data-view="tienda"></section>
    <section class="az-page az-profile" data-view="perfil"></section>`);
  $('#catalogo .wrap').insertAdjacentHTML('afterbegin', `<label class="az-search">${ic('buscar')}<input type="search" id="azQ" placeholder="Buscar stickers..." aria-label="Buscar stickers" autocomplete="off"></label>`);

  const tile = p => `<article class="az-card${p.available === false || p.stock === 0 ? ' out' : ''}" data-open="${esc(p.id)}"><div class="img" data-open="${esc(p.id)}">${photo(p)}<button type="button" class="fav" data-fav="${esc(p.id)}" aria-label="Guardar ${esc(p.name)} en favoritos">♥</button></div><h3 data-open="${esc(p.id)}">${esc(p.name)}</h3><b>${money(p.price)} <small>MXN</small></b></article>`;
  const markFavs = () => {
    let f = []; try { f = JSON.parse(localStorage.getItem('atos_fav') || '[]'); } catch {}
    document.querySelectorAll('.az-card [data-fav]').forEach(b => { const on = f.includes(b.dataset.fav); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  };

  function renderHome() {
    const list = data().products, all = stores();
    $('.az-feat').innerHTML = all.slice(0, 8).map(s => `<article><a href="#tienda/${encodeURIComponent(s.name)}">${avatar(s)}<b>${esc(s.name)} ${check}</b><small>${count(s.list.length)}</small></a>${followBtn(s.name)}</article>`).join('');
    const cats = new Map();
    list.forEach(p => { const c = (p.category || '').trim(); if (c && !cats.has(c)) cats.set(c, p); });
    $('.az-cats-wrap').hidden = !cats.size;
    $('.az-cats').innerHTML = [...cats].map(([c, p]) => `<a href="#catalogo" data-cat="${esc(c)}"><span>${photo(p)}</span>${esc(c)}</a>`).join('');
    $('.az-home .az-grid').innerHTML = [...list].sort((a, b) => (b.available !== false) - (a.available !== false)).slice(0, 10).map(tile).join('');
  }

  let storeTab = 'todas';
  function renderStoreList() {
    const q = norm($('#azStoreQ').value.trim());
    const list = stores().filter(s => (storeTab === 'todas' || follows(s.name)) && norm(s.name).includes(q));
    $('.az-stores').innerHTML = list.map(s => `<article>
      <a href="#tienda/${encodeURIComponent(s.name)}">${avatar(s)}</a>
      <div><a href="#tienda/${encodeURIComponent(s.name)}"><b>${esc(s.name)} ${check}</b></a><small>${kind(s)} · ${count(s.list.length)}</small></div>
      ${followBtn(s.name, 'small')}
      <div class="thumbs">${s.list.slice(0, 4).map(p => `<button type="button" data-azopen="${esc(p.id)}">${photo(p)}</button>`).join('')}</div>
      <a class="ver" href="#tienda/${encodeURIComponent(s.name)}">Ver tienda →</a></article>`).join('')
      || `<p class="az-empty">${storeTab === 'mias' && !q ? 'Todavía no sigues ninguna tienda.' : 'No encontramos tiendas.'}</p>`;
  }

  function renderStore() {
    const h = location.hash.slice(1);
    if (!h.startsWith('tienda/')) return;
    let name = ''; try { name = decodeURIComponent(h.slice(7)); } catch {}
    const s = stores().find(x => x.name === name);
    const box = $('.az-store');
    if (!s) { box.innerHTML = data().products.length ? '<p class="az-empty">Esta tienda no tiene stickers por ahora. <a href="#tiendas">Ver tiendas</a></p>' : ''; return; }
    box.innerHTML = `<div class="cover"><img src="/tema/portada.webp" alt=""></div>
      <div class="az-sheet">
        <div class="who">${avatar(s)}<div><h1>${esc(s.name)} ${check}</h1><small>${kind(s)} · ${count(s.list.length)}</small></div></div>
        <div class="acts">${followBtn(s.name, 'big')}<button type="button" class="share" data-azshare="${esc(s.name)}">Compartir</button><a class="share" target="_blank" rel="noopener" href="${WA}${encodeURIComponent(`Hola ASTOZ, tengo una duda sobre la tienda ${s.name}`)}">${ic('whats')}WhatsApp</a></div>
        <div class="az-grid">${s.list.map(tile).join('')}</div>
      </div>`;
    markFavs();
  }

  function renderProfile() {
    const user = window.atosAuth?.user, pr = window.atosProfile || {};
    const name = user ? (pr.name || user.displayName || 'Mi cuenta') : 'Invitado';
    const ini = user ? name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() : 'A';
    const row = (i, t, s, attrs, cls = '') => `<a class="${cls}" ${attrs}>${ic(i)}<span><b>${t}</b><small>${s}</small></span><i>›</i></a>`;
    $('.az-profile').innerHTML = `<div class="me"><span class="ava">${esc(ini)}</span><h1>${esc(name)}</h1><p>${user ? esc(user.email || '') : 'Entra para guardar tus datos'}</p>${user ? '' : '<button type="button" class="btn" data-azaccount>Entrar o crear cuenta</button>'}</div>
      <div class="rows">
        ${row('compras', 'Mis compras', 'Consulta tus pedidos y seguimientos', 'href="#compras"', 'main')}
        ${user ? row('perfil', 'Mis datos', 'Nombre y dirección de entrega', 'href="#" data-azaccount') : ''}
        ${row('tienda', 'Mi tienda', 'Panel para vendedores', 'href="/vendedor-panel.html"')}
        ${row('corazon', 'Mis favoritos', 'Tus stickers guardados', 'href="#" data-azfavs')}
        ${row('campana', 'Notificaciones', 'Actívalas en Mis compras', 'href="#compras"')}
        ${row('ayuda', 'Ayuda y soporte', 'Estamos para ayudarte', `href="${WA}${encodeURIComponent('Hola ASTOZ, necesito ayuda')}" target="_blank" rel="noopener"`)}
        ${user ? row('salir', 'Cerrar sesión', 'Desde tu cuenta', 'href="#" data-azaccount', 'red') : ''}
      </div>`;
  }

  // Buscador del catálogo
  const filter = () => {
    const q = norm($('#azQ').value.trim());
    document.querySelectorAll('#products .gcard').forEach(c => { c.hidden = !!q && !norm(c.textContent).includes(q); });
  };
  $('#azQ').addEventListener('input', filter);
  new MutationObserver(filter).observe($('#products'), { childList: true });

  function renderAll() { renderHome(); renderStoreList(); renderStore(); markFavs(); }
  document.addEventListener('atos-data', renderAll);
  document.addEventListener('atos-auth', renderProfile);
  $('#azStoreQ').addEventListener('input', renderStoreList);

  document.addEventListener('click', e => {
    const f = e.target.closest('[data-follow]');
    if (f) {
      const n = f.dataset.follow;
      follow = follows(n) ? follow.filter(x => x !== n) : [...follow, n];
      try { localStorage.setItem('astoz_siguiendo', JSON.stringify(follow)); } catch {}
      tellFollow(n, follows(n), true);
      document.querySelectorAll('[data-follow]').forEach(b => { if (b.dataset.follow === n) { b.classList.toggle('on', follows(n)); b.textContent = follows(n) ? 'Siguiendo' : 'Seguir'; } });
      if (storeTab === 'mias') renderStoreList();
      return;
    }
    const st = e.target.closest('[data-st]');
    if (st) { storeTab = st.dataset.st; document.querySelectorAll('[data-st]').forEach(b => b.classList.toggle('on', b === st)); return renderStoreList(); }
    const o = e.target.closest('[data-azopen]'); if (o) return window.openProduct?.(o.dataset.azopen);
    const fav = e.target.closest('.az-card [data-fav]');
    if (fav) { e.stopPropagation(); window.toggleFav?.(fav.dataset.fav); return markFavs(); }
    const sh = e.target.closest('[data-azshare]');
    if (sh) {
      const url = `${location.origin}/#tienda/${encodeURIComponent(sh.dataset.azshare)}`;
      if (navigator.share) return navigator.share({ title: sh.dataset.azshare, url }).catch(() => {});
      return window.open(`https://wa.me/?text=${encodeURIComponent(url)}`, '_blank', 'noopener');
    }
    if (e.target.closest('[data-azaccount]')) { e.preventDefault(); return window.openAccount?.(); }
    if (e.target.closest('[data-azfavs]')) { e.preventDefault(); return window.openFavs?.(); }
    const cat = e.target.closest('[data-cat]');
    if (cat) setTimeout(() => [...document.querySelectorAll('[data-ctab]')].find(b => b.dataset.ctab === cat.dataset.cat)?.click(), 0);
  });

  // Pedidos y rastreo juntos: un mismo selector arriba de las dos pantallas
  const sw = on => `<nav class="az-switch" aria-label="Pedidos y rastreo"><a href="#compras"${on === 'compras' ? ' class="on"' : ''}>Mis pedidos</a><a href="#rastreo"${on === 'rastreo' ? ' class="on"' : ''}>Rastrear envío</a></nav>`;
  const env = $('#estadoEnvio'), trk = $('#rastreo');
  if (env && trk) { trk.after(env); trk.querySelector('#trackingResult').after(env); }
  $('#compras .wrap')?.insertAdjacentHTML('afterbegin', sw('compras'));
  $('#rastreo .wrap')?.insertAdjacentHTML('afterbegin', sw('rastreo'));

  // ---------- Cambio de pantalla ----------
  const TITLES = { tiendas: 'Tiendas', catalogo: 'Buscar', compras: 'Pedidos', perfil: 'Perfil', rastreo: 'Pedidos', resenas: 'Reseñas', tienda: ' ' };
  function onView() {
    const v = document.body.dataset.view || 'inicio';
    document.querySelectorAll('.az-home, .az-page, .az-store').forEach(el => el.classList.toggle('view-on', el.dataset.view === v));
    $('.az-title').textContent = TITLES[v] || '';
    document.body.classList.toggle('az-inner', v !== 'inicio');
    document.querySelectorAll('.az-tabs [data-v], .az-links [data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === v || (v === 'tienda' && a.dataset.v === 'tiendas') || (v === 'rastreo' && a.dataset.v === 'compras')));
    drawer.hidden = true;
    renderStore();
    if (v === 'perfil') renderProfile();
    if (location.hash === '#personaliza') { history.replaceState(null, '', '#inicio'); setTimeout(() => window.openWholesale?.(), 60); }
  }
  addEventListener('hashchange', onView);
  // los enlaces a Personalizar abren el formulario sin salir de la pantalla actual
  document.addEventListener('click', e => { if (e.target.closest('a[href="#personaliza"]')) { e.preventDefault(); drawer.hidden = true; window.openWholesale?.(); } });
  onView();
  renderProfile();
  if (data().products.length) renderAll();
})();
