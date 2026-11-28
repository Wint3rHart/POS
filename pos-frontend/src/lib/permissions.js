// Mirrors role_permissions seeded in 001_init_schema.sql + 002_hardening.sql.
// /auth/me returns only the role, so the UI derives permissions here.
// The backend remains the authority: a missing permission only hides UI, it never grants access.
const cashier = [
  'sale.create', 'sale.view', 'customer.view', 'customer.create',
  'customer_payment.create', 'sale_return.create', 'product.view', 'stock.view',
];
const managerExtra = [
  'sale.void', 'purchase.view', 'purchase.create', 'purchase.void',
  'vendor.manage', 'vendor_payment.create', 'purchase_return.create',
  'product.manage', 'price.manage', 'stock.adjust', 'customer.manage',
  'expense.create', 'expense.void', 'cash.view', 'cash_adjustment.create',
  'payment.void', 'day.close', 'report.view', 'credit.override',
];

const MATRIX = { admin: ['*'], manager: [...cashier, ...managerExtra], cashier };

export const can = (role, perm) => {
  const list = MATRIX[role] || [];
  return list.includes('*') || list.includes(perm);
};
