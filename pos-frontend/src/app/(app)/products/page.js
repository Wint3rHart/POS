'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus, Layers } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, PageHeader, Pagination, SearchInput, StatusBadge } from '@/components/ui';
import ProductForm from '@/components/products/ProductForm';
import CategoryManager from '@/components/products/CategoryManager';
import GroupCategoryFilter from '@/components/products/GroupCategoryFilter';

function ProductsView() {
  const { can } = useAuth();
  const router = useRouter();
  const view = useSearchParams().get('view');
  const [q, setQ] = useState('');
  const [groupId, setGroupId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [cats, setCats] = useState(false);
  const dq = useDebounced(q);
  const limit = 20;

  const list = useQuery({
    queryKey: ['products', { q: dq, groupId, categoryId, page, view }],
    queryFn: () => (view === 'expiring'
      ? api.get('/products/stock/expiring').then((rows) => ({ items: rows.map((r) => ({ id: r.productId, batchId: r.batchId, name: r.name, expiryDate: r.expiryDate, qtyRemaining: r.qtyRemaining, daysLeft: r.daysLeft })), total: rows.length, page: 1, limit: rows.length || 1 }))
      : view === 'low'
      ? api.get('/products/stock/low').then((rows) => ({ items: rows.map((r) => ({ id: r.productId, name: r.name, baseUnit: r.baseUnit, stockBase: r.stockBase, stockValue: r.stockValue, reorderLevel: r.reorderLevel, isActive: true })), total: rows.length, page: 1, limit: rows.length || 1 }))
      : api.get('/products', { q: dq, groupId, categoryId, page, limit })),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title={view === 'low' ? 'Low-stock products' : view === 'expiring' ? 'Expiring stock' : 'Products'} subtitle="Everything you sell and how much is left"
        actions={<>
          {view && <Button variant="outline" onClick={() => router.push('/products')}>All products</Button>}
          {can('product.manage') && <Button variant="outline" onClick={() => setCats(true)}><Layers className="h-4 w-4" />Categories</Button>}
          {can('product.manage') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New product</Button>}
        </>} />
      <Card>
        {!view && (
          <div className="flex flex-wrap gap-2 border-b border-line p-3">
            <SearchInput className="w-full sm:w-72" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, SKU or barcode" />
            <GroupCategoryFilter groupId={groupId} categoryId={categoryId}
              onChange={(v) => { setGroupId(v.groupId); setCategoryId(v.categoryId); setPage(1); }} />
          </div>
        )}
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/products/${r.id}`)}
            empty={<EmptyState title="No products found" hint={can('product.manage') ? 'Create your first product, then add the ways you sell it and the stock you already have.' : 'Try a different search.'} />}
            rowKey={view === 'expiring' ? 'batchId' : 'id'}
            columns={view === 'expiring' ? [
              { key: 'name', header: 'Product', render: (r) => <b>{r.name}</b> },
              { key: 'expiryDate', header: 'Expires', render: (r) => fmtDate(r.expiryDate) },
              { key: 'daysLeft', header: 'Days left', align: 'right', render: (r) => <span className={r.daysLeft <= 0 ? 'font-bold text-danger-500' : ''}>{r.daysLeft}</span> },
              { key: 'qtyRemaining', header: 'Quantity left', align: 'right', render: (r) => fmtQty(r.qtyRemaining) },
            ] : [
              { key: 'name', header: 'Product', render: (r) => <div><div className="font-semibold">{r.name}</div>{r.nameLocal && <div className="text-xs text-ink-3">{r.nameLocal}</div>}</div> },
              { key: 'sku', header: 'SKU', render: (r) => r.sku || '—' },
              { key: 'categoryName', header: 'Category', render: (r) => (r.categoryName ? <div><div>{r.categoryName}</div>{r.categoryGroupName && <div className="text-xs text-ink-3">{r.categoryGroupName}</div>}</div> : '—') },
              { key: 'stockBase', header: 'In stock', align: 'right', render: (r) => {
                const low = r.reorderLevel > 0 && r.stockBase !== null && Number(r.stockBase) <= Number(r.reorderLevel);
                return <span className={low ? 'font-bold text-danger-500' : ''}>{fmtQty(r.stockBase)} {r.baseUnit}</span>;
              } },
              { key: 'stockValue', header: 'Stock value', align: 'right', render: (r) => fmtMoney(r.stockValue) },
              { key: 'isActive', header: 'Status', render: (r) => <StatusBadge value={r.isActive ? 'active' : 'inactive'} /> },
            ]} />
        )}
        {!view && list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
      <ProductForm open={creating} onClose={() => setCreating(false)} onSaved={(p) => router.push(`/products/${p.id}`)} />
      <CategoryManager open={cats} onClose={() => setCats(false)} />
    </>
  );
}

export default function ProductsPage() { return <Suspense><ProductsView /></Suspense>; }
