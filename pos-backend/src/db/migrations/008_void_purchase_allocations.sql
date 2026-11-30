-- Vendor side of 007: a voided purchase's allocations must stop counting against the payment,
-- otherwise the money paid to the vendor is stranded (shown as fully applied to a dead bill).
CREATE OR REPLACE FUNCTION trg_check_vendor_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       vendor_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM vendor_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(a.amount), 0) INTO v_alloc
    FROM vendor_payment_allocations a JOIN purchases s ON s.id = a.purchase_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL AND s.status = 'active';
  IF v_alloc > p.amount THEN
    RAISE EXCEPTION 'Payment %: allocated % is more than the amount paid %', p.payment_no, v_alloc, p.amount
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO v_bad
    FROM vendor_payment_allocations a JOIN purchases s ON s.id = a.purchase_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL AND s.vendor_id <> p.vendor_id;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Payment %: it is allocated to a purchase from a different vendor', p.payment_no
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
