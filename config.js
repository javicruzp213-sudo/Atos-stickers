// 1) Configuración web de Firebase (proyecto atos-sticker)
export const firebaseConfig = {
  apiKey: 'AIzaSyDUFPTrdgXHOEygJ1AW8QNFdttZXu75usU',
  authDomain: 'atos-sticker.firebaseapp.com',
  projectId: 'atos-sticker',
  storageBucket: 'atos-sticker.firebasestorage.app',
  messagingSenderId: '897468077883',
  appId: '1:897468077883:web:a181602e605286422d491e'
};

// 2) Valores iniciales. El dueño puede cambiarlos desde el panel.
export const defaults = {
  beneficiary: 'Javier Cruz Pablo',
  bank: 'STP',
  clabe: '646197405601552515',
  depositPercent: 50,
  wholesaleMin: 10,
  freeShippingMin: 799
};

export const WHATSAPP = '529841343905';
export const money = n => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
