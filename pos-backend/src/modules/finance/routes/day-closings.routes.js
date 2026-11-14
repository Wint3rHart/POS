'use strict';

const router = require('express').Router();
const controller = require('../controllers/finance.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/finance.validator');

// Closing a day freezes it (trg_day_lock). Reopening soft-deletes the close.
router.get('/', authenticate, requirePermission('cash.view'), validate(v.listDayClosingsSchema), controller.listDayClosings);
router.post('/', authenticate, requirePermission('day.close'), validate(v.createDayClosingSchema), controller.closeDay);
router.get('/:id', authenticate, requirePermission('cash.view'), validate(v.idParam), controller.getDayClosing);
router.post('/:id/reopen', authenticate, requirePermission('day.close'), validate(v.idParam), controller.reopenDayClosing);

module.exports = router;
