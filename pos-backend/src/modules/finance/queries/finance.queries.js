'use strict';

// Parameterized SQL for expenses, cash book/summary, cash adjustments, day closings.

const db = require('../../../config/db');
const { query } = db;
const exec = (client) => client || db;

// ── Expense categories (seeded; list only) ───────────────────────────────
const listExpenseCategories = async () => {
  const { rows } = await query(
    `SELECT id, name, created_at FROM expense_categories WHERE deleted_at IS NULL ORDER BY name`
  );
  return rows;
};

// ── Expenses ──────────────────────────────────────────────────────────────
const listExpenses = async ({ categoryId, method, status, from, to, limit, offset }) => {
  const where = [`e.deleted_at IS NULL`];
  const params = [];
  if (categoryId) { params.push(categoryId); where.push(`e.category_id = $${params.length}`); }
  if (method) { params.push(method); where.push(`e.method = $${params.length}`); }
  if (status) { params.push(status); where.push(`e.status = $${params.length}`); }
  if (from) { params.push(from); where.push(`e.expense_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`e.expense_date <= $${params.length}`); }
  const w = where.join(' AND ');
  const { rows } = await query(
    `SELECT e.id, e.category_id, c.name AS category_name, e.expense_date, e.amount, e.method,
            e.payee, e.description, e.status, e.created_at
       FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE ${w} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: t } = await query(`SELECT COUNT(*)::int AS total FROM expenses e WHERE ${w}`, params);
  return { rows, total: t[0].total };
};

const findExpense = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT e.*, c.name AS category_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id
      WHERE e.id = $1 AND e.deleted_at IS NULL`,
    [id]
  );
  return rows[0] || null;
};

const insertExpense = async (e, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO expenses (category_id, expense_date, amount, method, payee, description, created_by)
     VALUES ($1, COALESCE($2, fn_shop_date(now())), $3, $4, $5, $6, $7) RETURNING *`,
    [e.categoryId, e.expenseDate || null, e.amount, e.method, e.payee || null, e.description || null, e.createdBy || null]
  );
  return rows[0];
};

const voidExpense = async (id, userId, reason, client) => {
  const { rows } = await exec(client).query(
    `UPDATE expenses SET status='void', voided_at=now(), voided_by=$2, void_reason=$3, updated_at=now()
      WHERE id=$1 AND status='active' AND deleted_at IS NULL RETURNING id`,
    [id, userId, reason]
  );
  return rows[0] || null;
};

// ── Cash book + summary ──────────────────────────────────────────────────
const cashBook = async ({ from, to, limit, offset }) => {
  const where = [];
  const params = [];
  if (from) { params.push(from); where.push(`txn_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`txn_date <= $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await query(
    `SELECT txn_date, txn_ts, direction, amount, source_type, source_id, doc_no
       FROM v_cash_book ${w} ORDER BY txn_date, txn_ts LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: t } = await query(`SELECT COUNT(*)::int AS total FROM v_cash_book ${w}`, params);
  return { rows, total: t[0].total };
};

const cashSummary = async (date, client) => {
  const { rows } = await exec(client).query(`SELECT * FROM fn_cash_summary($1)`, [date]);
  return rows[0];
};

// ── Cash adjustments ──────────────────────────────────────────────────────
const insertCashAdjustment = async (a, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO cash_adjustments (txn_date, direction, kind, amount, notes, created_by)
     VALUES (COALESCE($1, fn_shop_date(now())), $2, $3, $4, $5, $6) RETURNING *`,
    [a.txnDate || null, a.direction, a.kind, a.amount, a.notes || null, a.createdBy || null]
  );
  return rows[0];
};

const listCashAdjustments = async ({ from, to, limit, offset }) => {
  const where = [`deleted_at IS NULL`];
  const params = [];
  if (from) { params.push(from); where.push(`txn_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`txn_date <= $${params.length}`); }
  const w = where.join(' AND ');
  const { rows } = await query(
    `SELECT id, txn_date, direction, kind, amount, notes, created_by, created_at
       FROM cash_adjustments WHERE ${w} ORDER BY txn_date DESC, created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return { rows };
};

// ── Day closings ──────────────────────────────────────────────────────────
const DAY_COLS = `id, closing_date::text AS closing_date, opening_cash, expected_cash, counted_cash, difference, notes, closed_by, created_at`;

const listDayClosings = async ({ date, limit, offset }) => {
  const where = [`deleted_at IS NULL`];
  const params = [];
  if (date) { params.push(date); where.push(`closing_date = $${params.length}`); }
  const whereSql = where.join(' AND ');
  const { rows } = await query(
    `SELECT ${DAY_COLS} FROM day_closings WHERE ${whereSql}
      ORDER BY day_closings.closing_date DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const { rows: t } = await query(`SELECT COUNT(*)::int AS total FROM day_closings WHERE ${whereSql}`, params);
  return { rows, total: t[0].total };
};

const findDayClosing = async (id) => {
  const { rows } = await query(`SELECT ${DAY_COLS} FROM day_closings WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0] || null;
};

const findDayClosingByDate = async (date, client) => {
  const { rows } = await exec(client).query(`SELECT id FROM day_closings WHERE closing_date = $1 AND deleted_at IS NULL`, [date]);
  return rows[0] || null;
};

const insertDayClosing = async (d, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO day_closings (closing_date, opening_cash, expected_cash, counted_cash, notes, closed_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${DAY_COLS}`,
    [d.closingDate, d.openingCash, d.expectedCash, d.countedCash, d.notes || null, d.closedBy || null]
  );
  return rows[0];
};

/** A closed day later than this one (its opening cash was built on this day's count). */
const findLaterClosing = async (id, client) => {
  const { rows } = await exec(client).query(
    `SELECT l.closing_date::text AS closing_date
       FROM day_closings d JOIN day_closings l ON l.closing_date > d.closing_date AND l.deleted_at IS NULL
      WHERE d.id = $1 ORDER BY l.closing_date LIMIT 1`,
    [id]
  );
  return rows[0] || null;
};

const reopenDayClosing = async (id, client) => {
  const { rows } = await exec(client).query(
    `UPDATE day_closings SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, closing_date::text AS closing_date`,
    [id]
  );
  return rows[0] || null;
};

const todayShopDate = async (client) => {
  const { rows } = await exec(client).query(`SELECT fn_shop_date(now())::text AS d`);
  return rows[0].d;
};

module.exports = {
  listExpenseCategories,
  listExpenses, findExpense, insertExpense, voidExpense,
  cashBook, cashSummary,
  insertCashAdjustment, listCashAdjustments,
  listDayClosings, findDayClosing, findDayClosingByDate, insertDayClosing, findLaterClosing, reopenDayClosing, todayShopDate,
};
