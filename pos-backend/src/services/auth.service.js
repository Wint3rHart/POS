'use strict';

const config = require('../config/env');
const { withTransaction } = require('../config/db');
const userQueries = require('../queries/user.queries');
const refreshQueries = require('../queries/refreshToken.queries');
const passwordService = require('./password.service');
const tokenService = require('./token.service');
const ApiError = require('../utils/ApiError');

const INVALID_CREDENTIALS = 'Invalid username or password';

const toPublicUser = (u) => ({
  id: u.id,
  fullName: u.name,          // superstore users.name
  username: u.username,
  role: u.role,
  isActive: u.is_active,
  lastLoginAt: u.last_login_at,
  createdAt: u.created_at,
});

/** Creates access + refresh token pair and persists the refresh token hash. */
const issueTokens = async (user, meta, client) => {
  const refresh = tokenService.generateRefreshToken();
  const row = await refreshQueries.create(
    {
      userId: user.id,
      tokenHash: refresh.hash,
      expiresAt: tokenService.refreshExpiryDate(),
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
    client
  );
  return {
    tokens: {
      accessToken: tokenService.signAccessToken(user),
      refreshToken: refresh.raw,
      tokenType: 'Bearer',
      expiresIn: config.jwt.accessExpiresIn,
    },
    refreshTokenId: row.id,
  };
};

const login = async ({ username, password }, meta) => {
  const user = await userQueries.findByUsername(username);

  if (!user) {
    await passwordService.verifyDummy(password);
    throw ApiError.unauthorized(INVALID_CREDENTIALS);
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    throw ApiError.locked('Account temporarily locked due to too many failed attempts. Try again later.');
  }

  const ok = await passwordService.verify(user.password_hash, password);
  if (!ok) {
    await userQueries.registerFailedLogin(
      user.id,
      config.security.maxFailedLogins,
      config.security.lockMinutes
    );
    throw ApiError.unauthorized(INVALID_CREDENTIALS);
  }

  if (!user.is_active) throw ApiError.forbidden('This account has been deactivated');

  await userQueries.registerSuccessfulLogin(user.id);
  const { tokens } = await issueTokens(user, meta);
  return { user: toPublicUser(user), ...tokens };
};

/** Refresh-token rotation with reuse detection. */
const refresh = async (rawToken, meta) => {
  let reuseDetectedFor = null;

  const result = await withTransaction(async (client) => {
    const hash = tokenService.hashRefreshToken(rawToken);
    const stored = await refreshQueries.findByHashForUpdate(hash, client);

    if (!stored) throw ApiError.unauthorized('Invalid refresh token');

    if (stored.revoked_at) {
      reuseDetectedFor = stored.user_id; // handled after the transaction ends
      return null;
    }

    if (new Date(stored.expires_at) < new Date()) {
      throw ApiError.unauthorized('Refresh token expired');
    }

    const user = await userQueries.findById(stored.user_id, client);
    if (!user || !user.is_active) throw ApiError.unauthorized('Account unavailable');

    const { tokens, refreshTokenId } = await issueTokens(user, meta, client);
    await refreshQueries.revoke(stored.id, refreshTokenId, client);

    return { user: toPublicUser(user), ...tokens };
  });

  if (reuseDetectedFor) {
    // A revoked token being reused => likely stolen. Kill every session for this user.
    // (Done outside the transaction so the revocation is committed, not rolled back.)
    await refreshQueries.revokeAllForUser(reuseDetectedFor);
    throw ApiError.unauthorized('Refresh token reuse detected. Please log in again.');
  }

  return result;
};

const logout = async (rawToken) => {
  await refreshQueries.revokeByHash(tokenService.hashRefreshToken(rawToken));
};

const getProfile = async (userId) => {
  const user = await userQueries.findById(userId);
  if (!user) throw ApiError.notFound('User not found');
  return toPublicUser(user);
};

/** Admin-only: create staff accounts (manager / cashier). */
const createUser = async ({ fullName, username, password, role }) => {
  const existing = await userQueries.findByUsername(username);
  if (existing) throw ApiError.conflict('Username already taken');

  const passwordHash = await passwordService.hash(password);
  const user = await userQueries.create({ name: fullName, username, passwordHash, role });
  return toPublicUser(user);
};

const changePassword = async (userId, { currentPassword, newPassword }) => {
  const user = await userQueries.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  const ok = await passwordService.verify(user.password_hash, currentPassword);
  if (!ok) throw ApiError.unauthorized('Current password is incorrect');

  const newHash = await passwordService.hash(newPassword);
  await withTransaction(async (client) => {
    await userQueries.updatePassword(userId, newHash, client);
    await refreshQueries.revokeAllForUser(userId, client); // force re-login everywhere
  });
};

module.exports = { login, refresh, logout, getProfile, createUser, changePassword };
