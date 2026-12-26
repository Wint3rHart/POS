-- Record when/how much of a bill was paid from advance already held with the vendor.
-- advance_amount = the part of this payment-to-bill link that came from advance (never more than the link itself).
ALTER TABLE vendor_payment_allocations
  ADD COLUMN IF NOT EXISTS advance_amount  NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS advance_used_on DATE,
  ADD COLUMN IF NOT EXISTS advance_used_by UUID REFERENCES users(id);
ALTER TABLE vendor_payment_allocations DROP CONSTRAINT IF EXISTS vpa_advance_amount_ck;
ALTER TABLE vendor_payment_allocations
  ADD CONSTRAINT vpa_advance_amount_ck CHECK (advance_amount >= 0 AND advance_amount <= amount);
