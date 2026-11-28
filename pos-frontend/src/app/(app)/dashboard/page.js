'use client';
import { useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysAgo, fmtDate, fmtMoney, fmtNum, fmtQty, today } from '@/lib/format';
import { Card, CardHeader, DataTable, ErrorState, PageHeader, PageLoader, StatCard } from '@/components/ui';

export default function DashboardPage() {
  const { can } = useAuth();
  const router = useRouter();
  const allowed = can('report.view');
  useEffect(() => { if (!allowed) router.replace('/pos'); }, [allowed, router]);

  const dash = useQuery({ queryKey: ['reports', 'dashboard'], queryFn: () => api.get('/reports/dashboard'), enabled: allowed, refetchInterval: 60_000 });
  const trend = useQuery({
    queryKey: ['reports', 'daily-sales', 'dash'], enabled: allowed,
    queryFn: () => api.get('/reports/daily-sales', { from: daysAgo(13), to: today() }),
  });
  const best = useQuery({
    queryKey: ['reports', 'best-products', 'dash'], enabled: allowed,
    queryFn: () => api.get('/reports/best-products', { from: daysAgo(29), to: today(), limit: 5, sortBy: 'revenue' }),
  });
  const low = useQuery({ queryKey: ['reports', 'low-stock'], queryFn: () => api.get('/reports/low-stock'), enabled: allowed });

  const chart = useMemo(() => {
    const byDay = {};
    (trend.data || []).forEach((r) => { const k = String(r.saleDay).slice(0, 10); byDay[k] = (byDay[k] || 0) + r.net; });
    return Object.entries(byDay).sort().map(([d, v]) => ({ day: fmtDate(d).slice(0, 6), net: v }));
  }, [trend.data]);

  if (!allowed) return null;
  if (dash.isLoading) return <PageLoader />;
  if (dash.error) return <ErrorState error={dash.error} onRetry={dash.refetch} />;
  const d = dash.data;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Business day ${fmtDate(d.date)}`} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Today's sales" value={fmtMoney(d.today.sales)} sub={`${d.today.invoices} invoices`} />
        <StatCard label="Today's profit" value={fmtMoney(d.today.profit)} tone="green" />
        <StatCard label="Cash expected in drawer" value={fmtMoney(d.today.cashExpected)} sub={`In ${fmtNum(d.today.cashIn)} · Out ${fmtNum(d.today.cashOut)}`} />
        <StatCard label="Customers owe you" value={fmtMoney(d.receivables)} sub={`You owe vendors ${fmtMoney(d.payables)}`} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Net sales, last 14 days" />
          <div className="h-64 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dde3e6" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} fontSize={11} width={56} tickFormatter={(v) => (v >= 1000 ? `${v / 1000}k` : v)} />
                <Tooltip formatter={(v) => fmtMoney(v)} cursor={{ fill: '#eef6f4' }} />
                <Bar dataKey="net" fill="#1f5d50" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <CardHeader title="Needs attention" />
          <div className="divide-y divide-line text-sm">
            <Link href="/products?view=low" className="flex justify-between px-4 py-3 hover:bg-paper"><span>Products at or below reorder level</span><b className={d.lowStockCount ? 'text-danger-500' : ''}>{d.lowStockCount}</b></Link>
            <Link href="/products?view=expiring" className="flex justify-between px-4 py-3 hover:bg-paper"><span>Batches expiring soon</span><b className={d.expiringCount ? 'text-danger-500' : ''}>{d.expiringCount}</b></Link>
            <Link href="/day-closing" className="flex justify-between px-4 py-3 hover:bg-paper"><span>Opening cash today</span><b>{fmtMoney(d.today.cashOpening)}</b></Link>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Best sellers, last 30 days" />
          <DataTable loading={best.isLoading} rows={best.data}
            rowKey="productId"
            columns={[
              { key: 'productName', header: 'Product' },
              { key: 'qtyBase', header: 'Qty sold', align: 'right', render: (r) => `${fmtQty(r.qtyBase)} ${r.baseUnit}` },
              { key: 'revenue', header: 'Revenue', align: 'right', render: (r) => fmtMoney(r.revenue) },
              { key: 'profit', header: 'Profit', align: 'right', render: (r) => fmtMoney(r.profit) },
            ]} />
        </Card>
        <Card>
          <CardHeader title="Low stock" />
          <DataTable loading={low.isLoading} rows={low.data?.slice(0, 8)} rowKey="productId"
            columns={[
              { key: 'name', header: 'Product' },
              { key: 'stockBase', header: 'In stock', align: 'right', render: (r) => `${fmtQty(r.stockBase)} ${r.baseUnit}` },
              { key: 'reorderLevel', header: 'Low-stock alert at', align: 'right', render: (r) => fmtQty(r.reorderLevel) },
            ]} />
        </Card>
      </div>
    </>
  );
}
