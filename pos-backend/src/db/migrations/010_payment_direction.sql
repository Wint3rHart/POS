-- 010_payment_direction.sql
-- Payments can now go either way, so a balance we OWE can be cleared too.
--   customer_payments.direction: 'in'  = received from the customer (default, as before)
--                                'out' = paid TO the customer (clears an advance / credit we owe them)
--   vendor_payments.direction:   'out' = paid TO the vendor (default, as before)
--                                'in'  = received FROM the vendor (clears an advance they owe us)
-- Reverse-direction payments are never allocated to invoices/bills.

ALTER TABLE customer_payments
  ADD COLUMN direction TEXT NOT NULL DEFAULT 'in' CHECK (direction IN ('in','out'));
ALTER TABLE customer_payments
  ADD CONSTRAINT customer_payments_out_needs_customer CHECK (direction = 'in' OR customer_id IS NOT NULL);

ALTER TABLE vendor_payments
  ADD COLUMN direction TEXT NOT NULL DEFAULT 'out' CHECK (direction IN ('in','out'));

-- Checks: a reverse-direction payment may not carry allocations.
CREATE OR REPLACE FUNCTION trg_check_customer_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       customer_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM customer_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF p.direction = 'out' THEN
    IF EXISTS (SELECT 1 FROM customer_payment_allocations a WHERE a.payment_id = p.id AND a.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Payment %: money paid to a customer cannot be applied to invoices', p.receipt_no
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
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

CREATE OR REPLACE FUNCTION trg_check_vendor_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id    UUID := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  p       vendor_payments%ROWTYPE;
  v_alloc NUMERIC(14,2);
  v_bad   INTEGER;
BEGIN
  SELECT * INTO p FROM vendor_payments WHERE id = v_id;
  IF NOT FOUND OR p.status = 'void' OR p.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
  IF p.direction = 'in' THEN
    IF EXISTS (SELECT 1 FROM vendor_payment_allocations a WHERE a.payment_id = p.id AND a.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Payment %: money received from a vendor cannot be applied to bills', p.payment_no
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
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

-- Cash book: direction follows the payment direction (cash method only, as before).
CREATE OR REPLACE VIEW v_cash_book AS
  SELECT p.payment_date AS txn_date, p.created_at AS txn_ts,
         (CASE WHEN p.direction = 'out' THEN 'out' ELSE 'in' END)::text AS direction, p.amount,
         (CASE WHEN p.direction = 'out' THEN 'customer_payout' ELSE 'customer_payment' END)::text AS source_type,
         p.id AS source_id, p.receipt_no AS doc_no
    FROM customer_payments p
   WHERE p.method = 'cash' AND p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT r.return_date, r.created_at, 'in', r.total, 'purchase_return', r.id, r.return_no
    FROM purchase_returns r
   WHERE r.settlement = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.txn_date, a.created_at, 'in', a.amount, a.kind, a.id, NULL
    FROM cash_adjustments a
   WHERE a.direction = 'in' AND a.deleted_at IS NULL
  UNION ALL
  SELECT v.payment_date, v.created_at,
         (CASE WHEN v.direction = 'in' THEN 'in' ELSE 'out' END)::text, v.amount,
         (CASE WHEN v.direction = 'in' THEN 'vendor_receipt' ELSE 'vendor_payment' END)::text,
         v.id, v.payment_no
    FROM vendor_payments v
   WHERE v.method = 'cash' AND v.status = 'active' AND v.deleted_at IS NULL
  UNION ALL
  SELECT e.expense_date, e.created_at, 'out', e.amount, 'expense', e.id, NULL
    FROM expenses e
   WHERE e.method = 'cash' AND e.status = 'active' AND e.deleted_at IS NULL
  UNION ALL
  SELECT fn_shop_date(r.return_date), r.return_date, 'out', r.total, 'sale_return', r.id, r.return_no
    FROM sale_returns r
   WHERE r.refund_mode = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.txn_date, a.created_at, 'out', a.amount, a.kind, a.id, NULL
    FROM cash_adjustments a
   WHERE a.direction = 'out' AND a.deleted_at IS NULL;

-- Khata views: rebuilt so a payout to a customer is a debit (they owe us more / we owe less)
-- and money received from a vendor is a credit (we owe more / they owe us less).
DROP VIEW v_customer_over_limit;
DROP VIEW v_customer_balances;
DROP VIEW v_customer_ledger;
DROP VIEW v_customer_ledger_src;
DROP VIEW v_vendor_balances;
DROP VIEW v_vendor_ledger;
DROP VIEW v_vendor_ledger_src;

CREATE VIEW v_customer_ledger_src AS
  SELECT s.customer_id, fn_shop_date(s.sale_date) AS entry_date, s.sale_date AS entry_ts,
         'sale'::text AS entry_type, s.id AS source_id, s.invoice_no AS doc_no,
         s.total AS debit, 0::numeric(14,2) AS credit
    FROM sales s
   WHERE s.customer_id IS NOT NULL AND s.status = 'active' AND s.deleted_at IS NULL
  UNION ALL
  SELECT p.customer_id, p.payment_date, p.created_at,
         (CASE WHEN p.direction = 'out' THEN 'payment_out' ELSE 'payment' END)::text,
         p.id, p.receipt_no,
         (CASE WHEN p.direction = 'out' THEN p.amount ELSE 0 END)::numeric(14,2),
         (CASE WHEN p.direction = 'out' THEN 0 ELSE p.amount END)::numeric(14,2)
    FROM customer_payments p
   WHERE p.customer_id IS NOT NULL AND p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT r.customer_id, fn_shop_date(r.return_date), r.return_date, 'sale_return', r.id, r.return_no, 0, r.total
    FROM sale_returns r
   WHERE r.customer_id IS NOT NULL AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT r.customer_id, fn_shop_date(r.return_date), r.return_date + interval '1 millisecond',
         'return_refund', r.id, r.return_no, r.total, 0
    FROM sale_returns r
   WHERE r.customer_id IS NOT NULL AND r.refund_mode = 'cash_refund'
     AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.customer_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL, a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'customer' AND a.deleted_at IS NULL;

CREATE VIEW v_customer_ledger AS
  SELECT l.*,
         SUM(l.debit - l.credit) OVER (PARTITION BY l.customer_id
                                       ORDER BY l.entry_date, l.entry_ts, l.entry_type, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = customer owes us
    FROM v_customer_ledger_src l;

CREATE VIEW v_customer_balances AS
  SELECT c.id AS customer_id, c.name, c.customer_type, c.credit_limit,
         COALESCE(SUM(l.debit - l.credit), 0)::numeric(14,2) AS balance        -- + = customer owes us, - = we owe them
    FROM customers c
    LEFT JOIN v_customer_ledger_src l ON l.customer_id = c.id
   WHERE c.deleted_at IS NULL
   GROUP BY c.id;

CREATE VIEW v_customer_over_limit AS
  SELECT customer_id, name, credit_limit, balance, (balance - credit_limit) AS over_by
    FROM v_customer_balances
   WHERE credit_limit IS NOT NULL AND balance > credit_limit;

CREATE VIEW v_vendor_ledger_src AS
  SELECT p.vendor_id, p.purchase_date AS entry_date, p.created_at AS entry_ts,
         'purchase'::text AS entry_type, p.id AS source_id, p.purchase_no AS doc_no,
         0::numeric(14,2) AS debit, p.total AS credit
    FROM purchases p
   WHERE p.status = 'active' AND p.deleted_at IS NULL
  UNION ALL
  SELECT v.vendor_id, v.payment_date, v.created_at,
         (CASE WHEN v.direction = 'in' THEN 'vendor_receipt' ELSE 'vendor_payment' END)::text,
         v.id, v.payment_no,
         (CASE WHEN v.direction = 'in' THEN 0 ELSE v.amount END)::numeric(14,2),
         (CASE WHEN v.direction = 'in' THEN v.amount ELSE 0 END)::numeric(14,2)
    FROM vendor_payments v
   WHERE v.status = 'active' AND v.deleted_at IS NULL
  UNION ALL
  SELECT r.vendor_id, r.return_date, r.created_at, 'purchase_return', r.id, r.return_no, r.total, 0
    FROM purchase_returns r
   WHERE r.settlement IN ('reduce_balance','cash_refund') AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT r.vendor_id, r.return_date, r.created_at + interval '1 millisecond',
         'return_refund', r.id, r.return_no, 0, r.total
    FROM purchase_returns r
   WHERE r.settlement = 'cash_refund' AND r.status = 'active' AND r.deleted_at IS NULL
  UNION ALL
  SELECT a.vendor_id, a.adjustment_date, a.created_at, a.entry_type, a.id, NULL, a.debit, a.credit
    FROM account_adjustments a
   WHERE a.party_type = 'vendor' AND a.deleted_at IS NULL;

CREATE VIEW v_vendor_ledger AS
  SELECT l.*,
         SUM(l.credit - l.debit) OVER (PARTITION BY l.vendor_id
                                       ORDER BY l.entry_date, l.entry_ts, l.entry_type, l.source_id
                                       ROWS UNBOUNDED PRECEDING) AS running_balance   -- + = we owe vendor
    FROM v_vendor_ledger_src l;

CREATE VIEW v_vendor_balances AS
  SELECT v.id AS vendor_id, v.name,
         COALESCE(SUM(l.credit - l.debit), 0)::numeric(14,2) AS balance        -- + = we owe vendor, - = they owe us
    FROM vendors v
    LEFT JOIN v_vendor_ledger_src l ON l.vendor_id = v.id
   WHERE v.deleted_at IS NULL
   GROUP BY v.id;
