'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Trash2, HandCoins, ShoppingCart } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, DataTable, ErrorState, PageHeader, PageLoader, StatCard, StatusBadge } from '@/components/ui';
import CustomerForm from '@/components/customers/CustomerForm';
import PaymentDialog from '@/components/customers/PaymentDialog';

const TABS = [['ledger', 'Ledger'], ['open', 'Unpaid invoices'], ['payments', 'Payments']];

export default function CustomerDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState('ledger');
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);

  const cust = useQuery({ queryKey: ['customer', id], queryFn: () => api.get(`/customers/${id}`) });
  const ledger = useQuery({ queryKey: ['customer', id, 'ledger'], queryFn: () => api.get(`/customers/${id}/ledger`), enabled: tab === 'ledger' });
  const open = useQuery({ queryKey: ['customer', id, 'open'], queryFn: () => api.get(`/customers/${id}/open-sales`), enabled: tab === 'open' });
  const pays = useQuery({ queryKey: ['customer', id, 'payments'], queryFn: () => api.get(`/customers/${id}/payments`), enabled: tab === 'payments' });
  const del = useMutate(() => api.del(`/customers/${id}`), { success: 'Customer deleted', invalidate: ['customers'], onSuccess: () => router.replace('/customers') });

  if (cust.isLoading) return <PageLoader />;
  if (cust.error) return <ErrorState error={cust.error} onRetry={cust.refetch} />;
  const c = cust.data;
  const over = c.creditLimit !== null && c.balance > c.creditLimit;

  return (
    <>
      <Link href="/customers" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Customers</Link>
      <PageHeader title={c.name} subtitle={[c.businessName, c.phone, c.city].filter(Boolean).join(' · ')}
        actions={<>
          <Badge>{c.customerType}</Badge><StatusBadge value={c.isActive ? 'active' : 'inactive'} />
          {can('sale.create') && <Button variant="outline" onClick={() => router.push(`/pos?customer=${id}`)}><ShoppingCart className="h-4 w-4" />New sale</Button>}
          {can('customer_payment.create') && <Button onClick={() => setPay(true)}><HandCoins className="h-4 w-4" />Receive payment</Button>}
          {can('customer.manage') && <Button variant="outline" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>}
          {can('customer.manage') && <Button variant="ghost" className="text-danger-500" aria-label="Delete customer" onClick={() => window.confirm(`Delete ${c.name}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={c.balance < 0 ? 'Advance held for customer' : 'Customer owes'} value={fmtMoney(Math.abs(c.balance))} tone={over ? 'red' : undefined} />
        <StatCard label="Credit limit" value={c.creditLimit === null ? 'No limit' : fmtMoney(c.creditLimit)} sub={over ? `Over by ${fmtMoney(c.balance - c.creditLimit)}` : undefined} tone={over ? 'red' : undefined} />
        <StatCard label="Pricing" value={titleCase(c.defaultPriceTier)} sub={`Standing discount ${c.defaultDiscountPct}%`} />
      </div>

      <div role="tablist" className="mt-5 flex gap-1 border-b border-line">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-semibold', tab === k ? 'border-pine-600 text-pine-700' : 'border-transparent text-ink-2 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <Card className="mt-3 rounded-t-none">
        {tab === 'ledger' && <DataTable loading={ledger.isLoading} rows={ledger.data} rowKey="sourceId"
          columns={[
            { key: 'entryDate', header: 'Date', render: (r) => fmtDate(r.entryDate) },
            { key: 'entryType', header: 'Entry', render: (r) => titleCase(r.entryType) },
            { key: 'docNo', header: 'Document', render: (r) => r.docNo || '—' },
            { key: 'debit', header: 'Debit (sold)', align: 'right', render: (r) => (r.debit ? fmtMoney(r.debit) : '') },
            { key: 'credit', header: 'Credit (received)', align: 'right', render: (r) => (r.credit ? fmtMoney(r.credit) : '') },
            { key: 'runningBalance', header: 'Balance', align: 'right', render: (r) => <b>{fmtMoney(r.runningBalance)}</b> },
          ]} />}
        {tab === 'open' && <DataTable loading={open.isLoading} rows={open.data} onRowClick={(r) => router.push(`/sales/${r.id}`)}
          empty={<p className="p-8 text-center text-sm text-ink-2">No unpaid invoices.</p>}
          columns={[
            { key: 'invoiceNo', header: 'Invoice' },
            { key: 'saleDate', header: 'Date', render: (r) => fmtDate(r.saleDate) },
            { key: 'ageDays', header: 'Age', render: (r) => `${r.ageDays} days` },
            { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
            { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
            { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <b>{fmtMoney(r.outstanding)}</b> },
          ]} />}
        {tab === 'payments' && <DataTable loading={pays.isLoading} rows={pays.data}
          empty={<p className="p-8 text-center text-sm text-ink-2">No payments received yet.</p>}
          columns={[
            { key: 'receiptNo', header: 'Receipt' },
            { key: 'paymentDate', header: 'Date', render: (r) => fmtDate(r.paymentDate) },
            { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
            { key: 'reference', header: 'Reference', render: (r) => r.reference || '—' },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.amount) },
            { key: 'unallocated', header: 'Advance left', align: 'right', render: (r) => (r.unallocated > 0 ? fmtMoney(r.unallocated) : '—') },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          ]} />}
      </Card>

      <CustomerForm open={edit} onClose={() => setEdit(false)} customer={c} />
      <PaymentDialog open={pay} onClose={() => setPay(false)} kind="customer" partyId={id} balance={c.balance} />
    </>
  );
}
