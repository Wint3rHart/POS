'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtQty } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { useScanner } from '@/hooks/useScanner';
import { Input, Spinner } from '@/components/ui';
import GroupCategoryFilter from '@/components/products/GroupCategoryFilter';

const LIMIT = 8;

/** Browse products (already listed) and hand back the full record. Search narrows the list. */
// Short beep so the cashier hears a scan without looking at the screen.
function beep(ok) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx(); const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = ok ? 1000 : 220; o.type = ok ? 'sine' : 'square'; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + (ok ? 0.08 : 0.3));
    o.onended = () => ctx.close();
  } catch { /* sound is optional */ }
}

export default function ProductPicker({ onPick, onScan, placeholder = 'Search name, SKU or barcode', inputRef }) {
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

  // Exact barcode first, so the right product AND the right unit (bag / carton / piece) is added.
  // Returns false only when no product has this barcode.
  const addByBarcode = async (code) => {
    try {
      const hit = await api.get(`/products/by-barcode/${encodeURIComponent(code)}`);
      qc.setQueryData(['product', hit.product.id], hit.product);
      if (!hit.product.units.length) { beep(false); toast.error(`${hit.product.name} has no unit yet.`); return true; }
      beep(true); (onScan || onPick)(hit.product, hit.unitId); return true;
    } catch (err) {
      if ((err.status && err.status !== 404) || /inactive/i.test(err.message || '')) { beep(false); toast.error(err.message); return true; }
      return false;
    }
  };

  const notFound = (code) => { beep(false); setTerm((t) => t || code); toast.error(`No product found for \"${code}\"`); };

  // Scanner: works wherever the cursor is. It never guesses from the list.
  useScanner(async (code) => {
    if (!(await addByBarcode(code))) notFound(code);
  });

  // Enter pressed by hand in the search box: a typed barcode, otherwise the first search result.
  // The box is cleared at once (before waiting for the server) so the next entry never gets glued onto this one.
  const onKeyDown = async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const code = term.trim();
    if (!code) return;
    setTerm('');
    if (await addByBarcode(code)) return;
    if (/^\d{4,}$/.test(code)) return notFound(code); // looks like a barcode: do not pick a near match
    try {
      // ask again for exactly what was typed; the list on screen may still be catching up
      const found = await api.get('/products', { q: code, groupId, categoryId, isActive: 'true', page: 1, limit: 1 });
      if (!found.items.length) return notFound(code);
      setTerm(code); pick(found.items[0]);
    } catch (err) { beep(false); toast.error(err.message); }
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
