-- When a sale is voided, a registered customer's payment stays on file (the money was received),
-- but its allocation to the voided sale must stop counting. Otherwise that money is stranded:
-- not shown as "on account" and unusable for clearing other invoices.
-- The over-allocation check therefore ignores allocations that point at a void sale.
CREATE OR REPLACE FUNCTION trg_check_customer_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       customer_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM customer_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(a.amount), 0) INTO v_alloc
    FROM customer_payment_allocations a JOIN sales s ON s.id = a.sale_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL AND s.status = 'active';
  IF v_alloc > p.amount THEN
    RAISE EXCEPTION 'Payment %: allocated % is more than the amount paid %', p.receipt_no, v_alloc, p.amount
      USING ERRCODE = 'check_violation';
  END IF;
  IF p.customer_id IS NULL AND v_alloc <> p.amount THEN
    RAISE EXCEPTION 'Payment % has no customer, so it must be fully allocated to its sale', p.receipt_no
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO v_bad
    FROM customer_payment_allocations a JOIN sales s ON s.id = a.sale_id
   WHERE a.payment_id = p.id AND a.deleted_at IS NULL
     AND s.customer_id IS DISTINCT FROM p.customer_id;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Payment %: it is allocated to a sale of a different customer', p.receipt_no
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
