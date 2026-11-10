'use strict';

const router = require('express').Router();
const controller = require('../controllers/auth.controller');
const validate = require('../middlewares/validate');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');
const limiters = require('../middlewares/rateLimiters');
const v = require('../validators/auth.validator');

router.post('/login', limiters.login, validate(v.loginSchema), controller.login);
router.post('/refresh', validate(v.refreshSchema), controller.refresh);
router.post('/logout', validate(v.refreshSchema), controller.logout);

router.get('/me', authenticate, controller.me);
router.post('/change-password', authenticate, validate(v.changePasswordSchema), controller.changePassword);

// Only the shop owner (admin) can create staff accounts
router.post('/register', authenticate, authorize('admin'), validate(v.registerSchema), controller.register);

module.exports = router;
