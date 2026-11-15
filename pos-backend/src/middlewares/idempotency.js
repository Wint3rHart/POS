'use strict';

// Idempotency for POST requests. Opt-in: only acts when the client sends an
// `Idempotency-Key` header (a UUID).
//
// MUST be mounted AFTER `authenticate` (see routes/index.js). Keys are scoped per
// user and bound to the request path, so a key can never replay another user's
// response, and a replay is only ever served to an already-authenticated caller.
//
//   same key + same body + same path, completed -> replay the original response
//   same key + different body or path           -> 422 (key reused)
//   same key, still in flight                   -> 409 (retry in a moment)
//   no key                                      -> pass through (no dedup)
//
// Only 2xx responses are cached; non-2xx releases the reservation so a retry re-runs.
// Keys expire after 48 h (expires_at); expired rows are ignored and reclaimed.

const crypto = require('crypto');
const db = require('../config/db');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_MS = 10000; // an in-flight reservation older than this is reclaimed

const bodyHash = (body) =>
  crypto.createHash('sha256').update(body === undefined ? '' : JSON.stringify(body)).digest('hex');

const wrapResponse = (res, userId, key) => {
  const origJson = res.json.bind(res);
  res.json = (data) => {
    const status = res.statusCode || 200;
    const send = () => origJson(data);
    const q =
      status >= 200 && status < 300
        ? db.query(
            `UPDATE idempotency_keys SET status_code = $3, response_body = $4 WHERE user_id = $1 AND key = $2`,
            [userId, key, status, JSON.stringify(data)]
          )
        : db.query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, key]);
    q.catch((e) => console.error('idempotency store failed:', e.message)).finally(send); // eslint-disable-line no-console
  };
};

const reserve = (userId, key, path, hash) =>
  db.query(
    `INSERT INTO idempotency_keys (user_id, key, method, path, body_hash)
     VALUES ($1, $2, 'POST', $3, $4)
     ON CONFLICT (user_id, key) DO NOTHING
     RETURNING key`,
    [userId, key, path, hash]
  );

module.exports = async (req, res, next) => {
  if (req.method !== 'POST') return next();
  const key = req.get('Idempotency-Key');
  if (!key) return next(); // opt-in
  if (!req.user || !req.user.id) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }
  if (!UUID_RE.test(key)) {
    return res.status(400).json({ success: false, message: 'Idempotency-Key must be a UUID' });
  }

  const userId = req.user.id;
  const path = req.baseUrl + req.path;
  const hash = bodyHash(req.body);
  try {
    // Drop an expired row for this key so it can be reused.
    await db.query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2 AND expires_at < now()`, [userId, key]);

    const ins = await reserve(userId, key, path, hash);
    if (ins.rows.length === 1) {
      wrapResponse(res, userId, key);
      return next();
    }

    const { rows } = await db.query(
      `SELECT body_hash, path, status_code, response_body, created_at
         FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
      [userId, key]
    );
    const row = rows[0];
    if (!row) {
      await reserve(userId, key, path, hash); // deleted between INSERT and SELECT
      wrapResponse(res, userId, key);
      return next();
    }

    if (row.body_hash !== hash || row.path !== path) {
      return res
        .status(422)
        .json({ success: false, message: 'Idempotency-Key was already used with a different request' });
    }

    if (row.response_body !== null && row.response_body !== undefined) {
      return res.status(row.status_code).set('Idempotent-Replayed', 'true').json(row.response_body);
    }

    const ageMs = Date.now() - new Date(row.created_at).getTime();
    if (ageMs > STALE_MS) {
      await db.query(`DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2 AND response_body IS NULL`, [userId, key]);
      await reserve(userId, key, path, hash);
      wrapResponse(res, userId, key);
      return next();
    }
    return res
      .status(409)
      .json({ success: false, message: 'A request with this Idempotency-Key is already being processed; retry in a moment' });
  } catch (err) {
    // Never let a bookkeeping failure silently double-create: fail closed.
    console.error('idempotency middleware error:', err.message); // eslint-disable-line no-console
    return next(err);
  }
};
