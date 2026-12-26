'use client';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, CalendarClock, Pencil, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtQty, titleCase, today } from '@/lib/format';
import DueBadge from '@/components/common/DueBadge';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, CardHeader, DataTable, ErrorState, Field, Input, Modal, PageHeader, PageLoader, ReasonDialog, StatCard, StatusBadge, Textarea } from '@/components/ui';

export default function PurchaseDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [voiding, setVoiding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState('');
  const [editingDue, setEditingDue] = useState(false);
  const [dueVal, setDueVal] = useState('');
  const q = useQuery({ queryKey: ['purchases', id], queryFn: () => api.get(`/purchases/${id}`) });
  const rets = useQuery({ queryKey: ['purchase-returns', { purchaseId: id }], queryFn: () => api.get('/purchase-returns', { purchaseId: id, limit: 50 }) });
  useEffect(() => { if (editing) setNotes(q.data?.notes || ''); }, [editing, q.data]);
  useEffect(() => { if (editingDue) setDueVal(q.data?.dueDate || ''); }, [editingDue, q.data]);

  const invalidate = ['purchases', 'vendors', 'vendor', 'products', 'product', 'reports', 'cash'];
  const voidIt = useMutate((reason) => api.post(`/purchases/${id}/void`, { reason }), { success: 'Purchase voided; stock removed', invalidate, onSuccess: () => setVoiding(false) });
  const saveDue = useMutate((v) => api.patch(`/purchases/${id}`, { dueDate: v || null }), { success: (d) => (d.dueDate ? 'Due date saved' : 'Due date removed'), invalidate: ['purchases', 'vendors', 'vendor', 'reports'], onSuccess: () => setEditingDue(false) });
  const saveNotes = useMutate(() => api.patch(`/purchases/${id}`, { notes: notes.trim() }), { success: 'Note saved', invalidate: ['purchases'], onSuccess: () => setEditing(false) });

  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const p = q.data;
  const isVoid = p.status === 'void';

  return (
    <>
      <Link href="/purchases" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Purchases</Link>
      <PageHeader title={p.purchaseNo} subtitle={`${fmtDate(p.purchaseDate)} · ${p.vendorName}${p.vendorInvoiceNo ? ` · Vendor invoice ${p.vendorInvoiceNo}` : ''}`}
        actions={<>
          <StatusBadge value={p.status} /><StatusBadge value={p.paymentStatus} />
          {!isVoid && <DueBadge dueDate={p.dueDate} dueInDays={p.dueInDays} open={p.outstanding > 0} />}
          <Button variant="outline" onClick={() => router.push(`/vendors/${p.vendorId}`)}>Vendor account</Button>
          {can('purchase.create') && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit note</Button>}
          {!isVoid && p.outstanding > 0 && can('purchase.create') && <Button variant="outline" onClick={() => setEditingDue(true)}><CalendarClock className="h-4 w-4" />{p.dueDate ? 'Change due date' : 'Set due date'}</Button>}
          {!isVoid && can('purchase_return.create') && <Button variant="outline" onClick={() => router.push(`/returns/purchases/new?purchaseId=${id}`)}><Undo2 className="h-4 w-4" />Return items</Button>}
          {!isVoid && can('purchase.void') && <Button variant="danger" onClick={() => setVoiding(true)}><Ban className="h-4 w-4" />Void</Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Total" value={fmtMoney(p.total)} sub={`Subtotal ${fmtMoney(p.subtotal)}`} />
        <StatCard label="Paid" value={fmtMoney(p.paidAmount)} tone="green" />
        <StatCard label="Outstanding" value={fmtMoney(isVoid ? 0 : p.outstanding)} tone={!isVoid && p.outstanding > 0 ? 'red' : undefined}
          sub={!isVoid && p.outstanding > 0 ? (p.dueDate ? `Pay by ${fmtDate(p.dueDate)}${p.dueInDays < 0 ? ' · overdue' : ''}` : 'No due date') : undefined} />
        <StatCard label="Discount / other charges" value={`${fmtMoney(p.discount)} / ${fmtMoney(p.otherCharges)}`} />
      </div>
      {p.notes && <p className="mt-3 rounded-md bg-brass-50 px-3 py-2 text-sm">{p.notes}</p>}

      <Card className="mt-4">
        <CardHeader title="Items" />
        <DataTable rows={p.items}
          columns={[
            { key: 'productName', header: 'Product', render: (i) => <b>{i.productName}</b> },
            { key: 'unitLabel', header: 'Unit', render: (i) => i.unitLabel || '—' },
            { key: 'qty', header: 'Qty', align: 'right', render: (i) => fmtQty(i.qty) },
            { key: 'unitCost', header: 'Cost', align: 'right', render: (i) => fmtMoney(i.unitCost) },
            { key: 'expiryDate', header: 'Expiry', render: (i) => (i.expiryDate ? fmtDate(i.expiryDate) : '—') },
            { key: 'batchQty', header: 'Still left from this purchase', align: 'right', render: (i) => (i.batchQty === null ? '—' : fmtQty(i.batchQty)) },
            { key: 'lineTotal', header: 'Total', align: 'right', render: (i) => <b>{fmtMoney(i.lineTotal)}</b> },
          ]} />
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Payments on this bill" />
          <DataTable rows={p.payments} empty={<p className="p-6 text-center text-sm text-ink-2">Nothing paid yet. The full amount is owed.</p>}
            columns={[
              { key: 'paymentNo', header: 'Payment' },
              { key: 'paymentDate', header: 'Date', render: (r) => fmtDate(r.paymentDate) },
              { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
              { key: 'allocatedAmount', header: 'Applied', align: 'right', render: (r) => fmtMoney(r.allocatedAmount) },
              { key: 'advanceAmount', header: 'From advance', align: 'right', render: (r) => (r.advanceAmount > 0 ? <span title={r.advanceUsedOn ? `Used on ${fmtDate(r.advanceUsedOn)}` : undefined}>{fmtMoney(r.advanceAmount)}</span> : '—') },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        </Card>
        <Card>
          <CardHeader title="Returns against this bill" />
          <DataTable rows={rets.data?.items} loading={rets.isLoading} onRowClick={(r) => router.push(`/returns/purchases/${r.id}`)}
            empty={<p className="p-6 text-center text-sm text-ink-2">No returns.</p>}
            columns={[
              { key: 'returnNo', header: 'Return' },
              { key: 'returnDate', header: 'Date', render: (r) => fmtDate(r.returnDate) },
              { key: 'settlement', header: 'Settlement', render: (r) => titleCase(r.settlement) },
              { key: 'total', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.total) },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
            ]} />
        </Card>
      </div>

      <ReasonDialog open={voiding} onClose={() => setVoiding(false)} title={`Void ${p.purchaseNo}?`} confirmLabel="Void purchase" loading={voidIt.isPending}
        description="The stock this bill added is removed again. If some of it is already sold you cannot void; return the remaining goods instead. Payments made stay on the vendor account as an advance. This cannot be undone." onConfirm={(r) => voidIt.mutate(r)} />
      <Modal open={editingDue} onClose={() => setEditingDue(false)} title="Pay-by date" size="sm"
        footer={<><Button variant="outline" onClick={() => setEditingDue(false)}>Cancel</Button>
          {p.dueDate && <Button variant="outline" loading={saveDue.isPending} onClick={() => saveDue.mutate('')}>Remove due date</Button>}
          <Button disabled={!dueVal} loading={saveDue.isPending} onClick={() => saveDue.mutate(dueVal)}>Save</Button></>}>
        <Field label="Pay this bill to the vendor by" hint="You will get a red notice when it is close or passed. Remove it if there is no deadline.">
          <Input type="date" min={String(p.purchaseDate).slice(0, 10)} value={dueVal} onChange={(e) => setDueVal(e.target.value)} autoFocus />
        </Field>
      </Modal>
      <Modal open={editing} onClose={() => setEditing(false)} title="Edit note" size="sm"
        footer={<><Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button><Button loading={saveNotes.isPending} onClick={() => saveNotes.mutate()}>Save</Button></>}>
        <p className="mb-2 text-xs text-ink-3">Amounts and items are fixed once saved. To correct them, void this purchase and enter it again.</p>
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} autoFocus />
      </Modal>
    </>
  );
}
