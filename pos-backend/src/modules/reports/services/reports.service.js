'use strict';

// Read-only reports. Each method maps a view (or small aggregate) to a clean DTO.

const q = require('../queries/reports.queries');
const fq = require('../../finance/queries/finance.queries'); // cash summary for the dashboard

const num = (v) => (v === null || v === undefined ? null : Number(v));

const dailySales = async ({ from, to }) => {
  const rows = await q.dailySales({ from, to });
  return rows.map((r) => ({
    saleDay: r.sale_day,
    saleType: r.sale_type,
    invoices: r.invoices,
    gross: num(r.gross),
    discount: num(r.discount),
    net: num(r.net),
    paidToDate: num(r.paid_to_date),
    onCreditToDate: num(r.on_credit_to_date),
  }));
};

const pct = (profit, revenue) => (Number(revenue) > 0 ? Math.round((Number(profit) / Number(revenue)) * 10000) / 100 : 0);
// Every profit row carries the same money columns so each report reads the same way:
//   grossSales - billDiscount - returns = revenue (net sales);  revenue - cost = profit
const money = (r) => ({
  grossSales: num(r.gross),
  billDiscount: num(r.discount),
  returns: num(r.returns),
  revenue: num(r.revenue),
  cost: num(r.cost),
  profit: num(r.profit),
  marginPct: pct(r.profit, r.revenue),
});

const profit = async ({ from, to, groupBy, categoryId }) => {
  if (groupBy === 'day') {
    return (await q.profitByDay({ from, to })).map((r) => ({ saleDay: r.sale_day, invoices: r.invoices, ...money(r) }));
  }
  if (groupBy === 'category') {
    return (await q.profitByCategory({ from, to })).map((r) => ({
      categoryId: r.category_id, categoryName: r.category_name, products: r.products, ...money(r),
    }));
  }
  return (await q.profitByProduct({ from, to, categoryId })).map((r) => ({
    productId: r.product_id, productName: r.product_name, baseUnit: r.base_unit,
    categoryId: r.category_id, categoryName: r.category_name, qtyBase: num(r.qty_base), ...money(r),
  }));
};

// Profit & loss statement, in the order a shopkeeper reads it.
const r2 = (n) => Math.round(n * 100) / 100;
const profitLoss = async ({ from, to }) => {
  const [t, exp, loss] = await Promise.all([q.profitLossTotals({ from, to }), q.expensesByCategory({ from, to }), q.stockLosses({ from, to })]);
  const grossSales = num(t.gross);
  const billDiscount = num(t.discount);
  const returns = num(t.returns);
  const netSales = r2(grossSales - billDiscount - returns);
  const costOfGoods = num(t.cost);
  const grossProfit = r2(netSales - costOfGoods);
  const expenses = exp.map((e) => ({ name: e.name, amount: num(e.amount) }));
  const totalExpenses = r2(expenses.reduce((a, e) => a + e.amount, 0));
  const stockWrittenOff = num(loss.written_off);
  const stockCorrections = num(loss.corrections);
  const netProfit = r2(grossProfit - totalExpenses - stockWrittenOff + stockCorrections);
  return {
    from: from || null, to: to || null,
    grossSales, billDiscount, returns, netSales, costOfGoods, grossProfit, grossMarginPct: pct(grossProfit, netSales),
    expenses, totalExpenses, stockWrittenOff, stockCorrections,
    netProfit, netMarginPct: pct(netProfit, netSales),
  };
};

const stockByCategory = async () =>
  (await q.stockByCategory()).map((r) => ({ categoryName: r.category_name, products: r.products, stockValue: num(r.stock_value) }));

const bestProducts = async ({ from, to, sortBy, limit }) => {
  const rows = await q.bestProducts({ from, to, sortBy, limit });
  return rows.map((r) => ({
    productId: r.product_id, productName: r.product_name, baseUnit: r.base_unit,
    categoryName: r.category_name, qtyBase: num(r.qty_base), ...money(r),
  }));
};

const productStock = async () => {
  const rows = await q.productStock();
  return rows.map((r) => ({
    productId: r.product_id,
    name: r.name,
    baseUnit: r.base_unit,
    reorderLevel: num(r.reorder_level),
    stockBase: num(r.stock_base),
    stockValue: num(r.stock_value),
  }));
};

const lowStock = async () => {
  const rows = await q.lowStock();
  return rows.map((r) => ({
    productId: r.product_id,
    name: r.name,
    baseUnit: r.base_unit,
    reorderLevel: num(r.reorder_level),
    stockBase: num(r.stock_base),
    stockValue: num(r.stock_value),
  }));
};

const expiringStock = async () => {
  const rows = await q.expiringStock();
  return rows.map((r) => ({
    batchId: r.batch_id,
    productId: r.product_id,
    name: r.name,
    expiryDate: r.expiry_date,
    qtyRemaining: num(r.qty_remaining),
    daysLeft: r.days_left,
  }));
};

const customerAging = async () => {
  const rows = await q.customerAging();
  return rows.map((r) => ({
    customerId: r.customer_id,
    customerName: r.customer_name,
    totalOutstanding: num(r.total_outstanding),
    d0_30: num(r.d0_30),
    d31_60: num(r.d31_60),
    d61_90: num(r.d61_90),
    d90Plus: num(r.d90_plus),
  }));
};

const openSales = async () => {
  const rows = await q.openSales();
  return rows.map((r) => ({
    saleId: r.sale_id,
    invoiceNo: r.invoice_no,
    customerId: r.customer_id,
    customerName: r.customer_name,
    saleDay: r.sale_day,
    total: num(r.total),
    paidAmount: num(r.paid_amount),
    returned: num(r.returned),
    outstanding: num(r.outstanding),
    ageDays: r.age_days,
  }));
};

const openPurchases = async () => {
  const rows = await q.openPurchases();
  return rows.map((r) => ({
    purchaseId: r.purchase_id,
    purchaseNo: r.purchase_no,
    vendorInvoiceNo: r.vendor_invoice_no,
    vendorId: r.vendor_id,
    vendorName: r.vendor_name,
    purchaseDate: r.purchase_date,
    total: num(r.total),
    paidAmount: num(r.paid_amount),
    returned: num(r.returned),
    outstanding: num(r.outstanding),
    ageDays: r.age_days,
  }));
};

const customerOverLimit = async () => {
  const rows = await q.customerOverLimit();
  return rows.map((r) => ({
    customerId: r.customer_id,
    name: r.name,
    creditLimit: num(r.credit_limit),
    balance: num(r.balance),
    overBy: num(r.over_by),
  }));
};

const stockReconciliation = async () => {
  const rows = await q.stockReconciliation();
  return rows.map((r) => ({
    batchId: r.batch_id,
    productId: r.product_id,
    cachedQty: num(r.cached_qty),
    movementsQty: num(r.movements_qty),
  }));
};

const negativeStock = async () => {
  const rows = await q.negativeStock();
  return rows.map((r) => ({
    batchId: r.batch_id,
    productId: r.product_id,
    name: r.name,
    qtyRemaining: num(r.qty_remaining),
  }));
};

const dashboard = async () => {
  const todayDate = await fq.todayShopDate();
  const [s, cash] = await Promise.all([q.dashboardSales(), fq.cashSummary(todayDate)]);
  return {
    date: todayDate,
    today: {
      invoices: s.today_invoices,
      sales: num(s.today_sales),
      profit: num(s.today_profit),
      cashOpening: num(cash && cash.opening_cash),
      cashIn: num(cash && cash.cash_in),
      cashOut: num(cash && cash.cash_out),
      cashExpected: num(cash && cash.expected_cash),
    },
    receivables: num(s.receivables),
    payables: num(s.payables),
    lowStockCount: s.low_stock_count,
    expiringCount: s.expiring_count,
    overdueCustomers: s.overdue_customers,
  };
};

module.exports = {
  dailySales, profit, profitLoss, stockByCategory, bestProducts,
  productStock, lowStock, expiringStock,
  customerAging, openSales, openPurchases, customerOverLimit,
  stockReconciliation, negativeStock, dashboard,
};
