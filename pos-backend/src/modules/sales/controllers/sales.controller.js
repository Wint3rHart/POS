'use strict';

const svc = require('../services/sales.service');
const asyncHandler = require('../../../utils/asyncHandler');

// ── Customers ────────────────────────────────────────────────────────────
exports.listCustomers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listCustomers(req.query) });
});
exports.getCustomer = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getCustomer(req.params.id) });
});
exports.createCustomer = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createCustomer(req.body, req.user.id) });
});
exports.updateCustomer = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateCustomer(req.params.id, req.body) });
});
exports.deleteCustomer = asyncHandler(async (req, res) => {
  await svc.deleteCustomer(req.params.id);
  res.json({ success: true, message: 'Customer deleted' });
});
exports.customerLedger = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.customerLedger(req.params.id) });
});
exports.customerOpenSales = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.customerOpenSales(req.params.id) });
});
exports.listCustomerPayments = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listCustomerPayments(req.params.id) });
});
exports.createPayment = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createPayment(req.params.id, req.body, req.user.id) });
});
exports.clearInvoices = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.clearInvoices(req.params.id, req.body) });
});

// ── Sales ────────────────────────────────────────────────────────────────
exports.listSales = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listSales(req.query) });
});
exports.getSale = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.getSale(req.params.id) });
});
exports.createSale = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await svc.createSale(req.body, req.user.id) });
});
exports.updateSale = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.updateSale(req.params.id, req.body) });
});
exports.voidSale = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidSale(req.params.id, req.body, req.user.id) });
});

// ── Payment void + special prices ────────────────────────────────────────
exports.voidCustomerPayment = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.voidCustomerPayment(req.params.id, req.params.paymentId, req.body, req.user.id) });
});
exports.listCustomerPrices = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.listCustomerPrices(req.params.id) });
});
exports.setCustomerPrice = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await svc.setCustomerPrice(req.params.id, req.params.unitId, req.body) });
});
exports.removeCustomerPrice = asyncHandler(async (req, res) => {
  await svc.removeCustomerPrice(req.params.id, req.params.unitId);
  res.json({ success: true, data: null });
});
