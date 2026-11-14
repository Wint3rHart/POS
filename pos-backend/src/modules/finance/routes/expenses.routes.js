'use strict';

const router = require('express').Router();
const controller = require('../controllers/finance.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/finance.validator');

// Categories list is registered before /:id so the literal path wins.
router.get('/categories', authenticate, requirePermission('cash.view'), controller.listExpenseCategories);

router.get('/', authenticate, requirePermission('cash.view'), validate(v.listExpensesSchema), controller.listExpenses);
router.post('/', authenticate, requirePermission('expense.create'), validate(v.createExpenseSchema), controller.createExpense);
router.get('/:id', authenticate, requirePermission('cash.view'), validate(v.idParam), controller.getExpense);
router.post('/:id/void', authenticate, requirePermission('expense.void'), validate(v.voidExpenseSchema), controller.voidExpense);

module.exports = router;
