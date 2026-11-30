'use strict';

// Expenses + cash book + cash adjustments + day closing.
//
// The cash book (v_cash_book) is the single source of truth for the drawer:
//   in  = customer cash payments, purchase-return cash refunds, owner deposits
//   out = vendor cash payments, expenses (cash), sale-return cash refunds, owner withdrawals
// fn_cash_summary(date) rolls that up with the last closing's counted cash to give
// the expected drawer total. Closing a day freezes it (trg_day_lock) and records
// the counted-vs-expected difference.

const { withWriteTx } = require('../../../config/db');
const q = require('../queries/finance.queries');
const ApiError = require('../../../utils/ApiError');

const round2 = (n) => Math.round(n * 100) / 100;

// ── Expense categories ───────────────────────────────────────────────────
const listExpenseCategories = async () => (await q.listExpenseCategories()).map((r) => ({ id: r.id, name: r.name }));

// ── Expenses ──────────────────────────────────────────────────────────────
const listExpenses = async ({ categoryId, method, status, from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listExpenses({ categoryId, method, status, from, to, limit, offset });
  return {
    items: rows.map((r) => ({
      id: r.id,
      categoryId: r.category_id,
      categoryName: r.category_name,
      expenseDate: r.expense_date,
      amount: Number(r.amount),
      method: r.method,
      payee: r.payee,
      description: r.description,
      status: r.status,
      createdAt: r.created_at,
    })),
    total,
    page,
    limit,
  };
};

const getExpense = async (id, client) => {
  const e = await q.findExpense(id, client);
  if (!e) throw ApiError.notFound('Expense not found');
  return {
    id: e.id,
    categoryId: e.category_id,
    categoryName: e.category_name,
    expenseDate: e.expense_date,
    amount: Number(e.amount),
    method: e.method,
    payee: e.payee,
    description: e.description,
    status: e.status,
    voidReason: e.void_reason,
    createdAt: e.created_at,
  };
};

const createExpense = async (body, userId) =>
  withWriteTx(async (client) => {
    const e = await q.insertExpense({ ...body, createdBy: userId }, client);
    return getExpense(e.id, client); // same TX client: the row is not committed yet
  });

const voidExpense = async (id, { reason }, userId) => {
  const r = await withWriteTx((c) => q.voidExpense(id, userId, reason, c));
  if (!r) throw ApiError.notFound('Expense not found (or already void)');
  return { id: r.id, status: 'void', reason };
};

// ── Cash ──────────────────────────────────────────────────────────────────
const cashBook = async ({ from, to, page = 1, limit = 200 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.cashBook({ from, to, limit, offset });
  return {
    items: rows.map((r) => ({
      txnDate: r.txn_date,
      txnTs: r.txn_ts,
      direction: r.direction,
      amount: Number(r.amount),
      sourceType: r.source_type,
      sourceId: r.source_id,
      docNo: r.doc_no,
    })),
    total,
    page,
    limit,
  };
};

const cashSummary = async (date) => {
  const s = await q.cashSummary(date);
  return {
    date,
    openingCash: Number(s.opening_cash),
    cashIn: Number(s.cash_in),
    cashOut: Number(s.cash_out),
    expectedCash: Number(s.expected_cash),
  };
};

const createCashAdjustment = async (body, userId) =>
  withWriteTx(async (client) => {
    // direction is fixed for deposits/withdrawals; 'adjustment' picks either.
    let direction = body.direction;
    if (body.kind === 'owner_deposit') direction = 'in';
    else if (body.kind === 'owner_withdrawal') direction = 'out';
    else if (!direction) {
      throw ApiError.badRequest('An "adjustment" needs a direction (in or out)');
    }
    const a = await q.insertCashAdjustment(
      { kind: body.kind, direction, amount: body.amount, notes: body.notes, txnDate: body.txnDate, createdBy: userId },
      client
    );
    return {
      id: a.id,
      txnDate: a.txn_date,
      direction: a.direction,
      kind: a.kind,
      amount: Number(a.amount),
      notes: a.notes,
      createdAt: a.created_at,
    };
  });

const listCashAdjustments = async ({ from, to, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows } = await q.listCashAdjustments({ from, to, limit, offset });
  return {
    items: rows.map((r) => ({
      id: r.id,
      txnDate: r.txn_date,
      direction: r.direction,
      kind: r.kind,
      amount: Number(r.amount),
      notes: r.notes,
      createdBy: r.created_by,
      createdAt: r.created_at,
    })),
    page,
    limit,
  };
};

// ── Day closings ──────────────────────────────────────────────────────────
const listDayClosings = async ({ date, page = 1, limit = 50 }) => {
  const offset = (page - 1) * limit;
  const { rows, total } = await q.listDayClosings({ date, limit, offset });
  return {
    items: rows.map((r) => ({
      id: r.id,
      closingDate: r.closing_date,
      openingCash: Number(r.opening_cash),
      expectedCash: Number(r.expected_cash),
      countedCash: Number(r.counted_cash),
      difference: Number(r.difference),
      notes: r.notes,
      closedBy: r.closed_by,
      createdAt: r.created_at,
    })),
    total,
    page,
    limit,
  };
};

const getDayClosing = async (id) => {
  const d = await q.findDayClosing(id);
  if (!d) throw ApiError.notFound('Day closing not found');
  return {
    id: d.id,
    closingDate: d.closing_date,
    openingCash: Number(d.opening_cash),
    expectedCash: Number(d.expected_cash),
    countedCash: Number(d.counted_cash),
    difference: Number(d.difference),
    notes: d.notes,
    closedBy: d.closed_by,
    createdAt: d.created_at,
  };
};

const closeDay = async (body, userId) =>
  withWriteTx(async (client) => {
    const today = await q.todayShopDate(client);
    if (body.closingDate > today) {
      throw ApiError.badRequest('You cannot close a future day');
    }
    const existing = await q.findDayClosingByDate(body.closingDate, client);
    if (existing) throw ApiError.conflict(`Day ${body.closingDate} is already closed`);

    const s = await q.cashSummary(body.closingDate, client);
    const d = await q.insertDayClosing(
      {
        closingDate: body.closingDate,
        openingCash: round2(Number(s.opening_cash)),
        expectedCash: round2(Number(s.expected_cash)),
        countedCash: body.countedCash,
        notes: body.notes,
        closedBy: userId,
      },
      client
    );
    // Once committed, trg_day_lock freezes every cash-bearing table for this date.
    return {
      id: d.id,
      closingDate: d.closing_date,
      openingCash: Number(d.opening_cash),
      cashIn: Number(s.cash_in),
      cashOut: Number(s.cash_out),
      expectedCash: Number(d.expected_cash),
      countedCash: Number(d.counted_cash),
      difference: Number(d.difference),
      notes: d.notes,
    };
  });

const reopenDayClosing = async (id) => {
  const r = await withWriteTx(async (c) => {
    // Later days start from this day's counted cash, so reopen the newest closed day first.
    const later = await q.findLaterClosing(id, c);
    if (later) throw ApiError.conflict(`${later.closing_date} is closed after this day. Reopen the later day first, then this one.`);
    return q.reopenDayClosing(id, c);
  });
  if (!r) throw ApiError.notFound('Day closing not found (or already reopened)');
  return { id: r.id, closingDate: r.closing_date, status: 'reopened' };
};

module.exports = {
  listExpenseCategories,
  listExpenses, getExpense, createExpense, voidExpense,
  cashBook, cashSummary, createCashAdjustment, listCashAdjustments,
  listDayClosings, getDayClosing, closeDay, reopenDayClosing,
};
