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

  req.user = { id: user.id, username: user.username, role: user.role };
  next();
});
