'use strict';

const rateLimit = require('express-rate-limit');

const make = (windowMinutes, max, message) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message },
  });

module.exports = {
  global: make(15, 300, 'Too many requests, please try again later'),
  login: make(15, 10, 'Too many login attempts, please try again later'),
};
