'use strict';

const { z } = require('zod');

const uuid = z.string().uuid('id must be a UUID');
const { dateStr: makeDateStr } = require('../../../utils/dateStr');
const dateStr = makeDateStr('date');
const payMethod = z.enum(['cash', 'bank', 'other']);

// ── Expenses ──────────────────────────────────────────────────────────────
const createExpenseSchema = z.object({
  body: z.object({
    categoryId: uuid,
    amount: z.number().positive('amount must be > 0'),
    method: payMethod.optional().default('cash'),
    payee: z.string().trim().max(150).optional(),
    description: z.string().max(500).optional(),
    expenseDate: dateStr.optional(),
  }),
});

const listExpensesSchema = z.object({
  query: z.object({
    categoryId: uuid.optional(),
    method: payMethod.optional(),
    status: z.enum(['active', 'void']).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

const voidExpenseSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ reason: z.string().trim().min(1, 'reason is required').max(300) }),
});

// ── Cash ──────────────────────────────────────────────────────────────────
const cashBookSchema = z.object({
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  }),
});

const cashSummarySchema = z.object({ query: z.object({ date: dateStr }) });

const createCashAdjustmentSchema = z.object({
  body: z.object({
    kind: z.enum(['owner_deposit', 'owner_withdrawal', 'adjustment']),
    amount: z.number().positive('amount must be > 0'),
    // direction is derived for deposits/withdrawals; required only for 'adjustment'
    direction: z.enum(['in', 'out']).optional(),
    notes: z.string().max(500).optional(),
    txnDate: dateStr.optional(),
  }),
});

const listCashAdjustmentsSchema = z.object({
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

// ── Day closings ──────────────────────────────────────────────────────────
const createDayClosingSchema = z.object({
  body: z.object({
    closingDate: dateStr,
    countedCash: z.number(), // may be negative when the books expect a negative drawer
    notes: z.string().max(500).optional(),
  }),
});

const listDayClosingsSchema = z.object({
  query: z.object({
    date: dateStr.optional(), // only the closing for this exact day (used to tell if a day is already closed)
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});

const idParam = z.object({ params: z.object({ id: uuid }) });

module.exports = {
  createExpenseSchema, listExpensesSchema, voidExpenseSchema,
  cashBookSchema, cashSummarySchema, createCashAdjustmentSchema, listCashAdjustmentsSchema,
  createDayClosingSchema, listDayClosingsSchema, idParam,
};
