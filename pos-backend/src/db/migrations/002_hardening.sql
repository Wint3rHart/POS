-- 002_hardening.sql
-- Fixes from the live-DB (Postgres 16) review. Idempotent and safe to re-run.
-- The migrate runner wraps this in its own transaction and records the filename,
-- so this file contains NO BEGIN/COMMIT and NO schema_migrations insert (same
-- convention as 001). Existing databases upgrade in place by running `npm run migrate`.

-- 1. trg_check_return_party — PL/pgSQL does not short-circuit AND, so the original
--    `TG_TABLE_NAME = 'sale_returns' AND NEW.sale_id IS NOT NULL` read NEW.sale_id
--    on purchase_returns (no such column) and crashed EVERY purchase return.
--    Nest the table check and the column access in separate IFs.
CREATE OR REPLACE FUNCTION trg_check_return_party() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'sale_returns' THEN
    IF NEW.sale_id IS NOT NULL
       AND NEW.customer_id IS DISTINCT FROM (SELECT customer_id FROM sales WHERE id = NEW.sale_id) THEN
      RAISE EXCEPTION 'Return %: customer differs from the original sale', NEW.return_no
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'purchase_returns' THEN
    IF NEW.purchase_id IS NOT NULL
       AND NEW.vendor_id IS DISTINCT FROM (SELECT vendor_id FROM purchases WHERE id = NEW.purchase_id) THEN
      RAISE EXCEPTION 'Return %: vendor differs from the original purchase', NEW.return_no
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 2. Built-in server device. The API defaults to this (fixed UUID) when no
--    X-Device-Id header is sent, so document numbers are always device-prefixed
--    (SRV-S-00001 ...) even from the server. Registered laptops/mobiles override
--    it via X-Device-Id; fn_next_doc_no validates the id and looks up its prefix.
INSERT INTO devices (id, name, prefix, is_active) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Server', 'SRV', TRUE)
ON CONFLICT (id) DO NOTHING;

-- 3. credit.override permission for managers (admin already has '*'). Lets a
--    manager push a sale past a customer's credit_limit; cashiers cannot.
INSERT INTO role_permissions (role, permission)
SELECT 'manager', 'credit.override'
WHERE NOT EXISTS (
  SELECT 1 FROM role_permissions WHERE role = 'manager' AND permission = 'credit.override' AND deleted_at IS NULL
);

-- 4. Idempotency keys. The middleware stores the response of a POST keyed by the
--    client-supplied Idempotency-Key; a retried request with the same key + body
--    replays the original response (Idempotent-Replayed: true) instead of creating
--    a duplicate document. Same key + different body = 422. Kept 48 h.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key            TEXT NOT NULL,               -- the client-supplied Idempotency-Key (a UUID)
  user_id        UUID NOT NULL REFERENCES users(id),
  method         TEXT NOT NULL,
  path           TEXT NOT NULL,
  body_hash      TEXT NOT NULL,               -- sha256 of the request body
  status_code    INTEGER,
  response_body  JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL DEFAULT now() + interval '48 hours',
  PRIMARY KEY (user_id, key)                  -- keys are scoped per user: one user can never replay another's response
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys (expires_at);
