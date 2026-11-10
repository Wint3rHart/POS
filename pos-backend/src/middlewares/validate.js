'use strict';

const ApiError = require('../utils/ApiError');

/** validate(schema) where schema = z.object({ body?, query?, params? }) */
module.exports = (schema) => (req, res, next) => {
  const result = schema.safeParse({ body: req.body, query: req.query, params: req.params });
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.slice(1).join('.'),
      message: i.message,
    }));
    return next(ApiError.badRequest('Validation failed', details));
  }
  if (result.data.body) req.body = result.data.body;
  next();
};
