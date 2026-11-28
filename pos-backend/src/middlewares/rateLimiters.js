'use strict';

const rateLimit = require('express-rate-limit');

const make = (windowMinutes, max, message, extra = {}) =>
  rateLimit({
    ...extra,
    windowMs: windowMinutes * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message },
  });

module.exports = {
  // 1500 / 15 min: a desktop POS polling dashboards must not hit the ceiling. Health checks are exempt.
  global: make(15, 1500, 'Too many requests, please try again later', { skip: (req) => req.path === '/api/health' || req.path === '/health' }),
  login: make(15, 10, 'Too many login attempts, please try again later'),
};
