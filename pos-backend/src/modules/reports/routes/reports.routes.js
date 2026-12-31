'use strict';

const router = require('express').Router();
const controller = require('../controllers/reports.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/reports.validator');

// All reports require report.view (manager / admin).
router.get('/dashboard', authenticate, requirePermission('report.view'), controller.dashboard);
router.get('/daily-sales', authenticate, requirePermission('report.view'), validate(v.dateRangeSchema), controller.dailySales);
router.get('/profit', authenticate, requirePermission('report.view'), validate(v.profitSchema), controller.profit);
router.get('/profit-loss', authenticate, requirePermission('report.view'), validate(v.dateRangeSchema), controller.profitLoss);
router.get('/stock-by-category', authenticate, requirePermission('report.view'), controller.stockByCategory);
router.get('/best-products', authenticate, requirePermission('report.view'), validate(v.bestProductsSchema), controller.bestProducts);
router.get('/stock', authenticate, requirePermission('report.view'), controller.productStock);
router.get('/low-stock', authenticate, requirePermission('report.view'), controller.lowStock);
router.get('/expiring', authenticate, requirePermission('report.view'), controller.expiringStock);
router.get('/customer-aging', authenticate, requirePermission('report.view'), controller.customerAging);
router.get('/open-sales', authenticate, requirePermission('report.view'), controller.openSales);
router.get('/open-purchases', authenticate, requirePermission('report.view'), controller.openPurchases);
router.get('/vendor-payables', authenticate, requirePermission('report.view'), controller.vendorPayables);
router.get('/due-reminders', authenticate, requirePermission('report.view'), controller.dueReminders);
router.get('/customer-over-limit', authenticate, requirePermission('report.view'), controller.customerOverLimit);
router.get('/stock-reconciliation', authenticate, requirePermission('report.view'), controller.stockReconciliation);
router.get('/negative-stock', authenticate, requirePermission('report.view'), controller.negativeStock);

module.exports = router;
