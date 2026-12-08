'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LockKeyhole, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean, round2 } from '@/lib/utils';
import { fmtDate, fmtDateTime, fmtMoney, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, CardHeader, DataTable, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, ReasonDialog, StatCard, StatusBadge, Textarea, PageLoader } from '@/components/ui';

function ClosingDetail({ id, onClose }) {
  const q = useQuery({ queryKey: ['day-closings', id], queryFn: () => api.get(`/day-closings/${id}`), enabled: !!id });
  const d = q.data;
  return (
    <Modal open={!!id} onClose={onClose} title={d ? `Closing for ${fmtDate(d.closingDate)}` : 'Day closing'} size="sm" footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {q.isLoading || (!d && !q.error) ? <PageLoader /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : (
        <dl className="space-y-2 text-sm">
          {[['Opening cash', d.openingCash], ['Expected cash', d.expectedCash], ['Counted cash', d.countedCash]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-ink-2">{k}</dt><dd className="font-semibold">{fmtMoney(v)}</dd></div>)}
          <div className="flex justify-between border-t border-line pt-2"><dt className="text-ink-2">Difference</dt><dd className={d.difference === 0 ? 'font-bold' : 'font-bold text-danger-500'}>{fmtMoney(d.difference)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-2">Closed at</dt><dd>{fmtDateTime(d.createdAt)}</dd></div>
          {d.notes && <p className="rounded-md bg-brass-50 px-3 py-2">{d.notes}</p>}
        </dl>
      )}
    </Modal>
  );
}

export default function DayClosingPage() {
  const { can } = useAuth();
  const canClose = can('day.close');
  const [date, setDate] = useState(today());
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [page, setPage] = useState(1);
  const [reopen, setReopen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [idemKey, setIdemKey] = useState(api.newKey);
  const limit = 30;

  const summary = useQuery({ queryKey: ['cash', 'summary', date], queryFn: () => api.get('/cash/summary', { date }) });
  const list = useQuery({ queryKey: ['day-closings', { page }], queryFn: () => api.get('/day-closings', { page, limit }), placeholderData: (p) => p });
  // Ask the server about this exact date: the paged history above may not contain it.
  const closedCheck = useQuery({ queryKey: ['day-closings', 'on', date], queryFn: () => api.get('/day-closings', { date, limit: 1 }) });
  const alreadyClosed = (closedCheck.data?.items?.length || 0) > 0;

  const s = summary.data;
  const diff = s && counted !== '' ? round2(Number(counted) - s.expectedCash) : null;

  const close = useMutate(() => api.post('/day-closings', clean({ closingDate: date, countedCash: Number(counted), notes: notes.trim() }), { idempotencyKey: idemKey }), {
    success: (r) => `Day closed${r.difference ? `, difference ${fmtMoney(r.difference)}` : ', drawer matches'}`,
    invalidate: ['day-closings', 'cash', 'reports'],
    onSuccess: () => { setCounted(''); setNotes(''); setIdemKey(api.newKey()); },
  });
  const reopenIt = useMutate((id) => api.post(`/day-closings/${id}/reopen`), { success: 'Day reopened', invalidate: ['day-closings', 'cash', 'reports', 'sales', 'expenses'], onSuccess: () => setReopen(null) });

  return (
    <>
      <PageHeader title="Day closing" subtitle="Count the drawer, compare with what the books expect, then lock the day" />
      <Card>
        <CardHeader title="Close a day" />
        <p className="border-b border-line px-4 py-3 text-sm text-ink-2">
          <b className="text-ink">How it works:</b> take every note and coin out of the drawer and count them. Type that total below (cash only, not bank or cheque payments).
          The system compares it with <b className="text-ink">Expected in drawer</b> = opening cash + cash received − cash paid out. The gap is your over or short.
          Tomorrow's opening cash starts from the amount you counted today.
        </p>
        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <div>
            <Field label="Business day"><Input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} className="!w-auto" /></Field>
            {summary.error ? <div className="mt-3"><ErrorState error={summary.error} onRetry={summary.refetch} /></div> : (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <StatCard label="Opening cash" value={fmtMoney(s?.openingCash)} />
                <StatCard label="Expected in drawer" value={fmtMoney(s?.expectedCash)} sub={s && `In ${fmtMoney(s.cashIn)} · Out ${fmtMoney(s.cashOut)}`} />
              </div>
            )}
          </div>
          <div className="space-y-3">
            <Field label="Cash counted in the drawer (Rs)"><Input type="number" step="any" value={counted} onChange={(e) => setCounted(e.target.value)} disabled={!canClose || alreadyClosed} /></Field>
            {diff !== null && <p className={`rounded-md px-3 py-2 text-sm ${diff === 0 ? 'bg-pine-50 text-pine-800' : 'bg-danger-50 text-danger-600'}`}>{diff === 0 ? 'Drawer matches the books.' : diff > 0 ? `Drawer is ${fmtMoney(diff)} over.` : `Drawer is ${fmtMoney(Math.abs(diff))} short.`}</p>}
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" maxLength={500} disabled={!canClose || alreadyClosed} />
            {alreadyClosed && <p className="text-xs text-ink-2">This day is already closed. Reopen it below to correct it.</p>}
            {!alreadyClosed && date === today() && <p className="text-xs text-ink-2">Closing today locks it: no more sales, payments or expenses can be entered for today unless you reopen the day. Close it when the shop shuts.</p>}
            {!canClose && <p className="text-xs text-ink-2">Only a manager or owner can close the day.</p>}
            <Button disabled={!canClose || alreadyClosed || counted === '' || !Number.isFinite(Number(counted))} loading={close.isPending}
              onClick={() => window.confirm(`Close ${fmtDate(date)} with Rs ${counted} counted${diff ? ` (${diff > 0 ? 'over' : 'short'} by Rs ${Math.abs(diff)})` : ''}? Sales, payments and expenses for that day will be locked.`) && close.mutate()}><LockKeyhole className="h-4 w-4" />Close {fmtDate(date)}</Button>
          </div>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Closed days" />
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => setDetail(r.id)} empty={<EmptyState title="No days closed yet" />}
            columns={[
              { key: 'closingDate', header: 'Day', render: (r) => <b>{fmtDate(r.closingDate)}</b> },
              { key: 'openingCash', header: 'Opening', align: 'right', render: (r) => fmtMoney(r.openingCash) },
              { key: 'expectedCash', header: 'Expected', align: 'right', render: (r) => fmtMoney(r.expectedCash) },
              { key: 'countedCash', header: 'Counted', align: 'right', render: (r) => fmtMoney(r.countedCash) },
              { key: 'difference', header: 'Difference', align: 'right', render: (r) => <span className={r.difference === 0 ? '' : 'font-bold text-danger-500'}>{fmtMoney(r.difference)}</span> },
              { key: 'act', header: '', render: (r) => canClose && <button className="flex items-center gap-1 text-xs font-semibold text-pine-600" onClick={(e) => { e.stopPropagation(); setReopen(r); }}><RotateCcw className="h-3.5 w-3.5" />Reopen</button> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>

      <ClosingDetail id={detail} onClose={() => setDetail(null)} />
      <ReasonDialog open={!!reopen} onClose={() => setReopen(null)} needReason={false} title={reopen ? `Reopen ${fmtDate(reopen.closingDate)}?` : ''} confirmLabel="Reopen day" loading={reopenIt.isPending}
        description="The day unlocks so sales, expenses and payments dated then can be corrected. Close it again afterwards." onConfirm={() => reopenIt.mutate(reopen.id)} />
    </>
  );
}
