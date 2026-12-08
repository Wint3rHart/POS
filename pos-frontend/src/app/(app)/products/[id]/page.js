'use client';
import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format';
import { useMutate } from '@/hooks/useMutate';
import { Badge, Button, Card, CardHeader, DataTable, ErrorState, PageHeader, PageLoader, StatCard, StatusBadge } from '@/components/ui';
import ProductForm from '@/components/products/ProductForm';
import UnitDialog from '@/components/products/UnitDialog';
import { AdjustStockDialog, OpenPackDialog, OpeningStockDialog } from '@/components/products/StockDialogs';
import StockBreakdown from '@/components/products/StockBreakdown';
import StockHistory from '@/components/products/StockHistory';

export default function ProductDetailPage({ params }) {
  const { id } = use(params);
  const { can } = useAuth();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [unitDlg, setUnitDlg] = useState(null); // { unit? }
  const [opening, setOpening] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [openPack, setOpenPack] = useState(false);

  const q = useQuery({ queryKey: ['product', id], queryFn: () => api.get(`/products/${id}`) });
  // Live units + stock batches (GET /products/:id/units and /stock); the product payload above is the fallback while they load.
  const stockQ = useQuery({ queryKey: ['product', id, 'stock'], queryFn: () => api.get(`/products/${id}/stock`) });
  const del = useMutate(() => api.del(`/products/${id}`), { success: 'Product deleted', invalidate: ['products'], onSuccess: () => router.replace('/products') });
  const delUnit = useMutate((uid) => api.del(`/products/${id}/units/${uid}`), { success: 'Unit removed', invalidate: ['product'] });

    if (q.isPending) return <PageLoader />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const p = q.data;
  if (!p) return <ErrorState error={new Error('Could not load this product.')} onRetry={q.refetch} />;
  const units = p.units; // includes isSealedPack + sealedInStock
  const batches = stockQ.data?.batches ?? p.batches;
  const stock = stockQ.data?.summary ?? p.stock;
  const manage = can('product.manage');
  const low = p.reorderLevel > 0 && stock.base <= p.reorderLevel;
  const hasSealed = (stock.sealed || []).length > 0;

  return (
    <>
      <Link href="/products" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ArrowLeft className="h-4 w-4" />Products</Link>
      <PageHeader title={p.name} subtitle={[p.nameLocal, p.sku && `SKU ${p.sku}`, p.categoryName].filter(Boolean).join(' · ') || 'No category'}
        actions={<>
          <StatusBadge value={p.isActive ? 'active' : 'inactive'} />
          {can('stock.adjust') && hasSealed && <Button onClick={() => setOpenPack(true)}>Open a bag / carton</Button>}
          {can('stock.adjust') && <Button variant="outline" onClick={() => setOpening(true)}>Add stock already in shop</Button>}
          {can('stock.adjust') && batches.length > 0 && <Button variant="outline" onClick={() => setAdjust(true)}>Correct stock</Button>}
          {manage && <Button variant="outline" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>}
          {manage && <Button variant="ghost" className="text-danger-500" onClick={() => window.confirm(`Delete ${p.name}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Total in stock" value={`${fmtQty(stock.base)} ${p.baseUnit}`} tone={low ? 'red' : undefined} sub={p.reorderLevel > 0 ? `Low-stock alert at ${fmtQty(p.reorderLevel)}` : 'No low-stock alert set'} />
        <StatCard label="Unopened bags / cartons" value={hasSealed ? stock.sealed.map((x) => `${fmtQty(x.packs)} × ${x.unitLabel}`).join(', ') : 'None'} sub={hasSealed ? `${fmtQty(stock.sealed.reduce((t, x) => t + x.baseQty, 0))} ${p.baseUnit} in unopened bags/cartons` : 'No unopened bags/cartons'} />
        <StatCard label="Loose (opened)" value={`${fmtQty(stock.looseBase)} ${p.baseUnit}`} sub={Number(stock.unclassifiedBase) ? `+ ${fmtQty(stock.unclassifiedBase)} ${p.baseUnit} older stock` : 'Sold by the kg / piece'} />
        <StatCard label="Stock value (what it cost you)" value={fmtMoney(stock.value)} sub={p.trackExpiry ? 'Expiry tracking on' : 'Expiry tracking off'} />
      </div>
      <StockBreakdown stock={{ ...stock, totalBase: stock.totalBase ?? stock.base }} baseUnit={p.baseUnit} className="mt-3" />

      <p className="mt-4 text-xs text-ink-3">Total = unopened bags/cartons + loose stock. Opening a bag does not change the total; it only moves stock from “unopened” to “loose”.</p>
      <Card className="mt-2">
        <CardHeader title="How you buy and sell it" action={manage && <Button variant="outline" className="!py-1" onClick={() => setUnitDlg({})}><Plus className="h-3.5 w-3.5" />Add another pack (rarely needed)</Button>} />
        <p className="px-4 pb-2 text-xs text-ink-3">The same rows are used when you buy and when you sell. You only need this button if this same product also comes in a second pack type. For a different size, make a new product instead. Use the pencil to change a price.</p>
        <DataTable rows={units} empty={<div className="p-6 text-center text-sm text-ink-2">Nothing here yet. Add at least one way of selling (for example “kg” or “Piece”) so this product can be sold.</div>}
          columns={[
            { key: 'label', header: 'Name', render: (u) => <span className="font-semibold">{u.label} {u.isDefault && <Badge tone="amber">Default</Badge>}</span> },
            { key: 'unitType', header: 'Type', render: (u) => (u.isSealedPack ? <Badge tone="green">Closed pack, sold whole</Badge> : <span>Loose / single</span>) },
            { key: 'factorToBase', header: `${p.baseUnit} inside ONE`, align: 'right', render: (u) => fmtQty(u.factorToBase) },
            { key: 'retailPrice', header: 'Retail price', align: 'right', render: (u) => fmtMoney(u.retailPrice) },
            { key: 'wholesalePrice', header: 'Wholesale price', align: 'right', render: (u) => fmtMoney(u.wholesalePrice) },
            { key: 'sealedInStock', header: 'Unopened in stock', align: 'right', render: (u) => (u.isSealedPack ? (u.sealedInStock ?? 0) : '—') },
            { key: 'barcode', header: 'Barcode', render: (u) => u.barcode || '—' },
            ...(manage ? [{ key: 'a', header: '', align: 'right', render: (u) => (
              <span className="flex justify-end gap-2">
                <button aria-label="Edit unit" className="text-ink-3 hover:text-ink" onClick={() => setUnitDlg({ unit: u })}><Pencil className="h-4 w-4" /></button>
                <button aria-label="Remove unit" className="text-danger-500" onClick={() => window.confirm(`Remove ${u.label}?`) && delUnit.mutate(u.id)}><Trash2 className="h-4 w-4" /></button>
              </span>) }] : []),
          ]} />
      </Card>

      <Card className="mt-4">
        <CardHeader title="Deliveries" />
        <p className="px-4 pb-2 text-xs text-ink-3">Every purchase is kept as its own delivery so its cost and expiry date stay correct. “Bought” is what came in and never changes. The columns after it show what is left today.</p>
        <DataTable rows={batches} empty={<div className="p-6 text-center text-sm text-ink-2">No stock yet. Record a purchase, or use “Add stock already in shop”.</div>}
          columns={[
            { key: 'receivedDate', header: 'Received', render: (b) => fmtDate(b.receivedDate) },
            { key: 'expiryDate', header: 'Expires', render: (b) => b.expiryDate ? <>{fmtDate(b.expiryDate)} {b.daysLeft !== null && b.daysLeft <= 30 && <Badge tone={b.daysLeft < 0 ? 'red' : 'amber'}>{b.daysLeft < 0 ? 'Expired' : `${b.daysLeft}d left`}</Badge>}</> : '—' },
            { key: 'unitCostBase', header: `Cost per ${p.baseUnit}`, align: 'right', render: (b) => fmtMoney(b.unitCostBase) },
            { key: 'boughtBase', header: 'Bought', align: 'right', render: (b) => (b.boughtPacks > 0 && b.packSizeBase ? `${fmtQty(b.boughtPacks)} × ${fmtQty(b.packSizeBase)} ${p.baseUnit}` : `${fmtQty(b.boughtBase)} ${p.baseUnit}`) },
            { key: 'sealedQty', header: 'Unopened now', align: 'right', render: (b) => (b.packTracking === 'tracked' ? (b.packSizeBase ? `${b.sealedQty} × ${fmtQty(b.packSizeBase)} ${p.baseUnit}` : '—') : <Badge>Older stock</Badge>) },
            { key: 'looseQty', header: 'Loose now', align: 'right', render: (b) => (b.packTracking === 'tracked' ? `${fmtQty(b.looseQty)} ${p.baseUnit}` : '—') },
            { key: 'qtyRemaining', header: 'Left in total', align: 'right', render: (b) => `${fmtQty(b.qtyRemaining)} ${p.baseUnit}` },
          ]} />
      </Card>

      {can('stock.view') && <StockHistory productId={id} baseUnit={p.baseUnit} batches={batches} units={units} />}

      <ProductForm open={edit} onClose={() => setEdit(false)} product={p} />
      <UnitDialog open={!!unitDlg} onClose={() => setUnitDlg(null)} productId={id} baseUnit={p.baseUnit} unit={unitDlg?.unit} />
      <OpeningStockDialog open={opening} onClose={() => setOpening(false)} product={p} units={units} />
      <OpenPackDialog open={openPack} onClose={() => setOpenPack(false)} product={{ ...p, units }} batches={batches} />
      <AdjustStockDialog open={adjust} onClose={() => setAdjust(false)} product={p} batches={batches} />
    </>
  );
}
