// Pago en efectivo: el cliente recoge y paga en el local (de ASTOZ o de la tienda del vendedor)
import { esc } from './config.js';
export const PICKUP = { s: 'ASTOZ', a: '', h: '', lat: 20.677945, lng: -87.127097 };
export const LOCS = {}; // local de cada tienda: lo publica settings/vendorPlans (campo loc)
export const locFor = id => (id && LOCS[id]) || PICKUP;
export const mapsUrl = l => `https://www.google.com/maps/search/?api=1&query=${Number(l.lat)},${Number(l.lng)}`;
export const pickupCard = (l = PICKUP) => `<div class="pk">
  <iframe title="Mapa del local ${esc(l.s || 'ASTOZ')}" src="https://maps.google.com/maps?q=${Number(l.lat)},${Number(l.lng)}&z=17&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
  <div class="pk-t"><strong>📍 Local ${esc(l.s || 'ASTOZ')}</strong>${l.a ? `<span>${esc(l.a)}</span>` : ''}${l.h ? `<span>Horario: ${esc(l.h)}</span>` : ''}<span>Aquí recoges tu pedido y pagas en efectivo.</span>
  <a class="pk-go" href="${mapsUrl(l)}" target="_blank" rel="noopener">Cómo llegar</a></div></div>`;
