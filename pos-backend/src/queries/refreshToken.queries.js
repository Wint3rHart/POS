'use strict';

const db = require('../config/db');

const exec = (client) => client || db;

// Refresh tokens are stored in user_sessions (superstore schema, server-only).
// Only the SHA-256 hash of the token is stored. ip_address is INET.
const create = async ({ userId, tokenHash, expiresAt, ip, userAgent }, client) => {
  const { rows } = await exec(client).query(
    `INSERT INTO user_sessions (user_id, refresh_token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, $3, $4::inet, $5)
     RETURNING id`,
    [userId, tokenHash, expiresAt, ip || null, userAgent || null]
  );
  return rows[0];
};

/** FOR UPDATE locks the row so two concurrent refreshes can't both succeed. */
const findByHashForUpdate = async (tokenHash, client) => {
  const { rows } = await exec(client).query(
    `SELECT * FROM user_sessions WHERE refresh_token_hash = $1 FOR UPDATE`,
    [tokenHash]
  );
  return rows[0] || null;
};

// user_sessions has no replaced_by column; rotation simply revokes the old session.
const revoke = async (id, _replacedBy, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now() WHERE id = $1`,
    [id]
  );
};

const revokeByHash = async (tokenHash, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash]
  );
};

const revokeAllForUser = async (userId, client) => {
  await exec(client).query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
};

// user_sessions is server-only (no trg_no_hard_delete), so hard DELETE is allowed.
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
  deleteExpired,
};
