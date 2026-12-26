const { db } = require('../_lib/admin');

// Una sola lista de cajas (las del panel de admin) para cotizar al cliente y para generar las guías
const DEFAULTS = [
  { name: 'Sobre', maxPieces: 20, length: 23, width: 16, height: 2, weight: 0.3 },
  { name: 'Caja chica', maxPieces: 100, length: 25, width: 20, height: 10, weight: 1 }
];
const FIELDS = ['maxPieces', 'length', 'width', 'height', 'weight'];
const clean = list => list
  .map(b => ({ name: String(b.name || 'Caja').trim(), ...Object.fromEntries(FIELDS.map(k => [k, Number(b[k])])) }))
  .filter(b => FIELDS.every(k => b[k] > 0))
  .sort((a, z) => a.maxPieces - z.maxPieces);

async function getBoxes() {
  const list = clean((await db().collection('boxes').get()).docs.map(d => d.data()));
  return list.length ? list : DEFAULTS;
}
const boxFor = (boxes, pieces) => boxes.find(b => pieces <= b.maxPieces);

module.exports = { getBoxes, boxFor, DEFAULTS };
