'use strict';

const ApiError = require('../utils/ApiError');

/** Role-based access control: authorize('admin', 'manager') */
module.exports = (...allowedRoles) => (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (!allowedRoles.includes(req.user.role)) {
    return next(ApiError.forbidden('You do not have permission to perform this action'));
  }
  next();
};
