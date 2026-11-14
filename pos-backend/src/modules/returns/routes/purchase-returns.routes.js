'use strict';

const router = require('express').Router();
const controller = require('../controllers/returns.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/returns.validator');

// Vendor-side returns: manager only (purchase_return.create / purchase.view).
router.get('/', authenticate, requirePermission('purchase.view'), validate(v.listPurchaseReturnsSchema), controller.listPurchaseReturns);
router.post('/', authenticate, requirePermission('purchase_return.create'), validate(v.createPurchaseReturnSchema), controller.createPurchaseReturn);
router.get('/:id', authenticate, requirePermission('purchase.view'), validate(v.idParam), controller.getPurchaseReturn);
router.post('/:id/void', authenticate, requirePermission('payment.void'), validate(v.voidSchema), controller.voidPurchaseReturn);

module.exports = router;
