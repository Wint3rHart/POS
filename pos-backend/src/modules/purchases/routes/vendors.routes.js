'use strict';

const router = require('express').Router();
const controller = require('../controllers/purchases.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/purchases.validator');

// Vendor directory + the supplier khata (ledger / open purchases / payments).
router.get('/', authenticate, requirePermission('vendor.manage'), validate(v.listVendorsSchema), controller.listVendors);
router.post('/', authenticate, requirePermission('vendor.manage'), validate(v.createVendorSchema), controller.createVendor);
router.get('/:id', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.getVendor);
router.patch('/:id', authenticate, requirePermission('vendor.manage'), validate(v.updateVendorSchema), controller.updateVendor);
router.delete('/:id', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.deleteVendor);
router.get('/:id/ledger', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.vendorLedger);
router.get('/:id/open-purchases', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.vendorOpenPurchases);

// Vendor payments (a payment may allocate across this vendor's purchases, or be an unallocated advance).
router.get('/:id/payments', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.listVendorPayments);
router.post('/:id/payments', authenticate, requirePermission('vendor_payment.create'), validate(v.createPaymentSchema), controller.createPayment);
router.get('/:id/advance-uses', authenticate, requirePermission('vendor.manage'), validate(v.idParam), controller.listAdvanceUses);
router.post('/:id/clear-bills', authenticate, requirePermission('vendor_payment.create'), validate(v.clearBillsSchema), controller.clearBills);
router.post('/:id/payments/:paymentId/void', authenticate, requirePermission('payment.void'), validate(v.voidPaymentSchema), controller.voidVendorPayment);

module.exports = router;
