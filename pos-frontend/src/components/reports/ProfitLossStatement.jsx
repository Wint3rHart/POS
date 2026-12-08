'use client';
import { fmtMoney } from '@/lib/format';

/**
 * Profit & loss in the order a shopkeeper thinks about it: money from sales, what the goods cost,
 * what the shop spent, and what is really left. Every line is plain words.
 */
function Row({ label, hint, amount, minus, total, big, tone }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 px-4 py-2.5 ${total ? 'bg-paper' : ''} ${big ? 'py-4' : ''}`}>
      <div>
        <div className={`${total || big ? 'font-bold' : 'text-ink-2'} ${big ? 'text-base' : 'text-sm'}`}>{label}</div>
        {hint && <div className="text-xs text-ink-3">{hint}</div>}
      </div>
      <div className={`whitespace-nowrap ${total || big ? 'font-bold' : ''} ${big ? 'text-2xl' : 'text-sm'} ${tone === 'red' ? 'text-danger-500' : tone === 'green' ? 'text-pine-700' : ''}`}>
        {minus ? '− ' : ''}{fmtMoney(Math.abs(amount))}{!minus && amount < 0 ? ' (loss)' : ''}
      </div>
    </div>
  );
}

export default function ProfitLossStatement({ d }) {
  if (!d) return null;
  const loss = d.netProfit < 0;
  return (
    <div className="divide-y divide-line">
      <Row label="Sales" hint="Everything you billed, before any discount" amount={d.grossSales} />
      {d.billDiscount > 0 && <Row label="Discount you gave" hint="Taken off the whole bill" amount={d.billDiscount} minus />}
      {d.returns > 0 && <Row label="Goods customers brought back" hint="Money given back" amount={d.returns} minus />}
      <Row label="Money from sales" amount={d.netSales} total />
      <Row label="What that stock cost you" hint="What you paid when you bought it (returned stock that went back on the shelf is not counted)" amount={d.costOfGoods} minus />
      <Row label="Profit on goods sold" hint={`${d.grossMarginPct}% of money from sales`} amount={d.grossProfit} total tone={d.grossProfit < 0 ? 'red' : 'green'} />
      {d.expenses.map((e) => <Row key={e.name} label={e.name} hint="Shop expense" amount={e.amount} minus />)}
      {d.expenses.length === 0 && <Row label="Shop expenses" hint="None recorded in this period" amount={0} minus />}
      {d.stockWrittenOff > 0 && <Row label="Damaged / expired stock thrown away" hint="Valued at what you paid for it" amount={d.stockWrittenOff} minus />}
      {d.stockCorrections !== 0 && (
        <Row label={d.stockCorrections < 0 ? 'Stock found missing in counts' : 'Stock found extra in counts'}
          hint="From stock corrections, valued at cost" amount={d.stockCorrections} minus={d.stockCorrections < 0} />
      )}
      <Row big label={loss ? 'Loss for this period' : 'Profit for this period'} hint={`${d.netMarginPct}% of money from sales`}
        amount={d.netProfit} tone={loss ? 'red' : 'green'} />
    </div>
  );
}
