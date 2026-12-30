// Paquetes de stickers: un producto especial con la lista de stickers que incluye ({ id, color, qty })
import { money, esc } from './config.js';

// Cuántos paquetes se pueden armar con el stock de sus stickers (null = sin límite)
const clean = p => {
  if (!p.pack || Array.isArray(p.pack)) return p;
  const { pack, choose, ...rest } = p;
  return rest;
};
export function withPacks(list) {
  const by = new Map(list.map(p => [p.id, p]));
  // un paquete sin su lista de stickers (pack: true) se trata como producto normal: no debe tumbar el catálogo
  return list.map(x => clean(x)).map(pk => {
    if (!pk.pack) return pk;
    if (pk.choose) {
      const total = pk.pack.reduce((t, part) => t + partStock(part, by.get(part.id)), 0);
      return { ...pk, stock: total === Infinity ? null : Math.floor(total / pk.choose) };
    }
    let n = Infinity;
    for (const part of pk.pack) {
      const p = by.get(part.id);
      if (!p || !p.available || p.pending) { n = 0; break; }
      let s = typeof p.stock === 'number' ? p.stock : Infinity;
      if (part.color && p.colorStock) s = Math.min(s, Number(p.colorStock[part.color]) || 0);
      n = Math.min(n, Math.floor(s / part.qty));
    }
    return { ...pk, stock: n === Infinity ? null : n };
  });
}

// Portada automática: hasta 4 fotos de los stickers incluidos
async function collage(urls) {
  const imgs = (await Promise.all(urls.slice(0, 4).map(u => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = u; })))).filter(Boolean);
  if (!imgs.length) return '';
  const c = document.createElement('canvas'); c.width = c.height = 600;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 600);
  const cols = imgs.length > 1 ? 2 : 1, rows = imgs.length > 2 ? 2 : 1, w = 600 / cols, h = 600 / rows;
  imgs.forEach((img, i) => { const k = Math.min((w - 24) / img.width, (h - 24) / img.height), x = i % cols, y = Math.floor(i / cols); g.drawImage(img, x * w + (w - img.width * k) / 2, y * h + (h - img.height * k) / 2, img.width * k, img.height * k); });
  return c.toDataURL('image/jpeg', .72);
}
const shrink = file => new Promise((ok, no) => {
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => { const k = Math.min(1, 720 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', .72)); };
  img.onerror = () => no(new Error('No se pudo leer la foto')); img.src = url;
});

const CSS = `#packDlg{width:min(460px,94vw);max-height:92vh;padding:0;border:1px solid #3a3b42;border-radius:20px;background:#1b1c20;color:#fff;font-family:inherit}#packDlg::backdrop{background:#000a}
#packDlg form{display:block;margin:0;padding:18px}#packDlg h2{margin:0 0 4px;font-size:20px;color:#fff}#packDlg p{margin:0 0 12px;color:#a9abb4;font-size:13.5px}
#packDlg label{display:block;margin:12px 0 6px;color:#c9cbd3;font-size:13.5px}
#packDlg input:not([type=checkbox]),#packDlg select{width:100%;min-height:44px;margin:0;padding:8px 12px;border:1px solid #3a3b42;border-radius:12px;background:#101115;color:#fff;font-size:16px}
#packDlg .pk-list{max-height:34vh;overflow:auto;border:1px solid #3a3b42;border-radius:14px}
#packDlg .pk-row{display:flex;gap:10px;align-items:center;padding:8px 10px;border-bottom:1px solid #2b2c33}#packDlg .pk-row img{width:44px;height:44px;object-fit:contain;background:#fff;border-radius:8px;flex:none}
#packDlg .pk-row span{flex:1;min-width:0;font-size:14px}#packDlg .pk-row select{width:96px;min-height:36px;font-size:14px}#packDlg .pk-row input{width:64px;text-align:center}
#packDlg .pk-sum{margin:12px 0;font-weight:700;color:#fff}#packDlg .pk-ck{display:flex;gap:10px;align-items:center}
#packDlg button{width:100%;min-height:48px;margin-top:10px;border:1px solid #3a3b42;border-radius:99px;background:none;color:#fff;font-size:16px;font-weight:700;cursor:pointer}#packDlg .pk-row b{min-width:22px;text-align:center}#packDlg button.pk-n{width:40px;min-height:40px;margin:0;flex:none;font-size:20px}#packDlg button.pk-ok{border:0;background:#b6f400;color:#101012}#packDlg button:disabled{opacity:.5}`;

// Armador de paquetes, igual para el vendedor y el administrador. save(datos) guarda; si falla, lanza el error.
export function openPack({ stickers, pack, save }) {
  if (!stickers.length) return alert('Primero agrega stickers (aprobados) para armar un paquete.');
  if (!document.getElementById('packCss')) document.head.insertAdjacentHTML('beforeend', `<style id="packCss">${CSS}</style>`);
  document.getElementById('packDlg')?.remove();
  const has = id => pack?.pack?.find(x => x.id === id);
  document.body.insertAdjacentHTML('beforeend', `<dialog id="packDlg"><form>
    <h2>${pack ? 'Editar paquete' : 'Armar paquete'}</h2><p>Ponle nombre y precio, y decide quién escoge los stickers.</p>
    <label for="pkName">Nombre del paquete</label><input id="pkName" required maxlength="80" placeholder="Ej. Paquete Anime" value="${esc(pack?.name || '')}">
    <label for="pkPrice">Precio del paquete (MXN)</label><input id="pkPrice" type="number" inputmode="decimal" min="1" step="0.01" required value="${Number(pack?.price) || 100}">
    <label for="pkMode">¿Quién escoge los stickers?</label><select id="pkMode"><option value="">Yo armo el paquete</option><option value="1"${pack?.choose ? ' selected' : ''}>El cliente los elige</option></select>
    <div id="pkChooseBox"><label for="pkChoose">¿Cuántos elige el cliente?</label><input id="pkChoose" type="number" inputmode="numeric" min="2" max="50" value="${Number(pack?.choose) || 5}"></div>
    <label id="pkLbl"></label>
    <div class="pk-list">${stickers.map(s => `<div class="pk-row" data-id="${esc(s.id)}">${String(s.image).startsWith('data:image/') ? `<img src="${esc(s.image)}" alt="">` : ''}<span>${esc(s.name)}<br><small>${money(s.price)}</small></span>
      ${s.colors?.length ? `<select aria-label="Color de ${esc(s.name)}">${s.colors.map(c => `<option${has(s.id)?.color === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
      <input type="number" inputmode="numeric" min="0" max="50" placeholder="0" aria-label="Cantidad de ${esc(s.name)}" value="${has(s.id)?.qty || ''}"><input type="checkbox" aria-label="Participa ${esc(s.name)}" ${!pack || has(s.id) ? 'checked' : ''}></div>`).join('')}</div>
    <div class="pk-sum" id="pkSum"></div>
    <label for="pkFile">Foto (opcional: si no subes, se arma sola con tus stickers)</label><input id="pkFile" type="file" accept="image/*">
    <label class="pk-ck"><input type="checkbox" id="pkOn" ${pack?.available === false ? '' : 'checked'}> Mostrar en la tienda</label>
    <button type="submit" class="pk-ok">Guardar paquete</button><button type="button" id="pkNo">Cancelar</button>
  </form></dialog>`);
  const dlg = document.getElementById('packDlg'), q = s => dlg.querySelector(s);
  const choosing = () => !!q('#pkMode').value;
  const parts = () => [...dlg.querySelectorAll('.pk-row')].map(r => ({ id: r.dataset.id, color: r.querySelector('select')?.value || '', qty: Math.min(50, Math.max(0, Math.floor(Number(r.querySelector('input[type=number]').value) || 0))) })).map(x => choosing() ? { ...x, qty: dlg.querySelector(`.pk-row[data-id="${x.id}"] input[type=checkbox]`).checked ? 1 : 0 } : x).filter(x => x.qty);
  const sum = () => {
    const free = choosing();
    q('#pkChooseBox').hidden = !free;
    q('#pkLbl').textContent = free ? 'Marca los stickers entre los que puede elegir' : 'Stickers que incluye (escribe la cantidad)';
    dlg.querySelectorAll('.pk-row input').forEach(i => { i.style.display = (i.type === 'checkbox') === free ? '' : 'none'; });
    if (free) return void (q('#pkSum').textContent = `Participan ${parts().length} stickers. El cliente elige ${Number(q('#pkChoose').value) || 0} por ${money(Number(q('#pkPrice').value) || 0)}.`);
    const list = parts(), n = list.reduce((t, x) => t + x.qty, 0), loose = list.reduce((t, x) => t + x.qty * Number(stickers.find(s => s.id === x.id).price), 0), price = Number(q('#pkPrice').value) || 0;
    q('#pkSum').textContent = n ? `${n} stickers · sueltos ${money(loose)}${price && loose > price ? ` · el cliente ahorra ${money(loose - price)}` : ''}` : 'Todavía no eliges stickers.';
  };
  dlg.oninput = sum; sum();
  q('#pkNo').onclick = () => { dlg.close(); dlg.remove(); };
  q('form').onsubmit = async e => {
    e.preventDefault();
    const list = parts(), choose = choosing() ? Math.floor(Number(q('#pkChoose').value) || 0) : 0, pieces = choose || list.reduce((t, x) => t + x.qty, 0), btn = q('.pk-ok');
    if (choose && (choose < 2 || choose > 50 || list.length < 2)) return alert('Elige entre 2 y 50 piezas, y marca al menos 2 stickers.');
    if (pieces < 2) return alert('El paquete necesita al menos 2 stickers.');
    btn.disabled = true; btn.textContent = 'Guardando…';
    try {
      const own = q('#pkFile').files[0];
      // la portada automática se vuelve a armar si cambian los stickers
      const image = own ? await shrink(own) : await collage(list.map(x => stickers.find(s => s.id === x.id).image)) || pack?.image || '';
      const same = pack && JSON.stringify(list.map(x => [x.id, x.qty])) === JSON.stringify(pack.pack.map(x => [x.id, x.qty]));
      await save({ id: pack?.id, name: q('#pkName').value.trim(), price: Number(q('#pkPrice').value), parts: list, choose, pieces, image: !own && same ? pack.image : image, available: q('#pkOn').checked,
        details: `${choose ? `Elige ${choose} stickers entre: ` : `Incluye ${pieces} stickers: `}${list.map(x => `${choose ? '' : x.qty + '× '}${stickers.find(s => s.id === x.id).name}${x.color ? ' ' + x.color : ''}`).join(', ')}`.slice(0, 500) });
      dlg.close(); dlg.remove();
    } catch (err) { alert(err.message); btn.disabled = false; btn.textContent = 'Guardar paquete'; }
  };
  dlg.showModal();
}

// ---- "Arma tu paquete": el cliente escoge. La elección viaja como texto "@id*cantidad,…" (en el lugar del color) ----
export const readPick = key => String(key || '').startsWith('@') ? key.slice(1).split(',').map(x => { const [id, q] = x.split('*'); return { id, qty: Number(q) }; }) : [];
// Piezas de la elección con su color, o null si ya no es válida
export function pickedParts(pack, key) {
  const list = readPick(key).map(x => ({ ...x, part: pack.pack.find(p => p.id === x.id) }));
  if (!list.length || list.some(x => !x.part || !(x.qty >= 1)) || list.reduce((n, x) => n + x.qty, 0) !== pack.choose) return null;
  return list.map(x => ({ id: x.id, color: x.part.color || '', qty: x.qty }));
}
const partStock = (part, p) => {
  if (!p || !p.available || p.pending) return 0;
  const s = typeof p.stock === 'number' ? p.stock : Infinity;
  return part.color && p.colorStock ? Math.min(s, Number(p.colorStock[part.color]) || 0) : s;
};
export const pickStock = (pack, key, products) => Math.min(...(pickedParts(pack, key) || [{ qty: 1 }]).map(x => Math.floor(partStock(x, products.find(p => p.id === x.id)) / x.qty)));

export function choosePack({ pack, products, done }) {
  if (!document.getElementById('packCss')) document.head.insertAdjacentHTML('beforeend', `<style id="packCss">${CSS}</style>`);
  document.getElementById('packDlg')?.remove();
  const rows = pack.pack.map(part => ({ part, p: products.find(p => p.id === part.id) })).filter(x => partStock(x.part, x.p) > 0), have = {};
  document.body.insertAdjacentHTML('beforeend', `<dialog id="packDlg"><form>
    <h2>${esc(pack.name)}</h2><p>Elige ${Number(pack.choose)} stickers por ${money(pack.price)}. Puedes repetir.</p>
    <div class="pk-list">${rows.map(({ part, p }) => `<div class="pk-row" data-id="${esc(p.id)}">${String(p.image).startsWith('data:image/') ? `<img src="${esc(p.image)}" alt="">` : ''}<span>${esc(p.name)}${part.color ? `<br><small>${esc(part.color)}</small>` : ''}</span>
      <button type="button" class="pk-n" data-d="-1" aria-label="Quitar ${esc(p.name)}">−</button><b>0</b><button type="button" class="pk-n" data-d="1" aria-label="Agregar ${esc(p.name)}">+</button></div>`).join('')}</div>
    <div class="pk-sum" id="pkSum" role="status"></div>
    <button type="submit" class="pk-ok">Agregar al carrito</button><button type="button" id="pkNo">Cancelar</button>
  </form></dialog>`);
  const dlg = document.getElementById('packDlg'), q = s => dlg.querySelector(s);
  const total = () => Object.values(have).reduce((n, v) => n + v, 0);
  const draw = () => {
    const n = total();
    q('#pkSum').textContent = `Llevas ${n} de ${pack.choose}`;
    q('.pk-ok').disabled = n !== pack.choose;
    rows.forEach(({ part, p }) => { const r = q(`.pk-row[data-id="${p.id}"]`), v = have[p.id] || 0; r.querySelector('b').textContent = v; r.querySelector('[data-d="-1"]').disabled = !v; r.querySelector('[data-d="1"]').disabled = n >= pack.choose || v >= partStock(part, p); });
  };
  dlg.onclick = e => { const b = e.target.closest('[data-d]'); if (!b) return; const id = b.closest('.pk-row').dataset.id; have[id] = (have[id] || 0) + Number(b.dataset.d); draw(); };
  q('#pkNo').onclick = () => { dlg.close(); dlg.remove(); };
  q('form').onsubmit = e => {
    e.preventDefault();
    if (total() !== pack.choose) return;
    const key = '@' + Object.entries(have).filter(([, n]) => n > 0).map(([id, n]) => `${id}*${n}`).sort().join(',');
    dlg.close(); dlg.remove();
    done(key);
  };
  draw(); dlg.showModal();
}
