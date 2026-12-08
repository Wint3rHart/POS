'use client';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Select } from '@/components/ui';

export const useGroups = (enabled = true) =>
  useQuery({ queryKey: ['category-groups'], queryFn: () => api.get('/category-groups'), enabled });
export const useCategories = (enabled = true) =>
  useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories'), enabled });

/** <option>s for a category dropdown. With groups, categories are listed under their group (e.g. Oils → Meezan, Dalda). */
export function CategoryOptions({ categories = [], groups = [] }) {
  const known = new Set(groups.map((g) => g.id));
  const inGroups = groups
    .map((g) => ({ g, items: categories.filter((c) => c.groupId === g.id) }))
    .filter((x) => x.items.length);
  const loose = categories.filter((c) => !c.groupId || !known.has(c.groupId));
  const opt = (c) => <option key={c.id} value={c.id}>{c.name}</option>;
  if (!inGroups.length) return categories.map(opt);
  return (
    <>
      {inGroups.map(({ g, items }) => <optgroup key={g.id} label={g.name}>{items.map(opt)}</optgroup>)}
      {loose.length > 0 && <optgroup label="No group">{loose.map(opt)}</optgroup>}
    </>
  );
}

/**
 * Group + category filter. Pick a group (e.g. "Oils") to see every brand inside it, then optionally
 * narrow to one category. Choosing a group narrows the category list to that group's categories.
 * `onChange({ groupId, categoryId })` is called with both values every time.
 */
export default function GroupCategoryFilter({ groupId, categoryId, onChange }) {
  const groups = useGroups();
  const categories = useCategories();
  const list = groups.data || [];
  const cats = categories.data || [];
  const shown = groupId ? cats.filter((c) => c.groupId === groupId) : cats;

  // The selected group was deleted elsewhere: drop the filter instead of showing an empty list.
  useEffect(() => {
    if (groupId && groups.data && !groups.data.some((g) => g.id === groupId)) onChange({ groupId: '', categoryId: '' });
  }, [groupId, groups.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {list.length > 0 && (
        <Select className="!w-auto" value={groupId} aria-label="Group"
          onChange={(e) => onChange({ groupId: e.target.value, categoryId: '' })}>
          <option value="">All groups</option>
          {list.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      )}
      <Select className="!w-auto" value={categoryId} aria-label="Category"
        onChange={(e) => onChange({ groupId, categoryId: e.target.value })}>
        <option value="">{groupId ? 'Every category in group' : 'All categories'}</option>
        {groupId ? shown.map((c) => <option key={c.id} value={c.id}>{c.name}</option>) : <CategoryOptions categories={cats} groups={list} />}
      </Select>
    </>
  );
}
