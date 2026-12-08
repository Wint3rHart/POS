'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '@/lib/format';
import { baseOne, baseWord } from '@/lib/units';
import { Badge, Card, CardHeader, DataTable, ErrorState, Pagination, Select } from '@/components/ui';

// Plain-words label + colour for every kind of stock movement.
export const MOVEMENT_LABEL = {
  opening: ['Stock added', 'green'],
  purchase: ['Purchase', 'green'],
  sale: ['Sold', 'gray'],
  sale_return: ['Customer return', 'green'],
  purchase_return: ['Returned to vendor', 'amber'],
  open_pack: ['Bag/carton opened', 'gray'],
  adjustment: ['Correction', 'amber'],
  damage: ['Damaged', 'red'],
  expired: ['Expired', 'red'],
};

const signed = (n) => (n > 0 ? `+${fmtQty(n)}` : fmtQty(n));

/**
 * Stock history of one product: every movement, newest first, with who / when / why (the note typed when
 * correcting), the delivery's total before → after, and what the change was worth at cost.
 * Manual corrections are highlighted and can be shown on their own.
 */
export default function StockHistory({ productId, baseUnit, batches = [], units = [] }) {
  const many = baseWord(baseUnit); const single = baseOne(baseUnit);
  const amt = (n) => `${fmtQty(n)} ${Number(n) === 1 ? single : many}`;
  const packLabel = (m) => units.find((u) => u.isSealedPack && Number(u.factorToBase) === m.batch.packSizeBase)?.label || 'closed pack';
  // One plain sentence per line of history.
  const sentence = (m) => {
    const q = Math.abs(m.qtyBase); const k = Math.abs(m.sealedDelta);
    const what = k > 0 ? `${fmtQty(k)} × ${packLabel(m)} (${amt(q)})` : amt(q);
    if (m.isReversal) return `Cancelled: ${m.qtyBase < 0 ? 'took out' : 'put back'} ${what}`;
    switch (m.type) {
      case 'purchase': return k > 0 ? `Bought ${what}. The cartons/bags are still closed.` : `Bought ${amt(q)} (loose)`;
      case 'opening': return k > 0 ? `Stock added: ${what}, closed` : `Stock added: ${amt(q)} (loose)`;
      case 'sale': return `Sold ${what}`;
      case 'open_pack': return `Opened ${what.replace(/ \(.*\)$/, '')}: ${amt(k * (m.batch.packSizeBase || 0))} moved from closed to loose. Total did not change.`;
      case 'sale_return': return `Customer brought back ${what}`;
      case 'purchase_return': return `Sent back to the vendor: ${what}`;
      case 'damage': return `Damaged or lost: ${what}`;
      case 'expired': return `Expired, thrown away: ${what}`;
      case 'adjustment': return `Correction: ${m.qtyBase < 0 ? 'removed' : 'added'} ${what}`;
      default: return what;
    }
  };
  const [filter, setFilter] = useState('all'); // all | corrections | <movement type>
  const [batchId, setBatchId] = useState('');
  const [page, setPage] = useState(1);
  const limit = 15;

  const params = { page, limit };
  if (filter === 'corrections') params.corrections = 'true';
  else if (filter !== 'all') params.type = filter;
  if (batchId) params.batchId = batchId;

  const q = useQuery({
    queryKey: ['product', productId, 'movements', params],
    queryFn: () => api.get(`/products/${productId}/stock/movements`, params),
    placeholderData: (prev) => prev,
  });

  const reset = (fn) => (e) => { fn(e.target.value); setPage(1); };

  return (
    <Card className="mt-4">
      <CardHeader title="Stock history"
        action={
          <div className="flex flex-wrap gap-2">
            <Select className="!py-1 text-xs" value={filter} onChange={reset(setFilter)} aria-label="Filter history">
              <option value="all">Everything</option>
              <option value="corrections">Corrections only (with notes)</option>
              <option value="sale">Sales</option>
              <option value="purchase">Purchases</option>
              <option value="opening">Stock added</option>
              <option value="open_pack">Bags/cartons opened</option>
            </Select>
            {batches.length > 1 && (
              <Select className="!py-1 text-xs" value={batchId} onChange={reset(setBatchId)} aria-label="Filter by delivery">
                <option value="">All deliveries</option>
                {batches.map((b) => <option key={b.id} value={b.id}>Received {fmtDate(b.receivedDate)}{b.expiryDate ? ` · exp ${fmtDate(b.expiryDate)}` : ''}</option>)}
              </Select>
            )}
          </div>
        } />
      <p className="px-4 pb-2 text-xs text-ink-3">
        Read each line like a sentence. Newest is on top. Lines are never edited or deleted: a mistake is fixed with a new correction.
        <b> In / out</b> is how much this line added (+) or took out (−). <b>Shop total after</b> is ALL your stock of this product, every delivery together, right after that line.
        Opening a carton moves stock from closed to loose, so the total does not change.
      </p>
      {q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : (
        <>
          <DataTable loading={q.isPending} rows={q.data?.items} rowKey="id"
            empty={<div className="p-6 text-center text-sm text-ink-2">{filter === 'corrections' ? 'No corrections have been made yet.' : 'Nothing recorded yet.'}</div>}
            columns={[
              { key: 'createdAt', header: 'When', render: (m) => <span className="whitespace-nowrap">{fmtDateTime(m.createdAt)}</span> },
              { key: 'type', header: 'What happened', className: 'min-w-[16rem]', render: (m) => {
                const [label, tone] = MOVEMENT_LABEL[m.type] || [m.type, 'gray'];
                return <div><Badge tone={tone}>{label}</Badge>
                  <div className="mt-0.5 text-sm">{sentence(m)}</div>
                  {m.note && <div className={`text-xs ${m.isCorrection ? 'font-medium text-ink' : 'text-ink-3'}`}>{m.isCorrection ? 'Reason: ' : ''}{m.note}</div>}</div>;
              } },
              { key: 'qtyBase', header: `${many} in / out`, align: 'right', render: (m) => (m.type === 'open_pack'
                ? <span className="text-ink-3">no change</span>
                : <span className={m.qtyBase < 0 ? 'font-semibold text-danger-500' : m.qtyBase > 0 ? 'font-semibold text-pine-600' : 'text-ink-3'}>{m.qtyBase === 0 ? '0' : signed(m.qtyBase)}</span>) },
              { key: 'productAfter', header: 'Shop total after', align: 'right', render: (m) => (
                <span className="whitespace-nowrap"><b>{fmtQty(m.productAfter)}</b> {many}
                  {batches.length > 1 && <span className="block text-[11px] font-normal text-ink-3">this delivery: {fmtQty(m.qtyBefore)} → {fmtQty(m.qtyAfter)}</span>}</span>) },
              { key: 'costImpact', header: 'Worth (at cost)', align: 'right', render: (m) => (m.costImpact === 0 ? '—' : <span className={m.costImpact < 0 ? 'text-danger-500' : ''}>{m.costImpact > 0 ? '+' : '−'}{fmtMoney(Math.abs(m.costImpact))}</span>) },
              { key: 'batch', header: 'From delivery', render: (m) => <span className="whitespace-nowrap text-xs text-ink-2">{fmtDate(m.batch.receivedDate)}{m.batch.expiryDate ? ` · exp ${fmtDate(m.batch.expiryDate)}` : ''}</span> },
              { key: 'createdByName', header: 'By', render: (m) => m.createdByName || <span className="text-ink-3">system</span> },
            ]} />
          <Pagination page={page} limit={limit} total={q.data?.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
