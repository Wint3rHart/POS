import {
  LayoutDashboard, ShoppingCart, Receipt, Users, Package, Truck, ClipboardList,
  Undo2, Wallet, BarChart3, UserCog, CalendarCheck, Banknote,
} from 'lucide-react';

// `perm` hides the item when the signed-in role lacks it (backend still enforces).
export const NAV = [
  { group: 'Counter', items: [
    { href: '/pos', label: 'Point of sale', icon: ShoppingCart, perm: 'sale.create' },
    { href: '/sales', label: 'Sales', icon: Receipt, perm: 'sale.view' },
    { href: '/returns/sales', label: 'Sale returns', icon: Undo2, perm: 'sale.view' },
    { href: '/customers', label: 'Customers', icon: Users, perm: 'customer.view' },
  ]},
  { group: 'Stock & buying', items: [
    { href: '/products', label: 'Products', icon: Package, perm: 'product.view' },
    { href: '/purchases', label: 'Purchases', icon: ClipboardList, perm: 'purchase.view' },
    { href: '/returns/purchases', label: 'Purchase returns', icon: Undo2, perm: 'purchase.view' },
    { href: '/vendors', label: 'Vendors', icon: Truck, perm: 'vendor.manage' },
  ]},
  { group: 'Money', items: [
    { href: '/expenses', label: 'Expenses', icon: Wallet, perm: 'cash.view' },
    { href: '/cash', label: 'Cash book', icon: Banknote, perm: 'cash.view' },
    { href: '/day-closing', label: 'Day closing', icon: CalendarCheck, perm: 'cash.view' },
  ]},
  { group: 'Insight', items: [
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: 'report.view' },
    { href: '/reports', label: 'Reports', icon: BarChart3, perm: 'report.view' },
  ]},
  { group: 'Admin', items: [
    { href: '/staff', label: 'Staff', icon: UserCog, perm: 'user.create' },
  ]},
];
