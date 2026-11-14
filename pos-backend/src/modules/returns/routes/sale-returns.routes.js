'use strict';

const router = require('express').Router();
const controller = require('../controllers/returns.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/returns.validator');

// Customer-side returns. A cashier can process a return (sale_return.create);
// voiding one is a manager correction (payment.void).
router.get('/', authenticate, requirePermission('sale.view'), validate(v.listSaleReturnsSchema), controller.listSaleReturns);
router.post('/', authenticate, requirePermission('sale_return.create'), validate(v.createSaleReturnSchema), controller.createSaleReturn);
router.get('/:id', authenticate, requirePermission('sale.view'), validate(v.idParam), controller.getSaleReturn);
router.post('/:id/void', authenticate, requirePermission('payment.void'), validate(v.voidSchema), controller.voidSaleReturn);

module.exports = router;
