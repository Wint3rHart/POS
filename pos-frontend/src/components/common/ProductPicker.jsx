'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Input, Spinner } from '@/components/ui';

/** Search products (GET /products) and hand back the full record (GET /products/:id: units, stock, batches). */
export default function ProductPicker({ onPick, placeholder = 'Search product name, SKU or barcode' }) {
  const [term, setTerm] = useState('');
  const dterm = useDebounced(term, 250);
  const qc = useQueryClient();
  const res = useQuery({
    queryKey: ['products', 'picker', dterm], enabled: dterm.trim().length > 0,
    queryFn: () => api.get('/products', { q: dterm.trim(), isActive: 'true', limit: 10 }),
  });

  const pick = async (p) => {
    try {
      const full = await qc.fetchQuery({ queryKey: ['product', p.id], queryFn: () => api.get(`/products/${p.id}`), staleTime: 0 });
      if (!full.units.length) return toast.error(`${full.name} has no unit yet. Add one on the product page first.`);
      onPick(full); setTerm('');
    } catch (e) { toast.error(e.message); }
  };

  return (
    <div className="relative">
      <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={placeholder} />
      {dterm.trim() && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-white shadow-pop">
          {res.isFetching && !res.data ? <div className="p-3"><Spinner /></div>
            : !res.data?.items?.length ? <div className="p-3 text-sm text-ink-2">No product matches “{dterm}”.</div>
            : res.data.items.map((p) => (
              <button key={p.id} type="button" onClick={() => pick(p)} className="flex w-full items-center justify-between gap-3 border-b border-line px-3 py-2 text-left last:border-0 hover:bg-pine-50">
                <span><span className="font-semibold">{p.name}</span>{p.sku && <span className="ml-2 text-xs text-ink-3">{p.sku}</span>}</span>
                <span className="text-xs text-ink-2">{fmtQty(p.stockBase)} {p.baseUnit}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
