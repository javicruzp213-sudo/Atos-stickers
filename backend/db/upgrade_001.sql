-- Datos de vendedores que hacen falta para entrar al panel. Se puede correr varias veces sin daño.
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS email          TEXT;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS accepted       BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS suspended      BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS proof_pending  BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS last_rejection TEXT;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS reason         TEXT;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS clabe_last4    TEXT;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS is_exception   BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS origin         JSONB;

-- Se rellenan desde la copia fiel (solo los que aún no tienen correo)
UPDATE sellers s SET
  email          = lower(d.data->>'email'),
  accepted       = COALESCE((d.data->'plan'->>'accepted')::boolean, FALSE),
  suspended      = COALESCE((d.data->'plan'->>'suspended')::boolean, FALSE),
  proof_pending  = COALESCE((d.data->'plan'->>'proofPending')::boolean, FALSE),
  last_rejection = d.data->'plan'->>'lastRejection',
  reason         = d.data->>'reason',
  clabe_last4    = d.data->>'clabeLast4',
  is_exception   = COALESCE((d.data->>'exception')::boolean, FALSE),
  origin         = d.data->'origin',
  paid_until     = COALESCE(s.paid_until, CASE WHEN jsonb_typeof(d.data->'plan'->'paidUntil') = 'number'
                     THEN to_timestamp(NULLIF((d.data->'plan'->>'paidUntil')::numeric, 0) / 1000) END)
FROM firestore_docs d
WHERE d.collection = 'vendors' AND d.id = s.id AND s.email IS NULL;
