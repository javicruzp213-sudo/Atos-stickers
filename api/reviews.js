// Reseñas públicas: solo calificación y comentario, sin datos del cliente
const { db } = require('./_lib/admin');

module.exports = async (req, res) => {
  try {
    const snap = await db().collection('ratings').get();
    const all = snap.docs.map(d => d.data()).filter(r => Number(r.stars) >= 1 && Number(r.stars) <= 5);
    const count = all.length;
    const average = count ? Math.round(all.reduce((n, r) => n + Number(r.stars), 0) / count * 10) / 10 : 0;
    const ms = t => (t?.toMillis ? t.toMillis() : 0);
    const recent = all.filter(r => String(r.comment || '').trim().length >= 3 && Number(r.stars) >= 4)
      .sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 30)
      .map(r => ({ stars: Number(r.stars), comment: String(r.comment).trim().slice(0, 200) }));
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json({ count, average, recent });
  } catch (err) {
    console.error('Reseñas:', err.message);
    res.status(200).json({ count: 0, average: 0, recent: [] });
  }
};
