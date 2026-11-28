'use strict';

const authService = require('../services/auth.service');
const asyncHandler = require('../../../utils/asyncHandler');

const meta = (req) => ({
  ip: req.ip,
  userAgent: req.get('user-agent'),
  deviceId: req.body && req.body.deviceId ? req.body.deviceId : null,
});

exports.login = asyncHandler(async (req, res) => {
  const data = await authService.login(req.body, meta(req));
  res.status(200).json({ success: true, data });
});

exports.refresh = asyncHandler(async (req, res) => {
  const data = await authService.refresh(req.body.refreshToken, meta(req));
  res.status(200).json({ success: true, data });
});

exports.logout = asyncHandler(async (req, res) => {
  await authService.logout(req.body.refreshToken);
  res.status(200).json({ success: true, message: 'Logged out' });
});

exports.me = asyncHandler(async (req, res) => {
  const data = await authService.getProfile(req.user.id);
  res.status(200).json({ success: true, data });
});

exports.register = asyncHandler(async (req, res) => {
  const data = await authService.createUser(req.body);
  res.status(201).json({ success: true, data });
});

exports.changePassword = asyncHandler(async (req, res) => {
  await authService.changePassword(req.user.id, req.body);
  res.status(200).json({ success: true, message: 'Password changed. Please log in again.' });
});

exports.listUsers = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await authService.listUsers() });
});

exports.setUserActive = asyncHandler(async (req, res) => {
  const data = await authService.setUserActive(req.user.id, req.params.id, req.body.isActive);
  res.status(200).json({ success: true, data });
});

exports.resetUserPassword = asyncHandler(async (req, res) => {
  await authService.resetUserPassword(req.params.id, req.body.newPassword);
  res.status(200).json({ success: true, message: 'Password reset. The user must change it at next login.' });
});
