'use strict';

/** Forwards rejected promises from async controllers to Express error middleware. */
module.exports = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
