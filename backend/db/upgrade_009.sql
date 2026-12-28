-- Avisos: qué ya se le mandó a cada quien (para no repetir) y los dispositivos suscritos. Se puede correr varias veces.
ALTER TABLE orders  ADD COLUMN IF NOT EXISTS notified         JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE orders  ADD COLUMN IF NOT EXISTS track_checked_at TIMESTAMPTZ;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS reminded_for     BIGINT;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS expired_for      BIGINT;

CREATE TABLE IF NOT EXISTS push_subs (
  id         TEXT PRIMARY KEY,                    -- sha256 de la dirección de envío
  sub        JSONB NOT NULL,
  is_admin   BOOLEAN NOT NULL DEFAULT FALSE,
  seller_id  TEXT,
  orders     TEXT[] NOT NULL DEFAULT '{}',
  follows    TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Lo ya avisado en la tienda actual no se vuelve a avisar
UPDATE orders o SET notified = (SELECT COALESCE(jsonb_object_agg(k, true), '{}'::jsonb) FROM jsonb_object_keys(d.data->'notified') k)
FROM firestore_docs d
WHERE d.collection = 'orders' AND d.id = o.id AND o.notified = '{}'::jsonb AND jsonb_typeof(d.data->'notified') = 'object';

UPDATE sellers s SET
  reminded_for = CASE WHEN jsonb_typeof(d.data->'plan'->'remindedFor') = 'number' THEN (d.data->'plan'->>'remindedFor')::numeric::bigint END,
  expired_for  = CASE WHEN jsonb_typeof(d.data->'plan'->'expiredFor') = 'number' THEN (d.data->'plan'->>'expiredFor')::numeric::bigint END
FROM firestore_docs d WHERE d.collection = 'vendors' AND d.id = s.id AND s.reminded_for IS NULL AND s.expired_for IS NULL;

INSERT INTO push_subs (id, sub, is_admin, seller_id, orders, follows)
SELECT id, data->'sub', COALESCE(data->>'admin', '') = 'true', data->>'vendor',
       CASE WHEN jsonb_typeof(data->'orders') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(data->'orders')) ELSE '{}' END,
       CASE WHEN jsonb_typeof(data->'follows') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(data->'follows')) ELSE '{}' END
FROM firestore_docs WHERE collection = 'pushSubs' AND jsonb_typeof(data->'sub') = 'object'
ON CONFLICT (id) DO NOTHING;
