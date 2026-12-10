// Las credenciales viven solo en el servidor (variables de entorno de Vercel)
const BASE = process.env.SKYDROPX_BASE_URL || 'https://pro.skydropx.com';
let cache = { token: null, expires: 0 };

async function call(path, options = {}) {
  const res = await fetch(BASE + path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Skydropx ${res.status}: ${JSON.stringify(data).slice(0, 500)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function skydropx(path, options = {}) {
  if (!cache.token || Date.now() > cache.expires) {
    const data = await call('/api/v1/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: process.env.SKYDROPX_CLIENT_ID,
        client_secret: process.env.SKYDROPX_CLIENT_SECRET
      })
    });
    cache = { token: data.access_token, expires: Date.now() + (data.expires_in - 60) * 1000 };
  }
  return call(path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cache.token}` } });
}

module.exports = { skydropx };
