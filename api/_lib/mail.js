const nodemailer = require('nodemailer');

module.exports = async function sendMail(to, subject, text) {
  const { GMAIL_USER, GMAIL_APP_PASSWORD } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) throw new Error('Falta configurar GMAIL_USER y GMAIL_APP_PASSWORD en Vercel');
  const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD } });
  await transport.sendMail({ from: { name: 'ASTOZ Stickers', address: GMAIL_USER }, to, subject, text });
};
