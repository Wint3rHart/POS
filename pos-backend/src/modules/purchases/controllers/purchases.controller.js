'use strict';

const svc = require('../services/purchases.service');
const asyncHandler = require('../../../utils/asyncHandler');

// ── Vendors ──────────────────────────────────────────────────────────────
exports.listVendors = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listVendors(req.query) });
});
exports.getVendor = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getVendor(req.params.id) });
});
exports.createVendor = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createVendor(req.body, req.user.id) });
});
exports.updateVendor = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateVendor(req.params.id, req.body) });
});
exports.deleteVendor = asyncHandler(async (req, res) => {
  await svc.deleteVendor(req.params.id);
  res.json({ success: true, message: 'Vendor deleted' });
});
exports.vendorLedger = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.vendorLedger(req.params.id) });
});
exports.vendorOpenPurchases = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.vendorOpenPurchases(req.params.id) });
});
exports.listVendorPayments = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listVendorPayments(req.params.id) });
});
exports.createPayment = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createPayment(req.params.id, req.body, req.user.id) });
});

// ── Purchases ────────────────────────────────────────────────────────────
exports.listPurchases = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listPurchases(req.query) });
});
exports.getPurchase = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getPurchase(req.params.id) });
});
exports.createPurchase = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createPurchase(req.body, req.user.id) });
});
exports.updatePurchase = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updatePurchase(req.params.id, req.body) });
});
exports.voidPurchase = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidPurchase(req.params.id, req.body, req.user.id) });
});

exports.clearBills = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.clearBills(req.params.id, req.body, req.user.id) });
});
exports.voidVendorPayment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidVendorPayment(req.params.id, req.params.paymentId, req.body, req.user.id) });
});
exports.listAdvanceUses = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listAdvanceUses(req.params.id) });
});
