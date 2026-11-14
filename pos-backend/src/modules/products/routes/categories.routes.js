'use strict';

const router = require('express').Router();
const controller = require('../controllers/products.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/products.validator');

router.get('/', authenticate, requirePermission('product.view'), controller.listCategories);
router.post('/', authenticate, requirePermission('product.manage'), validate(v.createCategorySchema), controller.createCategory);
router.patch('/:id', authenticate, requirePermission('product.manage'), validate(v.updateCategorySchema), controller.updateCategory);
router.delete('/:id', authenticate, requirePermission('product.manage'), validate(v.updateCategorySchema), controller.deleteCategory);

module.exports = router;
