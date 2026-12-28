-- Chat con el desarrollador, huellas, códigos para recuperar contraseña y seguidores. Se puede correr varias veces.
CREATE TABLE IF NOT EXISTS vendor_chats (
  seller_id  TEXT PRIMARY KEY,
  store_name TEXT,
  messages   JSONB NOT NULL DEFAULT '[]'::jsonb,     -- [{from, text, at}]
  updated_at BIGINT NOT NULL DEFAULT 0,
  read_at    BIGINT NOT NULL DEFAULT 0,
  unread_a   INTEGER NOT NULL DEFAULT 0,
  unread_v   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS passkeys (
  id         TEXT PRIMARY KEY,                       -- sha256 del identificador de la huella
  seller_id  TEXT NOT NULL,
  public_key TEXT NOT NULL,
  used       JSONB NOT NULL DEFAULT '[]'::jsonb,     -- retos ya usados
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS password_resets (
  id    TEXT PRIMARY KEY,                            -- sha256 del correo
  hash  TEXT NOT NULL DEFAULT '',
  exp   BIGINT NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  sends JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE IF NOT EXISTS follows (
  id         TEXT PRIMARY KEY,                       -- sha256 de dispositivo y tienda
  store      TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS follows_store_idx ON follows (store);
CREATE TABLE IF NOT EXISTS announced (
  id         TEXT PRIMARY KEY,                       -- sticker ya avisado, o 'tienda:nombre' con la hora del último aviso
  at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO vendor_chats (seller_id, store_name, messages, updated_at, unread_a, unread_v)
SELECT id, data->>'storeName', data->'messages', COALESCE((data->>'updatedAt')::numeric, 0)::bigint,
       COALESCE((data->>'unreadA')::numeric, 0)::int, COALESCE((data->>'unreadV')::numeric, 0)::int
FROM firestore_docs WHERE collection = 'vendorChats' AND jsonb_typeof(data->'messages') = 'array'
ON CONFLICT DO NOTHING;

INSERT INTO passkeys (id, seller_id, public_key)
SELECT substr(id, 4), data->>'uid', data->>'publicKey' FROM firestore_docs
WHERE collection = 'vendorDocs' AND data->>'kind' = 'passkey' AND data->>'uid' IS NOT NULL AND data->>'publicKey' IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO follows (id, store) SELECT id, data->>'store' FROM firestore_docs
WHERE collection = 'follows' AND data->>'store' IS NOT NULL ON CONFLICT DO NOTHING;

INSERT INTO announced (id) SELECT id FROM firestore_docs WHERE collection = 'announced' ON CONFLICT DO NOTHING;
