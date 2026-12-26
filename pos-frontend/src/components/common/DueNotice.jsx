'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BellRing, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/format';

/** Red strip at the top of every page while vendor bills or customer invoices are overdue or due very soon. */
export default function DueNotice() {
  const { can } = useAuth();
  const [hidden, setHidden] = useState(false);
  const allowed = can('report.view');
  const { data } = useQuery({ queryKey: ['reports', 'due-reminders'], queryFn: () => api.get('/reports/due-reminders'), enabled: allowed, refetchInterval: 5 * 60_000 });
  if (!allowed || hidden || !data) return null;
  const { vendors, customers, dueSoonDays } = data;
  const parts = [];
  if (vendors.overdue.count) parts.push({ key: 'vo', href: '/vendors?due=overdue', text: `${vendors.overdue.count} vendor bill${vendors.overdue.count === 1 ? '' : 's'} OVERDUE (${fmtMoney(vendors.overdue.amount)} to pay)` });
  if (vendors.soon.count) parts.push({ key: 'vs', href: '/vendors?due=urgent', text: `${vendors.soon.count} vendor bill${vendors.soon.count === 1 ? '' : 's'} due within ${dueSoonDays} days (${fmtMoney(vendors.soon.amount)})` });
  if (customers.overdue.count) parts.push({ key: 'co', href: '/customers?due=overdue', text: `${customers.overdue.count} customer invoice${customers.overdue.count === 1 ? '' : 's'} OVERDUE (${fmtMoney(customers.overdue.amount)} to collect)` });
  if (customers.soon.count) parts.push({ key: 'cs', href: '/customers?due=urgent', text: `${customers.soon.count} customer invoice${customers.soon.count === 1 ? '' : 's'} due within ${dueSoonDays} days (${fmtMoney(customers.soon.amount)})` });
  if (!parts.length) return null;
  return (
    <div role="alert" className="flex items-start gap-3 border-b border-danger-500/30 bg-danger-50 px-4 py-2 text-sm text-danger-600 lg:px-8">
      <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1 space-x-4">
        {parts.map((p) => <Link key={p.key} href={p.href} className="inline-block font-semibold underline-offset-2 hover:underline">{p.text}</Link>)}
      </div>
      <button type="button" aria-label="Hide for now" onClick={() => setHidden(true)} className="rounded p-0.5 hover:bg-danger-500/10"><X className="h-4 w-4" /></button>
    </div>
  );
}
