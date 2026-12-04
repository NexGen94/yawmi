import { useState } from 'preact/hooks';

import { EditError, FAILED_MESSAGE, OFFLINE_NOTE } from '../../goals/edits';
import { DASH, editedDay, fieldLabel } from '../../goals/format';
import { fmt } from '../../lib/format';
import { dayWithHijri } from '../../habits/dates';
import { Iso } from '../../goals/Iso';
import type { GoalChangeOut } from '../../goals/types';
import { Badge } from '../../ui/Badge';
import { Skeleton } from '../../ui/Skeleton';

/** A value of a change as the log says it: a day in words, a boolean as its state, a list joined, a
 *  number as it is. */
export function valueText(value: GoalChangeOut['new_value']): string {
  if (typeof value === 'boolean') return value ? 'منجزة' : 'مفتوحة';
  if (typeof value === 'number') return fmt.num(value);
  if (Array.isArray(value)) return value.length === 0 ? DASH : value.join('، ');
  if (value === null || value === '') return DASH;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayWithHijri(value) : value;
}

/** Whether a change can be undone from here: exactly when the server says the undo route
 *  would take it now (`undoable`: not a value given at creation, not undone, and no newer change of
 *  its field). The note's text is never read. */
export function canUndo(change: GoalChangeOut): boolean {
  return change.undoable;
}

export interface ChangeLogProps {
  /** The changes of this goal, newest first. `undefined` while the first reading is still coming. */
  items: GoalChangeOut[] | undefined;
  state: 'loading' | 'ready' | 'error' | 'offline';
  /** The titles of the outcome, the milestones and the cards, by code or page. */
  titles: Map<string, string>;
  online: boolean;
  onUndo(change: GoalChangeOut): Promise<void>;
}

function ChangeEntry({ change, titles, online, onUndo }: { change: GoalChangeOut } & Omit<ChangeLogProps, 'items' | 'state'>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const what = `${titles.get(change.target_id) ?? change.target_id} · ${fieldLabel(change.field)}`;
  const undo = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await onUndo(change);
    } catch (failure: unknown) {
      setError(failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li class="log-row" data-change={change.id} data-undone={change.undone_at === null ? 'false' : 'true'}>
      <div class="log-head">
        <span class="log-what">{what}</span>
        {change.undone_at !== null && <Badge>تم التراجع</Badge>}
      </div>
      <p class="log-change">
        <Iso text={`من «${valueText(change.old_value)}» إلى «${valueText(change.new_value)}»`} />
      </p>
      <p class="log-meta">{editedDay(change.at)}</p>
      {canUndo(change) && (
        <div class="log-actions">
          <button type="button" class="btn btn-quiet" disabled={!online || busy} aria-label={`تراجع: ${what}`} onClick={() => void undo()}>
            تراجع
          </button>
          {!online && <span class="edit-offline">{OFFLINE_NOTE}</span>}
        </div>
      )}
      {error !== '' && (
        <p class="edit-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** What was changed in the goals: every change of this goal, written at once. A change
 *  not undone can be undone (the old value goes back); an undone one says so. Nothing is deleted. */
export function ChangeLog({ items, state, titles, online, onUndo }: ChangeLogProps) {
  if (items === undefined) {
    if (state === 'loading') return <Skeleton blockSize="var(--hit)" />;
    return <p class="gd-none">{state === 'offline' ? 'السجل يحتاج اتصالاً.' : 'تعذّر تحميل السجل.'}</p>;
  }
  if (items.length === 0) return <p class="gd-none">لا تعديلات بعد.</p>;
  return (
    <ul class="log-list">
      {items.map((change) => (
        <ChangeEntry key={change.id} change={change} titles={titles} online={online} onUndo={onUndo} />
      ))}
    </ul>
  );
}
