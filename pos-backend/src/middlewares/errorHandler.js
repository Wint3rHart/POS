'use strict';

const config = require('../config/env');
const { mapPgError } = require('../utils/pgErrors');

// Final error handler. Business-rule violations from the DB (check_violation,
// raise_exception, unique_violation, FK, deadlock) are mapped to readable 4xx/503
// with the message passed through; only genuine 500s are masked in production.
// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  let status = err.statusCode || 500;
  let message = err.message;
  let details = err.details;

  if (err.type === 'entity.parse.failed') { status = 400; message = 'Malformed JSON body'; }
  if (err.message === 'Not allowed by CORS') { status = 403; }

  // A PG error that was not already wrapped in an ApiError -> map it.
  if (!err.statusCode) {
    const mapped = mapPgError(err);
    if (mapped) { status = mapped.status; message = mapped.message; }
  }

  if (status >= 500) {
    // eslint-disable-next-line no-console
    console.error(err);
    if (config.isProd) { message = 'Internal server error'; details = undefined; }
  }

  if (status === 503) res.set('Retry-After', '1');

  res.status(status).json({
    success: false,
    message,
    ...(details && { errors: details }),
    ...(!config.isProd && status >= 500 && { stack: err.stack }),
  });
};
