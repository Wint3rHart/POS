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

module.exports = {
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
