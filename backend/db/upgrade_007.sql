-- Catálogo y ajustes que administra el dueño. Se puede correr varias veces sin daño.
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS beneficiary TEXT NOT NULL DEFAULT '';
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS bank        TEXT NOT NULL DEFAULT '';
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS clabe       TEXT NOT NULL DEFAULT '';
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS colors      JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE products       ADD COLUMN IF NOT EXISTS seller_label TEXT;
ALTER TABLE coupons        ADD COLUMN IF NOT EXISTS note        TEXT;
ALTER TABLE coupons        ADD COLUMN IF NOT EXISTS created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- un cupón se puede borrar y el pedido conserva el código que usó
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_coupon_code_fkey;

CREATE TABLE IF NOT EXISTS boxes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  max_pieces INTEGER NOT NULL CHECK (max_pieces >= 1),
  weight     NUMERIC NOT NULL CHECK (weight > 0),
  length     NUMERIC NOT NULL CHECK (length > 0),
  width      NUMERIC NOT NULL CHECK (width > 0),
  height     NUMERIC NOT NULL CHECK (height > 0)
);

UPDATE store_settings SET
  beneficiary = COALESCE(d.data->>'beneficiary', ''),
  bank        = COALESCE(d.data->>'bank', ''),
  clabe       = COALESCE(d.data->>'clabe', '')
FROM firestore_docs d WHERE d.collection = 'settings' AND d.id = 'store' AND store_settings.clabe = '';

UPDATE store_settings SET colors = d.data->'list'
FROM firestore_docs d WHERE d.collection = 'settings' AND d.id = 'colors'
  AND jsonb_typeof(d.data->'list') = 'array' AND store_settings.colors = '[]'::jsonb;

UPDATE products p SET seller_label = d.data->>'seller'
FROM firestore_docs d WHERE d.collection = 'products' AND d.id = p.id AND p.seller_label IS NULL;

UPDATE coupons c SET note = d.data->>'note'
FROM firestore_docs d WHERE d.collection = 'coupons' AND d.id = c.code AND c.note IS NULL;

INSERT INTO boxes (id, name, max_pieces, weight, length, width, height)
SELECT id, COALESCE(data->>'name', 'Paquete'), (data->>'maxPieces')::numeric::int, (data->>'weight')::numeric,
       (data->>'length')::numeric, (data->>'width')::numeric, (data->>'height')::numeric
FROM firestore_docs
WHERE collection = 'boxes'
  AND CASE WHEN jsonb_typeof(data->'maxPieces') = 'number' AND jsonb_typeof(data->'weight') = 'number'
            AND jsonb_typeof(data->'length') = 'number' AND jsonb_typeof(data->'width') = 'number'
            AND jsonb_typeof(data->'height') = 'number'
           THEN (data->>'maxPieces')::numeric >= 1 AND (data->>'weight')::numeric > 0 AND (data->>'length')::numeric > 0
                AND (data->>'width')::numeric > 0 AND (data->>'height')::numeric > 0
           ELSE FALSE END
ON CONFLICT (id) DO NOTHING;
