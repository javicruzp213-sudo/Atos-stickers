-- Pedidos personalizados y calificaciones. Se puede correr varias veces sin daño.
CREATE TABLE IF NOT EXISTS custom_requests (
  id         TEXT PRIMARY KEY,
  folio      TEXT NOT NULL,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL,
  size       TEXT,
  notes      TEXT,
  image      TEXT,
  status     TEXT NOT NULL DEFAULT 'nuevo',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ratings (
  order_id   TEXT PRIMARY KEY,                  -- la calificación se conserva aunque se borre el pedido
  stars      INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO custom_requests (id, folio, name, phone, size, notes, image, status, created_at)
SELECT id, COALESCE(data->>'folio', id), COALESCE(data->>'name', ''), COALESCE(data->>'phone', ''), data->>'size',
       data->>'notes', data->>'image', COALESCE(data->>'status', 'nuevo'),
       CASE WHEN jsonb_typeof(data->'createdAt') = 'string' THEN (data->>'createdAt')::timestamptz ELSE CURRENT_TIMESTAMP END
FROM firestore_docs WHERE collection = 'custom'
ON CONFLICT (id) DO NOTHING;

INSERT INTO ratings (order_id, stars, comment, created_at)
SELECT id, (data->>'stars')::numeric::int, COALESCE(data->>'comment', ''),
       CASE WHEN jsonb_typeof(data->'createdAt') = 'string' THEN (data->>'createdAt')::timestamptz ELSE CURRENT_TIMESTAMP END
FROM firestore_docs
WHERE collection = 'ratings' AND CASE WHEN jsonb_typeof(data->'stars') = 'number'
                                      THEN (data->>'stars')::numeric BETWEEN 1 AND 5 ELSE FALSE END
ON CONFLICT (order_id) DO NOTHING;
