// ASTOZ · tema de Navidad: del 1 de diciembre al 6 de enero. Fuera de esas fechas no hace nada.
(function () {
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  const on = m === 11 || (m === 0 && day <= 6);
  const force = /[?&]navidad=(1|0)/.exec(location.search);
  if (force ? force[1] === '0' : !on) return;
  document.body.classList.add('navidad');
  const $ = s => document.querySelector(s);

  // Foquitos
  const hd = $('header');
  if (hd) {
    const box = document.createElement('div'); box.className = 'nv-lights'; box.setAttribute('aria-hidden', 'true');
    const cols = ['#ff4d5e', '#ffc83d', '#3ddc84', '#ffffff', '#b57bff'];
    const fill = () => { const n = Math.ceil(innerWidth / 56) + 1; box.innerHTML = Array.from({ length: n }, (_, i) => `<i style="left:${i * 56 + 23}px;--c:${cols[i % 5]};animation-delay:${(i % 5) * -.5}s"></i>`).join(''); };
    fill(); hd.appendChild(box); addEventListener('resize', fill);
  }

  // Portada
  const hx = $('.hx');
  if (hx) {
    const chip = document.createElement('span'); chip.className = 'hx-chip nv-chip'; chip.textContent = '🎄 Edición navideña';
    $('.hx-text')?.prepend(chip);
    const h1 = $('.hx h1'); if (h1) h1.innerHTML = 'Regala stickers que <em>hacen destacar</em>';
    const p = $('.hx p'); if (p) p.textContent = 'Un detalle para todos en esta Navidad. Sueltos, por mayoreo o personalizados con tu diseño.';
    const a = $('.hx-s.a'); if (a) a.insertAdjacentHTML('beforeend', '<svg class="nv-hat" viewBox="0 0 60 52" aria-hidden="true"><path d="M6 42C10 14 26 4 44 8c-6 8-6 18-2 34z" fill="#d62839" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><rect x="2" y="38" width="50" height="12" rx="6" fill="#fff"/><circle cx="46" cy="9" r="6.5" fill="#fff"/></svg>');
    const b = $('.hx-s.e') || $('.hx-s.b'); if (b) {
      b.className = 'hx-s nv-tree'; b.removeAttribute('style');
      b.innerHTML = '<svg viewBox="0 0 120 140" aria-hidden="true"><g stroke="#fff" stroke-width="7" stroke-linejoin="round" stroke-linecap="round" fill="#fff"><path d="M60 8l16 26H44z"/><path d="M60 22l26 36H34z"/><path d="M60 44l34 44H26z"/><path d="M60 70l42 48H18z"/><rect x="50" y="112" width="20" height="20" rx="3"/></g><path d="M60 8l16 26H44z" fill="#1f8a4c"/><path d="M60 22l26 36H34z" fill="#27a85e"/><path d="M60 44l34 44H26z" fill="#1f8a4c"/><path d="M60 70l42 48H18z" fill="#27a85e"/><rect x="50" y="112" width="20" height="20" rx="3" fill="#8a4b22"/><circle cx="52" cy="46" r="4.5" fill="#d62839"/><circle cx="68" cy="66" r="4.5" fill="#ffc83d"/><circle cx="46" cy="86" r="4.5" fill="#ffc83d"/><circle cx="74" cy="100" r="4.5" fill="#d62839"/><circle cx="58" cy="108" r="4" fill="#b57bff"/><path d="M60 -2l3 7 7.5.6-5.7 5 1.8 7.4-6.6-4-6.6 4 1.8-7.4-5.7-5 7.5-.6z" transform="translate(0 1)" fill="#ffc83d" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>';
    }
    const c = $('.hx-s.c'); if (c) c.innerHTML = 'FELICES <em>FIESTAS</em>';
  }

  // Pie
  const ft = $('footer .footer-top'); if (ft) ft.insertAdjacentHTML('afterend', '<p class="nv-foot">🎄 Felices fiestas de parte de todo el equipo de ASTOZ</p>');

  // Nieve
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let snowOn = true; try { snowOn = localStorage.getItem('astoz_nieve') !== '0'; } catch {}
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'nv-toggle'; btn.textContent = '❄️'; btn.setAttribute('aria-label', 'Nieve');
  btn.setAttribute('aria-pressed', String(snowOn && !reduce)); document.body.appendChild(btn);
  const cv = document.createElement('canvas'); cv.className = 'nv-snow'; cv.setAttribute('aria-hidden', 'true'); document.body.appendChild(cv);
  const ctx = cv.getContext('2d'); if (!ctx) return;
  let W = 0, H = 0, flakes = [], raf = 0;
  const size = () => { const r = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * r; cv.height = H * r; ctx.setTransform(r, 0, 0, r, 0, 0); };
  const make = () => ({ x: Math.random() * W, y: Math.random() * H, r: 1.6 + Math.random() * 2.6, v: .35 + Math.random() * .9, s: Math.random() * 6.28, w: .4 + Math.random() * .8 });
  const init = () => { size(); flakes = Array.from({ length: W < 600 ? 34 : 70 }, make); };
  const hidden = () => $('#modal')?.classList.contains('open') || $('.zoom-bg.on');
  const frame = () => {
    ctx.clearRect(0, 0, W, H);
    if (!hidden()) {
      ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.strokeStyle = 'rgba(110,80,190,.32)'; ctx.lineWidth = .7;
      for (const f of flakes) {
        f.y += f.v; f.s += .012; f.x += Math.sin(f.s) * f.w;
        if (f.y > H + 6) { f.y = -6; f.x = Math.random() * W; }
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill(); ctx.stroke();
      }
    }
    raf = requestAnimationFrame(frame);
  };
  const run = () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, W, H); if (snowOn && !reduce && !document.hidden) raf = requestAnimationFrame(frame); };
  btn.addEventListener('click', () => { snowOn = !snowOn; btn.setAttribute('aria-pressed', String(snowOn && !reduce)); try { localStorage.setItem('astoz_nieve', snowOn ? '1' : '0'); } catch {} run(); });
  document.addEventListener('visibilitychange', run);
  addEventListener('resize', () => { init(); });
  init(); run();
})();
