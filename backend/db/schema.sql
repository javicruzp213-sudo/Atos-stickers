-- ASTOZ · base de datos (PostgreSQL 14 o superior).
-- Dinero en centavos enteros (nunca decimales flotantes). Fechas en UTC.

CREATE TABLE sellers (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','suspendido','rechazado')),
  paid_until    TIMESTAMPTZ,                       -- cuota mensual de $300
  accepts_cash  BOOLEAN NOT NULL DEFAULT FALSE,
  pickup_name   TEXT, pickup_address TEXT, pickup_hours TEXT, pickup_whatsapp TEXT,
  pickup_lat    NUMERIC, pickup_lng NUMERIC,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE products (
  id               TEXT PRIMARY KEY,
  seller_id        TEXT REFERENCES sellers(id),  -- NULL = ASTOZ
  name             TEXT NOT NULL,
  details          TEXT,
  category         TEXT,
  price_cents      INTEGER NOT NULL CHECK (price_cents >= 0),
  wholesale_cents  INTEGER NOT NULL DEFAULT 0 CHECK (wholesale_cents >= 0),
  available        BOOLEAN NOT NULL DEFAULT TRUE,
  pending          BOOLEAN NOT NULL DEFAULT FALSE,
  stock            INTEGER CHECK (stock IS NULL OR stock >= 0),   -- NULL = sin límite
  image_url        TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE product_colors (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  color      TEXT NOT NULL,
  stock      INTEGER CHECK (stock IS NULL OR stock >= 0),
  PRIMARY KEY (product_id, color)
);

CREATE TABLE coupons (
  code      TEXT PRIMARY KEY,
  percent   INTEGER NOT NULL CHECK (percent > 0 AND percent <= 100),
  active    BOOLEAN NOT NULL DEFAULT TRUE,
  max_uses  INTEGER NOT NULL DEFAULT 0,
  uses      INTEGER NOT NULL DEFAULT 0,
  email     TEXT
);

CREATE TABLE orders (
  id             TEXT PRIMARY KEY,
  folio          TEXT NOT NULL UNIQUE,
  status         TEXT NOT NULL DEFAULT 'pendiente',
  plan           TEXT NOT NULL DEFAULT 'total' CHECK (plan IN ('total','anticipo')),
  customer_name  TEXT NOT NULL,
  phone          TEXT NOT NULL,
  email          TEXT,
  address        TEXT NOT NULL,
  pickup         BOOLEAN NOT NULL DEFAULT FALSE,
  pay_method     TEXT,
  coupon_code    TEXT REFERENCES coupons(code),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  shipping_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0),
  carrier        TEXT,
  total_cents    INTEGER NOT NULL CHECK (total_cents >= 0),
  due_cents      INTEGER NOT NULL CHECK (due_cents >= 0),
  paid_cents     INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  user_uid       TEXT,
  stock_deducted      BOOLEAN NOT NULL DEFAULT TRUE,
  receipt_sent_at     TIMESTAMPTZ,               -- el cliente mandó comprobante
  shipment_id         TEXT,                      -- guía de Skydropx
  cancel_requested_at TIMESTAMPTZ,
  cancelled_by        TEXT,
  pickup_info         JSONB,                     -- local donde recoge (copia al momento del pedido)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX orders_status_idx ON orders (status, created_at);
CREATE INDEX orders_user_idx ON orders (user_uid);

CREATE TABLE order_items (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  TEXT REFERENCES products(id),     -- NULL = producto ya borrado (historial)
  seller_id   TEXT REFERENCES sellers(id),
  name        TEXT NOT NULL,
  color       TEXT NOT NULL DEFAULT '',
  qty         INTEGER NOT NULL CHECK (qty >= 1),
  unit_cents  INTEGER NOT NULL CHECK (unit_cents >= 0)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

-- Ajustes de la tienda (una sola fila)
CREATE TABLE store_settings (
  id                     BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  deposit_percent        INTEGER NOT NULL DEFAULT 50 CHECK (deposit_percent BETWEEN 1 AND 100),
  wholesale_min          INTEGER NOT NULL DEFAULT 10 CHECK (wholesale_min >= 1),
  free_shipping_cents    INTEGER NOT NULL DEFAULT 79900 CHECK (free_shipping_cents >= 0),
  packages               JSONB                   -- NULL = paquetes iniciales
);
INSERT INTO store_settings DEFAULT VALUES;

-- Copia fiel de cada documento de Firestore: así no se pierde ningún dato al migrar
CREATE TABLE firestore_docs (
  collection TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       JSONB NOT NULL,
  PRIMARY KEY (collection, id)
);

-- PAY CONTROL S.A. DE C.V. (separado de la tienda)
CREATE TABLE pc_debtors (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  concept    TEXT,
  owed_cents INTEGER NOT NULL DEFAULT 0 CHECK (owed_cents >= 0),
  phone      TEXT, email TEXT, note TEXT,
  closed     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE pc_payments (
  id            TEXT PRIMARY KEY,
  debtor_id     TEXT NOT NULL REFERENCES pc_debtors(id) ON DELETE CASCADE,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  reference     TEXT,
  paid_on       DATE,
  status        TEXT NOT NULL DEFAULT 'verificado' CHECK (status IN ('pendiente','verificado','rechazado')),
  notified      BOOLEAN NOT NULL DEFAULT FALSE,
  receipt_blob  BYTEA,                           -- foto cifrada
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX pc_payments_debtor_idx ON pc_payments (debtor_id, status);

-- Bitácora: quién cambió qué y cuándo (panel de administración)
CREATE TABLE audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  detail     TEXT,
  at         TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
