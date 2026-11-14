'use strict';

const router = require('express').Router();
const controller = require('../controllers/sales.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/sales.validator');

router.get('/', authenticate, requirePermission('sale.view'), validate(v.listSalesSchema), controller.listSales);
router.post('/', authenticate, requirePermission('sale.create'), validate(v.createSaleSchema), controller.createSale);
router.get('/:id', authenticate, requirePermission('sale.view'), validate(v.idParam), controller.getSale);
router.patch('/:id', authenticate, requirePermission('sale.create'), validate(v.updateSaleSchema), controller.updateSale);
router.post('/:id/void', authenticate, requirePermission('sale.void'), validate(v.voidSaleSchema), controller.voidSale);

module.exports = router;
