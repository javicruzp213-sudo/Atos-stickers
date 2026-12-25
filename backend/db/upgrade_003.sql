-- Pagos de la cuota mensual (comprobantes). Se puede correr varias veces sin daño.
CREATE TABLE IF NOT EXISTS fee_payments (
  id           TEXT PRIMARY KEY,
  seller_id    TEXT NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  reference    TEXT,
  image        TEXT,                              -- foto del comprobante
  status       TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','rechazado')),
  reason       TEXT,
  manual       BOOLEAN NOT NULL DEFAULT FALSE,    -- registrado por el administrador sin comprobante
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS fee_payments_status_idx ON fee_payments (status, created_at);

INSERT INTO fee_payments (id, seller_id, amount_cents, reference, image, status, reason, manual, created_at, decided_at)
SELECT d.id, s.id,
       CASE WHEN jsonb_typeof(d.data->'amount') = 'number' THEN round((d.data->>'amount')::numeric * 100)::int ELSE 0 END,
       d.data->>'reference', d.data->>'image',
       CASE WHEN d.data->>'status' IN ('aprobado','rechazado') THEN d.data->>'status' ELSE 'pendiente' END,
       d.data->>'reason', COALESCE((d.data->>'manual')::boolean, FALSE),
       CASE WHEN jsonb_typeof(d.data->'createdAt') = 'number'
            THEN to_timestamp((d.data->>'createdAt')::numeric / 1000) ELSE CURRENT_TIMESTAMP END,
       CASE WHEN jsonb_typeof(d.data->'decidedAt') = 'number' THEN to_timestamp((d.data->>'decidedAt')::numeric / 1000) END
FROM firestore_docs d JOIN sellers s ON s.id = d.data->>'uid'
WHERE d.collection = 'vendorDocs' AND d.data->>'kind' = 'pay'
ON CONFLICT (id) DO NOTHING;
