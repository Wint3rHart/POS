'use strict';

const router = require('express').Router();

router.get('/health', (req, res) => res.json({ success: true, status: 'ok', uptime: process.uptime() }));

router.use('/auth', require('./auth.routes'));
// Future modules: router.use('/products', ...), router.use('/vendors', ...), etc.

module.exports = router;
