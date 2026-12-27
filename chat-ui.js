// Ventana de conversación que usan el panel de vendedor y el de administrador
export function mountChat(el, { load, send, mine, empty, draft = '' }) {
  el.innerHTML = '<div class="ch-list" aria-live="polite"><p class="ch-empty">Cargando mensajes…</p></div><p class="ch-note">Los mensajes se borran 30 minutos después de leídos.</p><p class="ch-err" role="alert"></p><form class="ch-form"><textarea rows="1" maxlength="1000" placeholder="Escribe tu mensaje…" aria-label="Mensaje"></textarea><button type="submit">Enviar</button></form>';
  const list = el.querySelector('.ch-list'), form = el.querySelector('form'), input = form.querySelector('textarea'), btn = form.querySelector('button'), error = el.querySelector('.ch-err');
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight + 2) + 'px'; };
  input.value = draft; input.oninput = grow; grow();
  let seen = '', alive = true;
  const when = ms => new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const draw = messages => {
    const key = messages.length + ':' + (messages.at(-1)?.at || 0);
    if (!alive || key === seen) return;
    seen = key;
    list.replaceChildren(...messages.map(m => {
      const div = document.createElement('div'), text = document.createElement('p'), time = document.createElement('small');
      div.className = 'ch-msg' + (m.from === mine ? ' me' : '');
      text.textContent = m.text; time.textContent = when(m.at);
      div.append(text, time); return div;
    }));
    if (!messages.length) { const p = document.createElement('p'); p.className = 'ch-empty'; p.textContent = empty; list.append(p); }
    list.scrollTop = list.scrollHeight;
  };
  const refresh = async () => {
    if (!alive || document.hidden || !el.offsetParent) return;
    try { draw((await load()).messages); error.textContent = ''; } catch (e) { error.textContent = e.message; }
  };
  const timer = setInterval(refresh, 7000);
  refresh();
  form.onsubmit = async e => {
    e.preventDefault();
    const text = input.value.trim(); if (!text) return;
    btn.disabled = true; error.textContent = '';
    try { draw((await send(text)).messages); input.value = ''; grow(); } catch (x) { error.textContent = x.message; }
    btn.disabled = false;
  };
  return () => { alive = false; clearInterval(timer); };
}
