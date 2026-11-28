'use strict';

const router = require('express').Router();
const controller = require('../controllers/auth.controller');
const validate = require('../../../middlewares/validate');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const limiters = require('../../../middlewares/rateLimiters');
const v = require('../validators/auth.validator');

router.post('/login', limiters.login, validate(v.loginSchema), controller.login);
router.post('/refresh', validate(v.refreshSchema), controller.refresh);
router.post('/logout', validate(v.refreshSchema), controller.logout);

router.get('/me', authenticate, controller.me);
router.post('/change-password', authenticate, validate(v.changePasswordSchema), controller.changePassword);

// Creating staff accounts needs the user.create permission (admin only, via '*').
router.post(
  '/register',
  authenticate,
  requirePermission('user.create'),
  validate(v.registerSchema),
  controller.register
);

// Staff administration (admin only, via '*').
router.get('/users', authenticate, requirePermission('user.create'), controller.listUsers);
router.patch('/users/:id/active', authenticate, requirePermission('user.create'), validate(v.setActiveSchema), controller.setUserActive);
router.post('/users/:id/reset-password', authenticate, requirePermission('user.create'), validate(v.resetPasswordSchema), controller.resetUserPassword);

module.exports = router;
