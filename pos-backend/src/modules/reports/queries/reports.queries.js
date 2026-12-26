'use strict';

// Report queries. All read-only against the schema's views + a couple of
// custom aggregates on v_sale_item_profit (the per-line cost/profit view).

const db = require('../../../config/db');
const { query } = db;

const { DUE_SOON_DAYS } = require('../../../utils/due');

const dailySales = async ({ from, to }) => {
  const where = [];
  const params = [];
  if (from) { params.push(from); where.push(`sale_day >= $${params.length}`); }
  if (to) { params.push(to); where.push(`sale_day <= $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT sale_day, sale_type, invoices, gross, discount, net, paid_to_date, on_credit_to_date
       FROM v_daily_sales ${w} ORDER BY sale_day DESC, sale_type`,
    params
  );
  return rows;
};

// ── Profit ────────────────────────────────────────────────────────────────
// ONE source of truth for every profit figure (profit report, best sellers, dashboard, profit & loss).
// "facts" has one row per sold line and one per returned line:
//   gross          line total as billed
//   bill_discount  this line's share of the discount given on the whole bill
//   returns        money handed back for returned goods
//   cost           what the stock cost (returned stock that went back on the shelf gives its cost back)
//   revenue = gross - bill_discount - returns ;  profit = revenue - cost
const FACTS = `facts AS (
  SELECT fn_shop_date(s.sale_date) AS day, i.product_id, s.id AS sale_id, sip.qty_base AS qty_base,
         i.line_total AS gross, (i.line_total - sip.revenue) AS bill_discount, 0::numeric AS returns, sip.cost AS cost
    FROM v_sale_item_profit sip
    JOIN sale_items i ON i.id = sip.sale_item_id
    JOIN sales s ON s.id = i.sale_id
  UNION ALL
  SELECT fn_shop_date(r.return_date), ri.product_id, NULL::uuid, -ri.qty_base,
         0::numeric, 0::numeric, ri.line_total, -COALESCE(SUM(m.qty_base * b.unit_cost_base), 0)
    FROM sale_return_items ri
    JOIN sale_returns r ON r.id = ri.return_id AND r.status = 'active' AND r.deleted_at IS NULL
    LEFT JOIN stock_movements m ON m.sale_return_item_id = ri.id
    LEFT JOIN stock_batches b ON b.id = m.batch_id
   WHERE ri.deleted_at IS NULL
   GROUP BY ri.id, r.id
)`;
const WHEN = `($1::date IS NULL OR f.day >= $1::date) AND ($2::date IS NULL OR f.day <= $2::date)`;
const MONEY = `COALESCE(SUM(f.gross), 0)::numeric(14,2) AS gross,
            COALESCE(SUM(f.bill_discount), 0)::numeric(14,2) AS discount,
            COALESCE(SUM(f.returns), 0)::numeric(14,2) AS returns,
            COALESCE(SUM(f.gross - f.bill_discount - f.returns), 0)::numeric(14,2) AS revenue,
            COALESCE(SUM(f.cost), 0)::numeric(14,2) AS cost,
            COALESCE(SUM(f.gross - f.bill_discount - f.returns - f.cost), 0)::numeric(14,2) AS profit`;
const NO_CAT = `COALESCE(c.name, 'No category')`;
const dates = ({ from, to }) => [from || null, to || null];

const profitByProduct = async ({ from, to, categoryId }) => {
  const { rows } = await query(
    `WITH ${FACTS}
     SELECT f.product_id, pr.name AS product_name, pr.base_unit, pr.category_id, ${NO_CAT} AS category_name,
            COALESCE(SUM(f.qty_base), 0)::numeric(14,3) AS qty_base, ${MONEY}
       FROM facts f
       JOIN products pr ON pr.id = f.product_id
       LEFT JOIN categories c ON c.id = pr.category_id
      WHERE ${WHEN} AND ($3::uuid IS NULL OR pr.category_id = $3::uuid)
      GROUP BY f.product_id, pr.name, pr.base_unit, pr.category_id, c.name
      ORDER BY profit DESC`,
    [...dates({ from, to }), categoryId || null]
  );
  return rows;
};

const profitByCategory = async ({ from, to }) => {
  const { rows } = await query(
    `WITH ${FACTS}
     SELECT pr.category_id, ${NO_CAT} AS category_name, COUNT(DISTINCT f.product_id)::int AS products, ${MONEY}
       FROM facts f
       JOIN products pr ON pr.id = f.product_id
       LEFT JOIN categories c ON c.id = pr.category_id
      WHERE ${WHEN}
      GROUP BY pr.category_id, c.name
      ORDER BY profit DESC`,
    dates({ from, to })
  );
  return rows;
};

const profitByDay = async ({ from, to }) => {
  const { rows } = await query(
    `WITH ${FACTS}
     SELECT f.day AS sale_day, COUNT(DISTINCT f.sale_id)::int AS invoices, ${MONEY}
       FROM facts f
      WHERE ${WHEN}
      GROUP BY f.day ORDER BY f.day`,
    dates({ from, to })
  );
  return rows;
};

const bestProducts = async ({ from, to, sortBy, limit }) => {
  const orderCol = sortBy === 'profit' ? 'profit' : sortBy === 'qty' ? 'qty_base' : 'revenue';
  const { rows } = await query(
    `WITH ${FACTS}
     SELECT f.product_id, pr.name AS product_name, pr.base_unit, ${NO_CAT} AS category_name,
            COALESCE(SUM(f.qty_base), 0)::numeric(14,3) AS qty_base, ${MONEY}
       FROM facts f
       JOIN products pr ON pr.id = f.product_id
       LEFT JOIN categories c ON c.id = pr.category_id
      WHERE ${WHEN}
      GROUP BY f.product_id, pr.name, pr.base_unit, c.name
      ORDER BY ${orderCol} DESC LIMIT $3`,
    [...dates({ from, to }), limit]
  );
  return rows;
};

// Profit & loss. Sales money comes straight from the bills (exact to the paisa); returns and cost from facts.
const profitLossTotals = async ({ from, to }) => {
  const { rows } = await query(
    `WITH ${FACTS},
     bills AS (
       SELECT COALESCE(SUM(s.subtotal), 0)::numeric(14,2) AS gross, COALESCE(SUM(s.discount), 0)::numeric(14,2) AS discount
         FROM sales s
        WHERE s.status = 'active' AND s.deleted_at IS NULL
          AND ($1::date IS NULL OR fn_shop_date(s.sale_date) >= $1::date) AND ($2::date IS NULL OR fn_shop_date(s.sale_date) <= $2::date)
     )
     SELECT (SELECT gross FROM bills) AS gross, (SELECT discount FROM bills) AS discount,
            COALESCE(SUM(f.returns), 0)::numeric(14,2) AS returns,
            COALESCE(SUM(f.cost), 0)::numeric(14,2) AS cost
       FROM facts f WHERE ${WHEN}`,
    dates({ from, to })
  );
  return rows[0];
};

const expensesByCategory = async ({ from, to }) => {
  const { rows } = await query(
    `SELECT ec.name, COALESCE(SUM(e.amount), 0)::numeric(14,2) AS amount
       FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
      WHERE e.status = 'active' AND e.deleted_at IS NULL
        AND ($1::date IS NULL OR e.expense_date >= $1::date) AND ($2::date IS NULL OR e.expense_date <= $2::date)
      GROUP BY ec.name ORDER BY amount DESC`,
    dates({ from, to })
  );
  return rows;
};

// Stock lost to damage/expiry (a cost) and stock-count corrections (+ found, - missing), valued at batch cost.
const stockLosses = async ({ from, to }) => {
  const { rows } = await query(
    `SELECT COALESCE(SUM(CASE WHEN m.movement_type IN ('damage','expired') THEN -m.qty_base * b.unit_cost_base END), 0)::numeric(14,2) AS written_off,
            COALESCE(SUM(CASE WHEN m.movement_type = 'adjustment' THEN m.qty_base * b.unit_cost_base END), 0)::numeric(14,2) AS corrections
       FROM stock_movements m JOIN stock_batches b ON b.id = m.batch_id
      WHERE ($1::date IS NULL OR fn_shop_date(m.created_at) >= $1::date) AND ($2::date IS NULL OR fn_shop_date(m.created_at) <= $2::date)`,
    dates({ from, to })
  );
  return rows[0];
};

const stockByCategory = async () => {
  const { rows } = await query(
    `SELECT ${NO_CAT} AS category_name, COUNT(*)::int AS products, COALESCE(SUM(v.stock_value), 0)::numeric(14,2) AS stock_value
       FROM v_product_stock v
       JOIN products pr ON pr.id = v.product_id
       LEFT JOIN categories c ON c.id = pr.category_id
      GROUP BY c.name ORDER BY stock_value DESC`
  );
  return rows;
};

const productStock = async () => {
  const { rows } = await query(
    `SELECT product_id, name, base_unit, reorder_level, stock_base, stock_value
       FROM v_product_stock ORDER BY stock_value DESC`
  );
  return rows;
};

const lowStock = async () => {
  const { rows } = await query(`SELECT * FROM v_low_stock ORDER BY stock_base ASC`);
  return rows;
};

const expiringStock = async () => {
  const { rows } = await query(`SELECT * FROM v_expiring_stock ORDER BY expiry_date ASC`);
  return rows;
};

const customerAging = async () => {
  const { rows } = await query(
    `SELECT customer_id, customer_name, total_outstanding, d0_30, d31_60, d61_90, d90_plus
       FROM v_customer_aging ORDER BY total_outstanding DESC`
  );
  return rows;
};

const openSales = async () => {
  const { rows } = await query(
    `SELECT x.*, s.due_date, (s.due_date - fn_shop_date(now())) AS due_in_days
       FROM v_open_sales x JOIN sales s ON s.id = x.sale_id ORDER BY x.age_days DESC`);
  return rows;
};

const openPurchases = async () => {
  const { rows } = await query(
    `SELECT x.*, p.due_date, (p.due_date - fn_shop_date(now())) AS due_in_days
       FROM v_open_purchases x JOIN purchases p ON p.id = x.purchase_id ORDER BY x.age_days DESC`);
  return rows;
};

// Vendors we owe money to (balance > 0), with how much of it is past its due date.
const vendorPayables = async () => {
  const { rows } = await query(
    `SELECT b.vendor_id, v.name, v.phone, b.balance,
            COALESCE(o.bills, 0)::int AS bills,
            COALESCE(o.overdue_bills, 0)::int AS overdue_bills,
            COALESCE(o.overdue_amount, 0)::numeric(14,2) AS overdue_amount,
            COALESCE(o.soon_bills, 0)::int AS soon_bills,
            o.next_due
       FROM v_vendor_balances b
       JOIN vendors v ON v.id = b.vendor_id AND v.deleted_at IS NULL
       LEFT JOIN (
         SELECT x.vendor_id, COUNT(*) AS bills,
                COUNT(*) FILTER (WHERE p.due_date < t.d) AS overdue_bills,
                SUM(x.outstanding) FILTER (WHERE p.due_date < t.d) AS overdue_amount,
                COUNT(*) FILTER (WHERE p.due_date >= t.d AND p.due_date <= t.d + ${DUE_SOON_DAYS}) AS soon_bills,
                MIN(p.due_date) AS next_due
           FROM (SELECT fn_shop_date(now()) AS d) t, v_open_purchases x JOIN purchases p ON p.id = x.purchase_id
          GROUP BY x.vendor_id) o ON o.vendor_id = b.vendor_id
      WHERE b.balance > 0
      ORDER BY COALESCE(o.overdue_amount, 0) DESC, b.balance DESC, v.name`
  );
  return rows;
};

// Open invoices and bills that are past due or fall due within DUE_SOON_DAYS, most urgent first.
const dueReminders = async () => {
  const { rows } = await query(
    `SELECT * FROM (
       SELECT 'customer'::text AS kind, x.customer_id AS party_id, x.customer_name AS party_name,
              x.sale_id AS doc_id, x.invoice_no AS doc_no, s.due_date, x.outstanding,
              (s.due_date - fn_shop_date(now())) AS days
         FROM v_open_sales x JOIN sales s ON s.id = x.sale_id
        WHERE s.due_date IS NOT NULL AND s.due_date <= fn_shop_date(now()) + ${DUE_SOON_DAYS}
       UNION ALL
       SELECT 'vendor', x.vendor_id, x.vendor_name, x.purchase_id, x.purchase_no, p.due_date, x.outstanding,
              (p.due_date - fn_shop_date(now()))
         FROM v_open_purchases x JOIN purchases p ON p.id = x.purchase_id
        WHERE p.due_date IS NOT NULL AND p.due_date <= fn_shop_date(now()) + ${DUE_SOON_DAYS}
     ) u ORDER BY u.days, u.outstanding DESC`
  );
  return rows;
};

const customerOverLimit = async () => {
  const { rows } = await query(`SELECT * FROM v_customer_over_limit ORDER BY over_by DESC`);
  return rows;
};

const stockReconciliation = async () => {
  const { rows } = await query(`SELECT batch_id, product_id, cached_qty, movements_qty FROM v_stock_reconciliation`);
  return rows;
};

const negativeStock = async () => {
  const { rows } = await query(`SELECT batch_id, product_id, name, qty_remaining FROM v_negative_stock`);
  return rows;
};

// Dashboard: today's trade + receivables/payables + stock health counts.
const dashboardSales = async () => {
  const { rows } = await query(
    `WITH ${FACTS}
     SELECT
       (SELECT COUNT(*)::int FROM sales WHERE status='active' AND deleted_at IS NULL AND fn_shop_date(sale_date)=fn_shop_date(now())) AS today_invoices,
       (SELECT COALESCE(SUM(total),0)::numeric(14,2) FROM sales WHERE status='active' AND deleted_at IS NULL AND fn_shop_date(sale_date)=fn_shop_date(now())) AS today_sales,
       (SELECT COALESCE(SUM(f.gross - f.bill_discount - f.returns - f.cost), 0)::numeric(14,2) FROM facts f WHERE f.day = fn_shop_date(now())) AS today_profit,
       (SELECT COALESCE(SUM(outstanding),0)::numeric(14,2) FROM v_open_sales) AS receivables,
       (SELECT COALESCE(SUM(outstanding),0)::numeric(14,2) FROM v_open_purchases) AS payables,
       (SELECT COUNT(*)::int FROM v_low_stock) AS low_stock_count,
       (SELECT COUNT(*)::int FROM v_expiring_stock) AS expiring_count,
       (SELECT COUNT(DISTINCT p.vendor_id)::int FROM v_open_purchases x JOIN purchases p ON p.id = x.purchase_id
         WHERE p.due_date IS NOT NULL AND p.due_date < fn_shop_date(now())) AS overdue_vendors,
       (SELECT COUNT(DISTINCT p.vendor_id)::int FROM v_open_purchases x JOIN purchases p ON p.id = x.purchase_id
         WHERE p.due_date >= fn_shop_date(now()) AND p.due_date <= fn_shop_date(now()) + ${DUE_SOON_DAYS}) AS due_soon_vendors,
       (SELECT COUNT(DISTINCT x.customer_id)::int FROM v_open_sales x JOIN sales s ON s.id = x.sale_id
         WHERE s.due_date >= fn_shop_date(now()) AND s.due_date <= fn_shop_date(now()) + ${DUE_SOON_DAYS}) AS due_soon_customers,
       (SELECT COUNT(DISTINCT s.customer_id)::int FROM sales s
         WHERE s.status = 'active' AND s.deleted_at IS NULL AND s.customer_id IS NOT NULL
           AND s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())
           AND s.total - s.paid_amount - COALESCE((SELECT SUM(rt.total) FROM sale_returns rt WHERE rt.sale_id = s.id
                 AND rt.status = 'active' AND rt.deleted_at IS NULL AND rt.refund_mode = 'account_credit'), 0) > 0) AS overdue_customers`
  );
  return rows[0];
};

module.exports = {
  dailySales, profitByProduct, profitByCategory, profitByDay, bestProducts,
  profitLossTotals, expensesByCategory, stockLosses, stockByCategory,
  productStock, lowStock, expiringStock,
  customerAging, openSales, openPurchases, customerOverLimit,
  stockReconciliation, negativeStock, dashboardSales, vendorPayables, dueReminders,
};
