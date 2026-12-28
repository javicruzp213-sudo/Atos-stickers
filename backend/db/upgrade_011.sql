-- Solicitudes de depósito de los vendedores (una por tienda). Se puede correr varias veces.
CREATE TABLE IF NOT EXISTS deposit_requests (
  seller_id    TEXT PRIMARY KEY,
  store_name   TEXT,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pendiente',      -- pendiente | atendida | descartada
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO deposit_requests (seller_id, store_name, amount_cents, status, created_at)
SELECT data->>'uid', data->>'storeName', round((data->>'amount')::numeric * 100)::int, COALESCE(data->>'status', 'pendiente'),
       CASE WHEN jsonb_typeof(data->'createdAt') = 'number'
            THEN to_timestamp((data->>'createdAt')::numeric / 1000) ELSE CURRENT_TIMESTAMP END
FROM firestore_docs
WHERE collection = 'vendorDocs' AND data->>'kind' = 'depreq' AND data->>'uid' IS NOT NULL
  AND CASE WHEN jsonb_typeof(data->'amount') = 'number' THEN (data->>'amount')::numeric > 0 ELSE FALSE END
ON CONFLICT DO NOTHING;
