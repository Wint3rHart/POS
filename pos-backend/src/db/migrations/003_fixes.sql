-- 003_fixes.sql
-- Fixes from the code review. Idempotent. No BEGIN/COMMIT (the migrate runner owns the transaction).

-- 1. Voiding a purchase also voids the vendor payment(s) that were made ONLY for that bill
--    (every active allocation of the payment points at this purchase and covers the whole
--    amount). Without this, a paid-then-voided bill left a fake vendor advance in the khata.
--    A payment that also covers other bills, or carries an extra advance, is kept: the cash
--    really left the shop, so it stays on the vendor ledger as credit.
CREATE OR REPLACE FUNCTION trg_void_purchase_payments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE vendor_payments p
     SET status = 'void', voided_at = now(), voided_by = NEW.voided_by,
         void_reason = 'Purchase ' || NEW.purchase_no || ' voided'
   WHERE p.vendor_id = NEW.vendor_id AND p.status = 'active' AND p.deleted_at IS NULL
     AND p.id IN (SELECT a.payment_id FROM vendor_payment_allocations a
                   WHERE a.purchase_id = NEW.id AND a.deleted_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM vendor_payment_allocations a2
                      WHERE a2.payment_id = p.id AND a2.deleted_at IS NULL AND a2.purchase_id <> NEW.id)
     AND p.amount = (SELECT COALESCE(SUM(a3.amount), 0) FROM vendor_payment_allocations a3
                      WHERE a3.payment_id = p.id AND a3.deleted_at IS NULL);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_void_purchase_payments ON purchases;
CREATE TRIGGER trg_void_purchase_payments AFTER UPDATE OF status ON purchases
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'void')
  EXECUTE FUNCTION trg_void_purchase_payments();

-- 2. Purchases respect the day lock (credit bills / stock receipts can no longer be posted
--    into, or voided in, a closed day).
DROP TRIGGER IF EXISTS trg_day_lock ON purchases;
CREATE TRIGGER trg_day_lock BEFORE INSERT OR UPDATE ON purchases
  FOR EACH ROW EXECUTE FUNCTION trg_day_lock('purchase_date', 'date');

-- 3. Document numbers can only be minted for a live, active device.
CREATE OR REPLACE FUNCTION fn_next_doc_no(p_device UUID, p_doc_type TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  v_prefix TEXT;
  v_n      INTEGER;
  v_code   TEXT;
BEGIN
  SELECT prefix INTO v_prefix FROM devices
   WHERE id = p_device AND is_active AND deleted_at IS NULL;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'Unknown or inactive device %', p_device USING ERRCODE = 'check_violation';
  END IF;
  v_code := CASE p_doc_type
              WHEN 'sale' THEN 'S'            WHEN 'purchase' THEN 'P'
              WHEN 'sale_return' THEN 'SR'    WHEN 'purchase_return' THEN 'PR'
              WHEN 'customer_payment' THEN 'CP' WHEN 'vendor_payment' THEN 'VP'
              ELSE NULL END;
  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Unknown document type: %', p_doc_type;
  END IF;
  INSERT INTO document_counters AS c (device_id, doc_type, last_number)
  VALUES (p_device, p_doc_type, 1)
  ON CONFLICT (device_id, doc_type) DO UPDATE SET last_number = c.last_number + 1
  RETURNING last_number INTO v_n;
  RETURN v_prefix || '-' || v_code || '-' || lpad(v_n::text, 5, '0');
END $$;
