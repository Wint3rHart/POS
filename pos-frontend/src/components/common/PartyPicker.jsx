'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { useDebounced } from '@/hooks/useDebounced';
import { Input } from '@/components/ui';

/** Pick a customer (kind="customers") or vendor (kind="vendors"). */
export default function PartyPicker({ kind = 'customers', value, onChange, placeholder, disabled }) {
  const [term, setTerm] = useState('');
  const dterm = useDebounced(term, 250);
  const res = useQuery({
    queryKey: [kind, 'picker', dterm], enabled: !value && dterm.trim().length > 0,
    queryFn: () => api.get(`/${kind}`, { q: dterm.trim(), isActive: 'true', limit: 8 }),
  });

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md bg-pine-50 px-3 py-2 text-sm">
        <div><b>{value.name}</b>{value.phone && <span className="ml-2 text-xs text-ink-2">{value.phone}</span>}
          {value.balance !== undefined && value.balance !== null && <span className="ml-2 text-xs text-ink-2">Balance {fmtMoney(value.balance)}</span>}</div>
        {!disabled && <button type="button" aria-label="Clear" onClick={() => onChange(null)}><X className="h-4 w-4 text-ink-3" /></button>}
      </div>
    );
  }
  return (
    <div className="relative">
      <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={placeholder || `Search ${kind === 'vendors' ? 'vendor' : 'customer'}…`} />
      {dterm.trim() && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-white shadow-pop">
          {!res.data?.items?.length ? <div className="p-3 text-sm text-ink-2">{res.isFetching ? 'Searching…' : 'Nothing found'}</div>
            : res.data.items.map((c) => (
              <button key={c.id} type="button" onClick={() => { onChange(c); setTerm(''); }} className="block w-full border-b border-line px-3 py-2 text-left text-sm last:border-0 hover:bg-pine-50">
                <b>{c.name}</b> <span className="text-xs text-ink-3">{c.phone}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
