'use strict';

const svc = require('../services/reports.service');
const asyncHandler = require('../../../utils/asyncHandler');

exports.dashboard = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.dashboard() });
});
exports.dailySales = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.dailySales(req.query) });
});
exports.profit = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.profit(req.query) });
});
exports.profitLoss = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.profitLoss(req.query) });
});
exports.stockByCategory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.stockByCategory() });
});
exports.bestProducts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.bestProducts(req.query) });
});
exports.productStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.productStock() });
});
exports.lowStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.lowStock() });
});
exports.expiringStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.expiringStock() });
});
exports.customerAging = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.customerAging() });
});
exports.openSales = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.openSales() });
});
exports.openPurchases = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.openPurchases() });
});
exports.customerOverLimit = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.customerOverLimit() });
});
exports.stockReconciliation = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.stockReconciliation() });
});
exports.vendorPayables = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.vendorPayables() });
});
exports.dueReminders = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.dueReminders() });
});
exports.negativeStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.negativeStock() });
});
