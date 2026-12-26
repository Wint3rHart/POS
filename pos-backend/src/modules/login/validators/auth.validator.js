'use strict';

const { z } = require('zod');

const username = z
  .string()
  .trim()
  .min(3)
  .max(50)
  .regex(/^[a-zA-Z0-9._-]+$/, 'Only letters, numbers, dot, underscore and hyphen allowed');

const strongPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[a-z]/, 'Must contain a lowercase letter')
  .regex(/[A-Z]/, 'Must contain an uppercase letter')
  .regex(/[0-9]/, 'Must contain a number');

const loginSchema = z.object({
  body: z.object({
    username: z.string().trim().min(1, 'Username is required').max(50),
    password: z.string().min(1, 'Password is required').max(128),
    // optional: a device id registered beforehand (mobile/desktop). Web = null.
    deviceId: z.string().uuid().optional(),
  }),
});

const refreshSchema = z.object({
  body: z.object({ refreshToken: z.string().min(20).max(256) }),
});

const registerSchema = z.object({
  body: z.object({
    fullName: z.string().trim().min(2).max(100),
    username,
    password: strongPassword,
    role: z.enum(['manager', 'cashier']),
    // If true, the new staff member must set their own password on first login.
    mustChangePassword: z.boolean().optional().default(false),
  }),
});

const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: strongPassword,
  }),
});

const userIdParam = z.object({ params: z.object({ id: z.string().uuid() }) });
const setActiveSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ isActive: z.boolean() }),
});
const resetPasswordSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ newPassword: strongPassword }),
});

const createDeviceSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(50),
    // short code printed in document numbers, e.g. L1 -> L1-S-00001
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/, '1 to 4 letters or numbers'),
  }),
});
// The built-in server device id is not a standard v4 UUID, so accept any 8-4-4-4-12 hex id here.
const deviceActiveSchema = z.object({
  params: z.object({ id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid id') }),
  body: z.object({ isActive: z.boolean() }),
});

module.exports = {
  createDeviceSchema,
  deviceActiveSchema,
  userIdParam,
  setActiveSchema,
  resetPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  changePasswordSchema,
  strongPassword,
  usernameSchema: username,
};
