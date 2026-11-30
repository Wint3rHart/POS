-- Credit sales can carry a due date. The posted-document lock must allow that
-- column to be filled in after the lines and payment are written (still inside
-- the same transaction). Overdue notices read due_date < shop date.

ALTER TABLE sales ADD COLUMN IF NOT EXISTS due_date DATE;

CREATE INDEX IF NOT EXISTS idx_sales_due
  ON sales (customer_id, due_date)
  WHERE status = 'active' AND deleted_at IS NULL AND due_date IS NOT NULL;

CREATE OR REPLACE FUNCTION trg_lock_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_skip    TEXT[] := ARRAY['updated_at','sync_seq','deleted_at'];
  v_mutable TEXT[] := ARRAY['notes','description','subtotal','total','paid_amount',
                            'payment_status','status','voided_at','voided_by','void_reason',
                            'due_date'];
BEGIN
  IF OLD.status = 'void' THEN
    IF (to_jsonb(OLD) - v_skip - v_mutable) IS DISTINCT FROM (to_jsonb(NEW) - v_skip - v_mutable) THEN
      RAISE EXCEPTION 'A voided % cannot be changed', TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - v_skip - v_mutable) IS DISTINCT FROM (to_jsonb(NEW) - v_skip - v_mutable) THEN
    RAISE EXCEPTION 'A posted % cannot be edited: void it and enter a new one', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
