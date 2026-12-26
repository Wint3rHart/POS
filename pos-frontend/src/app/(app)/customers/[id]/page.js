'use client';
import { use, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Trash2, HandCoins, Undo2, ShoppingCart, Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { entryLabel, fmtDate, fmtMoney, titleCase, today } from '@/lib/format';
import { cn, round2 } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, DataTable, ErrorState, Modal, PageHeader, PageLoader, PaymentRecordBadge, StatCard, StatusBadge } from '@/components/ui';
import CustomerForm from '@/components/customers/CustomerForm';
import DueBadge from '@/components/common/DueBadge';
import PaymentDialog from '@/components/customers/PaymentDialog';

const TABS = [['ledger', 'Ledger'], ['open', 'Unpaid invoices'], ['payments', 'Payments']];

export default function CustomerDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState('ledger');
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);
  const [payBack, setPayBack] = useState(false); // paying the customer back what we owe them
  const [printing, setPrinting] = useState(false);
  const [picked, setPicked] = useState({});

  const cust = useQuery({ queryKey: ['customer', id], queryFn: () => api.get(`/customers/${id}`) });
  const ledger = useQuery({ queryKey: ['customer', id, 'ledger'], queryFn: () => api.get(`/customers/${id}/ledger`), enabled: tab === 'ledger' || printing });
  const open = useQuery({ queryKey: ['customer', id, 'open'], queryFn: () => api.get(`/customers/${id}/open-sales`), enabled: tab === 'open' || printing });
  const pays = useQuery({ queryKey: ['customer', id, 'payments'], queryFn: () => api.get(`/customers/${id}/payments`), enabled: tab === 'payments' || tab === 'open' });
  const del = useMutate(() => api.del(`/customers/${id}`), { success: 'Customer deleted', invalidate: ['customers'], onSuccess: () => router.replace('/customers') });
  const clear = useMutate((saleIds) => api.post(`/customers/${id}/clear-invoices`, { saleIds }), {
    success: 'Invoices marked paid',
    invalidate: ['customer', 'customers', 'sales'],
    onSuccess: () => setPicked({}),
  });

  // Money sitting on the account = received and not tied to an invoice, minus what we already paid back.
  const onAccount = useMemo(() => {
    const live = (pays.data || []).filter((p) => p.status === 'active');
    const received = live.filter((p) => p.direction !== 'out').reduce((s, p) => s + Number(p.unallocated || 0), 0);
    const paidBack = live.filter((p) => p.direction === 'out').reduce((s, p) => s + Number(p.amount || 0), 0);
    return Math.max(0, round2(received - paidBack));
  }, [pays.data]);
  const chosen = (open.data || []).filter((r) => picked[r.id]);
  const chosenTotal = round2(chosen.reduce((s, r) => s + Number(r.outstanding), 0));

  if (cust.isLoading) return <PageLoader />;
  if (cust.error) return <ErrorState error={cust.error} onRetry={cust.refetch} />;
  const c = cust.data;
  const over = c.creditLimit !== null && c.balance > c.creditLimit;
  const pastDue = c.overdueCount > 0;
  const closing = c.balance > 0
    ? `${c.name} owes us ${fmtMoney(c.balance)}`
    : c.balance < 0
      ? `We owe ${c.name} ${fmtMoney(Math.abs(c.balance))} (advance on account)`
      : 'This account is clear. Nobody owes anything.';

  return (
    <>
      <Link href="/customers" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Customers</Link>
      <PageHeader title={c.name} subtitle={[c.businessName, c.phone, c.city].filter(Boolean).join(' · ')}
        actions={<>
          <Badge>{c.customerType}</Badge><StatusBadge value={c.isActive ? 'active' : 'inactive'} />
          {pastDue && <span className="rounded bg-danger-600 px-2 py-0.5 text-xs font-bold text-white">Overdue · {c.overdueCount} invoice{c.overdueCount === 1 ? '' : 's'}</span>}
          {!pastDue && c.dueSoonCount > 0 && <span className="rounded bg-danger-50 px-2 py-0.5 text-xs font-bold text-danger-600 ring-1 ring-danger-500/40">Due soon · {c.dueSoonCount} invoice{c.dueSoonCount === 1 ? '' : 's'}</span>}
          <Button variant="outline" onClick={() => setPrinting(true)}><Printer className="h-4 w-4" />Statement</Button>
          {can('sale.create') && <Button variant="outline" onClick={() => router.push(`/pos?customer=${id}`)}><ShoppingCart className="h-4 w-4" />New sale</Button>}
          {can('customer_payment.create') && c.balance < 0 && <Button onClick={() => setPayBack(true)}><Undo2 className="h-4 w-4" />Pay customer</Button>}
          {can('customer_payment.create') && <Button variant={c.balance < 0 ? 'outline' : 'primary'} onClick={() => setPay(true)}><HandCoins className="h-4 w-4" />Receive payment</Button>}
          {can('customer.manage') && <Button variant="outline" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>}
          {can('customer.manage') && <Button variant="ghost" className="text-danger-500" aria-label="Delete customer" onClick={() => window.confirm(`Delete ${c.name}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={c.balance < 0 ? 'We owe this customer' : 'Customer owes us'} value={fmtMoney(Math.abs(c.balance))} tone={over || pastDue ? 'red' : undefined} sub={c.balance < 0 ? 'Advance or credit we hold for them. Use “Pay customer” to give it back' : c.balance > 0 ? 'A positive balance is money still due' : 'Account is clear'} />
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
        {tab === 'ledger' && (
          <>
            <p className="border-b border-line px-4 py-3 text-sm text-ink-2">
              <b className="text-ink">Debit</b> is what was charged to this customer (a sale, an opening balance they already owed, or money we paid back to them). It increases what they owe.
              {' '}<b className="text-ink">Credit</b> is money received or given back (a payment or a return). It decreases what they owe.
              {' '}The <b className="text-ink">balance</b> is the running total. A positive number means the customer owes us. A minus means we are holding their money, so we owe them that amount.
            </p>
            <DataTable loading={ledger.isLoading} rows={ledger.data} rowKey="sourceId"
              columns={[
                { key: 'entryDate', header: 'Date', render: (r) => fmtDate(r.entryDate) },
                { key: 'entryType', header: 'Entry', render: (r) => entryLabel(r.entryType) },
                { key: 'docNo', header: 'Document', render: (r) => r.docNo || '—' },
                { key: 'debit', header: 'Debit (they owe more)', align: 'right', render: (r) => (r.debit ? fmtMoney(r.debit) : '') },
                { key: 'credit', header: 'Credit (they owe less)', align: 'right', render: (r) => (r.credit ? fmtMoney(r.credit) : '') },
                { key: 'runningBalance', header: 'Balance', align: 'right', render: (r) => <b className={r.runningBalance < 0 ? 'text-pine-700' : r.runningBalance > 0 ? 'text-ink' : ''}>{fmtMoney(r.runningBalance)}</b> },
              ]} />
          </>
        )}
        {tab === 'open' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 text-sm">
              <p className="text-ink-2">On-account money not tied to an invoice: <b className="text-ink">{fmtMoney(onAccount)}</b>. Tick invoices and mark them paid to use that money.</p>
              {can('customer_payment.create') && (
                <Button disabled={!chosen.length || chosenTotal > onAccount + 0.001} loading={clear.isPending}
                  onClick={() => window.confirm(`Mark ${chosen.length} invoice(s) paid using ${fmtMoney(chosenTotal)} already received?`) && clear.mutate(chosen.map((r) => r.id))}>
                  Mark selected paid
                </Button>
              )}
            </div>
            {chosenTotal > onAccount + 0.001 && <p className="px-4 pt-2 text-xs font-semibold text-danger-500">Selected invoices need {fmtMoney(chosenTotal)}, but only {fmtMoney(onAccount)} is sitting on the account. Receive an on-account payment first, or tick fewer invoices.</p>}
            <DataTable loading={open.isLoading} rows={open.data} onRowClick={(r) => router.push(`/sales/${r.id}`)}
              empty={<p className="p-8 text-center text-sm text-ink-2">No unpaid invoices.</p>}
              columns={[
                { key: 'pick', header: '', render: (r) => (
                  <input type="checkbox" aria-label={`Select ${r.invoiceNo}`} checked={!!picked[r.id]}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.checked }))} />
                ) },
                { key: 'invoiceNo', header: 'Invoice', render: (r) => <span className="inline-flex items-center gap-2 font-semibold">{r.invoiceNo}</span> },
                { key: 'saleDate', header: 'Date', render: (r) => fmtDate(r.saleDate) },
                { key: 'dueDate', header: 'Due', render: (r) => (r.dueDate ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.dueDate)}<DueBadge dueDate={r.dueDate} dueInDays={r.dueInDays} /></span> : '—') },
                { key: 'ageDays', header: 'Age', render: (r) => `${r.ageDays} days` },
                { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
                { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
                { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <b>{fmtMoney(r.outstanding)}</b> },
              ]} />
          </>
        )}
        {tab === 'payments' && <DataTable loading={pays.isLoading} rows={pays.data}
          empty={<p className="p-8 text-center text-sm text-ink-2">No payments yet.</p>}
          columns={[
            { key: 'receiptNo', header: 'Receipt' },
            { key: 'direction', header: 'Type', render: (r) => (r.direction === 'out'
              ? <Badge tone="red">Paid to customer</Badge>
              : <Badge tone="green">Received</Badge>) },
            { key: 'paymentDate', header: 'Date', render: (r) => fmtDate(r.paymentDate) },
            { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
            { key: 'notes', header: 'Note', render: (r) => r.notes || '—' },
            { key: 'reference', header: 'Reference', render: (r) => r.reference || '—' },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className={r.direction === 'out' ? 'font-semibold text-danger-600' : ''}>{r.direction === 'out' ? '−' : ''}{fmtMoney(r.amount)}</span> },
            { key: 'unallocated', header: 'On account', align: 'right', render: (r) => (r.unallocated > 0 ? fmtMoney(r.unallocated) : '—') },
            { key: 'status', header: 'Record', render: (r) => <PaymentRecordBadge value={r.status} /> },
          ]} />}
      </Card>

      <Modal open={printing} onClose={() => setPrinting(false)} title="Customer statement" size="lg"
        footer={<><Button variant="outline" onClick={() => setPrinting(false)}>Close</Button><Button onClick={() => window.print()}><Printer className="h-4 w-4" />Print</Button></>}>
        <div id="statement" className="print-root text-sm text-ink">
          <div className="text-center">
            <div className="text-base font-extrabold">Superstore</div>
            <div className="font-semibold">Customer statement</div>
            <div className="text-xs text-ink-3">Printed {fmtDate(today())}</div>
          </div>
          <div className="mt-3 border-y border-dashed border-ink-3 py-2">
            <div className="flex justify-between"><span>Customer</span><b>{c.name}</b></div>
            {c.phone && <div className="flex justify-between"><span>Phone</span><span>{c.phone}</span></div>}
            {c.businessName && <div className="flex justify-between"><span>Shop</span><span>{c.businessName}</span></div>}
          </div>
          <table className="my-3 w-full text-xs">
            <thead><tr className="text-left"><th>Date</th><th>Entry</th><th>Document</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              {(ledger.data || []).map((r) => (
                <tr key={r.sourceId}>
                  <td>{fmtDate(r.entryDate)}</td>
                  <td>{entryLabel(r.entryType)}</td>
                  <td>{r.docNo || '—'}</td>
                  <td className="text-right">{r.debit ? fmtMoney(r.debit) : ''}</td>
                  <td className="text-right">{r.credit ? fmtMoney(r.credit) : ''}</td>
                  <td className="text-right">{fmtMoney(r.runningBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-ink-2">Debit increases what the customer owes (including money we paid back to them). Credit decreases it. A positive balance means they owe us. A minus balance means we owe them.</p>
          <p className="mt-2 text-base font-extrabold">{closing}</p>
          {!!open.data?.length && (
            <div className="mt-3">
              <div className="font-bold">Still unpaid</div>
              {open.data.map((r) => (
                <div key={r.id} className="flex justify-between text-xs">
                  <span>{r.invoiceNo}{r.dueDate ? ` · due ${fmtDate(r.dueDate)}` : ''}{r.dueInDays !== null && r.dueInDays !== undefined && r.dueInDays < 0 ? ' · PAST DUE' : ''}</span>
                  <span>{fmtMoney(r.outstanding)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <CustomerForm open={edit} onClose={() => setEdit(false)} customer={c} />
      <PaymentDialog open={pay} onClose={() => setPay(false)} kind="customer" partyId={id} balance={c.balance} />
      <PaymentDialog open={payBack} onClose={() => setPayBack(false)} kind="customer" partyId={id} balance={c.balance} reverse />
    </>
  );
}
