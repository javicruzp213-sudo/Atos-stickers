// Activar notificaciones en la tienda y en el panel
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const post = body => {
  const { token, ...data } = body;
  return fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(data),
    keepalive: true
  });
};

export const tellAdmin = (event, orderId) => { post({ event, orderId }).catch(() => {}); };

async function subscription_() {
  const worker = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let subscription = await worker.pushManager.getSubscription();
  if (!subscription) {
    const { publicKey } = await (await fetch('/api/push')).json();
    const raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'));
    subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
  }
  return subscription;
}

async function register(extra) {
  const subscription = await subscription_();
  const res = await post({ ...extra, subscription: subscription.toJSON() });
  if (!res.ok) throw new Error('No se pudo guardar');
}

// Si ya dio permiso, agrega sus pedidos nuevos sin volver a preguntar
export function syncPush(extra) {
  if (supported && Notification.permission === 'granted') register(extra).catch(err => console.warn('Push:', err));
}

// Pide permiso y registra este celular (lo usa la barra del panel)
export async function activatePush(getExtra) {
  if (!supported) throw new Error('ios');
  if (await Notification.requestPermission() !== 'granted') throw new Error('sin permiso');
  await register(await getExtra());
}
export const pushGranted = () => supported && Notification.permission === 'granted';

export function pushButton(before, label, getExtra) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.style.cssText = 'display:block;width:100%;margin:0 0 14px;padding:13px;border:0;border-radius:12px;background:#7c3aed;color:#fff;font:inherit;font-weight:600;cursor:pointer';
  before.before(button);
  button.onclick = async () => {
    // En iPhone solo funciona si la página se agregó a la pantalla de inicio
    if (!supported) { button.textContent = 'En iPhone: Compartir → Agregar a inicio y ábrela desde ahí'; return; }
    button.disabled = true;
    try {
      if (await Notification.requestPermission() !== 'granted') throw new Error('sin permiso');
      await register(await getExtra());
      button.textContent = 'Avisos activados ✓';
    } catch (err) {
      console.warn('Push:', err);
      button.disabled = false;
      button.textContent = err.message === 'sin permiso' ? 'Permite las notificaciones en tu navegador y vuelve a tocar' : 'No se pudo activar. Toca para reintentar';
    }
  };
}

// Seguir o dejar de seguir una tienda. El permiso se pide en el mismo toque del botón.
export async function followStore(store, on, ask) {
  let device = '';
  try { device = localStorage.getItem('astoz_device') || crypto.randomUUID(); localStorage.setItem('astoz_device', device); } catch { return; }
  let subscription;
  try {
    if (supported && ask && on && Notification.permission === 'default') await Notification.requestPermission();
    if (supported && Notification.permission === 'granted') subscription = (await subscription_()).toJSON();
  } catch (err) { console.warn('Push:', err); }
  await post({ follow: { store, device, on, subscription } });
}
