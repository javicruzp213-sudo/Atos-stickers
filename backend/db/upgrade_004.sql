-- Dinero anotado, reembolsos y fecha de entrega. Se puede correr varias veces sin daño.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_requested_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason       TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_cents      INTEGER NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at        TIMESTAMPTZ;

-- El dinero se conserva aunque se borre el pedido: por eso order_id no apunta a orders
CREATE TABLE IF NOT EXISTS movements (
  id           TEXT PRIMARY KEY,
  order_id     TEXT,
  folio        TEXT,
  concept      TEXT,
  amount_cents INTEGER NOT NULL,                 -- positivo entra, negativo sale
  actor        TEXT,
  at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS movements_at_idx ON movements (at);

INSERT INTO movements (id, order_id, folio, concept, amount_cents, at)
SELECT id, data->>'orderId', data->>'folio', data->>'concept', round((data->>'amount')::numeric * 100)::int,
       CASE jsonb_typeof(data->'date') WHEN 'string' THEN (data->>'date')::timestamptz
                                       WHEN 'number' THEN to_timestamp((data->>'date')::numeric / 1000)
                                       ELSE CURRENT_TIMESTAMP END
FROM firestore_docs WHERE collection = 'movements' AND jsonb_typeof(data->'amount') = 'number'
ON CONFLICT (id) DO NOTHING;

UPDATE orders o SET
  refund_requested_at = CASE WHEN jsonb_typeof(d.data->'refundRequested') = 'string' THEN (d.data->>'refundRequested')::timestamptz END,
  refund_reason       = d.data->>'refundReason',
  refunded_cents      = CASE WHEN jsonb_typeof(d.data->'refunded') = 'number'
                             THEN greatest(0, round((d.data->>'refunded')::numeric * 100))::int ELSE 0 END
FROM firestore_docs d
WHERE d.collection = 'orders' AND d.id = o.id AND o.refund_requested_at IS NULL AND o.refunded_cents = 0;
