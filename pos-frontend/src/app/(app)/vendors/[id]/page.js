'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, Pencil, Trash2, HandCoins, ClipboardList, Undo2, Banknote, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { entryLabel, fmtDate, fmtMoney, titleCase } from '@/lib/format';
import { cn, round2 } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, DataTable, ErrorState, PageHeader, PageLoader, PaymentRecordBadge, ReasonDialog, StatCard, StatusBadge } from '@/components/ui';
import VendorForm from '@/components/vendors/VendorForm';
import PaymentDialog from '@/components/customers/PaymentDialog';
import DueBadge from '@/components/common/DueBadge';

const TABS = [['ledger', 'Ledger'], ['open', 'Unpaid bills'], ['payments', 'Payments'], ['purchases', 'Purchases'], ['returns', 'Returns']];

export default function VendorDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState('ledger');
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);
  const [receive, setReceive] = useState(false); // receiving money back from the vendor
  const [picked, setPicked] = useState({});
  const [partAmt, setPartAmt] = useState({}); // advance to use per ticked bill (blank = whole bill)
  const [voiding, setVoiding] = useState(null); // the payment row being cancelled

  const vendor = useQuery({ queryKey: ['vendor', id], queryFn: () => api.get(`/vendors/${id}`) });
  const ledger = useQuery({ queryKey: ['vendor', id, 'ledger'], queryFn: () => api.get(`/vendors/${id}/ledger`), enabled: tab === 'ledger' });
  const open = useQuery({ queryKey: ['vendor', id, 'open'], queryFn: () => api.get(`/vendors/${id}/open-purchases`), enabled: tab === 'open' });
  const pays = useQuery({ queryKey: ['vendor', id, 'payments'], queryFn: () => api.get(`/vendors/${id}/payments`), enabled: tab === 'payments' });
  const uses = useQuery({ queryKey: ['vendor', id, 'advance-uses'], queryFn: () => api.get(`/vendors/${id}/advance-uses`), enabled: tab === 'payments' });
  const purchases = useQuery({ queryKey: ['purchases', { vendorId: id }], queryFn: () => api.get('/purchases', { vendorId: id, limit: 50 }), enabled: tab === 'purchases' && can('purchase.view') });
  const returns = useQuery({ queryKey: ['purchase-returns', { vendorId: id }], queryFn: () => api.get('/purchase-returns', { vendorId: id, limit: 50 }), enabled: tab === 'returns' && can('purchase.view') });
  const clear = useMutate((allocations) => api.post(`/vendors/${id}/clear-bills`, { allocations }), {
    success: (d) => `${fmtMoney(d.advanceUsed)} paid from advance${d.cleared.length ? ` · ${d.cleared.length} bill(s) fully paid` : ''}${d.partial?.length ? ` · ${d.partial.length} part-paid` : ''}. Advance left: ${fmtMoney(d.advanceLeft)}`,
    invalidate: ['vendor', 'vendors', 'purchases', 'reports'],
    onSuccess: () => { setPicked({}); setPartAmt({}); },
  });
  const voidPay = useMutate(({ paymentId, reason }) => api.post(`/vendors/${id}/payments/${paymentId}/void`, { reason }), {
    success: 'Payment cancelled',
    invalidate: ['vendor', 'vendors', 'purchases', 'reports', 'cash'],
    onSuccess: () => { setVoiding(null); setPicked({}); setPartAmt({}); },
  });
  // What cancelling this payment will undo, in plain words.
  const voidNote = (p) => {
    if (!p) return '';
    const amt = fmtMoney(p.amount);
    if (p.direction === 'in') return `The ${amt} you received from this vendor is treated as never received. The advance the vendor holds for you is restored, and if it was cash, the drawer total goes down by ${amt}. This cannot be undone.`;
    const parts = [`The ${amt} is treated as never paid: what you owe this vendor goes up by ${amt}, and if it was cash, the drawer total goes back up.`];
    if (p.allocated > 0) parts.push(`The ${fmtMoney(p.allocated)} it paid on bills is undone, so those bills show as unpaid again.`);
    if (p.unallocated > 0) parts.push(`The ${fmtMoney(p.unallocated)} held as advance is removed.`);
    parts.push('This cannot be undone. To correct it, cancel it and record a new payment.');
    return parts.join(' ');
  };
  // Advance = money already paid to this vendor that is not tied to any bill (worked out by the server).
  const advance = Number(vendor.data?.advanceHeld || 0);
  const chosen = (open.data || []).filter((r) => picked[r.purchaseId]);
  // Amount of advance to put on a ticked bill: what you typed (up to what it owes), else the whole bill.
  const useAmt = (r) => { const t = Number(partAmt[r.purchaseId]); return t > 0 ? Math.min(t, Number(r.outstanding)) : Number(r.outstanding); };
  const chosenTotal = round2(chosen.reduce((s, r) => s + useAmt(r), 0));
  const overTyped = chosen.some((r) => Number(partAmt[r.purchaseId]) > Number(r.outstanding) + 0.001);
  // Tick the oldest bills the advance can pay; the last one may be paid only in part.
  const autoPick = () => {
    let left = advance; const next = {}; const parts = {};
    for (const r of open.data || []) {
      const owed = Number(r.outstanding); const take = Math.min(owed, left);
      if (take <= 0.001) break;
      next[r.purchaseId] = true;
      if (take < owed - 0.001) parts[r.purchaseId] = String(round2(take));
      left = round2(left - take);
    }
    setPicked(next); setPartAmt(parts);
  };
  const canCover = advance > 0 && (open.data || []).length > 0;
  const del = useMutate(() => api.del(`/vendors/${id}`), { success: 'Vendor deleted', invalidate: ['vendors'], onSuccess: () => router.replace('/vendors') });

  if (vendor.isLoading) return <PageLoader />;
  if (vendor.error) return <ErrorState error={vendor.error} onRetry={vendor.refetch} />;
  const v = vendor.data;

  return (
    <>
      <Link href="/vendors" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Vendors</Link>
      <PageHeader title={v.name} subtitle={[v.contactPerson, v.phone, v.city, v.ntn && `NTN ${v.ntn}`, v.email].filter(Boolean).join(' · ')}
        actions={<>
          <StatusBadge value={v.isActive ? 'active' : 'inactive'} />
          {v.overdueCount > 0 && <span className="rounded bg-danger-600 px-2 py-0.5 text-xs font-bold text-white">Overdue · {v.overdueCount} bill{v.overdueCount === 1 ? '' : 's'}</span>}
          {v.overdueCount === 0 && v.dueSoonCount > 0 && <span className="rounded bg-danger-50 px-2 py-0.5 text-xs font-bold text-danger-600 ring-1 ring-danger-500/40">Due soon · {v.dueSoonCount} bill{v.dueSoonCount === 1 ? '' : 's'}</span>}
          {can('purchase.create') && <Button variant="outline" onClick={() => router.push(`/purchases/new?vendor=${id}`)}><ClipboardList className="h-4 w-4" />New purchase</Button>}
          {can('purchase_return.create') && <Button variant="outline" onClick={() => router.push(`/returns/purchases/new?vendor=${id}`)}><Undo2 className="h-4 w-4" />Return goods</Button>}
          {can('vendor_payment.create') && advance > 0 && v.unpaidBills > 0 && <Button variant="outline" onClick={() => setTab('open')}><Wallet className="h-4 w-4" />Use advance on bills</Button>}
          {can('vendor_payment.create') && v.balance < 0 && <Button onClick={() => setReceive(true)}><Banknote className="h-4 w-4" />Receive from vendor</Button>}
          {can('vendor_payment.create') && <Button variant={v.balance < 0 ? 'outline' : 'primary'} onClick={() => setPay(true)}><HandCoins className="h-4 w-4" />Pay vendor</Button>}
          {can('vendor.manage') && <Button variant="outline" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>}
          {can('vendor.manage') && <Button variant="ghost" className="text-danger-500" aria-label="Delete vendor" onClick={() => window.confirm(`Delete ${v.name}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={v.balance < 0 ? 'Vendor owes you' : 'You owe vendor'} value={fmtMoney(Math.abs(v.balance))} tone={v.balance > 0 ? 'red' : undefined}
          sub={v.balance < 0 ? 'The vendor holds more of your money than you owe. Use it on your next bills, or get it back with “Receive from vendor”' : v.balance > 0 ? 'What you still have to pay, after any advance you already gave' : 'Nothing owed either way'} />
        <StatCard label="Advance held" value={fmtMoney(advance)}
          sub={advance > 0 ? 'Money you paid ahead that is not tied to any bill. It is already taken off what you owe' : 'No advance. Choose “Advance (no bill)” in Pay vendor to create one'} />
        <StatCard label="Unpaid bills" value={fmtMoney(v.unpaidBills)}
          sub="Total still due on open bills, before any advance" />
      </div>
      {(advance > 0 || v.unpaidBills > 0) && (() => {
        const other = round2(v.balance - (v.unpaidBills - advance)); // opening balance, returns kept as credit, etc.
        return (
          <p className="mt-2 text-sm text-ink-2">
            Unpaid bills <b className="text-ink">{fmtMoney(v.unpaidBills)}</b> − advance <b className="text-ink">{fmtMoney(advance)}</b>
            {Math.abs(other) > 0.5 && <> {other > 0 ? '+' : '−'} other adjustments <b className="text-ink">{fmtMoney(Math.abs(other))}</b> (opening balance or returns)</>}
            {' '}= <b className="text-ink">{v.balance < 0 ? `vendor owes you ${fmtMoney(Math.abs(v.balance))}` : `you owe ${fmtMoney(v.balance)}`}</b>
          </p>
        );
      })()}
      {v.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{v.notes}</p>}

      <div role="tablist" className="mt-5 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-semibold', tab === k ? 'border-pine-600 text-pine-700' : 'border-transparent text-ink-2 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <Card className="mt-3 rounded-t-none">
        {tab === 'ledger' && <p className="border-b border-line px-4 py-3 text-sm text-ink-2"><b className="text-ink">Credit</b> is what you bought from this vendor (a purchase, an opening balance you already owed, or money the vendor paid back to you). It increases what you owe. <b className="text-ink">Debit</b> is money you paid or goods you returned. It decreases what you owe. The <b className="text-ink">balance</b> is the running total: a positive number means you owe the vendor, a minus means you paid in advance and they owe you. Paying a bill <i>from an advance</i> adds no new line here: that money was already counted on the day you paid it.</p>}
        {tab === 'ledger' && <DataTable loading={ledger.isLoading} rows={ledger.data} rowKey="sourceId"
          columns={[
            { key: 'entryDate', header: 'Date', render: (r) => fmtDate(r.entryDate) },
            { key: 'entryType', header: 'Entry', render: (r) => entryLabel(r.entryType) },
            { key: 'docNo', header: 'Document', render: (r) => r.docNo || '—' },
            { key: 'debit', header: 'Debit (you owe less)', align: 'right', render: (r) => (r.debit ? fmtMoney(r.debit) : '') },
            { key: 'credit', header: 'Credit (you owe more)', align: 'right', render: (r) => (r.credit ? fmtMoney(r.credit) : '') },
            { key: 'runningBalance', header: 'Balance', align: 'right', render: (r) => <b>{fmtMoney(r.runningBalance)}</b> },
          ]} />}
        {tab === 'open' && (
          <div className="border-b border-line px-4 py-3 text-sm">
            <p className="text-ink-2">
              {advance > 0
                ? <>You have <b className="text-ink">{fmtMoney(advance)}</b> of advance with this vendor. Tick bills and pay them from it, in full or in part (type an amount in the “From advance” box). Your total owed will <b className="text-ink">not change</b>, because that money was already taken off when you paid it.</>
                : <>No advance on hand. To pay these bills with new money, use “Pay vendor”.</>}
            </p>
            {can('vendor_payment.create') && advance > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={!canCover} onClick={autoPick}>Tick oldest bills the advance can pay</Button>
                <Button disabled={!chosen.length || chosenTotal > advance + 0.001 || overTyped} loading={clear.isPending}
                  onClick={() => window.confirm(`Pay ${fmtMoney(chosenTotal)} of ${chosen.length} bill(s) from the ${fmtMoney(advance)} advance? Bills you pay in part stay open for the rest. Your total owed stays the same.`) && clear.mutate(chosen.map((r) => ({ purchaseId: r.purchaseId, amount: round2(useAmt(r)) })))}>
                  Pay selected bills from advance
                </Button>
                {chosen.length > 0 && chosenTotal <= advance + 0.001 && <span className="text-ink-2">Selected {fmtMoney(chosenTotal)} · advance left after: <b className="text-ink">{fmtMoney(round2(advance - chosenTotal))}</b></span>}
              </div>
            )}
          </div>
        )}
        {tab === 'open' && overTyped && <p className="px-4 pt-2 text-xs font-semibold text-danger-500">One amount is more than that bill owes.</p>}
        {tab === 'open' && advance > 0 && chosenTotal > advance + 0.001 && <p className="px-4 pt-2 text-xs font-semibold text-danger-500">Selected bills need {fmtMoney(chosenTotal)}, but the advance is only {fmtMoney(advance)}. Untick a bill, lower an amount, or use “Pay vendor” to pay the rest with new money.</p>}
        {tab === 'open' && <DataTable loading={open.isLoading} rows={open.data} rowKey="purchaseId" onRowClick={(r) => can('purchase.view') && router.push(`/purchases/${r.purchaseId}`)}
          empty={<p className="p-8 text-center text-sm text-ink-2">No unpaid bills.</p>}
          columns={[
            { key: 'pick', header: '', render: (r) => (
              <input type="checkbox" aria-label={`Select ${r.purchaseNo}`} checked={!!picked[r.purchaseId]}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setPicked((p) => ({ ...p, [r.purchaseId]: e.target.checked }))} />
            ) },
            ...(advance > 0 ? [{ key: 'useAdv', header: 'From advance', render: (r) => (picked[r.purchaseId] ? (
              <input type="number" step="any" min="0" max={r.outstanding} placeholder={String(r.outstanding)} aria-label={`Advance to use on ${r.purchaseNo}`}
                className="w-28 rounded border border-line px-2 py-1 text-sm" value={partAmt[r.purchaseId] || ''}
                onClick={(e) => e.stopPropagation()} onChange={(e) => setPartAmt((p) => ({ ...p, [r.purchaseId]: e.target.value }))} />
            ) : '') }] : []),
            { key: 'purchaseNo', header: 'Purchase' },
            { key: 'vendorInvoiceNo', header: 'Vendor invoice', render: (r) => r.vendorInvoiceNo || '—' },
            { key: 'purchaseDate', header: 'Date', render: (r) => fmtDate(r.purchaseDate) },
            { key: 'ageDays', header: 'Age', render: (r) => `${r.ageDays} days` },
            { key: 'dueDate', header: 'Pay by', render: (r) => (r.dueDate ? <span className="inline-flex flex-wrap items-center gap-1.5">{fmtDate(r.dueDate)}<DueBadge dueDate={r.dueDate} dueInDays={r.dueInDays} /></span> : '—') },
            { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
            { key: 'paidAmount', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.paidAmount) },
            { key: 'returned', header: 'Returned', align: 'right', render: (r) => (r.returned ? fmtMoney(r.returned) : '—') },
            { key: 'outstanding', header: 'Outstanding', align: 'right', render: (r) => <b>{fmtMoney(r.outstanding)}</b> },
          ]} />}
        {tab === 'payments' && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">Each payment can be applied to specific bills. Any part <b className="text-ink">not tied to a bill</b> is an <b className="text-ink">advance</b>: the vendor holds that money for you, and it already lowers what you owe. Once you use it on a bill it moves from “Advance left” to “Applied to bills”. <b className="text-ink">Counted</b> means the payment is in your books. <b className="text-ink">Cancelled</b> means it was voided and no longer counts.</p>}
        {tab === 'payments' && <DataTable loading={pays.isLoading} rows={pays.data}
          empty={<p className="p-8 text-center text-sm text-ink-2">No payments yet.</p>}
          columns={[
            { key: 'paymentNo', header: 'Payment' },
            { key: 'direction', header: 'Type', render: (r) => (r.direction === 'in'
              ? <Badge tone="green">Received from vendor</Badge>
              : <Badge>Paid to vendor</Badge>) },
            { key: 'paymentDate', header: 'Date', render: (r) => fmtDate(r.paymentDate) },
            { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
            { key: 'notes', header: 'Note', render: (r) => r.notes || '—' },
            { key: 'reference', header: 'Reference', render: (r) => r.reference || '—' },
            { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className={r.direction === 'in' ? 'font-semibold text-pine-700' : ''}>{r.direction === 'in' ? '+' : ''}{fmtMoney(r.amount)}</span> },
            { key: 'allocated', header: 'Applied to bills', align: 'right', render: (r) => (r.direction === 'in' || r.status !== 'active' ? '—' : fmtMoney(r.allocated)) },
            { key: 'unallocated', header: 'Advance left', align: 'right', render: (r) => (r.unallocated > 0 && r.status === 'active' ? <b>{fmtMoney(r.unallocated)}</b> : '—') },
            { key: 'status', header: 'Record', render: (r) => <PaymentRecordBadge value={r.status} /> },
            ...(can('payment.void') ? [{ key: 'actions', header: '', align: 'right', render: (r) => (r.status === 'active'
              ? <Button variant="ghost" className="!py-1 text-danger-500" aria-label={`Cancel payment ${r.paymentNo}`} onClick={() => setVoiding(r)}><Ban className="h-4 w-4" />Cancel</Button>
              : null) }] : []),
          ]} />}
        {tab === 'payments' && (
          <div className="border-t border-line">
            <h4 className="px-4 pt-3 text-sm font-bold">Paid from advance</h4>
            <p className="px-4 pb-2 text-xs text-ink-2">Each time money you already held with this vendor was used on a bill. No new money moved, so these do not change your cash or total owed.</p>
            <DataTable loading={uses.isLoading} rows={uses.data} rowKey="id"
              empty={<p className="p-6 text-center text-sm text-ink-2">Advance has not been used on any bill yet.</p>}
              columns={[
                { key: 'usedOn', header: 'Date', render: (r) => fmtDate(r.usedOn) },
                { key: 'purchaseNo', header: 'Bill' },
                { key: 'sourcePaymentNo', header: 'From advance payment', render: (r) => `${r.sourcePaymentNo} (${fmtDate(r.sourcePaymentDate)})` },
                { key: 'amount', header: 'Amount', align: 'right', render: (r) => <b>{fmtMoney(r.amount)}</b> },
                { key: 'usedBy', header: 'By', render: (r) => r.usedBy || '—' },
                { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
              ]} />
          </div>
        )}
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

      <ReasonDialog open={!!voiding} onClose={() => setVoiding(null)} loading={voidPay.isPending}
        title={voiding ? `Cancel payment ${voiding.paymentNo}?` : 'Cancel payment?'} confirmLabel="Cancel payment"
        description={voidNote(voiding)} onConfirm={(reason) => voidPay.mutate({ paymentId: voiding.id, reason })} />
      <VendorForm open={edit} onClose={() => setEdit(false)} vendor={v} />
      <PaymentDialog open={pay} onClose={() => setPay(false)} kind="vendor" partyId={id} balance={v.balance} advance={advance} />
      <PaymentDialog open={receive} onClose={() => setReceive(false)} kind="vendor" partyId={id} balance={v.balance} reverse />
    </>
  );
}
