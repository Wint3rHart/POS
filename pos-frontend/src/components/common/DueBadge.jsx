'use client';
import { cn } from '@/lib/utils';

export const DUE_SOON_DAYS = 3; // matches the server default (DUE_SOON_DAYS); the server also sends dueInDays per row

/** The wording for how close a due date is. dueInDays: negative = past due, 0 = today. */
export function dueText(dueInDays) {
  if (dueInDays === null || dueInDays === undefined) return '';
  if (dueInDays < 0) return dueInDays === -1 ? 'Overdue by 1 day' : `Overdue by ${-dueInDays} days`;
  if (dueInDays === 0) return 'Due today';
  return dueInDays === 1 ? 'Due tomorrow' : `Due in ${dueInDays} days`;
}

/** 'overdue' | 'soon' | 'later' | null (no due date, or nothing left to pay). */
export function dueState(dueDate, dueInDays, open = true) {
  if (!dueDate || open === false || dueInDays === null || dueInDays === undefined) return null;
  if (dueInDays < 0) return 'overdue';
  if (dueInDays <= DUE_SOON_DAYS) return 'soon';
  return 'later';
}

/**
 * Red badge when a bill/invoice is past its due date or close to it (today .. DUE_SOON_DAYS days).
 * Nothing is shown when there is no due date or nothing is left to pay. showLater also labels far-off dates in gray.
 */
export default function DueBadge({ dueDate, dueInDays, open = true, showLater = false, className }) {
  const st = dueState(dueDate, dueInDays, open);
  if (!st || (st === 'later' && !showLater)) return null;
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-xs font-bold',
      st === 'overdue' ? 'bg-danger-600 text-white' : st === 'soon' ? 'bg-danger-50 text-danger-600 ring-1 ring-danger-500/40' : 'bg-paper-2 text-ink-2', className)}>
      {dueText(dueInDays)}
    </span>
  );
}
