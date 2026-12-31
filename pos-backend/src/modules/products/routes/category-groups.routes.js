'use strict';

const router = require('express').Router();
const controller = require('../controllers/products.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/products.validator');

router.get('/', authenticate, requirePermission('product.view'), controller.listGroups);
router.post('/', authenticate, requirePermission('product.manage'), validate(v.createGroupSchema), controller.createGroup);
router.patch('/:id', authenticate, requirePermission('product.manage'), validate(v.updateGroupSchema), controller.updateGroup);
router.delete('/:id', authenticate, requirePermission('product.manage'), validate(v.idParam), controller.deleteGroup);

module.exports = router;
