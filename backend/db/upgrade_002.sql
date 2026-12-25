-- Envíos y cobros en el local por vendedor. Se puede correr varias veces sin daño.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS vendor_ship     JSONB NOT NULL DEFAULT '{}'::jsonb;   -- guía de cada tienda
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_url    TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS label_url       TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipped_at      TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_by         TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_at         TIMESTAMPTZ;

UPDATE orders o SET
  vendor_ship     = COALESCE(d.data->'vendorShip', '{}'::jsonb),
  tracking_number = d.data->>'trackingNumber',
  tracking_url    = d.data->>'trackingUrl',
  label_url       = d.data->>'labelUrl',
  cash_by         = d.data->>'cashBy'
FROM firestore_docs d
WHERE d.collection = 'orders' AND d.id = o.id AND o.vendor_ship = '{}'::jsonb AND o.tracking_number IS NULL;
