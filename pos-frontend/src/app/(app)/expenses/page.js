'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { clean } from '@/lib/utils';
import { daysAgo, fmtDate, fmtMoney, titleCase, today } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Button, Card, DataTable, DateRange, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, ReasonDialog, Select, StatCard, StatusBadge } from '@/components/ui';

const METHODS = ['cash', 'bank', 'other']; // POST /expenses does not accept "cheque"

function ExpenseDialog({ open, onClose, categories }) {
  const [f, setF] = useState({ categoryId: '', amount: '', method: 'cash', payee: '', description: '', expenseDate: today() });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = useMutate(() => api.post('/expenses', clean({ ...f, amount: Number(f.amount) })), {
    success: 'Expense recorded', invalidate: ['expenses', 'cash', 'reports'],
    onSuccess: () => { setF({ categoryId: '', amount: '', method: 'cash', payee: '', description: '', expenseDate: today() }); onClose(); },
  });
  const ok = f.categoryId && Number(f.amount) > 0;
  return (
    <Modal open={open} onClose={onClose} title="New expense" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ok} loading={save.isPending} onClick={() => save.mutate()}>Save expense</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category" className="sm:col-span-2"><Select value={f.categoryId} onChange={set('categoryId')} autoFocus><option value="">Choose…</option>{categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Amount (Rs)"><Input type="number" step="any" min="0" value={f.amount} onChange={set('amount')} /></Field>
        <Field label="Paid from"><Select value={f.method} onChange={set('method')}>{METHODS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={f.expenseDate} max={today()} onChange={set('expenseDate')} /></Field>
        <Field label="Paid to"><Input value={f.payee} onChange={set('payee')} maxLength={150} /></Field>
        <Field label="Description" className="sm:col-span-2"><Input value={f.description} onChange={set('description')} maxLength={500} /></Field>
      </div>
      {f.method === 'cash' && <p className="mt-2 text-xs text-ink-3">Cash expenses reduce the drawer total in the cash book.</p>}
    </Modal>
  );
}

export default function ExpensesPage() {
  const { can } = useAuth();
  const [range, setRange] = useState({ from: daysAgo(29), to: today() });
  const [categoryId, setCategoryId] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('active');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [voiding, setVoiding] = useState(null);
  const limit = 50;

  const cats = useQuery({ queryKey: ['expense-categories'], queryFn: () => api.get('/expenses/categories'), staleTime: 300_000 });
  const list = useQuery({
    queryKey: ['expenses', { range, categoryId, method, status, page }],
    queryFn: () => api.get('/expenses', { from: range.from || undefined, to: range.to || undefined, categoryId, method, status, page, limit }),
    placeholderData: (p) => p,
  });
  const voidIt = useMutate(({ id, reason }) => api.post(`/expenses/${id}/void`, { reason }), { success: 'Expense voided', invalidate: ['expenses', 'cash', 'reports'], onSuccess: () => setVoiding(null) });
  const pageTotal = (list.data?.items || []).filter((e) => e.status === 'active').reduce((s, e) => s + e.amount, 0);

  return (
    <>
      <PageHeader title="Expenses" subtitle="Rent, bills, wages and other running costs"
        actions={can('expense.create') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New expense</Button>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3"><StatCard label="Active expenses on this page" value={fmtMoney(pageTotal)} /></div>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <DateRange {...range} onChange={(r) => { setRange(r); setPage(1); }} />
          <Select className="!w-auto" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }}><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <Select className="!w-auto" value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}><option value="">Any method</option>{METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</Select>
          <Select className="!w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Active &amp; void</option><option value="active">Active</option><option value="void">Void</option></Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items}
            empty={<EmptyState title="No expenses in this period" />}
            columns={[
              { key: 'expenseDate', header: 'Date', render: (r) => fmtDate(r.expenseDate) },
              { key: 'categoryName', header: 'Category', render: (r) => <b>{r.categoryName}</b> },
              { key: 'payee', header: 'Paid to', render: (r) => r.payee || '—' },
              { key: 'description', header: 'Description', render: (r) => r.description || '—' },
              { key: 'method', header: 'Method', render: (r) => titleCase(r.method) },
              { key: 'amount', header: 'Amount', align: 'right', render: (r) => <b>{fmtMoney(r.amount)}</b> },
              { key: 'status', header: '', render: (r) => <StatusBadge value={r.status} /> },
              { key: 'act', header: '', render: (r) => r.status === 'active' && can('expense.void') && <button className="text-danger-500" aria-label="Void expense" onClick={() => setVoiding(r)}><Ban className="h-4 w-4" /></button> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
      <ExpenseDialog open={creating} onClose={() => setCreating(false)} categories={cats.data} />
      <ReasonDialog open={!!voiding} onClose={() => setVoiding(null)} title="Void this expense?" confirmLabel="Void expense" loading={voidIt.isPending}
        description={voiding && `${voiding.categoryName} · ${fmtMoney(voiding.amount)}. It no longer counts in the cash book.`} onConfirm={(reason) => voidIt.mutate({ id: voiding.id, reason })} />
    </>
  );
}
