/* ASTOZ · capa visual 3: arrastrar stickers de la portada y animar el carrito. No toca datos ni compras. */
(function () {
  // --- Arrastrar stickers ---
  var z = 5;
  function drag(el) {
    var art = el.parentElement, sx, sy, ox, oy, lastX, rot, base;
    function down(e) {
      if (e.button != null && e.button !== 0) return;
      var a = art.getBoundingClientRect(), r = el.getBoundingClientRect();
      ox = r.left - a.left; oy = r.top - a.top;
      el.style.left = ox + 'px'; el.style.top = oy + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto';
      sx = e.clientX; sy = e.clientY; lastX = e.clientX;
      base = parseFloat(getComputedStyle(el).getPropertyValue('--r')) || 0; rot = base;
      el.style.zIndex = ++z; el.classList.add('drag');
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      e.preventDefault();
    }
    function move(e) {
      var a = art.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
      var x = Math.max(-w * .35, Math.min(a.width - w * .65, ox + e.clientX - sx));
      var y = Math.max(-h * .35, Math.min(a.height - h * .65, oy + e.clientY - sy));
      el.style.left = x + 'px'; el.style.top = y + 'px';
      // se inclina hacia donde lo jalas
      rot = base + Math.max(-14, Math.min(14, (e.clientX - lastX) * 1.2 + (rot - base) * .8)); lastX = e.clientX;
      el.style.setProperty('--r', rot + 'deg');
    }
    function up() {
      el.classList.remove('drag'); el.style.setProperty('--r', base + 'deg');
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    }
    el.addEventListener('pointerdown', down);
  }
  function init() {
    document.querySelectorAll('.hx-s').forEach(drag);
    // --- Carrito: el contador se "pega" al sumar ---
    var c = document.getElementById('cartCount'); if (!c || !window.MutationObserver) return;
    var last = parseInt(c.textContent, 10) || 0;
    new MutationObserver(function () {
      var n = parseInt(c.textContent, 10) || 0;
      if (n > last) {
        [c, document.getElementById('cartCount2')].forEach(function (b) { if (!b) return; b.classList.remove('slap'); void b.offsetWidth; b.classList.add('slap'); });
        var ic = c.closest('button, a'); if (ic) { ic.classList.remove('cart-wig'); void ic.offsetWidth; ic.classList.add('cart-wig'); }
      }
      last = n;
    }).observe(c, { childList: true, characterData: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
