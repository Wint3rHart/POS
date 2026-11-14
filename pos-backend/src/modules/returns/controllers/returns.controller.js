'use strict';

const svc = require('../services/returns.service');
const asyncHandler = require('../../../utils/asyncHandler');

// ── Sale returns ──────────────────────────────────────────────────────────
exports.listSaleReturns = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listSaleReturns(req.query) });
});
exports.getSaleReturn = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getSaleReturn(req.params.id) });
});
exports.createSaleReturn = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createSaleReturn(req.body, req.user.id) });
});
exports.voidSaleReturn = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidSaleReturn(req.params.id, req.body, req.user.id) });
});

// ── Purchase returns ──────────────────────────────────────────────────────
exports.listPurchaseReturns = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listPurchaseReturns(req.query) });
});
exports.getPurchaseReturn = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getPurchaseReturn(req.params.id) });
});
exports.createPurchaseReturn = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createPurchaseReturn(req.body, req.user.id) });
});
exports.voidPurchaseReturn = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidPurchaseReturn(req.params.id, req.body, req.user.id) });
});
