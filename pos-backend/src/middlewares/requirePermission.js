'use strict';

const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { query } = require('../config/db');

/**
 * Permission-based access control, backed by the DB function fn_has_permission.
 *
 *   router.post('/products', authenticate, requirePermission('product.manage'), handler)
 *
 * This matches the kirana role_permissions design: a user's role decides which
 * permissions they hold, and admin's role grants '*'. One DB call per check —
 * fine for a 3-user shop and always fresh (no stale JWT claims).
 *
 * For simple "admin-only" gates you can also use authorize('admin') below.
 */
module.exports = (perm) =>
  asyncHandler(async (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    const { rows } = await query('SELECT fn_has_permission($1, $2) AS ok', [req.user.id, perm]);
    if (!rows[0] || !rows[0].ok) {
      return next(ApiError.forbidden(`You do not have permission: ${perm}`));
    }
    next();
  });
