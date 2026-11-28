'use client';
import { fmtQty } from '@/lib/format';

/**
 * The physical state of a product's stock in plain words, e.g.
 *   Unopened: 7 × 50 kg bag     Loose (opened): 32.5 kg     Total: 382.5 kg
 * Total = unopened bags/cartons + loose stock (+ older stock recorded before bags were counted).
 */
export default function StockBreakdown({ stock, baseUnit, className = '' }) {
  if (!stock) return null;
  const sealed = stock.sealed || [];
  const loose = Number(stock.looseBase) || 0;
  const old = Number(stock.unclassifiedBase) || 0;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-sm ${className}`}>
      {sealed.map((s) => (
        <span key={s.packSizeBase} className="rounded bg-pine-50 px-2 py-0.5" title="Closed bags/cartons nobody has opened yet">
          Unopened <b>{fmtQty(s.packs)} × {s.unitLabel}</b> <span className="text-ink-3">({fmtQty(s.baseQty)} {baseUnit})</span>
        </span>
      ))}
      <span className="rounded bg-brass-50 px-2 py-0.5" title="What is left from bags/cartons that were opened, or was bought loose">Loose (opened) <b>{fmtQty(loose)} {baseUnit}</b></span>
      {old !== 0 && <span className="rounded bg-paper px-2 py-0.5" title="Added before the shop started counting unopened bags. We do not know how much of it is unopened, so it is shown separately. It can be sold by the bag or loose.">Older stock <b>{fmtQty(old)} {baseUnit}</b></span>}
      <span className="text-ink-2">Total <b className="text-ink">{fmtQty(stock.totalBase ?? stock.base)} {baseUnit}</b></span>
    </div>
  );
}
