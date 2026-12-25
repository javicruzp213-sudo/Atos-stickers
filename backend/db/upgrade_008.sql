-- Registro de vendedores (datos cifrados) y depósitos. Se puede correr varias veces sin daño.
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS data_enc   TEXT;          -- nombre, nacimiento, CURP y CLABE, cifrados
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS seller_documents (
  seller_id TEXT NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL,
  photo_enc TEXT NOT NULL,                        -- foto cifrada
  PRIMARY KEY (seller_id, kind)
);

CREATE TABLE IF NOT EXISTS payouts (
  id           TEXT PRIMARY KEY,
  seller_id    TEXT NOT NULL,                     -- el depósito se conserva aunque se borre el registro
  store_name   TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reference    TEXT,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

UPDATE sellers s SET data_enc = d.data->>'data'
FROM firestore_docs d WHERE d.collection = 'vendors' AND d.id = s.id AND s.data_enc IS NULL;

INSERT INTO seller_documents (seller_id, kind, photo_enc)
SELECT s.id, substr(d.id, length(s.id) + 2), d.data->>'photo'
FROM firestore_docs d JOIN sellers s ON s.id = d.data->>'uid'
WHERE d.collection = 'vendorDocs' AND d.data->>'photo' IS NOT NULL AND left(d.id, length(s.id) + 1) = s.id || '_'
ON CONFLICT DO NOTHING;

INSERT INTO payouts (id, seller_id, store_name, amount_cents, reference, note, created_at)
SELECT id, data->>'uid', data->>'storeName', round((data->>'amount')::numeric * 100)::int, data->>'reference', data->>'note',
       CASE WHEN jsonb_typeof(data->'createdAt') = 'number'
            THEN to_timestamp((data->>'createdAt')::numeric / 1000) ELSE CURRENT_TIMESTAMP END
FROM firestore_docs
WHERE collection = 'vendorDocs' AND data->>'kind' = 'payout' AND data->>'status' = 'registrado' AND data->>'uid' IS NOT NULL
  AND CASE WHEN jsonb_typeof(data->'amount') = 'number' THEN (data->>'amount')::numeric > 0 ELSE FALSE END
ON CONFLICT (id) DO NOTHING;
