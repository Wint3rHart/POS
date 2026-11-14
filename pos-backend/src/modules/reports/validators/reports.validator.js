'use strict';

const { z } = require('zod');

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD');

const dateRangeSchema = z.object({
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  }),
});

const profitSchema = z.object({
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    groupBy: z.enum(['product', 'day']).optional().default('product'),
  }),
});

const bestProductsSchema = z.object({
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(10),
    sortBy: z.enum(['revenue', 'profit', 'qty']).optional().default('revenue'),
  }),
});

module.exports = { dateRangeSchema, profitSchema, bestProductsSchema };
