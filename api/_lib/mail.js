const nodemailer = require('nodemailer');

const SITE = 'https://atosstickers.vercel.app';
const STEPS = ['preparacion', 'enviado', 'reparto', 'entregado'];
const NAMES = ['Preparando', 'Guía lista', 'En reparto', 'Entregado'];

const escapeHtml = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = v => v.replace(/https?:\/\/[^\s<]+/g, url => `<a href="${url}" style="color:#6d28d9;word-break:break-all">${url}</a>`);

// Diseño del correo. Usa tablas y estilos en línea porque así lo entienden Gmail y Outlook.
function template(subject, text, stage) {
  const title = subject.split(' · ')[0];
  const body = text.split(/\n{2,}/).map(p => `<p style="margin:0 0 14px">${linkify(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`).join('');
  const at = STEPS.indexOf(stage);
  const progress = at < 0 ? '' : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr>${NAMES.map((name, i) =>
    `<td width="25%" align="center" style="padding:0 3px;font-size:11px;color:${i <= at ? '#5b21b6' : '#8a8f9c'};font-weight:${i === at ? 'bold' : 'normal'}"><div style="height:6px;border-radius:6px;background:${i <= at ? '#7c3aed' : '#e4e2ec'};margin-bottom:6px"></div>${name}</td>`).join('')}</tr></table>`;

  return `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f1eff7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1eff7"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden">
<tr><td align="center" style="background:#0b0d12;padding:22px;border-bottom:5px solid #7c3aed"><img src="${SITE}/logo-astoz.png" alt="ASTOZ" width="140" style="display:block;border:0;color:#ffffff;font-size:26px;font-weight:bold"></td></tr>
<tr><td style="padding:26px 24px;color:#22242c;font-size:15px;line-height:1.6">
<h1 style="margin:0 0 18px;font-size:22px;color:#14161c">${escapeHtml(title)}</h1>
${progress}${body}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto 0"><tr><td style="background:#7c3aed;border-radius:12px"><a href="${SITE}" style="display:block;padding:13px 28px;color:#ffffff;text-decoration:none;font-weight:bold">Ver la tienda</a></td></tr></table>
</td></tr>
<tr><td align="center" style="padding:16px;background:#faf9fd;color:#8a8f9c;font-size:12px">ASTOZ Stickers · ¿Dudas? Responde este correo.</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendMail(to, subject, text, stage) {
  const { GMAIL_USER, GMAIL_APP_PASSWORD } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) throw new Error('Falta configurar GMAIL_USER y GMAIL_APP_PASSWORD en Vercel');
  const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD } });
  await transport.sendMail({ from: { name: 'ASTOZ Stickers', address: GMAIL_USER }, to, subject, text, html: template(subject, text, stage) });
}

module.exports = sendMail;
module.exports.template = template;
