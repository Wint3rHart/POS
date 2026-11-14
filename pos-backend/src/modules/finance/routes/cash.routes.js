'use strict';

const router = require('express').Router();
const controller = require('../controllers/finance.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/finance.validator');

// The drawer: every cash in/out, plus the expected-cash rollup for a day.
router.get('/book', authenticate, requirePermission('cash.view'), validate(v.cashBookSchema), controller.cashBook);
router.get('/summary', authenticate, requirePermission('cash.view'), validate(v.cashSummarySchema), controller.cashSummary);
router.get('/adjustments', authenticate, requirePermission('cash.view'), validate(v.listCashAdjustmentsSchema), controller.listCashAdjustments);
router.post('/adjustments', authenticate, requirePermission('cash_adjustment.create'), validate(v.createCashAdjustmentSchema), controller.createCashAdjustment);

module.exports = router;
