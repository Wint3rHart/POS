'use strict';

const router = require('express').Router();

router.get('/health', (req, res) => res.json({ success: true, status: 'ok', uptime: process.uptime() }));

router.use('/auth', require('../modules/login/routes/auth.routes'));
// Everything below requires login. Idempotency runs AFTER authentication so a
// replayed response can never be served to (or leaked across) unauthenticated callers.
const authenticate = require('../middlewares/authenticate');
const idempotency = require('../middlewares/idempotency');
router.use(['/categories', '/category-groups', '/products', '/vendors', '/purchases', '/customers', '/sales',
  '/sale-returns', '/purchase-returns', '/expenses', '/cash', '/day-closings', '/reports'], authenticate, idempotency);

router.use('/categories', require('../modules/products/routes/categories.routes'));
router.use('/category-groups', require('../modules/products/routes/category-groups.routes'));
router.use('/products', require('../modules/products/routes/products.routes'));
router.use('/vendors', require('../modules/purchases/routes/vendors.routes'));
router.use('/purchases', require('../modules/purchases/routes/purchases.routes'));
router.use('/customers', require('../modules/sales/routes/customers.routes'));
router.use('/sales', require('../modules/sales/routes/sales.routes'));
router.use('/sale-returns', require('../modules/returns/routes/sale-returns.routes'));
router.use('/purchase-returns', require('../modules/returns/routes/purchase-returns.routes'));
router.use('/expenses', require('../modules/finance/routes/expenses.routes'));
router.use('/cash', require('../modules/finance/routes/cash.routes'));
router.use('/day-closings', require('../modules/finance/routes/day-closings.routes'));
router.use('/reports', require('../modules/reports/routes/reports.routes'));
// Future modules:
//   router.use('/sync', require('../modules/sync/routes/sync.routes'));

module.exports = router;
