'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../../../config/env');
const ApiError = require('../../../utils/ApiError');

const signAccessToken = (user) =>
  jwt.sign(
    {
      role: user.role,
      username: user.username,
      // pca = when the password was last changed. authenticate() rejects the token once it no longer matches.
      pca: user.password_changed_at ? new Date(user.password_changed_at).getTime() : null,
    },
    config.jwt.accessSecret,
    {
      algorithm: 'HS256',
      subject: user.id,
      expiresIn: config.jwt.accessExpiresIn,
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
    }
  );

const verifyAccessToken = (token) => {
  try {
    return jwt.verify(token, config.jwt.accessSecret, {
      algorithms: ['HS256'],
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') throw ApiError.unauthorized('Access token expired');
    throw ApiError.unauthorized('Invalid access token');
  }
};

const hashRefreshToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

/** Opaque random refresh token. Only its SHA-256 hash is stored in the DB. */
const generateRefreshToken = () => {
  const raw = crypto.randomBytes(48).toString('base64url');
  return { raw, hash: hashRefreshToken(raw) };
};

const refreshExpiryDate = () =>
  new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

module.exports = {
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  refreshExpiryDate,
};
