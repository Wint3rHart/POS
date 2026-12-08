'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean } from '@/lib/utils';
import { daysAgo, fmtDate, fmtDateTime, fmtMoney, entryLabel, titleCase, today } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, CardHeader, DataTable, DateRange, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, StatCard, Textarea } from '@/components/ui';

function AdjustmentDialog({ open, onClose }) {
  const blank = { kind: 'owner_deposit', amount: '', direction: 'in', txnDate: today(), notes: '' };
  const [f, setF] = useState(blank);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = useMutate(() => api.post('/cash/adjustments', clean({
    kind: f.kind, amount: Number(f.amount), txnDate: f.txnDate, notes: f.notes.trim(), direction: f.kind === 'adjustment' ? f.direction : undefined,
  })), { success: 'Cash entry saved', invalidate: ['cash', 'reports'], onSuccess: () => { setF(blank); onClose(); } });
  return (
    <Modal open={open} onClose={onClose} title="Cash in / out" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!(Number(f.amount) > 0)} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Type" className="sm:col-span-2">
          <Select value={f.kind} onChange={set('kind')}>
            <option value="owner_deposit">Owner puts cash in</option>
            <option value="owner_withdrawal">Owner takes cash out</option>
            <option value="adjustment">Correction / adjustment</option>
          </Select>
        </Field>
        {f.kind === 'adjustment' && <Field label="Direction"><Select value={f.direction} onChange={set('direction')}><option value="in">Cash in</option><option value="out">Cash out</option></Select></Field>}
        <Field label="Amount (Rs)"><Input type="number" step="any" min="0" value={f.amount} onChange={set('amount')} autoFocus /></Field>
        <Field label="Date"><Input type="date" value={f.txnDate} max={today()} onChange={set('txnDate')} /></Field>
        <Field label="Note" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={set('notes')} maxLength={500} /></Field>
      </div>
    </Modal>
  );
}

export default function CashPage() {
  const { can } = useAuth();
  const [date, setDate] = useState(today());
  const [range, setRange] = useState({ from: daysAgo(6), to: today() });
  const [page, setPage] = useState(1);
  const [adjPage, setAdjPage] = useState(1);
  const [tab, setTab] = useState('book');
  const [adding, setAdding] = useState(false);
  const limit = 100;
  const adjLimit = 50;

  const summary = useQuery({ queryKey: ['cash', 'summary', date], queryFn: () => api.get('/cash/summary', { date }) });
  const book = useQuery({
    queryKey: ['cash', 'book', { range, page }], enabled: tab === 'book',
    queryFn: () => api.get('/cash/book', { from: range.from || undefined, to: range.to || undefined, page, limit }), placeholderData: (p) => p,
  });
  const adj = useQuery({
    queryKey: ['cash', 'adjustments', { range, adjPage }], enabled: tab === 'adjustments',
    queryFn: () => api.get('/cash/adjustments', { from: range.from || undefined, to: range.to || undefined, page: adjPage, limit: adjLimit }), placeholderData: (p) => p,
  });
  const s = summary.data;

  return (
    <>
      <PageHeader title="Cash book" subtitle="Every rupee that moved in or out of the drawer"
        actions={<>
          <Input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Summary date" className="!w-auto" />
          {can('cash_adjustment.create') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Cash in / out</Button>}
        </>} />

      {summary.error ? <ErrorState error={summary.error} onRetry={summary.refetch} /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Opening cash" value={fmtMoney(s?.openingCash)} sub={`For ${fmtDate(date)}`} />
          <StatCard label="Cash in" value={fmtMoney(s?.cashIn)} tone="green" />
          <StatCard label="Cash out" value={fmtMoney(s?.cashOut)} tone={s?.cashOut ? 'red' : undefined} />
          <StatCard label="Expected in drawer" value={fmtMoney(s?.expectedCash)} />
        </div>
      )}

      <div role="tablist" className="mt-5 flex gap-1 border-b border-line">
        {[['book', 'Cash book'], ['adjustments', 'Owner deposits & adjustments']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-semibold', tab === k ? 'border-pine-600 text-pine-700' : 'border-transparent text-ink-2 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <Card className="mt-3 rounded-t-none">
        <div className="border-b border-line p-3"><DateRange {...range} onChange={(r) => { setRange(r); setPage(1); setAdjPage(1); }} /></div>
        {tab === 'book' && (book.error ? <div className="p-4"><ErrorState error={book.error} onRetry={book.refetch} /></div> : (
          <>
            <DataTable loading={book.isLoading} rows={book.data?.items} rowKey="sourceId" empty={<EmptyState title="No cash movements in this period" />}
              columns={[
                { key: 'txnTs', header: 'When', render: (r) => fmtDateTime(r.txnTs) },
                { key: 'sourceType', header: 'Source', render: (r) => entryLabel(r.sourceType) },
                { key: 'docNo', header: 'Document', render: (r) => r.docNo || '—' },
                { key: 'in', header: 'In', align: 'right', render: (r) => (r.direction === 'in' ? <span className="inline-flex items-center gap-1 font-semibold text-pine-700"><ArrowDownLeft className="h-3.5 w-3.5" />{fmtMoney(r.amount)}</span> : '') },
                { key: 'out', header: 'Out', align: 'right', render: (r) => (r.direction === 'out' ? <span className="inline-flex items-center gap-1 font-semibold text-danger-500"><ArrowUpRight className="h-3.5 w-3.5" />{fmtMoney(r.amount)}</span> : '') },
              ]} />
            {book.data && <Pagination page={page} limit={limit} total={book.data.total} onPage={setPage} />}
          </>
        ))}
        {tab === 'adjustments' && (adj.error ? <div className="p-4"><ErrorState error={adj.error} onRetry={adj.refetch} /></div> : (
          <>
            <DataTable loading={adj.isLoading} rows={adj.data?.items} empty={<EmptyState title="No owner deposits or adjustments in this period" />}
              columns={[
                { key: 'txnDate', header: 'Date', render: (r) => fmtDate(r.txnDate) },
                { key: 'kind', header: 'Type', render: (r) => titleCase(r.kind) },
                { key: 'direction', header: 'Direction', render: (r) => (r.direction === 'in' ? 'Cash in' : 'Cash out') },
                { key: 'notes', header: 'Note', render: (r) => r.notes || '—' },
                { key: 'amount', header: 'Amount', align: 'right', render: (r) => <b className={r.direction === 'in' ? 'text-pine-700' : 'text-danger-500'}>{fmtMoney(r.amount)}</b> },
              ]} />
            {/* this endpoint returns no total, so paging is prev/next based on a full page */}
            <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5 text-xs text-ink-2">
              <Button variant="outline" className="!px-2 !py-1" disabled={adjPage <= 1} onClick={() => setAdjPage(adjPage - 1)}>Previous</Button>
              <span>Page {adjPage}</span>
              <Button variant="outline" className="!px-2 !py-1" disabled={(adj.data?.items?.length || 0) < adjLimit} onClick={() => setAdjPage(adjPage + 1)}>Next</Button>
            </div>
          </>
        ))}
      </Card>
      <AdjustmentDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}
