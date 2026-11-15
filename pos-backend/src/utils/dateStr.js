'use strict';

const { z } = require('zod');

/** YYYY-MM-DD that is a REAL calendar date (rejects 2026-13-45, 2026-02-30). */
const dateStr = (label = 'date') =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be YYYY-MM-DD`)
    .refine((v) => {
      const [y, m, d] = v.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      return y >= 1900 && y <= 2200 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    }, `${label} is not a valid calendar date`);

module.exports = { dateStr };
