'use strict';

const router = require('express').Router();

router.get('/health', (req, res) => res.json({ success: true, status: 'ok', uptime: process.uptime() }));

router.use('/auth', require('../modules/login/routes/auth.routes'));
router.use('/categories', require('../modules/products/routes/categories.routes'));
router.use('/products', require('../modules/products/routes/products.routes'));
router.use('/vendors', require('../modules/purchases/routes/vendors.routes'));
router.use('/purchases', require('../modules/purchases/routes/purchases.routes'));
// Future modules:
//   router.use('/sales',    require('../modules/sales/routes/sales.routes'));

module.exports = router;
