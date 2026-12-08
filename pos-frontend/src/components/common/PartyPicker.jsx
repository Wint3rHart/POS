'use client';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Input, Select } from '@/components/ui';

const LIMIT = 8;
const TYPES = ['individual', 'shopkeeper', 'retailer', 'wholesaler'];

/**
 * Browse customers or vendors. The list is loaded immediately; search and filters narrow it.
 * `compact` keeps the list in a dropdown (for filter bars). Otherwise the list sits on the page.
 */
export default function PartyPicker({ kind = 'customers', value, onChange, placeholder, disabled, compact = false }) {
  const isCust = kind === 'customers';
  const [term, setTerm] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const dterm = useDebounced(term, 250);
  const box = useRef(null);

  useEffect(() => { setPage(1); }, [dterm, type]);
  useEffect(() => {
    if (!compact || !open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [compact, open]);

  const show = !value && (!compact || open);
  const res = useQuery({
    queryKey: [kind, 'picker', dterm, type, page],
    enabled: show,
    queryFn: () => api.get(`/${kind}`, { q: dterm.trim(), isActive: 'true', ...(isCust && type ? { customerType: type } : {}), page, limit: LIMIT }),
    placeholderData: (p) => p,
  });

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md bg-pine-50 px-3 py-2 text-sm">
        <div><b>{value.name}</b>{value.phone && <span className="ml-2 text-xs text-ink-2">{value.phone}</span>}
          {value.balance !== undefined && value.balance !== null && <span className="ml-2 text-xs text-ink-2">Balance {fmtMoney(value.balance)}</span>}
          {value.overdueCount > 0 && <span className="ml-2 rounded bg-danger-50 px-1.5 py-0.5 text-[10px] font-bold text-danger-600">Past due</span>}</div>
        {!disabled && <button type="button" aria-label="Clear" onClick={() => onChange(null)}><X className="h-4 w-4 text-ink-3" /></button>}
      </div>
    );
  }

  const items = res.data?.items || [];
  const total = res.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / LIMIT));
  const label = isCust ? 'customer' : 'vendor';

  const list = (
    <div className={compact ? 'absolute inset-x-0 top-full z-30 mt-1 rounded-md border border-line bg-white shadow-pop' : 'rounded-md border border-line bg-white'}>
      <div className="flex flex-wrap gap-2 border-b border-line p-2">
        <Input autoFocus={compact} value={term} onChange={(e) => setTerm(e.target.value)} placeholder={placeholder || `Search ${label} name or phone`} className="min-w-[10rem] flex-1" />
        {isCust && (
          <Select className="!w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label="Customer type">
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        )}
      </div>
      <div className="max-h-60 overflow-y-auto">
        {!items.length ? <div className="p-3 text-sm text-ink-2">{res.isFetching ? 'Loading…' : `No ${label}s found`}</div>
          : items.map((c) => (
            <button key={c.id} type="button" onClick={() => { onChange(c); setTerm(''); setOpen(false); }} className="flex w-full items-center justify-between gap-2 border-b border-line px-3 py-2 text-left text-sm last:border-0 hover:bg-pine-50">
              <span><b>{c.name}</b> <span className="text-xs text-ink-3">{c.phone}</span>{isCust && c.customerType && <span className="ml-2 text-xs text-ink-3">{c.customerType}</span>}</span>
              <span className="flex items-center gap-2 text-xs text-ink-2">
                {c.overdueCount > 0 && <span className="rounded bg-danger-50 px-1.5 py-0.5 font-bold text-danger-600">Past due</span>}
                {c.balance !== undefined && c.balance !== null && fmtMoney(c.balance)}
              </span>
            </button>
          ))}
      </div>
      {total > LIMIT && (
        <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-xs text-ink-2">
          <span>{(page - 1) * LIMIT + 1}–{Math.min(page * LIMIT, total)} of {total}</span>
          <span className="flex gap-2">
            <button type="button" className="font-semibold disabled:opacity-40" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</button>
            <span>Page {page} / {pages}</span>
            <button type="button" className="font-semibold disabled:opacity-40" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>Next</button>
          </span>
        </div>
      )}
    </div>
  );

  if (compact) {
    return (
      <div className="relative" ref={box}>
        <Input value="" onFocus={() => setOpen(true)} onClick={() => setOpen(true)} placeholder={placeholder || `Choose a ${label}`} readOnly />
        {open && list}
      </div>
    );
  }
  return list;
}
