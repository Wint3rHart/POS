-- 009_day_closing_negative_cash.sql
-- The books can expect a negative drawer (cash paid out > opening + cash received).
-- Closing such a day with a matching (negative) counted figure was rejected by this CHECK.
ALTER TABLE day_closings DROP CONSTRAINT IF EXISTS day_closings_counted_cash_check;
