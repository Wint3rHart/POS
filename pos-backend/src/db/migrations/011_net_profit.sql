-- 011_net_profit.sql
-- Profit per sale line now takes off the discount given on the WHOLE bill.
--
-- Before: revenue = the line total only. A bill with a Rs 500 "bill discount" still counted the full
--         line totals as money earned, so profit (sale page, dashboard, reports) was too high.
-- Now:    each line carries its share of the bill discount, in proportion to its size.
--         revenue = line_total - (bill discount x line_total / bill subtotal)
-- Same columns and types as before, so everything that reads this view keeps working.
-- No stored quantity or amount is changed.
CREATE OR REPLACE VIEW v_sale_item_profit AS
  SELECT i.id AS sale_item_id, i.sale_id, i.product_id, i.qty_base,
         (i.line_total - CASE WHEN s.subtotal > 0 THEN s.discount * i.line_total / s.subtotal ELSE 0 END)::numeric(14,2) AS revenue,
         COALESCE(SUM(-m.qty_base * b.unit_cost_base), 0)::numeric(14,2) AS cost,
         ((i.line_total - CASE WHEN s.subtotal > 0 THEN s.discount * i.line_total / s.subtotal ELSE 0 END)
            - COALESCE(SUM(-m.qty_base * b.unit_cost_base), 0))::numeric(14,2) AS profit
    FROM sale_items i
    JOIN sales s ON s.id = i.sale_id AND s.status = 'active' AND s.deleted_at IS NULL
    LEFT JOIN stock_movements m ON m.sale_item_id = i.id
    LEFT JOIN stock_batches b ON b.id = m.batch_id
   WHERE i.deleted_at IS NULL
   GROUP BY i.id, s.id;
