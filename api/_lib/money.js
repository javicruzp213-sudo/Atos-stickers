// Qué parte del pedido ya cobró la tienda (anticipos y devoluciones): al vendedor solo se le debe eso
const collected = o => {
  const total = Number(o.total) || 0, paid = Number(o.paid);
  if (!(total > 0) || !Number.isFinite(paid) || total - paid <= 0.01) return 1;
  return Math.max(0, paid / total);
};
module.exports = { collected };
