'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Input, Spinner } from '@/components/ui';
import GroupCategoryFilter from '@/components/products/GroupCategoryFilter';

const LIMIT = 8;

/** Browse products (already listed) and hand back the full record. Search narrows the list. */
export default function ProductPicker({ onPick, placeholder = 'Search name, SKU or barcode', inputRef }) {
  const [term, setTerm] = useState('');
  const [groupId, setGroupId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  const dterm = useDebounced(term, 250);
  const qc = useQueryClient();

  useEffect(() => { setPage(1); }, [dterm, groupId, categoryId]);

  const res = useQuery({
    queryKey: ['products', 'picker', dterm, groupId, categoryId, page],
    queryFn: () => api.get('/products', { q: dterm.trim(), groupId, categoryId, isActive: 'true', page, limit: LIMIT }),
    placeholderData: (p) => p,
  });

  const pick = async (p) => {
    try {
      const full = await qc.fetchQuery({ queryKey: ['product', p.id], queryFn: () => api.get(`/products/${p.id}`), staleTime: 0 });
      if (!full.units.length) return toast.error(`${full.name} has no unit yet. Add one on the product page first.`);
      onPick(full);
    } catch (e) { toast.error(e.message); }
  };

  const items = res.data?.items || [];
  const total = res.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / LIMIT));

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && items.length) { e.preventDefault(); pick(items[0]); }
  };

  return (
    <div className="rounded-md border border-line bg-white">
      <div className="flex flex-wrap gap-2 border-b border-line p-2">
        <Input ref={inputRef} value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} className="min-w-[12rem] flex-1" />
        <GroupCategoryFilter groupId={groupId} categoryId={categoryId} onChange={(v) => { setGroupId(v.groupId); setCategoryId(v.categoryId); }} />
      </div>
      <div className="max-h-72 overflow-y-auto">
        {res.isLoading ? <div className="p-3"><Spinner /></div>
          : !items.length ? <div className="p-3 text-sm text-ink-2">{dterm.trim() ? `No product matches “${dterm}”.` : 'No products yet.'}</div>
          : items.map((p) => (
            <button key={p.id} type="button" onClick={() => pick(p)} className="flex w-full items-center justify-between gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-pine-50">
              <span><span className="font-semibold">{p.name}</span>{p.sku && <span className="ml-2 text-xs text-ink-3">{p.sku}</span>}{p.categoryName && <span className="ml-2 text-xs text-ink-3">{p.categoryGroupName ? `${p.categoryGroupName} · ` : ''}{p.categoryName}</span>}</span>
              <span className={`text-xs ${Number(p.stockBase) <= 0 ? 'font-bold text-danger-500' : 'text-ink-2'}`}>{fmtQty(p.stockBase)} {p.baseUnit}</span>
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
}
