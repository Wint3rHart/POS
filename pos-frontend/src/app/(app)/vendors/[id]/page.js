'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Trash2, HandCoins, ClipboardList, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, DataTable, ErrorState, PageHeader, PageLoader, StatCard, StatusBadge } from '@/components/ui';
import VendorForm from '@/components/vendors/VendorForm';
import PaymentDialog from '@/components/customers/PaymentDialog';

const TABS = [['ledger', 'Ledger'], ['open', 'Unpaid bills'], ['payments', 'Payments'], ['purchases', 'Purchases'], ['returns', 'Returns']];

export default function VendorDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState('ledger');
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);

  const vendor = useQuery({ queryKey: ['vendor', id], queryFn: () => api.get(`/vendors/${id}`) });
  const ledger = useQuery({ queryKey: ['vendor', id, 'ledger'], queryFn: () => api.get(`/vendors/${id}/ledger`), enabled: tab === 'ledger' });
  const open = useQuery({ queryKey: ['vendor', id, 'open'], queryFn: () => api.get(`/vendors/${id}/open-purchases`), enabled: tab === 'open' });
  const pays = useQuery({ queryKey: ['vendor', id, 'payments'], queryFn: () => api.get(`/vendors/${id}/payments`), enabled: tab === 'payments' });
  const purchases = useQuery({ queryKey: ['purchases', { vendorId: id }], queryFn: () => api.get('/purchases', { vendorId: id, limit: 50 }), enabled: tab === 'purchases' && can('purchase.view') });
  const returns = useQuery({ queryKey: ['purchase-returns', { vendorId: id }], queryFn: () => api.get('/purchase-returns', { vendorId: id, limit: 50 }), enabled: tab === 'returns' && can('purchase.view') });
  const del = useMutate(() => api.del(`/vendors/${id}`), { success: 'Vendor deleted', invalidate: ['vendors'], onSuccess: () => router.replace('/vendors') });

  if (vendor.isLoading) return <PageLoader />;
  if (vendor.error) return <ErrorState error={vendor.error} onRetry={vendor.refetch} />;
  const v = vendor.data;

  return (
    <>
      <Link href="/vendors" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Vendors</Link>
      <PageHeader title={v.name} subtitle={[v.contactPerson, v.phone, v.city].filter(Boolean).join(' · ')}
        actions={<>
          <StatusBadge value={v.isActive ? 'active' : 'inactive'} />
          {can('purchase.create') && <Button variant="outline" onClick={() => router.push(`/purchases/new?vendor=${id}`)}><ClipboardList className="h-4 w-4" />New purchase</Button>}
          {can('purchase_return.create') && <Button variant="outline" onClick={() => router.push(`/returns/purchases/new?vendor=${id}`)}><Undo2 className="h-4 w-4" />Return goods</Button>}
          {can('vendor_payment.create') && <Button onClick={() => setPay(true)}><HandCoins className="h-4 w-4" />Pay vendor</Button>}
          {can('vendor.manage') && <Button variant="outline" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>}
          {can('vendor.manage') && <Button variant="ghost" className="text-danger-500" aria-label="Delete vendor" onClick={() => window.confirm(`Delete ${v.name}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={v.balance < 0 ? 'Advance paid to vendor' : 'You owe vendor'} value={fmtMoney(Math.abs(v.balance))} tone={v.balance > 0 ? 'red' : undefined} />
        <StatCard label="NTN" value={v.ntn || '—'} />
        <StatCard label="Email" value={<span className="text-base">{v.email || '—'}</span>} />
      </div>
      {v.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{v.notes}</p>}

      <div role="tablist" className="mt-5 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold', tab === k ? 'border-pine-600 text-pine-700' : 'border-transparent text-ink-2 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <Card className="mt-3 rounded-t-none">
        {tab === 'ledger' && <DataTable loading={ledger.isLoading} rows={ledger.data} rowKey="sourceId"
          columns={[
            { key: 'entryDate', header: 'Date', render: (r) => fmtDate(r.entryDate) },
            { key: 'entryType', header: 'Entry', render: (r) => titleCase(r.entryType) },
            { key: 'docNo', header: 'Document', render: (r) => r.docNo || '—' },
            { key: 'debit', header: 'Debit (paid / returned)', align: 'right', render: (r) => (r.debit ? fmtMoney(r.debit) : '') },
            { key: 'credit', header: 'Credit (bought)', align: 'right', render: (r) => (r.credit ? fmtMoney(r.credit) : '') },
            { key: 'runningBalance', header: 'Balance', align: 'right', render: (r) => <b>{fmtMoney(r.runningBalance)}</b> },
          ]} />}
        {tab === 'open' && <DataTable loading={open.isLoading} rows={open.data} rowKey="purchaseId" onRowClick={(r) => can('purchase.view') && router.push(`/purchases/${r.purchaseId}`)}
          empty={<p className="p-8 text-center text-sm text-ink-2">No unpaid bills.</p>}
          columns={[
            { key: 'purchaseNo', header: 'Purchase' },
            { key: 'vendorInvoiceNo', header: 'Vendor invoice', render: (r) => r.vendorInvoiceNo || '—' },
            { key: 'purchaseDate', header: 'Date', render: (r) => fmtDate(r.purchaseDate) },
            { key: 'ageDays', header: 'Age', render: (r) => `${r.ageDays} days` },
            { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
            { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
            { key: 'returned', header: 'Returned', align: 'right', render: (r) => (r.returned ? fmtMoney(r.returned) : '—') },
            { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <b>{fmtMoney(r.outstanding)}</b> },
          ]} />}
        {tab === 'payments' && <DataTable loading={pays.isLoading} rows={pays.data}
          empty={<p className="p-8 text-center text-sm text-ink-2">No payments made yet.</p>}
          columns={[
            { key: 'paymentNo', header: 'Payment' },
            { key: 'paymentDate', header: 'Date', render: (r) => fmtDate(r.paymentDate) },
            { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
            { key: 'reference', header: 'Reference', render: (r) => r.reference || '—' },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.amount) },
            { key: 'unallocated', header: 'Advance left', align: 'right', render: (r) => (r.unallocated > 0 ? fmtMoney(r.unallocated) : '—') },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          ]} />}
        {tab === 'purchases' && (can('purchase.view') ? <DataTable loading={purchases.isLoading} rows={purchases.data?.items} onRowClick={(r) => router.push(`/purchases/${r.id}`)}
          empty={<p className="p-8 text-center text-sm text-ink-2">No purchases from this vendor.</p>}
          columns={[
            { key: 'purchaseNo', header: 'Purchase', render: (r) => <b>{r.purchaseNo}</b> },
            { key: 'purchaseDate', header: 'Date', render: (r) => fmtDate(r.purchaseDate) },
            { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
            { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
            { key: 'paymentStatus', header: 'Payment', render: (r) => <StatusBadge value={r.paymentStatus} /> },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          ]} /> : <p className="p-8 text-center text-sm text-ink-2">You do not have access to purchases.</p>)}
        {tab === 'returns' && (can('purchase.view') ? <DataTable loading={returns.isLoading} rows={returns.data?.items} onRowClick={(r) => router.push(`/returns/purchases/${r.id}`)}
          empty={<p className="p-8 text-center text-sm text-ink-2">No returns to this vendor.</p>}
          columns={[
            { key: 'returnNo', header: 'Return', render: (r) => <b>{r.returnNo}</b> },
            { key: 'returnDate', header: 'Date', render: (r) => fmtDate(r.returnDate) },
            { key: 'settlement', header: 'Settlement', render: (r) => titleCase(r.settlement) },
            { key: 'total', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.total) },
            { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
          ]} /> : <p className="p-8 text-center text-sm text-ink-2">You do not have access to purchase returns.</p>)}
      </Card>

      <VendorForm open={edit} onClose={() => setEdit(false)} vendor={v} />
      <PaymentDialog open={pay} onClose={() => setPay(false)} kind="vendor" partyId={id} balance={v.balance} />
    </>
  );
}
