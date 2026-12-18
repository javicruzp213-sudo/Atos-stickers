// Pago en efectivo: el cliente recoge y paga en el local
export const PICKUP = { lat: 20.677945, lng: -87.127097 };
export const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${PICKUP.lat},${PICKUP.lng}`;
export const pickupCard = () => `<div class="pk">
  <iframe title="Mapa del local ASTOZ" src="https://maps.google.com/maps?q=${PICKUP.lat},${PICKUP.lng}&z=17&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
  <div class="pk-t"><strong>📍 Local ASTOZ</strong><span>Aquí recoges tu pedido y pagas en efectivo.</span>
  <a class="pk-go" href="${mapsUrl}" target="_blank" rel="noopener">Cómo llegar</a></div></div>`;
