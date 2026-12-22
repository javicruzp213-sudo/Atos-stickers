// Control de pagos: usuarios que deben, sus comprobantes y el estado de cada pago.
// Solo administradores. Los datos viven en colecciones que el navegador nunca lee (solo este servidor).
// Las fotos de comprobantes se cifran con VENDOR_KEY cuando existe (AES-256-GCM).
const { db, FieldValue, isAdmin } = require('./admin');

const fail = (code, message) => Object.assign(new Error(message), { code });
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const STATUS = ['pendiente', 'verificado', 'rechazado'];
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const money = v => { const n = Math.round(Number(String(v ?? '').replace(/[^0-9.]/g, '')) * 100) / 100; return Number.isFinite(n) ? n : 0; };
const dateOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const isImg = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const ms = t => (t?.toMillis ? t.toMillis() : t?._seconds ? t._seconds * 1000 : 0);

const seal = img => {
  try {
    const v = require('./vendors'); const key = v.keyBuf && v.keyBuf();
    return key ? { img: v.encrypt(img, key), enc: true } : { img, enc: false };
  } catch { return { img, enc: false }; }
};
const unseal = d => {
  if (!d.enc) return d.img;
  const v = require('./vendors'); const key = v.keyBuf();
  if (!key) throw fail(503, 'Falta VENDOR_KEY para abrir esta foto.');
  return v.decrypt(d.img, key);
};

const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mxn = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const fdate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); const M = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']; return m ? `${+m[3]} de ${M[+m[2] - 1]} de ${m[1]}` : s; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Recibo por correo: diseño propio y neutro (no lleva la marca de la tienda)
async function sendReceipt(debtor, pay, paid) {
  const { GMAIL_USER, GMAIL_APP_PASSWORD } = process.env;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) throw new Error('Falta configurar GMAIL_USER y GMAIL_APP_PASSWORD en Vercel');
  const left = Math.max(0, debtor.owed - paid), done = debtor.owed > 0 && paid >= debtor.owed;
  const rows = [['Monto recibido', mxn(pay.amount)], ['Fecha del pago', fdate(pay.date)], pay.concept && ['Concepto', pay.concept], pay.bank && ['Banco', pay.bank], pay.reference && ['Referencia', pay.reference]].filter(Boolean);
  const resume = debtor.owed > 0 ? (done ? '¡Tu cuenta quedó liquidada! Gracias.' : `Llevas pagado ${mxn(paid)} de ${mxn(debtor.owed)}. Te faltan ${mxn(left)}.`) : `Llevas pagado ${mxn(paid)} en total.`;
  const subject = `Recibimos tu pago de ${mxn(pay.amount)}`;
  const text = `Hola ${debtor.name},\n\nRegistramos tu pago.\n\n${rows.map(r => `${r[0]}: ${r[1]}`).join('\n')}\n\n${resume}\n\nSi algún dato no es correcto, responde este correo.\n\nPAY CONTROL S.A. DE C.V.`;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#eef3f4;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border-radius:16px;overflow:hidden"><tr><td style="background:#0f2a3f;color:#fff;padding:20px 24px;font-size:13px;letter-spacing:.5px">PAY CONTROL S.A. DE C.V.<br><span style="font-size:18px;letter-spacing:0;font-weight:bold">Recibo de pago</span></td></tr>
<tr><td style="padding:24px;color:#22303a;font-size:15px;line-height:1.55"><p style="margin:0 0 6px">Hola ${esc(debtor.name)},</p><p style="margin:0 0 16px">Registramos tu pago. ¡Gracias!</p>
<div style="font-size:32px;font-weight:bold;color:#0e8a82;margin:0 0 14px">${mxn(pay.amount)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e3eaec">${rows.slice(1).map(r => `<tr><td style="padding:9px 0;border-bottom:1px solid #e3eaec;color:#64748b;font-size:13px">${esc(r[0])}</td><td align="right" style="padding:9px 0;border-bottom:1px solid #e3eaec;font-size:14px">${esc(r[1])}</td></tr>`).join('')}</table>
<p style="margin:18px 0 0;padding:12px 14px;border-radius:12px;background:${done ? '#e3f5e9' : '#eef6f6'};color:${done ? '#166534' : '#0a5f59'};font-weight:bold">${esc(resume)}</p>
<p style="margin:18px 0 0;font-size:12.5px;color:#64748b">Si algún dato no es correcto, responde este correo.</p></td></tr><tr><td align="center" style="padding:14px;background:#f4f8f8;color:#8a97a3;font-size:12px">PAY CONTROL S.A. DE C.V.</td></tr></table></td></tr></table></body></html>`;
  const transport = require('nodemailer').createTransport({ service: 'gmail', auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD } });
  await transport.sendMail({ from: { name: process.env.PAGOS_REMITENTE || 'PAY CONTROL S.A. DE C.V.', address: GMAIL_USER }, replyTo: GMAIL_USER, to: debtor.email, subject, text, html });
}
// Avisa al usuario de un pago verificado (una sola vez, salvo "Reenviar")
async function notify(payId, { force } = {}) {
  const d = db(), pref = d.collection('pagosRegistros').doc(payId), ps = await pref.get();
  if (!ps.exists) return 'none';
  const pay = ps.data();
  if (pay.status !== 'verificado' || (pay.notified && !force)) return 'none';
  const us = await d.collection('pagosUsuarios').doc(pay.debtorId).get();
  const debtor = us.exists ? us.data() : null;
  if (!debtor || !EMAIL.test(debtor.email || '')) return 'noemail';
  const all = await d.collection('pagosRegistros').where('debtorId', '==', pay.debtorId).get();
  const paid = all.docs.filter(x => x.data().status === 'verificado').reduce((n, x) => n + x.data().amount, 0);
  try { await sendReceipt(debtor, pay, paid); } catch (err) { console.warn('Recibo:', err.message); return 'error'; }
  await pref.update({ notified: true, notifiedAt: FieldValue.serverTimestamp() });
  return 'sent';
}

const debtorOut = d => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt), updatedAt: ms(d.data().updatedAt) });
const payOut = d => { const x = d.data(); return { id: d.id, debtorId: x.debtorId, amount: x.amount, date: x.date, bank: x.bank || '', reference: x.reference || '', concept: x.concept || '', status: x.status, hasPhoto: !!x.hasPhoto, ai: !!x.ai, notified: !!x.notified, createdAt: ms(x.createdAt) }; };

async function list() {
  const d = db();
  const [u, p] = await Promise.all([d.collection('pagosUsuarios').get(), d.collection('pagosRegistros').get()]);
  return { debtors: u.docs.map(debtorOut), payments: p.docs.map(payOut) };
}

async function debtorSave(b) {
  const name = txt(b.name, 80);
  if (name.length < 2) throw fail(400, 'Escribe el nombre del usuario.');
  const owed = money(b.owed);
  if (owed < 0 || owed > 1e9) throw fail(400, 'El monto que debe no es válido.');
  const email = txt(b.email, 100).toLowerCase();
  if (email && !EMAIL.test(email)) throw fail(400, 'El correo no parece válido.');
  const data = { name, phone: txt(b.phone, 20), email, concept: txt(b.concept, 120), note: txt(b.note, 300), owed, closed: !!b.closed, updatedAt: FieldValue.serverTimestamp() };
  const col = db().collection('pagosUsuarios');
  if (b.id) {
    const ref = col.doc(String(b.id)); if (!(await ref.get()).exists) throw fail(404, 'Usuario no encontrado.');
    await ref.update(data); return { id: ref.id };
  }
  const ref = col.doc(); await ref.set({ ...data, createdAt: FieldValue.serverTimestamp() }); return { id: ref.id };
}

async function debtorDelete(b) {
  const d = db(), id = String(b.id || '');
  if (!id) throw fail(400, 'Falta el usuario.');
  const pays = await d.collection('pagosRegistros').where('debtorId', '==', id).get();
  const batch = d.batch();
  pays.docs.forEach(x => { batch.delete(x.ref); batch.delete(d.collection('pagosFotos').doc(x.id)); });
  batch.delete(d.collection('pagosUsuarios').doc(id));
  await batch.commit();
  return { ok: true, removed: pays.size };
}

// La IA solo lee el comprobante y propone los datos; tú los confirmas antes de guardar.
async function read(b) {
  if (!isImg(b.image) || b.image.length > 1500000) throw fail(400, 'La imagen no es válida o es muy pesada.');
  if (!process.env.GEMINI_API_KEY) throw fail(503, 'Falta GEMINI_API_KEY en Vercel: llena los datos a mano.');
  const [head, data] = b.image.split(',');
  const mime = head.match(/data:(image\/[a-z]+)/)[1];
  const prompt = 'Lee este comprobante de pago o transferencia bancaria de México (SPEI, depósito, ticket de banco o captura de app). Devuelve SOLO un JSON con estas claves: ' +
    '"isReceipt" (true si de verdad es un comprobante de pago), "amount" (número en pesos, sin signo ni comas), "date" (fecha de la operación en formato YYYY-MM-DD), ' +
    '"bank" (banco que emite el comprobante), "reference" (clave de rastreo, número de referencia, autorización o folio), "concept" (concepto o motivo), ' +
    '"payer" (quien paga) y "payee" (quien recibe). Si un dato no se ve claro usa null. No inventes datos.';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: mime, data } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 600, responseMimeType: 'application/json', ...(/gemini-2\.5/.test(MODEL) && { thinkingConfig: { thinkingBudget: 0 } }) }
    })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { console.error('Pagos IA:', out?.error?.message || res.status); throw fail(502, 'La IA no pudo leer la foto. Llena los datos a mano.'); }
  const raw = out?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';
  let j = {}; try { j = JSON.parse(raw.replace(/^```json|```$/g, '').trim()); } catch { throw fail(502, 'No pude leer los datos de esa foto. Llénalos a mano.'); }
  const date = dateOk(String(j.date || '')) ? String(j.date) : '';
  return { isReceipt: j.isReceipt !== false, amount: money(j.amount) || '', date, bank: txt(j.bank, 60), reference: txt(j.reference, 60), concept: txt(j.concept, 120), payer: txt(j.payer, 80), payee: txt(j.payee, 80) };
}

async function paySave(b) {
  const d = db(), debtorId = String(b.debtorId || '');
  if (!debtorId || !(await d.collection('pagosUsuarios').doc(debtorId).get()).exists) throw fail(400, 'Elige el usuario que pagó.');
  const amount = money(b.amount);
  if (!(amount > 0) || amount > 1e9) throw fail(400, 'Escribe un monto mayor a cero.');
  const date = String(b.date || '');
  if (!dateOk(date)) throw fail(400, 'La fecha no es válida.');
  const status = STATUS.includes(b.status) ? b.status : 'verificado';
  const reference = txt(b.reference, 60);
  const col = d.collection('pagosRegistros');
  // Aviso de pago repetido: misma referencia y mismo monto
  if (reference && !b.force) {
    const same = await col.where('reference', '==', reference).get();
    const dup = same.docs.find(x => x.id !== b.id && Math.abs(x.data().amount - amount) < 0.01);
    if (dup) throw Object.assign(fail(409, 'Ya hay un pago con esa misma referencia y monto. ¿Es el mismo comprobante?'), { extra: { dup: true } });
  }
  const data = { debtorId, amount, date, bank: txt(b.bank, 60), reference, concept: txt(b.concept, 120), status, updatedAt: FieldValue.serverTimestamp() };
  if (b.ai === true) data.ai = true;
  let ref;
  if (b.id) { ref = col.doc(String(b.id)); if (!(await ref.get()).exists) throw fail(404, 'Pago no encontrado.'); }
  else { ref = col.doc(); data.createdAt = FieldValue.serverTimestamp(); data.hasPhoto = false; }
  if (b.image) {
    if (!isImg(b.image) || b.image.length > 520000) throw fail(400, 'La foto es muy pesada. Intenta con otra.');
    await d.collection('pagosFotos').doc(ref.id).set(seal(b.image));
    data.hasPhoto = true;
  }
  b.id ? await ref.update(data) : await ref.set(data);
  const mail = b.notify === false ? 'none' : await notify(ref.id);
  return { id: ref.id, mail };
}

async function payStatus(b) {
  if (!STATUS.includes(b.status)) throw fail(400, 'Estado no válido.');
  const ref = db().collection('pagosRegistros').doc(String(b.id || '-'));
  if (!(await ref.get()).exists) throw fail(404, 'Pago no encontrado.');
  await ref.update({ status: b.status, updatedAt: FieldValue.serverTimestamp() });
  return { ok: true, mail: b.notify === false ? 'none' : await notify(ref.id) };
}

async function resend(b) {
  const r = await notify(String(b.id || '-'), { force: true });
  if (r === 'noemail') throw fail(400, 'Este usuario no tiene correo. Agrégalo en “Editar”.');
  if (r === 'none') throw fail(400, 'Solo se puede enviar el recibo de un pago verificado.');
  if (r === 'error') throw fail(502, 'No se pudo enviar el correo. Revisa GMAIL_USER y GMAIL_APP_PASSWORD en Vercel.');
  return { ok: true, mail: r };
}

async function payDelete(b) {
  const d = db(), id = String(b.id || '');
  if (!id) throw fail(400, 'Falta el pago.');
  await Promise.all([d.collection('pagosRegistros').doc(id).delete(), d.collection('pagosFotos').doc(id).delete()]);
  return { ok: true };
}

async function photo(b) {
  const s = await db().collection('pagosFotos').doc(String(b.id || '-')).get();
  if (!s.exists) throw fail(404, 'Este pago no tiene foto.');
  return { image: unseal(s.data()) };
}

const ACTIONS = { list, debtorSave, debtorDelete, read, paySave, payStatus, resend, payDelete, photo };

async function handle(req, res, b) {
  try {
    if (!(await isAdmin(req))) return res.status(401).json({ error: 'Entra con una cuenta autorizada.' });
    const fn = ACTIONS[b.action];
    if (!fn) return res.status(400).json({ error: 'Solicitud inválida' });
    return res.status(200).json(await fn(b));
  } catch (err) {
    if (err.code && err.code < 600) return res.status(err.code).json({ error: err.message, ...(err.extra || {}) });
    console.error('Pagos:', err.message);
    return res.status(500).json({ error: 'No se pudo completar la solicitud' });
  }
}

module.exports = { handle };
