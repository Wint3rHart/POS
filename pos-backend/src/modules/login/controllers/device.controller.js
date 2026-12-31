'use strict';

const devices = require('../queries/device.queries');
const asyncHandler = require('../../../utils/asyncHandler');
const ApiError = require('../../../utils/ApiError');
const { DEFAULT_DEVICE_ID } = require('../../../middlewares/deviceContext');

exports.list = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, data: await devices.list() });
});

exports.create = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await devices.create(req.body) });
});

exports.setActive = asyncHandler(async (req, res) => {
  if (req.params.id.toLowerCase() === DEFAULT_DEVICE_ID && !req.body.isActive) {
    throw ApiError.badRequest('The built-in server device cannot be switched off');
  }
  const data = await devices.setActive(req.params.id, req.body.isActive);
  if (!data) throw ApiError.notFound('Device not found');
  res.status(200).json({ success: true, data });
});
