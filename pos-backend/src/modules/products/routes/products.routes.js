'use strict';

const router = require('express').Router();
const controller = require('../controllers/products.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/products.validator');

// Static stock watch-lists BEFORE /:id so they don't get captured as an id.
router.get('/stock/low', authenticate, requirePermission('stock.view'), controller.lowStock);
router.get('/stock/expiring', authenticate, requirePermission('stock.view'), controller.expiringStock);

// Exact barcode lookup (scanner). Must come before /:id.
router.get('/by-barcode/:code', authenticate, requirePermission('product.view'), validate(v.barcodeParam), controller.getByBarcode);

// Products
router.get('/', authenticate, requirePermission('product.view'), validate(v.listProductsSchema), controller.listProducts);
router.post('/', authenticate, requirePermission('product.manage'), validate(v.createProductSchema), controller.createProduct);
router.get('/:id', authenticate, requirePermission('product.view'), validate(v.idParam), controller.getProduct);
router.patch('/:id', authenticate, requirePermission('product.manage'), validate(v.updateProductSchema), controller.updateProduct);
router.delete('/:id', authenticate, requirePermission('product.manage'), validate(v.idParam), controller.deleteProduct);

// Units of a product
router.get('/:id/units', authenticate, requirePermission('product.view'), validate(v.idParam), controller.listUnits);
router.post('/:id/units', authenticate, requirePermission('product.manage'), validate(v.createUnitSchema), controller.addUnit);
router.patch('/:id/units/:unitId', authenticate, requirePermission('product.manage'), validate(v.updateUnitSchema), controller.updateUnit);
router.delete('/:id/units/:unitId', authenticate, requirePermission('product.manage'), validate(v.unitParams), controller.deleteUnit);

// Stock of a product
router.get('/:id/stock', authenticate, requirePermission('stock.view'), validate(v.idParam), controller.getProductStock);
router.get('/:id/stock/movements', authenticate, requirePermission('stock.view'), validate(v.movementsSchema), controller.stockMovements);
router.post('/:id/stock/opening/bulk', authenticate, requirePermission('stock.adjust'), validate(v.bulkOpeningStockSchema), controller.openingStockBulk);
router.post('/:id/stock/opening', authenticate, requirePermission('stock.adjust'), validate(v.openingStockSchema), controller.openingStock);
router.post('/:id/stock/open-pack', authenticate, requirePermission('stock.adjust'), validate(v.openPackSchema), controller.openPack);
router.patch('/:id/stock/batches/:batchId/expiry', authenticate, requirePermission('stock.adjust'), validate(v.batchExpirySchema), controller.setBatchExpiry);
router.post('/:id/stock/adjust', authenticate, requirePermission('stock.adjust'), validate(v.adjustStockSchema), controller.adjustStock);

module.exports = router;
