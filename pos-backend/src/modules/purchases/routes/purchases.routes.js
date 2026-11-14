'use strict';

const router = require('express').Router();
const controller = require('../controllers/purchases.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/purchases.validator');

router.get('/', authenticate, requirePermission('purchase.view'), validate(v.listPurchasesSchema), controller.listPurchases);
router.post('/', authenticate, requirePermission('purchase.create'), validate(v.createPurchaseSchema), controller.createPurchase);
router.get('/:id', authenticate, requirePermission('purchase.view'), validate(v.idParam), controller.getPurchase);
router.patch('/:id', authenticate, requirePermission('purchase.create'), validate(v.updatePurchaseSchema), controller.updatePurchase);
router.post('/:id/void', authenticate, requirePermission('purchase.void'), validate(v.voidPurchaseSchema), controller.voidPurchase);

module.exports = router;
