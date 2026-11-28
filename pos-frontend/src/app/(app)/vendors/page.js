'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Button, Card, DataTable, EmptyState, ErrorState, PageHeader, Pagination, SearchInput, Select, StatusBadge } from '@/components/ui';
import VendorForm from '@/components/vendors/VendorForm';

export default function VendorsPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [isActive, setIsActive] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const limit = 50;
  const list = useQuery({
    queryKey: ['vendors', { q: dq, isActive, page }],
    queryFn: () => api.get('/vendors', { q: dq, isActive, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Vendors" subtitle="Suppliers and what you owe them"
        actions={can('vendor.manage') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New vendor</Button>} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <SearchInput className="w-full sm:w-72" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, phone or NTN" />
          <Select className="!w-auto" value={isActive} onChange={(e) => { setIsActive(e.target.value); setPage(1); }}>
            <option value="">All vendors</option><option value="true">Active</option><option value="false">Inactive</option>
          </Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/vendors/${r.id}`)}
            empty={<EmptyState title="No vendors found" hint="Add the suppliers you buy from, then record purchases against them." />}
            columns={[
              { key: 'name', header: 'Vendor', render: (r) => <div><div className="font-semibold">{r.name}</div>{r.contactPerson && <div className="text-xs text-ink-3">{r.contactPerson}</div>}</div> },
              { key: 'phone', header: 'Phone', render: (r) => r.phone || '—' },
              { key: 'city', header: 'City', render: (r) => r.city || '—' },
              { key: 'balance', header: 'Balance', align: 'right', render: (r) => <span className={r.balance > 0 ? 'font-bold text-danger-500' : ''}>{r.balance < 0 ? `${fmtMoney(Math.abs(r.balance))} advance` : fmtMoney(r.balance)}</span> },
              { key: 'isActive', header: 'Status', render: (r) => <StatusBadge value={r.isActive ? 'active' : 'inactive'} /> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
      <VendorForm open={creating} onClose={() => setCreating(false)} onSaved={(v) => router.push(`/vendors/${v.id}`)} />
    </>
  );
}
