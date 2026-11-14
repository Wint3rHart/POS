'use strict';

const ApiError = require('../utils/ApiError');

/**
 * Simple role-based gate, kept for convenience on admin-only routes:
 *   router.post('/x', authenticate, authorize('admin'), handler)
 *
 * Prefer requirePermission('<perm>') for new routes — it uses the kirana
 * role_permissions table and is finer-grained.
 */
module.exports = (...allowedRoles) => (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (!allowedRoles.includes(req.user.role)) {
    return next(ApiError.forbidden('You do not have permission to perform this action'));
  }
  next();
};
