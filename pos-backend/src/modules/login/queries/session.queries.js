'use strict';

const db = require('../../../config/db');

const exec = (client) => client || db;

/** Create a new refresh-token session. Only the hash is stored. */
const create = async ({ userId, tokenHash, expiresAt, ip, userAgent, deviceId }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO user_sessions (user_id, device_id, refresh_token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [userId, deviceId || null, tokenHash, expiresAt, ip || null, userAgent || null]
  );
  return rows[0];
};

/** FOR UPDATE locks the row so two concurrent refreshes can't both succeed. */
const findByHashForUpdate = async (tokenHash, client) => {
  const { rows } = await exec(client).query(
    `SELECT *, revoked_at > now() - interval '30 seconds' AS just_revoked
       FROM user_sessions WHERE refresh_token_hash = $1 FOR UPDATE`,
    [tokenHash]
  );
  return rows[0] || null;
};

/** Mark a session revoked (soft revoke; the row is kept for audit). */
const revoke = async (id, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
    [id]
  );
};

/** Revoke by token hash (used by logout). */
const revokeByHash = async (tokenHash, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash]
  );
};

/** Revoke every active session for a user (reuse detection, password change). */
const revokeAllForUser = async (userId, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
};

/** Touch last_used_at when a session is refreshed. */
const touchLastUsed = async (id, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET last_used_at = now() WHERE id = $1`,
    [id]
  );
};

/** Housekeeping: physically delete long-expired rows. */
const deleteExpired = async (client) => {
  await exec(client).query(
    `DELETE FROM user_sessions WHERE expires_at < now() - interval '30 days'`
  );
};

module.exports = {
  create,
  findByHashForUpdate,
  revoke,
  revokeByHash,
  revokeAllForUser,
  touchLastUsed,
  deleteExpired,
};
