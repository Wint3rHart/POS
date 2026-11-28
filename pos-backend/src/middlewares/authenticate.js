'use strict';

const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const tokenService = require('../modules/login/services/token.service');
const userQueries = require('../modules/login/queries/user.queries');

/** Requires `Authorization: Bearer <accessToken>`; attaches req.user. */
module.exports = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized('Missing or malformed Authorization header');

  const payload = tokenService.verifyAccessToken(token);

  // Re-check DB so deactivated/deleted users lose access immediately (cheap for a small user base).
  const user = await userQueries.findById(payload.sub);
  if (!user || !user.is_active) throw ApiError.unauthorized('Account unavailable');

  // A password change / admin reset invalidates access tokens issued before it.
  if (user.password_changed_at && payload.pca !== undefined && payload.pca !== new Date(user.password_changed_at).getTime()) {
    throw ApiError.unauthorized('Session expired; please log in again');
  }

  // Forced first-login password change: until it is done, only these endpoints work.
  if (user.must_change_password) {
    const path = (req.baseUrl + req.path).replace(/\/+$/, '');
    const allowed = ['/api/auth/change-password', '/api/auth/me', '/api/auth/logout'];
    if (!allowed.includes(path)) {
      throw ApiError.forbidden('You must change your password before using the system (POST /api/auth/change-password)');
    }
  }

  req.user = { id: user.id, username: user.username, role: user.role };
  next();
});
