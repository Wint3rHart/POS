'use strict';

const svc = require('../services/products.service');
const asyncHandler = require('../../../utils/asyncHandler');

// ── Category groups ──────────────────────────────────────────────────────
exports.listGroups = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listGroups() });
});
exports.createGroup = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createGroup(req.body) });
});
exports.updateGroup = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateGroup(req.params.id, req.body) });
});
exports.deleteGroup = asyncHandler(async (req, res) => {
  const r = await svc.deleteGroup(req.params.id);
  res.json({ success: true, message: 'Group deleted', data: r });
});

// ── Categories ───────────────────────────────────────────────────────────
exports.listCategories = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listCategories() });
});
exports.createCategory = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createCategory(req.body) });
});
exports.updateCategory = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateCategory(req.params.id, req.body) });
});
exports.deleteCategory = asyncHandler(async (req, res) => {
  const r = await svc.deleteCategory(req.params.id, { detach: req.query.detach === true });
  res.json({ success: true, message: 'Category deleted', data: r });
});

// ── Products ─────────────────────────────────────────────────────────────
exports.listProducts = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listProducts(req.query) });
});
exports.getProduct = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getProduct(req.params.id) });
});
exports.getByBarcode = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getByBarcode(req.params.code) });
});
exports.createProduct = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createProduct(req.body) });
});
exports.updateProduct = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateProduct(req.params.id, req.body) });
});
exports.deleteProduct = asyncHandler(async (req, res) => {
  await svc.deleteProduct(req.params.id);
  res.json({ success: true, message: 'Product deleted' });
});

// ── Units ────────────────────────────────────────────────────────────────
exports.listUnits = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getUnits(req.params.id) });
});
exports.addUnit = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.addUnit(req.params.id, req.body) });
});
exports.updateUnit = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateUnit(req.params.id, req.params.unitId, req.body) });
});
exports.deleteUnit = asyncHandler(async (req, res) => {
  await svc.deleteUnit(req.params.id, req.params.unitId);
  res.json({ success: true, message: 'Unit deleted' });
});

// ── Stock ────────────────────────────────────────────────────────────────
exports.getProductStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getProductStock(req.params.id) });
});
exports.stockMovements = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listStockMovements(req.params.id, req.query) });
});
exports.openingStock = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await svc.openingStock(req.params.id, req.body, req.user.id),
  });
});
exports.openingStockBulk = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await svc.openingStockBulk(req.params.id, req.body, req.user.id),
  });
});
exports.adjustStock = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await svc.adjustStock(req.params.id, req.body, req.user.id),
  });
});
exports.setBatchExpiry = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.setBatchExpiry(req.params.id, req.params.batchId, req.body) });
});
exports.openPack = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await svc.openPack(req.params.id, req.body, req.user.id),
  });
});
exports.lowStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.lowStock() });
});
exports.expiringStock = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.expiringStock() });
});
