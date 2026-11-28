'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Trash2, Check } from 'lucide-react';
import { api } from '@/lib/api';
import { useMutate } from '@/hooks/useMutate';
import { Button, Input, Modal, Spinner } from '@/components/ui';

export default function CategoryManager({ open, onClose }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(null); // { id, name }
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories'), enabled: open });
  const opts = { invalidate: ['categories', 'products'] };
  const add = useMutate((n) => api.post('/categories', { name: n }), { ...opts, success: 'Category added', onSuccess: () => setName('') });
  const rename = useMutate(({ id, name: n }) => api.patch(`/categories/${id}`, { name: n }), { ...opts, success: 'Category renamed', onSuccess: () => setEditing(null) });
  const remove = useMutate((id) => api.del(`/categories/${id}`), { ...opts, success: 'Category deleted' });

  return (
    <Modal open={open} onClose={onClose} title="Categories" size="sm">
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(name.trim()); }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category name" maxLength={80} />
        <Button type="submit" loading={add.isPending}>Add</Button>
      </form>
      {cats.isLoading ? <div className="flex justify-center py-4"><Spinner /></div> : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {cats.data?.map((c) => (
            <li key={c.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              {editing?.id === c.id ? (
                <>
                  <Input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <button aria-label="Save" onClick={() => editing.name.trim() && rename.mutate(editing)} className="text-pine-600"><Check className="h-4 w-4" /></button>
                </>
              ) : (
                <>
                  <span className="flex-1">{c.name}</span>
                  <button aria-label="Rename" onClick={() => setEditing({ id: c.id, name: c.name })} className="text-ink-3 hover:text-ink"><Pencil className="h-4 w-4" /></button>
                  <button aria-label="Delete" onClick={() => window.confirm(`Delete “${c.name}”?`) && remove.mutate(c.id)} className="text-danger-500"><Trash2 className="h-4 w-4" /></button>
                </>
              )}
            </li>
          ))}
          {!cats.data?.length && <li className="px-3 py-4 text-center text-sm text-ink-3">No categories yet</li>}
        </ul>
      )}
    </Modal>
  );
}
