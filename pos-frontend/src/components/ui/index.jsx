'use client';
import { forwardRef, useEffect, useState } from 'react';
import { Loader2, X, Inbox, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Spinner = ({ className }) => <Loader2 className={cn('h-4 w-4 animate-spin', className)} aria-label="Loading" />;

export function Button({ variant = 'primary', loading, disabled, className, children, ...p }) {
  // disabled must be destructured: if it stayed in ...p it would override the loading lock
  // and leave Save/Charge buttons clickable while a request is in flight (double submit).
  return (
    <button className={cn('btn', `btn-${variant}`, className)} {...p} disabled={Boolean(loading || disabled)}>
      {loading && <Spinner />}{children}
    </button>
  );
}

export const Input = forwardRef(function Input({ error, className, ...p }, ref) {
  return <input ref={ref} className={cn('input', error && 'input-error', className)} {...p} />;
});
export const Select = forwardRef(function Select({ error, className, children, ...p }, ref) {
  return <select ref={ref} className={cn('input', error && 'input-error', className)} {...p}>{children}</select>;
});
export const Textarea = forwardRef(function Textarea({ error, className, ...p }, ref) {
  return <textarea ref={ref} rows={3} className={cn('input', error && 'input-error', className)} {...p} />;
});

export function Field({ label, error, hint, children, className }) {
  return (
    <label className={cn('block', className)}>
      {label && <span className="mb-1 block text-xs font-semibold text-ink-2">{label}</span>}
      {children}
      {error ? <span className="mt-1 block text-xs text-danger-500">{error}</span>
        : hint ? <span className="mt-1 block text-xs text-ink-3">{hint}</span> : null}
    </label>
  );
}

export const Card = ({ className, children }) => (
  <section className={cn('rounded-lg border border-line bg-white', className)}>{children}</section>
);
export const CardHeader = ({ title, action, className }) => (
  <div className={cn('flex items-center justify-between gap-3 border-b border-line px-4 py-3', className)}>
    <h2 className="text-sm font-bold text-ink">{title}</h2>{action}
  </div>
);

const tones = {
  green: 'bg-pine-100 text-pine-800', amber: 'bg-brass-100 text-brass-600',
  red: 'bg-danger-50 text-danger-600', gray: 'bg-paper-2 text-ink-2',
};
export const Badge = ({ tone = 'gray', children }) => (
  <span className={cn('inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>
);
const statusTone = { paid: 'green', active: 'green', partial: 'amber', unpaid: 'red', void: 'red', voided: 'red', reopened: 'amber' };
export const StatusBadge = ({ value }) => <Badge tone={statusTone[value] || 'gray'}>{String(value || '').replace(/_/g, ' ')}</Badge>;

// A payment record is either still counted in the books, or was cancelled (voided) and no longer counts.
export const PaymentRecordBadge = ({ value }) => (value === 'void' || value === 'voided'
  ? <Badge tone="red">Cancelled</Badge>
  : <Badge tone="green">Counted</Badge>);

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, sub, tone }) {
  return (
    <div className="rounded-lg border border-line bg-white p-4">
      <div className="text-xs font-semibold text-ink-2">{label}</div>
      <div className={cn('mt-1 text-2xl font-extrabold', tone === 'red' && 'text-danger-500', tone === 'green' && 'text-pine-700')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-3">{sub}</div>}
    </div>
  );
}

export function EmptyState({ title = 'Nothing here yet', hint, action }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Inbox className="h-8 w-8 text-ink-3" />
      <p className="text-sm font-semibold text-ink">{title}</p>
      {hint && <p className="max-w-sm text-sm text-ink-2">{hint}</p>}
      {action}
    </div>
  );
}

export const PageLoader = () => <div className="flex justify-center py-16"><Spinner className="h-6 w-6 text-pine-600" /></div>;

export function ErrorState({ error, onRetry }) {
  return (
    <div className="rounded-lg border border-danger-500/30 bg-danger-50 p-4 text-sm text-danger-600">
      <p className="font-semibold">{error?.status === 403 ? 'You do not have access to this' : 'Could not load this'}</p>
      <p className="mt-0.5">{error?.message}</p>
      {onRetry && error?.status !== 403 && <Button variant="outline" className="mt-3" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/** Generic table. columns: [{ key, header, render?, align?, className? }] */
export function DataTable({ columns, rows, loading, empty, onRowClick, rowKey = 'id' }) {
  if (loading) return <PageLoader />;
  if (!rows?.length) return empty || <EmptyState />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead><tr>{columns.map((c) => <th key={c.key} className={cn('th', c.align === 'right' && 'text-right')}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r[rowKey] ?? i} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cn(onRowClick && 'cursor-pointer hover:bg-pine-50')}>
              {columns.map((c) => (
                <td key={c.key} className={cn('td', c.align === 'right' && 'text-right', c.className)}>
                  {c.render ? c.render(r) : r[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil((total || 0) / limit));
  if (!total) return null;
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-ink-2">
      <span>{(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total}</span>
      <div className="flex items-center gap-1">
        <Button variant="outline" className="!px-2 !py-1" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="px-2">Page {page} / {pages}</span>
        <Button variant="outline" className="!px-2 !py-1" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className }) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
      <input className="input pl-8" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-3xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-pine-900/50 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cn('w-full rounded-lg bg-white shadow-pop', w)}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 className="text-base font-bold">{title}</h3>
          <button onClick={onClose} className="rounded p-1 text-ink-3 hover:bg-paper-2" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-paper px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Confirm with an optional required reason (void endpoints require `reason`). */
export function ReasonDialog({ open, onClose, title, description, confirmLabel = 'Confirm', needReason = true, loading, onConfirm }) {
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]); // start empty every time it opens
  const ok = !needReason || reason.trim().length > 0;
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="danger" loading={loading} disabled={!ok} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</Button></>}>
      {description && <p className="mb-3 text-sm text-ink-2">{description}</p>}
      {needReason && (
        <Field label="Reason (required)">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus />
        </Field>
      )}
    </Modal>
  );
}

export function DateRange({ from, to, onChange }) {
  return (
    <div className="flex items-center gap-2">
      <Input type="date" value={from} onChange={(e) => onChange({ from: e.target.value, to })} aria-label="From date" className="!w-auto" />
      <span className="text-xs text-ink-3">to</span>
      <Input type="date" value={to} onChange={(e) => onChange({ from, to: e.target.value })} aria-label="To date" className="!w-auto" />
    </div>
  );
}
