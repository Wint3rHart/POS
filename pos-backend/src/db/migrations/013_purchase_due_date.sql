-- Vendor bills can carry a "pay by" date. Optional: a bill without one is never "overdue" or "due soon".
-- trg_lock_document (006) already lists due_date as a column that may change after posting.
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_due_after_date_ck;
ALTER TABLE purchases ADD CONSTRAINT purchases_due_after_date_ck CHECK (due_date IS NULL OR due_date >= purchase_date);
CREATE INDEX IF NOT EXISTS idx_purchases_due
  ON purchases (vendor_id, due_date)
  WHERE status = 'active' AND deleted_at IS NULL AND due_date IS NOT NULL;
