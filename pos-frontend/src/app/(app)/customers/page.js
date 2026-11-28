'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtMoney } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, PageHeader, Pagination, SearchInput, Select, StatusBadge } from '@/components/ui';
import CustomerForm from '@/components/customers/CustomerForm';

export default function CustomersPage() {
  const { can } = useAuth();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const dq = useDebounced(q);
  const limit = 50;
  const list = useQuery({
    queryKey: ['customers', { q: dq, type, page }],
    queryFn: () => api.get('/customers', { q: dq, customerType: type, page, limit }),
    placeholderData: (p) => p,
  });

  return (
    <>
      <PageHeader title="Customers" subtitle="Accounts, credit and balances"
        actions={can('customer.create') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New customer</Button>} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <SearchInput className="w-full sm:w-72" value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Name, phone, shop or NTN" />
          <Select className="!w-auto" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
            <option value="">All types</option>
            {['individual', 'shopkeeper', 'retailer', 'wholesaler'].map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </div>
        {list.error ? <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div> : (
          <DataTable loading={list.isLoading} rows={list.data?.items} onRowClick={(r) => router.push(`/customers/${r.id}`)}
            empty={<EmptyState title="No customers found" hint="Add regular buyers here to sell on credit and track what they owe." />}
            columns={[
              { key: 'name', header: 'Customer', render: (r) => <div><div className="font-semibold">{r.name}</div>{r.businessName && <div className="text-xs text-ink-3">{r.businessName}</div>}</div> },
              { key: 'customerType', header: 'Type', render: (r) => <Badge>{r.customerType}</Badge> },
              { key: 'phone', header: 'Phone', render: (r) => r.phone || '—' },
              { key: 'creditLimit', header: 'Credit limit', align: 'right', render: (r) => (r.creditLimit === null ? 'No limit' : fmtMoney(r.creditLimit)) },
              { key: 'balance', header: 'Balance', align: 'right', render: (r) => {
                const over = r.creditLimit !== null && r.balance > r.creditLimit;
                return <span className={over ? 'font-bold text-danger-500' : r.balance > 0 ? 'font-semibold' : 'text-ink-2'}>{fmtMoney(r.balance)}</span>;
              } },
              { key: 'isActive', header: 'Status', render: (r) => <StatusBadge value={r.isActive ? 'active' : 'inactive'} /> },
            ]} />
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.total} onPage={setPage} />}
      </Card>
      <CustomerForm open={creating} onClose={() => setCreating(false)} onSaved={(c) => router.push(`/customers/${c.id}`)} />
    </>
  );
}
