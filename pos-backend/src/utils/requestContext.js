'use strict';

// Request-scoped context via AsyncLocalStorage. Set once per request by the
// requestContext middleware (with lazy getters, because authenticate sets
// req.user later, inside the routes). The queries layer reads the device id
// here for document-number generation, so it never has to be threaded through
// every controller/service signature.

const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();

const run = (store, fn) => als.run(store, fn);
const getStore = () => als.getStore() || {};
const getUser = () => getStore().user;
const getDeviceId = () => getStore().deviceId;
const getRequestId = () => getStore().requestId;

module.exports = { run, getStore, getUser, getDeviceId, getRequestId };
