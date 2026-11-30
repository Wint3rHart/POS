'use strict';

const router = require('express').Router();
const controller = require('../controllers/sales.controller');
const authenticate = require('../../../middlewares/authenticate');
const requirePermission = require('../../../middlewares/requirePermission');
const validate = require('../../../middlewares/validate');
const v = require('../validators/sales.validator');

// Customer directory + the customer khata (ledger / open sales / payments).
router.get('/', authenticate, requirePermission('customer.view'), validate(v.listCustomersSchema), controller.listCustomers);
router.post('/', authenticate, requirePermission('customer.create'), validate(v.createCustomerSchema), controller.createCustomer);
router.get('/:id', authenticate, requirePermission('customer.view'), validate(v.idParam), controller.getCustomer);
router.patch('/:id', authenticate, requirePermission('customer.manage'), validate(v.updateCustomerSchema), controller.updateCustomer);
router.delete('/:id', authenticate, requirePermission('customer.manage'), validate(v.idParam), controller.deleteCustomer);
router.get('/:id/ledger', authenticate, requirePermission('customer.view'), validate(v.idParam), controller.customerLedger);
router.get('/:id/open-sales', authenticate, requirePermission('customer.view'), validate(v.idParam), controller.customerOpenSales);

// Customer payments (a payment may allocate across this customer's sales, or be an unallocated advance).
router.get('/:id/payments', authenticate, requirePermission('customer.view'), validate(v.idParam), controller.listCustomerPayments);
router.post('/:id/payments', authenticate, requirePermission('customer_payment.create'), validate(v.createPaymentSchema), controller.createPayment);
router.post('/:id/clear-invoices', authenticate, requirePermission('customer_payment.create'), validate(v.clearInvoicesSchema), controller.clearInvoices);
router.post('/:id/payments/:paymentId/void', authenticate, requirePermission('payment.void'), validate(v.voidPaymentSchema), controller.voidCustomerPayment);

// Customer special prices (used at sale time by findSpecialPrice).
router.get('/:id/prices', authenticate, requirePermission('customer.view'), validate(v.idParam), controller.listCustomerPrices);
router.put('/:id/prices/:unitId', authenticate, requirePermission('price.manage'), validate(v.setCustomerPriceSchema), controller.setCustomerPrice);
router.delete('/:id/prices/:unitId', authenticate, requirePermission('price.manage'), validate(v.customerPriceParams), controller.removeCustomerPrice);

module.exports = router;
