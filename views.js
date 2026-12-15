// Cada botón abre su propia sección (una a la vez), sin deslizar por toda la página
(function () {
  const VIEWS = ['inicio', 'catalogo', 'personaliza', 'compras', 'rastreo', 'resenas', 'envios'];
  function show() {
    const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'inicio';
    document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('view-on', el.dataset.view.split(' ').includes(name)));
    document.querySelectorAll('#mainNav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + name));
    document.querySelectorAll('#tabbar [data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === name));
    window.closeMenu?.();
    scrollTo(0, 0);
    requestAnimationFrame(() => scrollTo(0, 0));
  }
  addEventListener('hashchange', show);
  show();
})();
