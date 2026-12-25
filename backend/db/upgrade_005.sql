-- Comprobantes de pago de los clientes. Se puede correr varias veces sin daño.
CREATE TABLE IF NOT EXISTS receipts (
  order_id   TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  image      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO receipts (order_id, image)
SELECT o.id, d.data->>'image' FROM firestore_docs d JOIN orders o ON o.id = d.id
WHERE d.collection = 'receipts' AND d.data->>'image' IS NOT NULL
ON CONFLICT (order_id) DO NOTHING;
