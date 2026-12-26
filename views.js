// Cada botón abre su propia sección (una a la vez), sin deslizar por toda la página
(function () {
  const VIEWS = ['inicio', 'catalogo', 'personaliza', 'compras', 'rastreo', 'resenas', 'envios', 'tiendas', 'perfil'];
  function show() {
    const h = location.hash.slice(1), store = h.startsWith('tienda/') ? decodeURIComponent(h.slice(7)) : null;
    const name = store ? 'tienda' : VIEWS.includes(h) ? h : 'inicio';
    if (name === 'catalogo') { if (window.openStore) window.openStore(store || ''); else window.__store = store || ''; }
    document.body.dataset.view = name;
    document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('view-on', el.dataset.view.split(' ').includes(name)));
    document.querySelectorAll('#mainNav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + name));
    document.querySelectorAll('#tabbar [data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === name));
    window.closeMenu?.();
    scrollTo(0, 0);
    requestAnimationFrame(() => scrollTo(0, 0));
    // el navegador a veces salta a la sección ya mostrada (por su id) un instante después: volvemos arriba
    if (!['inicio', 'catalogo'].includes(name)) [60, 220].forEach(t => setTimeout(() => { if (location.hash.slice(1) === name && scrollY < 400) scrollTo(0, 0); }, t));
  }
  addEventListener('hashchange', show);
  show();
})();
