'use strict';

// Report queries. All read-only against the schema's views + a couple of
// custom aggregates on v_sale_item_profit (the per-line cost/profit view).

const db = require('../../../config/db');
const { query } = db;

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

const profitByProduct = async ({ from, to }) => {
  const where = [];
  const params = [];
  if (from) { params.push(from); where.push(`fn_shop_date(s.sale_date) >= $${params.length}`); }
  if (to) { params.push(to); where.push(`fn_shop_date(s.sale_date) <= $${params.length}`); }
  const w = where.length ? `AND ${where.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT sip.product_id, pr.name AS product_name, pr.base_unit,
            SUM(sip.revenue)::numeric(14,2) AS revenue,
            SUM(sip.cost)::numeric(14,2) AS cost,
            SUM(sip.profit)::numeric(14,2) AS profit,
            SUM(sip.qty_base)::numeric(14,3) AS qty_base
       FROM v_sale_item_profit sip
       JOIN sale_items si ON si.id = sip.sale_item_id
       JOIN sales s ON s.id = si.sale_id
       JOIN products pr ON pr.id = sip.product_id
      WHERE 1=1 ${w}
      GROUP BY sip.product_id, pr.name, pr.base_unit
      ORDER BY profit DESC`,
    params
  );
  return rows;
};

const profitByDay = async ({ from, to }) => {
  const where = [];
  const params = [];
  if (from) { params.push(from); where.push(`fn_shop_date(s.sale_date) >= $${params.length}`); }
  if (to) { params.push(to); where.push(`fn_shop_date(s.sale_date) <= $${params.length}`); }
  const w = where.length ? `AND ${where.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT fn_shop_date(s.sale_date) AS sale_day,
            SUM(sip.revenue)::numeric(14,2) AS revenue,
            SUM(sip.cost)::numeric(14,2) AS cost,
            SUM(sip.profit)::numeric(14,2) AS profit,
            COUNT(DISTINCT s.id)::int AS invoices
       FROM v_sale_item_profit sip
       JOIN sale_items si ON si.id = sip.sale_item_id
       JOIN sales s ON s.id = si.sale_id
      WHERE 1=1 ${w}
      GROUP BY sale_day ORDER BY sale_day`,
    params
  );
  return rows;
};

const bestProducts = async ({ from, to, sortBy, limit }) => {
  const where = [];
  const params = [];
  if (from) { params.push(from); where.push(`fn_shop_date(s.sale_date) >= $${params.length}`); }
  if (to) { params.push(to); where.push(`fn_shop_date(s.sale_date) <= $${params.length}`); }
  const w = where.length ? `AND ${where.join(' AND ')}` : '';
  const orderCol = sortBy === 'profit' ? 'profit' : sortBy === 'qty' ? 'qty_base' : 'revenue';
  params.push(limit);
  const { rows } = await query(
    `SELECT sip.product_id, pr.name AS product_name, pr.base_unit,
            SUM(sip.revenue)::numeric(14,2) AS revenue,
            SUM(sip.cost)::numeric(14,2) AS cost,
            SUM(sip.profit)::numeric(14,2) AS profit,
            SUM(sip.qty_base)::numeric(14,3) AS qty_base
       FROM v_sale_item_profit sip
       JOIN sale_items si ON si.id = sip.sale_item_id
       JOIN sales s ON s.id = si.sale_id
       JOIN products pr ON pr.id = sip.product_id
      WHERE 1=1 ${w}
      GROUP BY sip.product_id, pr.name, pr.base_unit
      ORDER BY ${orderCol} DESC LIMIT $${params.length}`,
    params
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
  const { rows } = await query(`SELECT * FROM v_open_sales ORDER BY age_days DESC`);
  return rows;
};

const openPurchases = async () => {
  const { rows } = await query(`SELECT * FROM v_open_purchases ORDER BY age_days DESC`);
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
    `SELECT
       (SELECT COUNT(*)::int FROM sales WHERE status='active' AND deleted_at IS NULL AND fn_shop_date(sale_date)=fn_shop_date(now())) AS today_invoices,
       (SELECT COALESCE(SUM(total),0)::numeric(14,2) FROM sales WHERE status='active' AND deleted_at IS NULL AND fn_shop_date(sale_date)=fn_shop_date(now())) AS today_sales,
       (SELECT COALESCE(SUM(profit),0)::numeric(14,2) FROM v_sale_item_profit sip JOIN sale_items si ON si.id=sip.sale_item_id JOIN sales s ON s.id=si.sale_id WHERE fn_shop_date(s.sale_date)=fn_shop_date(now())) AS today_profit,
       (SELECT COALESCE(SUM(outstanding),0)::numeric(14,2) FROM v_open_sales) AS receivables,
       (SELECT COALESCE(SUM(outstanding),0)::numeric(14,2) FROM v_open_purchases) AS payables,
       (SELECT COUNT(*)::int FROM v_low_stock) AS low_stock_count,
       (SELECT COUNT(*)::int FROM v_expiring_stock) AS expiring_count,
       (SELECT COUNT(DISTINCT s.customer_id)::int FROM sales s
         WHERE s.status = 'active' AND s.deleted_at IS NULL AND s.customer_id IS NOT NULL
           AND s.due_date IS NOT NULL AND s.due_date < fn_shop_date(now())
           AND s.total - s.paid_amount - COALESCE((SELECT SUM(rt.total) FROM sale_returns rt WHERE rt.sale_id = s.id
                 AND rt.status = 'active' AND rt.deleted_at IS NULL AND rt.refund_mode = 'account_credit'), 0) > 0) AS overdue_customers`
  );
  return rows[0];
};

module.exports = {
  dailySales, profitByProduct, profitByDay, bestProducts,
  productStock, lowStock, expiringStock,
  customerAging, openSales, openPurchases, customerOverLimit,
  stockReconciliation, negativeStock, dashboardSales,
};
