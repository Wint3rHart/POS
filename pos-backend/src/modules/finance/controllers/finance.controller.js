'use strict';

const svc = require('../services/finance.service');
const asyncHandler = require('../../../utils/asyncHandler');

// Expense categories
exports.listExpenseCategories = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listExpenseCategories() });
});

// Expenses
exports.listExpenses = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listExpenses(req.query) });
});
exports.getExpense = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getExpense(req.params.id) });
});
exports.createExpense = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createExpense(req.body, req.user.id) });
});
exports.voidExpense = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidExpense(req.params.id, req.body, req.user.id) });
});

// Cash
exports.cashBook = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.cashBook(req.query) });
});
exports.cashSummary = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.cashSummary(req.query.date) });
});
exports.createCashAdjustment = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createCashAdjustment(req.body, req.user.id) });
});
exports.listCashAdjustments = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listCashAdjustments(req.query) });
});

// Day closings
exports.listDayClosings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listDayClosings(req.query) });
});
exports.getDayClosing = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getDayClosing(req.params.id) });
});
exports.closeDay = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.closeDay(req.body, req.user.id) });
});
exports.reopenDayClosing = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.reopenDayClosing(req.params.id) });
});
