'use client';
import { useState } from 'react';
import { Pencil, Trash2, Check } from 'lucide-react';
import { api } from '@/lib/api';
import { useMutate } from '@/hooks/useMutate';
import { Button, Input, Modal, Select, Spinner } from '@/components/ui';
import { useCategories, useGroups } from '@/components/products/GroupCategoryFilter';

const KEYS = ['categories', 'category-groups', 'products'];

/** One editable name row (rename in place). */
function NameRow({ name, sub, onRename, onDelete, confirmText, children }) {
  const [draft, setDraft] = useState(null);
  const save = () => { const n = draft.trim(); if (n && n !== name) onRename(n); setDraft(null); };
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      {draft !== null ? (
        <>
          <Input autoFocus value={draft} maxLength={80} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <button aria-label="Save" onClick={save} className="text-pine-600"><Check className="h-4 w-4" /></button>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{name}{sub && <span className="ml-2 text-xs text-ink-3">{sub}</span>}</span>
          {children}
          <button aria-label="Rename" onClick={() => setDraft(name)} className="text-ink-3 hover:text-ink"><Pencil className="h-4 w-4" /></button>
          <button aria-label="Delete" onClick={() => window.confirm(confirmText) && onDelete()} className="text-danger-500"><Trash2 className="h-4 w-4" /></button>
        </>
      )}
    </li>
  );
}

export default function CategoryManager({ open, onClose }) {
  const [groupName, setGroupName] = useState('');
  const [catName, setCatName] = useState('');
  const [catGroup, setCatGroup] = useState('');
  const groups = useGroups(open);
  const cats = useCategories(open);
  const opts = { invalidate: KEYS };

  const addGroup = useMutate((name) => api.post('/category-groups', { name }), { ...opts, success: 'Group added', onSuccess: () => setGroupName('') });
  const renameGroup = useMutate(({ id, name }) => api.patch(`/category-groups/${id}`, { name }), { ...opts, success: 'Group renamed' });
  const removeGroup = useMutate((id) => api.del(`/category-groups/${id}`), { ...opts, success: 'Group deleted' });

  const addCat = useMutate((b) => api.post('/categories', b), { ...opts, success: 'Category added', onSuccess: () => setCatName('') });
  const renameCat = useMutate(({ id, name }) => api.patch(`/categories/${id}`, { name }), { ...opts, success: 'Category renamed' });
  const moveCat = useMutate(({ id, groupId }) => api.patch(`/categories/${id}`, { groupId: groupId || null }), { ...opts, success: 'Category moved' });
  const removeCat = useMutate((id) => api.del(`/categories/${id}?detach=true`), { ...opts, success: 'Category deleted' });

  const groupList = groups.data || [];
  // grouped categories first (by group name), then the ones with no group
  const catList = [...(cats.data || [])].sort((a, b) =>
    (a.groupName ? 0 : 1) - (b.groupName ? 0 : 1) || (a.groupName || '').localeCompare(b.groupName || '') || a.name.localeCompare(b.name));

  const groupSelect = (value, onChange, label) => (
    <Select className="!w-auto max-w-[9rem] !py-1 text-xs" aria-label={label} value={value} onChange={onChange}>
      <option value="">No group</option>
      {groupList.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
    </Select>
  );

  return (
    <Modal open={open} onClose={onClose} title="Categories & groups" size="md">
      <section className="mb-5">
        <h4 className="text-sm font-bold">Groups</h4>
        <p className="mb-2 text-xs text-ink-3">Bundle brands of one kind of product, e.g. group “Meezan Oil” and “Dalda Oil” into “Oils”, then filter by “Oils”.</p>
        <form className="mb-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (groupName.trim()) addGroup.mutate(groupName.trim()); }}>
          <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="New group name (Oils, Rice…)" maxLength={80} />
          <Button type="submit" loading={addGroup.isPending}>Add</Button>
        </form>
        {groups.isLoading ? <div className="flex justify-center py-3"><Spinner /></div> : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {groupList.map((g) => (
              <NameRow key={g.id} name={g.name} sub={`${g.categoryCount} ${g.categoryCount === 1 ? 'category' : 'categories'}`}
                onRename={(name) => renameGroup.mutate({ id: g.id, name })} onDelete={() => removeGroup.mutate(g.id)}
                confirmText={`Delete group “${g.name}”? Its categories and products stay; they just won't be in a group any more.`} />
            ))}
            {!groupList.length && <li className="px-3 py-4 text-center text-sm text-ink-3">No groups yet</li>}
          </ul>
        )}
      </section>

      <section>
        <h4 className="mb-2 text-sm font-bold">Categories</h4>
        <form className="mb-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (catName.trim()) addCat.mutate({ name: catName.trim(), ...(catGroup ? { groupId: catGroup } : {}) }); }}>
          <Input className="min-w-[10rem] flex-1" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="New category name (Meezan Oil…)" maxLength={80} />
          {groupSelect(catGroup, (e) => setCatGroup(e.target.value), 'Group for the new category')}
          <Button type="submit" loading={addCat.isPending}>Add</Button>
        </form>
        {cats.isLoading ? <div className="flex justify-center py-4"><Spinner /></div> : (
          <ul className="divide-y divide-line rounded-md border border-line">
            {catList.map((c) => (
              <NameRow key={c.id} name={c.name}
                onRename={(name) => renameCat.mutate({ id: c.id, name })} onDelete={() => removeCat.mutate(c.id)}
                confirmText={c.productCount > 0 ? `Delete “${c.name}”? Its ${c.productCount} product${c.productCount === 1 ? '' : 's'} will stay, but with no category.` : `Delete “${c.name}”?`}>
                {groupSelect(c.groupId || '', (e) => moveCat.mutate({ id: c.id, groupId: e.target.value }), `Group of ${c.name}`)}
              </NameRow>
            ))}
            {!catList.length && <li className="px-3 py-4 text-center text-sm text-ink-3">No categories yet</li>}
          </ul>
        )}
      </section>
    </Modal>
  );
}
