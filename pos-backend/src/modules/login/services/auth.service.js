'use strict';

const config = require('../../../config/env');
const { withWriteTx } = require('../../../config/db');
const userQueries = require('../queries/user.queries');
const sessionQueries = require('../queries/session.queries');
const deviceQueries = require('../queries/device.queries');
const passwordService = require('./password.service');
const tokenService = require('./token.service');
const ApiError = require('../../../utils/ApiError');

// One message for every failure (unknown user, wrong password, locked) so login cannot be used
// to discover which usernames exist.
const INVALID_CREDENTIALS = 'Invalid username or password';

const toPublicUser = (u) => ({
  id: u.id,
  fullName: u.name,
  username: u.username,
  role: u.role,
  isActive: u.is_active,
  lastLoginAt: u.last_login_at,
  createdAt: u.created_at,
});

/** Creates access + refresh token pair and persists the refresh token hash as a session. */
const issueTokens = async (user, meta, client) => {
  const refresh = tokenService.generateRefreshToken();
  const row = await sessionQueries.create(
    {
      userId: user.id,
      tokenHash: refresh.hash,
      expiresAt: tokenService.refreshExpiryDate(),
      ip: meta.ip,
      userAgent: meta.userAgent,
      deviceId: meta.deviceId,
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
    sessionId: row.id,
  };
};

const login = async ({ username, password }, meta) => {
  // Reads happen outside the write transaction (cheap, and we don't want to
  // hold the advisory lock during the slow argon2 verify).
  const user = await userQueries.findByUsername(username);

  if (!user) {
    await passwordService.verifyDummy(password); // equalise timing so username probing is hard
    throw ApiError.unauthorized(INVALID_CREDENTIALS);
  }

  // Account lockout has been removed: a wrong password never locks the account (any old lock is ignored).

  const ok = await passwordService.verify(user.password_hash, password);
  if (!ok) {
    throw ApiError.unauthorized(INVALID_CREDENTIALS);
  }

  if (!user.is_active) throw ApiError.forbidden('This account has been deactivated');

  if (meta.deviceId && !(await deviceQueries.findActive(meta.deviceId))) {
    throw ApiError.badRequest('This device is not registered or has been switched off. Ask the owner to register it.');
  }

  // Successful path: stamp login + issue session inside ONE write transaction
  // (advisory lock taken via withWriteTx so sync_seq order stays correct later).
  const { tokens } = await withWriteTx(async (client) => {
    await userQueries.registerSuccessfulLogin(user.id, client);
    return issueTokens(user, meta, client);
  });

  return {
    user: toPublicUser(user),
    ...tokens,
    mustChangePassword: !!user.must_change_password,
  };
};

/** Refresh-token rotation with reuse detection. */
const refresh = async (rawToken, meta) => {
  let reuseDetectedFor = null;

  const result = await withWriteTx(async (client) => {
    const hash = tokenService.hashRefreshToken(rawToken);
    const stored = await sessionQueries.findByHashForUpdate(hash, client);

    if (!stored) throw ApiError.unauthorized('Invalid refresh token');

    if (stored.revoked_at) {
      // last_used_at is set only when a token is swapped for a new one. A token revoked any other way
      // (logout, password change, deactivation) is simply dead: it must not log out other devices.
      if (!stored.last_used_at) throw ApiError.unauthorized('Session ended. Please log in again.');

      // Two renewals at almost the same moment: refuse the second, keep the first one working.
      if (stored.just_revoked) {
        throw ApiError.conflict('This session was already renewed. Use the newest refresh token.');
      }

      const owner = await userQueries.findById(stored.user_id, client);
      if (owner && owner.password_changed_at && stored.created_at < owner.password_changed_at) {
        throw ApiError.unauthorized('Session ended. Please log in again.');
      }

      // An already-swapped token used again later => likely stolen. Kill every session.
      reuseDetectedFor = stored.user_id;
      return null;
    }

    if (new Date(stored.expires_at) < new Date()) {
      throw ApiError.unauthorized('Refresh token expired');
    }

    const user = await userQueries.findById(stored.user_id, client);
    if (!user || !user.is_active) throw ApiError.unauthorized('Account unavailable');

    const issued = await issueTokens(user, { ...meta, deviceId: stored.device_id }, client);
    await sessionQueries.revoke(stored.id, client); // rotate: old session becomes revoked
    await sessionQueries.touchLastUsed(stored.id, client);

    return { user: toPublicUser(user), ...issued.tokens, mustChangePassword: !!user.must_change_password };
  });

  if (reuseDetectedFor) {
    // Done outside the main transaction so the revocation survives even though we throw.
    await sessionQueries.revokeAllForUser(reuseDetectedFor);
    throw ApiError.unauthorized('Refresh token reuse detected. Please log in again.');
  }

  return result;
};

const logout = async (rawToken) => {
  await sessionQueries.revokeByHash(tokenService.hashRefreshToken(rawToken));
};

const getProfile = async (userId) => {
  const user = await userQueries.findById(userId);
  if (!user) throw ApiError.notFound('User not found');
  return toPublicUser(user);
};

/** Admin-only: create staff accounts (manager / cashier). */
const createUser = async ({ fullName, username, password, role, mustChangePassword }) => {
  const existing = await userQueries.findByUsername(username);
  if (existing) throw ApiError.conflict('Username already taken');

  const passwordHash = await passwordService.hash(password);
  // The must_change_password flag is written inside the create transaction.
  const user = await userQueries.create({ fullName, username, passwordHash, role, mustChangePassword });
  return toPublicUser(user);
};

const listUsers = async () => {
  const rows = await userQueries.list();
  return rows.map((u) => ({
    ...toPublicUser(u),
    mustChangePassword: !!u.must_change_password,
    lockedUntil: u.locked_until,
  }));
};

/** Admin: switch an account on/off. Switching off kills every session at once. */
const setUserActive = async (actorId, id, isActive) => {
  if (actorId === id && !isActive) throw ApiError.badRequest('You cannot deactivate your own account');
  const user = await withWriteTx(async (client) => {
    const u = await userQueries.setActive(id, isActive, client);
    if (u && !isActive) await sessionQueries.revokeAllForUser(id, client);
    return u;
  });
  if (!user) throw ApiError.notFound('User not found');
  return toPublicUser(user);
};

/** Admin: set a temporary password; the user must change it at next login. */
const resetUserPassword = async (id, newPassword) => {
  const user = await userQueries.findById(id);
  if (!user) throw ApiError.notFound('User not found');
  const hash = await passwordService.hash(newPassword);
  await withWriteTx(async (client) => {
    await userQueries.adminResetPassword(id, hash, client);
    await sessionQueries.revokeAllForUser(id, client);
  });
};

const changePassword = async (userId, { currentPassword, newPassword }) => {
  const user = await userQueries.findById(userId);
  if (!user) throw ApiError.notFound('User not found');

  const ok = await passwordService.verify(user.password_hash, currentPassword);
  if (!ok) throw ApiError.badRequest('Current password is incorrect');

  if (newPassword === currentPassword) {
    throw ApiError.badRequest('New password must be different from the current one');
  }

  const newHash = await passwordService.hash(newPassword);
  await withWriteTx(async (client) => {
    await userQueries.updatePassword(userId, newHash, client);
    await sessionQueries.revokeAllForUser(userId, client); // force re-login everywhere
  });
};

module.exports = { login, refresh, logout, getProfile, createUser, changePassword, listUsers, setUserActive, resetUserPassword };